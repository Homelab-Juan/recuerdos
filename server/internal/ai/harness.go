// harness.go — the HarnessStore: the owner-scoped SQL for the M1a
// transcript plane (ADR 0027 D2; migration 00018). Conversations,
// messages, runs, ordered run events, tool calls and reference-only
// context snapshots. Every query path is filtered by the authenticated
// principal's scope (household_id + owner_user_id): the other household
// member's reads are hidden ≡ missing, never filtered after the fact
// (AGENTS §6). Run idempotency reuses ai_idempotency (migration 00014)
// with operation "ai.run.start" — the same shape as PlanStore.Confirm:
// same key + same fingerprint replays the original run; a different
// fingerprint is a conflict.
package ai

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// Harness domain errors (the ai package vocabulary).
var (
	ErrConversationNotFound = errors.New("ai: conversation not found")
	ErrRunNotFound          = errors.New("ai: run not found")
	ErrMessageNotFound      = errors.New("ai: message not found")
	ErrSnapshotNotFound     = errors.New("ai: context snapshot not found")
	ErrProposalNotFound     = errors.New("ai: proposal not found")
	ErrConversationBusy     = errors.New("ai: conversation already has an active run")
	// ErrConversationArchived is the archived conversation's door: an
	// ACCEPTED run survives the archive (ADR 0032 D1), but a NEW run
	// start is refused until an explicit restore.
	ErrConversationArchived = errors.New("ai: conversation is archived")
	ErrProposalStale        = errors.New("ai: proposal is stale — its run retracted")
	ErrProposalResolved     = errors.New("ai: proposal is already resolved")
	// ErrRunNotReviewable is the explicit review trigger's door: only
	// a COMPLETED run's answer carries a review (a queued/running run
	// has no committed answer yet; a retracted one never committed).
	ErrRunNotReviewable   = errors.New("ai: run is not reviewable — only a completed run's answer is")
	ErrHarnessUnavailable = errors.New("ai: harness store unavailable")
)

// Run status vocabulary (ai_runs.status).
const (
	RunStatusQueued      = "queued"
	RunStatusRunning     = "running"
	RunStatusCancelled   = "cancelled"
	RunStatusCompleted   = "completed"
	RunStatusFailed      = "failed"
	RunStatusInterrupted = "interrupted"
)

// Run event vocabulary (ai_run_events.event_type). The app SSE contract
// (API_CONTRACT §4.2) carries these as durable, ordered, resumable
// events; the SSE event id is "<runID>:<seq>".
const (
	RunEventStarted         = "run.started"
	RunEventMessageDelta    = "message.delta"
	RunEventToolCallStarted = "tool_call_started"
	RunEventToolCallResult  = "tool_call_result"
	RunEventFinished        = "run.finished"
	RunEventFailed          = "run.failed"
	RunEventCancelled       = "run.cancelled"
	RunEventRetracted       = "run.retracted"
	RunEventInterrupted     = "run.interrupted"
	// The M4 safety plane (ADR 0029 D3): the pre-screen audit marker
	// (rule ids, never content), one event per fired hard stop (its
	// FIXED server-owned notice), and the run's warnings (the
	// acknowledgment gate's input).
	RunEventPrescreen = "run.prescreen"
	RunEventHardStop  = "run.hard_stop"
	RunEventWarnings  = "run.warnings"
	// The M7 review plane (ADR 0027 D6): the background review's outcome
	// on the target run's stream — durable trail only (recorded): the app
	// SSE replay AND the live tail both stop at the run's terminal event,
	// so the chat never sees run reviews live — the record is the
	// surface, the event is the trail. Neither is terminal (the run's
	// lifecycle ended at its own terminal event; the review arrives after
	// it, by design).
	RunEventReviewed     = "run.reviewed"
	RunEventReviewFailed = "run.review_failed"
)

// harnessRunStartOperation is the ai_idempotency operation for run
// starts — the reuse PlanStore's table made for it (no new table).
const harnessRunStartOperation = "ai.run.start"

// harnessProposalResolveOperation is the ai_idempotency operation for
// proposal decisions (M1c): the same reuse pattern as the run start —
// same key + same fingerprint replays the original outcome once; a
// different fingerprint is a conflict (AGENTS §7).
const harnessProposalResolveOperation = "ai.proposal.resolve"

// Proposal status vocabulary (ai_proposals.status, ADR 0027 M1c). A
// proposal is pending until every change is decided; a retracted run's
// pending proposal is marked stale, never silently discarded (DESIGN
// §5.1 — the UI labels stale proposals; retry starts a new run).
const (
	ProposalStatusPending  = "pending"
	ProposalStatusStale    = "stale"
	ProposalStatusResolved = "resolved"
)

// Per-change outcome vocabulary (ai_proposals.outcomes). Rejection is
// terminal per change; a conflict carries the write's own honest text
// and keeps the proposal decidable — the coach's retry rule (the write
// path's own guards make the retry safe).
const (
	ProposalOutcomePending  = "pending"
	ProposalOutcomeApplied  = "applied"
	ProposalOutcomeConflict = "conflict"
	ProposalOutcomeRejected = "rejected"
)

// AiProposalOutcome is one change's decision outcome: what the card row
// reports after the decision. Message carries the write's own honest
// text when the write stopped the resolve (a stale revision, a payload
// that saved nothing) — never a generic label.
type AiProposalOutcome struct {
	Outcome string `json:"outcome"`
	Message string `json:"message,omitempty"`
}

// AiProposal is one run's write proposal (ADR 0027 M1c; the ADR 0026
// S5b seam reused through the harness): the write calls a run proposed
// instead of executing them, and the decision that settled them. Models
// never mutate directly — the proposal is the answer until the person
// decides (the ask path's proposalAnswer rule).
type AiProposal struct {
	ID             string                       `json:"id"`
	RunID          string                       `json:"run_id"`
	ConversationID string                       `json:"conversation_id"`
	Status         string                       `json:"status"`
	Changes        []ProposedTool               `json:"changes"`
	Outcomes       map[string]AiProposalOutcome `json:"outcomes"`
	// Review is the M7 background second opinion over the proposal
	// (ADR 0027 D6): nil until the review plane settles (absent ≡ not
	// yet reviewed — the honest empty state). Data, never authority:
	// the card still asks.
	Review    *AiReview  `json:"review,omitempty"`
	CreatedAt time.Time  `json:"created_at"`
	DecidedAt *time.Time `json:"decided_at,omitempty"`
}

// ResolveProposalInput is the person's decision on one proposal (the
// coach's ResolveRequest shape, harness-local): per-change accept/reject
// lists plus the required Idempotency-Key.
type ResolveProposalInput struct {
	ProposalID     string
	Accepted       []string
	Rejected       []string
	IdempotencyKey string
}

// ProposalStop is an early stop on the resolve path: the write that
// stopped the run and the honest message it carried (the coach's
// ToolStopError rule — the payload's own text, never a generic label).
type ProposalStop struct {
	Tool    string `json:"tool"`
	Message string `json:"message"`
}

// ResolveProposalResult is what the decision did: the proposal as it
// stands after the settle, plus — when execution stopped before every
// change was decided — the stop's honest text. The proposal stays
// decidable in that case (the coach's retry rule).
type ResolveProposalResult struct {
	Proposal AiProposal    `json:"proposal"`
	Stop     *ProposalStop `json:"stop,omitempty"`
}

// messageContentLimit bounds one message's content (runes). User content
// is bounded tighter at the runtime boundary (maxQuestionRunes); this is
// the storage-level honesty bound for every role.
const messageContentLimit = 16000

// Conversation list status filters (ADR 0032 D1). The list surface
// defaults to active; archived conversations stay readable on every
// other path (detail, messages, proposals, snapshot, SSE).
const (
	ConversationStatusActive   = "active"
	ConversationStatusArchived = "archived"
	ConversationStatusAll      = "all"
)

// autoTitleRunes bounds the deterministic first-message title excerpt
// (ADR 0032 D1 — server-side, no model).
const autoTitleRunes = 80

// AiConversation is one owner's private conversation (ADR 0027 M1a).
type AiConversation struct {
	ID        string    `json:"id"`
	Title     string    `json:"title,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	// ArchivedAt is the reversible archive marker (ADR 0032 D1): nil =
	// active. Archiving never cancels an accepted run; a new run start
	// on an archived conversation is refused until an explicit restore.
	ArchivedAt *time.Time `json:"archived_at,omitempty"`
}

// AiConversationSnapshot is ONE consistent read of a conversation's
// reload/bootstrap state (ADR 0032 D6): the conversation, its live
// transcript, its proposals, the run to resume (the latest ACTIVE run,
// else the latest run — nullable) and the resume cursor (that run's
// latest durable SSE event id, empty when it has none). The client
// never needs a second request to determine the resume point: the
// snapshot's last_event_id feeds the SSE ?after= replay directly.
// Every field comes from a single SQLite read transaction.
type AiConversationSnapshot struct {
	Conversation        AiConversation `json:"conversation"`
	Messages            []AiMessage    `json:"messages"`
	Proposals           []AiProposal   `json:"proposals"`
	Run                 *AiRun         `json:"run"`
	LastEventID         string         `json:"last_event_id"`
	TranscriptHighWater int            `json:"transcript_high_water"`
}

// AiMessage is one transcript line. SourceRefs carries the tool+label
// citations an assistant message was composed from (labels only, never
// payloads — SECURITY §8). Redacted/InvalidatedAt are the ADR 0028
// deletion markers: a redacted message keeps its row but leaves the
// live transcript (audit metadata survives).
type AiMessage struct {
	ID             string     `json:"id"`
	ConversationID string     `json:"conversation_id"`
	Seq            int        `json:"seq"`
	Role           string     `json:"role"`
	Content        string     `json:"content"`
	SourceRefs     []Citation `json:"source_refs,omitempty"`
	// Grounding is the M4 grounding record (ADR 0029 D4): nil for an
	// uncited answer or a non-assistant message — the label discipline
	// of DATA_GOVERNANCE §8 lives here, never in a guess.
	Grounding     *AiMessageGrounding `json:"grounding,omitempty"`
	Redacted      bool                `json:"redacted"`
	InvalidatedAt *time.Time          `json:"invalidated_at,omitempty"`
	CreatedAt     time.Time           `json:"created_at"`
}

// AiRun is one run of the tool loop for one user message.
type AiRun struct {
	ID             string     `json:"id"`
	ConversationID string     `json:"conversation_id"`
	UserMessageID  string     `json:"user_message_id"`
	Status         string     `json:"status"`
	ProviderClass  string     `json:"provider_class,omitempty"`
	ModelID        string     `json:"model_id,omitempty"`
	IdempotencyKey string     `json:"-"`
	StartedAt      *time.Time `json:"started_at,omitempty"`
	FinishedAt     *time.Time `json:"finished_at,omitempty"`
	FailureClass   string     `json:"failure_class,omitempty"`
	FailureDetail  string     `json:"failure_detail,omitempty"`
	LastSeq        int        `json:"last_seq"`
	// The M4 safety plane (ADR 0029 D3): the run's fired hard stops
	// (fixed server-owned notices) and warnings, and the person's
	// warning acknowledgment timestamp (''/absent = unacked — the
	// write-proposal gate reads it).
	HardStops              []AiRunHardStop `json:"hard_stops,omitempty"`
	Warnings               []AiRunWarning  `json:"warnings,omitempty"`
	WarningsAcknowledgedAt string          `json:"warnings_acknowledged_at,omitempty"`
	// Review is the M7 explicit-trigger's record over the run's answer
	// (ADR 0027 D6): nil until the review plane settles (absent ≡ not
	// yet reviewed). Data, never authority — the answer stands.
	Review    *AiReview `json:"review,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// IsTerminalRunStatus reports whether a run can no longer change.
func IsTerminalRunStatus(status string) bool {
	switch status {
	case RunStatusCancelled, RunStatusCompleted, RunStatusFailed, RunStatusInterrupted:
		return true
	}
	return false
}

// AiRunEvent is one durable, ordered run event. Seq is monotonic per
// run; SSEID is the app SSE event id ("<runID>:<seq>", API_CONTRACT §4.2)
// the client echoes back as Last-Event-ID.
type AiRunEvent struct {
	RunID      string          `json:"run_id"`
	Seq        int             `json:"seq"`
	EventType  string          `json:"event_type"`
	EventKey   string          `json:"-"`
	Payload    json.RawMessage `json:"payload"`
	PayloadRef string          `json:"payload_ref,omitempty"`
	CreatedAt  time.Time       `json:"created_at"`
}

// SSEID is the stable SSE event id for replay/dedup.
func (e AiRunEvent) SSEID() string { return fmt.Sprintf("%s:%d", e.RunID, e.Seq) }

// RunEventInput is one append: an event type, an optional dedup key (one
// keyed event per run — run.started/finished/failed/cancelled/retracted/
// interrupted), and the authorized payload (or a reference).
type RunEventInput struct {
	EventType  string
	EventKey   string
	Payload    json.RawMessage
	PayloadRef string
}

// AiToolCall is one tool execution record of a run.
type AiToolCall struct {
	RunID     string          `json:"run_id"`
	Seq       int             `json:"seq"`
	ToolName  string          `json:"tool"`
	Domain    string          `json:"domain,omitempty"`
	Args      json.RawMessage `json:"args,omitempty"`
	Result    json.RawMessage `json:"result,omitempty"`
	Status    string          `json:"status"`
	ResultRef string          `json:"result_ref,omitempty"`
	CreatedAt time.Time       `json:"created_at"`
	UpdatedAt time.Time       `json:"updated_at"`
}

// ContextRef is one reference-only context reference (ADR 0028): a
// reference to a domain record or transcript message plus a content
// hash — never a payload copy that outlives its target. A missing or
// redacted target is "deleted"; a hash mismatch is "superseded". Both
// fail closed.
type ContextRef struct {
	Kind string `json:"kind"` // "message" in M1a
	ID   string `json:"id"`
	Hash string `json:"hash"`
}

// AiContextSnapshot is a run's reference-only context snapshot with its
// revalidation state.
type AiContextSnapshot struct {
	ID               string       `json:"id"`
	RunID            string       `json:"run_id"`
	Refs             []ContextRef `json:"refs"`
	State            string       `json:"state"` // valid | retracted
	RevalidatedAt    *time.Time   `json:"revalidated_at,omitempty"`
	RetractedAt      *time.Time   `json:"retracted_at,omitempty"`
	RetractionReason string       `json:"retraction_reason,omitempty"`
	CreatedAt        time.Time    `json:"created_at"`
}

// StartRunInput is one run start: the conversation, the user message
// that starts it, and the idempotency key the HTTP layer requires
// (API_CONTRACT §3.7). ProviderClass/ModelID are recorded for the
// payload-free audit and the run detail.
type StartRunInput struct {
	ConversationID string `json:"conversation_id"`
	Content        string `json:"content"`
	IdempotencyKey string `json:"-"`
	ProviderClass  string `json:"provider_class,omitempty"`
	ModelID        string `json:"model_id,omitempty"`
}

// fingerprintRunStart is the idempotency fingerprint of one run start
// (the PlanStore.Confirm pattern: the mutation's payload, not the key).
func fingerprintRunStart(in StartRunInput) string {
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s\x00%s\x00%s\x00%s",
		in.ConversationID, in.Content, in.ProviderClass, in.ModelID)
	return hex.EncodeToString(h.Sum(nil))
}

// fingerprintProposalResolve is the idempotency fingerprint of one
// decision (the same pattern): the canonicalised decision payload —
// the proposal id plus the sorted change-id lists, so the same decision
// in a different order replays, and the same key on a different
// proposal is a reuse conflict.
func fingerprintProposalResolve(proposalID string, accepted, rejected []string) string {
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s\x00%s\x00%s", proposalID,
		strings.Join(sortedIDs(accepted), ","), strings.Join(sortedIDs(rejected), ","))
	return hex.EncodeToString(h.Sum(nil))
}

// sortedIDs returns a sorted copy (the fingerprint's canonicalisation;
// a nil slice joins as the empty string).
func sortedIDs(in []string) []string {
	out := append([]string(nil), in...)
	sort.Strings(out)
	return out
}

// contentHash hashes one message's content — the snapshot's
// supersession basis (a changed content is a new revision, never a
// silent switch).
func contentHash(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

// HarnessStore persists the transcript tables (migration 00018) plus
// the write-proposal plane (migration 00019, ADR 0027 M1c) and the
// run-start / proposal-decision idempotency records in ai_idempotency.
type HarnessStore struct {
	DB *sql.DB
	// Now is the store's clock (nil = wall time); the runtime injects its
	// own so tests stay deterministic (the health repository's pattern).
	Now func() time.Time
}

func (s *HarnessStore) clock() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

// executor is the tx-or-db seam the store methods share (the
// PlanStore/InsightStore pattern).
type executor interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// ---------- conversations ----------

// CreateConversation creates one owner-scoped private conversation. The
// title is optional (bounded, never required); no caller-supplied
// owner/visibility exists (server-derived scope only).
func (s *HarnessStore) CreateConversation(ctx context.Context, p training.Principal, title string, now time.Time) (AiConversation, error) {
	title = strings.TrimSpace(title)
	if len([]rune(title)) > 200 {
		return AiConversation{}, fmt.Errorf("%w: conversation title must be at most 200 characters", ErrValidation)
	}
	id := newID()
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO ai_conversations (id, household_id, owner_user_id, title, created_at, updated_at)
		VALUES (?,?,?,?,?,?)`,
		id, p.HouseholdID, p.UserID, nullString(title), fmtTime(now), fmtTime(now)); err != nil {
		return AiConversation{}, err
	}
	return AiConversation{ID: id, Title: title, CreatedAt: now.UTC(), UpdatedAt: now.UTC()}, nil
}

// GetConversation reads one conversation, owner-scoped: another
// principal's (or a deleted one's) conversation is hidden ≡ missing.
func (s *HarnessStore) GetConversation(ctx context.Context, p training.Principal, id string) (AiConversation, error) {
	return s.getConversation(ctx, s.DB, p, id)
}

func (s *HarnessStore) getConversation(ctx context.Context, ex executor, p training.Principal, id string) (AiConversation, error) {
	var conv AiConversation
	var title, archived sql.NullString
	var created, updated string
	err := ex.QueryRowContext(ctx, `
		SELECT id, title, archived_at, created_at, updated_at FROM ai_conversations
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		id, p.HouseholdID, p.UserID).Scan(&conv.ID, &title, &archived, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return AiConversation{}, ErrConversationNotFound
	}
	if err != nil {
		return AiConversation{}, err
	}
	conv.Title = title.String
	if archived.Valid && strings.TrimSpace(archived.String) != "" {
		t := parseTime(archived.String)
		conv.ArchivedAt = &t
	}
	conv.CreatedAt = parseTime(created)
	conv.UpdatedAt = parseTime(updated)
	return conv, nil
}

// ListConversations lists the principal's own conversations, newest
// activity first, soft-deleted excluded (bounded). status filters the
// archive state (ADR 0032 D1): "archived" lists archived conversations,
// "all" lists both, anything else (including "") lists the active ones —
// the default view.
func (s *HarnessStore) ListConversations(ctx context.Context, p training.Principal, limit int, status string) ([]AiConversation, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	query := `
		SELECT id, title, archived_at, created_at, updated_at FROM ai_conversations
		WHERE household_id=? AND owner_user_id=? AND deleted_at IS NULL`
	switch status {
	case ConversationStatusArchived:
		query += ` AND archived_at IS NOT NULL`
	case ConversationStatusAll:
		// both states
	default:
		query += ` AND archived_at IS NULL`
	}
	query += ` ORDER BY updated_at DESC, id ASC LIMIT ?`
	rows, err := s.DB.QueryContext(ctx, query, p.HouseholdID, p.UserID, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiConversation
	for rows.Next() {
		var conv AiConversation
		var title, archived sql.NullString
		var created, updated string
		if err := rows.Scan(&conv.ID, &title, &archived, &created, &updated); err != nil {
			return nil, err
		}
		conv.Title = title.String
		if archived.Valid && strings.TrimSpace(archived.String) != "" {
			t := parseTime(archived.String)
			conv.ArchivedAt = &t
		}
		conv.CreatedAt = parseTime(created)
		conv.UpdatedAt = parseTime(updated)
		out = append(out, conv)
	}
	return out, rows.Err()
}

// UpdateConversation renames and/or archives one conversation (ADR 0032
// D1): at least one of title/archived must be present (the store checks;
// the HTTP layer decodes the pointers). The title is trimmed and bounded
// at 200 runes; archive is REVERSIBLE (archived=false restores) and never
// cancels an accepted run — the run engine is untouched. The conversation
// is owner-scoped: hidden ≡ missing. updated_at stamps every change, and
// the payload-free audit row (ai.conversation.update) rides the
// transaction.
func (s *HarnessStore) UpdateConversation(ctx context.Context, p training.Principal, id string, title *string, archived *bool, now time.Time) (AiConversation, error) {
	if title == nil && archived == nil {
		return AiConversation{}, fmt.Errorf("%w: at least one of title/archived is required", ErrValidation)
	}
	if title != nil {
		t := strings.TrimSpace(*title)
		if len([]rune(t)) > 200 {
			return AiConversation{}, fmt.Errorf("%w: conversation title must be at most 200 characters", ErrValidation)
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiConversation{}, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := s.getConversation(ctx, tx, p, id); err != nil {
		return AiConversation{}, err
	}
	sets := make([]string, 0, 3)
	args := make([]any, 0, 4)
	if title != nil {
		sets = append(sets, "title=?")
		args = append(args, nullString(strings.TrimSpace(*title)))
	}
	if archived != nil {
		if *archived {
			sets = append(sets, "archived_at=?")
			args = append(args, fmtTime(now))
		} else {
			sets = append(sets, "archived_at=NULL")
		}
	}
	sets = append(sets, "updated_at=?")
	args = append(args, fmtTime(now))
	args = append(args, id, p.HouseholdID, p.UserID)
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_conversations SET `+strings.Join(sets, ",")+`
		WHERE id=? AND household_id=? AND owner_user_id=?`, args...); err != nil {
		return AiConversation{}, err
	}
	if err := commitAuditTx(ctx, tx, "ai.conversation.update", p.UserID, p.HouseholdID); err != nil {
		return AiConversation{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiConversation{}, err
	}
	return s.getConversation(ctx, s.DB, p, id)
}

// autoTitleFromContent derives the deterministic conversation title
// (ADR 0032 D1): the first line of the first user content, trimmed and
// bounded to autoTitleRunes runes. Server-side only — no model call.
func autoTitleFromContent(content string) string {
	line, _, _ := strings.Cut(content, "\n")
	line = strings.TrimSpace(line)
	if r := []rune(line); len(r) > autoTitleRunes {
		line = string(r[:autoTitleRunes])
	}
	return line
}

// DeleteConversation soft-tombstones one conversation AND carries out
// the deletion table's conversation row (ADR 0028 §3): hidden ≡ missing
// afterwards; the transcript messages' content is purged (redacted
// markers remain); the run-event payloads and the tool-result payloads
// are purged (the durable event ORDER survives — SSE replay/dedup keep
// working on emptied payloads); the conversation's PENDING proposals
// are discarded (sole origin: every proposal of the conversation
// originates from it — resolved/stale records stay); the memory
// items' dangling message provenance is detached (source_message_id —
// the user-confirmed memory SURVIVES conversation deletion; its
// run/conversation refs keep the tombstoned row); and the compaction
// plane — checkpoints, entries, provenance and the active head — is
// purged in the SAME transaction (ADR 0032 D5: the derived summary
// leaves with its conversation). The payload-free
// audit row (ai.conversation.delete) survives. Conversation-derived
// summaries: ai_insights carries no conversation link in M3 — the row's
// summaries scope is documentation-only (DECISIONS/AI_ARCHITECTURE note).
func (s *HarnessStore) DeleteConversation(ctx context.Context, p training.Principal, id string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_conversations SET deleted_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		fmtTime(now), fmtTime(now), id, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrConversationNotFound
	}
	// The transcript messages are personal data: content purged,
	// redacted markers remain (the revalidation path reads them as
	// "deleted"). invalidated_at stamps the purge instant.
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_messages SET content='', source_refs='[]', redacted=1, invalidated_at=?
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		fmtTime(now), id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// The M5 transcript corpus loses its rows with the content (the
	// live-only invariant): search never revives a deleted
	// conversation's messages.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_message_fts
		WHERE message_id IN (SELECT id FROM ai_messages
			WHERE conversation_id=? AND household_id=? AND owner_user_id=?)`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// The run-event payloads are purged; the event ORDER (run_id+seq,
	// the SSE replay/dedup basis) survives on emptied payloads.
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_run_events SET payload='{}'
		WHERE household_id=? AND owner_user_id=?
		  AND run_id IN (SELECT id FROM ai_runs WHERE conversation_id=? AND household_id=? AND owner_user_id=?)`,
		p.HouseholdID, p.UserID, id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// The tool-result payloads are purged (the tool records — names,
	// statuses, args — stay; results were the copied personal data).
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_tool_calls SET result=''
		WHERE household_id=? AND owner_user_id=?
		  AND run_id IN (SELECT id FROM ai_runs WHERE conversation_id=? AND household_id=? AND owner_user_id=?)`,
		p.HouseholdID, p.UserID, id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// Pending proposals originating solely from the conversation are
	// DISCARDED (row delete — they waited on a decision for a context
	// that no longer exists). Resolved/stale records stay: the proposal
	// plane's history, never silently discarded.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_proposals
		WHERE conversation_id=? AND household_id=? AND owner_user_id=? AND status='pending'`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// The memory items' dangling message provenance detaches: the
	// user-confirmed memory SURVIVES (active memory outlives the
	// conversation); the source_message_id ref goes dangling, the
	// run/conversation refs keep the tombstoned row.
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_memory_items SET source_message_id=''
		WHERE source_conversation_id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	// ADR 0032 D5: the compaction plane is conversation-derived payload
	// — the checkpoints, their entries/provenance AND the active head
	// are purged in the SAME complete deletion transaction (the lineage
	// leaves with the content; the head never outlives its conversation).
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_compaction_provenance
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_compaction_entries
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_compaction_head
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_compaction_checkpoints
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, "ai.conversation.delete", p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------- messages ----------

// CreateMessage appends one transcript line to a conversation (the
// conversation must be the principal's own and live). Seq is assigned
// per conversation inside the transaction: deterministic ordering for
// replay and history. The conversation's updated_at moves with it.
func (s *HarnessStore) CreateMessage(ctx context.Context, p training.Principal, conversationID, role, content string, sourceRefs []Citation, grounding *AiMessageGrounding, now time.Time) (AiMessage, error) {
	content = strings.TrimSpace(content)
	if role != "user" && role != "assistant" && role != "system" {
		return AiMessage{}, fmt.Errorf("%w: message role must be user/assistant/system", ErrValidation)
	}
	if content == "" || len([]rune(content)) > messageContentLimit {
		return AiMessage{}, fmt.Errorf("%w: message content must be 1..%d characters", ErrValidation, messageContentLimit)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMessage{}, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := s.getConversation(ctx, tx, p, conversationID); err != nil {
		return AiMessage{}, err
	}
	seq, err := nextConversationSeq(ctx, tx, conversationID)
	if err != nil {
		return AiMessage{}, err
	}
	refsJSON, err := json.Marshal(orEmpty(sourceRefs))
	if err != nil {
		return AiMessage{}, err
	}
	groundingJSON := ""
	if grounding != nil {
		b, merr := json.Marshal(grounding)
		if merr != nil {
			return AiMessage{}, merr
		}
		groundingJSON = string(b)
	}
	id := newID()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq,
			role, content, source_refs, grounding, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`,
		id, p.HouseholdID, p.UserID, conversationID, seq, role, content, string(refsJSON), groundingJSON, fmtTime(now)); err != nil {
		return AiMessage{}, err
	}
	// The M5 transcript index: live user/assistant messages enter the
	// FTS5 corpus in the SAME tx (the house pattern — explicit writes,
	// no triggers). System messages are not transcript vocabulary and
	// never index.
	if role != "system" {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO ai_message_fts (message_id, content) VALUES (?,?)`,
			id, content); err != nil {
			return AiMessage{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_conversations SET updated_at=? WHERE id=? AND household_id=? AND owner_user_id=?`,
		fmtTime(now), conversationID, p.HouseholdID, p.UserID); err != nil {
		return AiMessage{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMessage{}, err
	}
	msg := AiMessage{
		ID: id, ConversationID: conversationID, Seq: seq, Role: role, Content: content,
		SourceRefs: orEmpty(sourceRefs), Grounding: grounding, CreatedAt: now.UTC(),
	}
	if msg.SourceRefs == nil {
		msg.SourceRefs = []Citation{}
	}
	return msg, nil
}

func nextConversationSeq(ctx context.Context, ex executor, conversationID string) (int, error) {
	var maxSeq int
	err := ex.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(seq), 0) FROM ai_messages WHERE conversation_id=?`, conversationID).Scan(&maxSeq)
	if err != nil {
		return 0, err
	}
	return maxSeq + 1, nil
}

// GetMessage reads one message by id, owner-scoped (redaction state
// included — the revalidation path must see it).
func (s *HarnessStore) GetMessage(ctx context.Context, p training.Principal, id string) (AiMessage, error) {
	return s.getMessage(ctx, s.DB, p, id)
}

func (s *HarnessStore) getMessage(ctx context.Context, ex executor, p training.Principal, id string) (AiMessage, error) {
	var msg AiMessage
	var refsRaw, groundingRaw string
	var created string
	var invalidated sql.NullString
	err := ex.QueryRowContext(ctx, `
		SELECT id, conversation_id, seq, role, content, source_refs, grounding, redacted, invalidated_at, created_at
		FROM ai_messages
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).Scan(&msg.ID, &msg.ConversationID, &msg.Seq, &msg.Role,
		&msg.Content, &refsRaw, &groundingRaw, &msg.Redacted, &invalidated, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return AiMessage{}, ErrMessageNotFound
	}
	if err != nil {
		return AiMessage{}, err
	}
	msg.CreatedAt = parseTime(created)
	if invalidated.Valid && strings.TrimSpace(invalidated.String) != "" {
		t := parseTime(invalidated.String)
		msg.InvalidatedAt = &t
	}
	_ = json.Unmarshal([]byte(refsRaw), &msg.SourceRefs)
	if msg.SourceRefs == nil {
		msg.SourceRefs = []Citation{}
	}
	msg.Grounding = decodeMessageGrounding(groundingRaw)
	return msg, nil
}

// GetMessages reads several messages by id in one owner-scoped query —
// the snapshot revalidation path (one query, not N).
func (s *HarnessStore) GetMessages(ctx context.Context, p training.Principal, ids []string) (map[string]AiMessage, error) {
	out := map[string]AiMessage{}
	if len(ids) == 0 {
		return out, nil
	}
	args := make([]any, 0, len(ids)+2)
	placeholders := make([]string, 0, len(ids))
	for _, id := range ids {
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	args = append(args, p.HouseholdID, p.UserID)
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, conversation_id, seq, role, content, source_refs, grounding, redacted, invalidated_at, created_at
		FROM ai_messages
		WHERE id IN (`+strings.Join(placeholders, ",")+`) AND household_id=? AND owner_user_id=?`,
		args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var msg AiMessage
		var refsRaw, groundingRaw string
		var created string
		var invalidated sql.NullString
		if err := rows.Scan(&msg.ID, &msg.ConversationID, &msg.Seq, &msg.Role,
			&msg.Content, &refsRaw, &groundingRaw, &msg.Redacted, &invalidated, &created); err != nil {
			return nil, err
		}
		msg.CreatedAt = parseTime(created)
		if invalidated.Valid && strings.TrimSpace(invalidated.String) != "" {
			t := parseTime(invalidated.String)
			msg.InvalidatedAt = &t
		}
		_ = json.Unmarshal([]byte(refsRaw), &msg.SourceRefs)
		msg.Grounding = decodeMessageGrounding(groundingRaw)
		out[msg.ID] = msg
	}
	return out, rows.Err()
}

// ListMessages returns a conversation's live transcript in seq order
// (redacted lines excluded — they left the transcript, ADR 0028).
func (s *HarnessStore) ListMessages(ctx context.Context, p training.Principal, conversationID string) ([]AiMessage, error) {
	return s.listMessages(ctx, s.DB, p, conversationID, 0, 0)
}

// MessagesBefore returns up to limit live user/assistant messages of a
// conversation strictly before beforeSeq, newest first — the bounded
// read of the transcript plane (the runtime's context window source).
func (s *HarnessStore) MessagesBefore(ctx context.Context, p training.Principal, conversationID string, beforeSeq, limit int) ([]AiMessage, error) {
	return s.listMessages(ctx, s.DB, p, conversationID, beforeSeq, limit)
}

// HistoryWindow is the compaction runtime's assembly source (ADR 0032
// D4): the conversation's ENTIRE live transcript strictly before
// beforeSeq (oldest first), plus every run started by those messages
// and every tool call those runs made. The old fixed count window is
// gone — the budget's waterlines bound what RIDES a prompt and
// compaction bounds what STAYS (D4/D5). Runs are keyed by
// user_message_id; tool calls by run_id. Hidden ≡ missing like every
// read of the plane.
func (s *HarnessStore) HistoryWindow(ctx context.Context, p training.Principal, conversationID string, beforeSeq int) ([]AiMessage, map[string]AiRun, map[string][]AiToolCall, error) {
	msgs, err := s.listMessages(ctx, s.DB, p, conversationID, beforeSeq, 0)
	if err != nil {
		return nil, nil, nil, err
	}
	// listMessages already returns the oldest-first chronological
	// order — the assembly's reading order; no second reversal.
	runs := map[string]AiRun{}
	calls := map[string][]AiToolCall{}
	if len(msgs) == 0 {
		return msgs, runs, calls, nil
	}
	msgIDs := make([]string, 0, len(msgs))
	for _, m := range msgs {
		msgIDs = append(msgIDs, m.ID)
	}
	args := append([]any{p.HouseholdID, p.UserID}, toAnySlice(msgIDs)...)
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(msgIDs)), ",")
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, user_message_id, status, failure_class, failure_detail
		FROM ai_runs
		WHERE household_id=? AND owner_user_id=? AND user_message_id IN (`+placeholders+`)`,
		args...)
	if err != nil {
		return nil, nil, nil, err
	}
	runIDs := make([]string, 0, len(msgIDs))
	for rows.Next() {
		var run AiRun
		if err := rows.Scan(&run.ID, &run.UserMessageID, &run.Status,
			&run.FailureClass, &run.FailureDetail); err != nil {
			_ = rows.Close()
			return nil, nil, nil, err
		}
		runs[run.UserMessageID] = run
		runIDs = append(runIDs, run.ID)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, nil, nil, err
	}
	_ = rows.Close()
	if len(runIDs) == 0 {
		return msgs, runs, calls, nil
	}
	cargs := append([]any{p.HouseholdID, p.UserID}, toAnySlice(runIDs)...)
	cplaceholders := strings.TrimSuffix(strings.Repeat("?,", len(runIDs)), ",")
	crows, err := s.DB.QueryContext(ctx, `
		SELECT run_id, seq, tool_name, args, result, status
		FROM ai_tool_calls
		WHERE household_id=? AND owner_user_id=? AND run_id IN (`+cplaceholders+`)
		ORDER BY run_id ASC, seq ASC`, cargs...)
	if err != nil {
		return nil, nil, nil, err
	}
	defer func() { _ = crows.Close() }()
	for crows.Next() {
		var call AiToolCall
		var argsRaw, resultRaw string
		if err := crows.Scan(&call.RunID, &call.Seq, &call.ToolName,
			&argsRaw, &resultRaw, &call.Status); err != nil {
			return nil, nil, nil, err
		}
		call.Args = json.RawMessage(argsRaw)
		if strings.TrimSpace(resultRaw) != "" {
			call.Result = json.RawMessage(resultRaw)
		}
		calls[call.RunID] = append(calls[call.RunID], call)
	}
	return msgs, runs, calls, crows.Err()
}

// toAnySlice adapts a []string to the []any an IN-clause's args need
// (the query builders' shared shape).
func toAnySlice(ids []string) []any {
	out := make([]any, 0, len(ids))
	for _, id := range ids {
		out = append(out, id)
	}
	return out
}

// CompactionSourceDigest is the canonical digest of one source range
// (ADR 0032 D5): the sha256 hex over the range's live transcript + the
// tool calls of its runs. The runtime computes it at CreateCheckpoint
// time AND at revalidation time — ONE function both sides, so a
// mid-life redaction or edit changes the digest and the checkpoint
// fails closed instead of summarising a history that moved. Canonical
// lines, in order:
//
//	m\x00<messageID>\x00<seq>\x00<role>\x00<contentHash>\n  — per live
//	  (redacted=0, user/assistant) message with start <= seq < end,
//	  seq ASC;
//	t\x00<runID>\x00<callSeq>\x00<toolName>\x00<status>\x00<resultHash>\n
//	  — per tool call of the runs whose user message is in the range
//	  (run_id, call seq ASC).
func (s *HarnessStore) CompactionSourceDigest(ctx context.Context, p training.Principal, conversationID string, start, end int) (string, error) {
	h := sha256.New()
	if start >= end {
		return hex.EncodeToString(h.Sum(nil)), nil
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, seq, role, content
		FROM ai_messages
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?
		  AND redacted=0 AND role IN ('user','assistant') AND seq >= ? AND seq < ?
		ORDER BY seq ASC`, conversationID, p.HouseholdID, p.UserID, start, end)
	if err != nil {
		return "", err
	}
	userMsgs := make([]string, 0, end-start)
	for rows.Next() {
		var id, role, content string
		var seq int
		if err := rows.Scan(&id, &seq, &role, &content); err != nil {
			_ = rows.Close()
			return "", err
		}
		if role == "user" {
			userMsgs = append(userMsgs, id)
		}
		_, _ = fmt.Fprintf(h, "m\x00%s\x00%d\x00%s\x00%s\n",
			id, seq, role, contentHash(content))
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return "", err
	}
	_ = rows.Close()
	if len(userMsgs) > 0 {
		uargs := append([]any{p.HouseholdID, p.UserID, conversationID}, toAnySlice(userMsgs)...)
		uph := strings.TrimSuffix(strings.Repeat("?,", len(userMsgs)), ",")
		crows, err := s.DB.QueryContext(ctx, `
			SELECT tc.run_id, tc.seq, tc.tool_name, tc.status, tc.result
			FROM ai_tool_calls tc
			JOIN ai_runs r ON r.id = tc.run_id
			WHERE r.household_id=? AND r.owner_user_id=? AND r.conversation_id=?
			  AND r.user_message_id IN (`+uph+`)
			ORDER BY tc.run_id ASC, tc.seq ASC`, uargs...)
		if err != nil {
			return "", err
		}
		defer func() { _ = crows.Close() }()
		for crows.Next() {
			var runID, toolName, status, result string
			var callSeq int
			if err := crows.Scan(&runID, &callSeq, &toolName, &status, &result); err != nil {
				return "", err
			}
			_, _ = fmt.Fprintf(h, "t\x00%s\x00%d\x00%s\x00%s\x00%s\n",
				runID, callSeq, toolName, status, contentHash(result))
		}
		if err := crows.Err(); err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (s *HarnessStore) listMessages(ctx context.Context, ex executor, p training.Principal, conversationID string, beforeSeq, limit int) ([]AiMessage, error) {
	if _, err := s.getConversation(ctx, ex, p, conversationID); err != nil {
		return nil, err
	}
	query := `
		SELECT id, conversation_id, seq, role, content, source_refs, grounding, redacted, invalidated_at, created_at
		FROM ai_messages
		WHERE conversation_id=? AND household_id=? AND owner_user_id=? AND redacted=0 AND role IN ('user','assistant')`
	args := []any{conversationID, p.HouseholdID, p.UserID}
	if beforeSeq > 0 {
		query += ` AND seq < ?`
		args = append(args, beforeSeq)
	}
	query += ` ORDER BY seq DESC`
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := ex.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiMessage
	for rows.Next() {
		var msg AiMessage
		var refsRaw, groundingRaw string
		var created string
		var invalidated sql.NullString
		if err := rows.Scan(&msg.ID, &msg.ConversationID, &msg.Seq, &msg.Role,
			&msg.Content, &refsRaw, &groundingRaw, &msg.Redacted, &invalidated, &created); err != nil {
			return nil, err
		}
		msg.CreatedAt = parseTime(created)
		if invalidated.Valid && strings.TrimSpace(invalidated.String) != "" {
			t := parseTime(invalidated.String)
			msg.InvalidatedAt = &t
		}
		_ = json.Unmarshal([]byte(refsRaw), &msg.SourceRefs)
		if msg.SourceRefs == nil {
			msg.SourceRefs = []Citation{}
		}
		msg.Grounding = decodeMessageGrounding(groundingRaw)
		out = append(out, msg)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Newest first from the query; the caller wants chronological order.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

// RedactMessage marks one message redacted (the ADR 0028 deletion
// marker): the row survives, the live transcript loses it, audit
// metadata stays. Hidden ≡ missing for every read path afterwards.
// The M5 transcript index leaves its row in the SAME tx (the live-only
// invariant): the prefilter already excludes redacted lines — the
// delete keeps the invariant structural, not incidental.
func (s *HarnessStore) RedactMessage(ctx context.Context, p training.Principal, id string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_messages SET redacted=1, invalidated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND redacted=0`,
		fmtTime(now), id, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrMessageNotFound
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM ai_message_fts WHERE message_id=?`, id); err != nil {
		return err
	}
	// ADR 0032 D5: the redacted message is a dead provenance source —
	// propagate to the compaction checkpoints citing it (precise entry
	// redaction when every affected entry's refs are all gone and no
	// descendant depends on them; the conservative whole-checkpoint +
	// descendant invalidation otherwise). The marker above is already
	// stamped, so the resolver reads the redaction honestly.
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMessage, id, now); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------- runs ----------

// LookupRunStart is the read-only idempotency probe the runtime runs
// BEFORE the busy gate: a replayed key must never be refused as busy.
// Returns the original run and true when the key replays; a different
// fingerprint is ErrIdempotencyReuse.
func (s *HarnessStore) LookupRunStart(ctx context.Context, p training.Principal, in StartRunInput) (AiRun, bool, error) {
	fingerprint, resultID, found, err := s.idemLookup(ctx, s.DB, p.UserID, harnessRunStartOperation, in.IdempotencyKey)
	if err != nil || !found {
		return AiRun{}, false, err
	}
	if fingerprint != fingerprintRunStart(in) {
		return AiRun{}, false, ErrIdempotencyReuse
	}
	run, err := s.GetRun(ctx, p, resultID)
	if err != nil {
		return AiRun{}, false, err
	}
	return run, true, nil
}

// StartRun atomically persists one run start: the idempotency record,
// the user message, the queued run row and the payload-free audit row
// (ai.run.start) in one transaction. A replayed key with the same
// fingerprint returns the original run (replayed=true); a different
// payload is ErrIdempotencyReuse. A NEW start on an archived
// conversation is refused (ErrConversationArchived — a replayed key
// still replays), and the first run of an untitled conversation stamps
// the deterministic auto-title from the user content (ADR 0032 D1).
func (s *HarnessStore) StartRun(ctx context.Context, p training.Principal, in StartRunInput, now time.Time) (AiRun, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return AiRun{}, false, ErrIdempotencyKeyReq
	}
	content := strings.TrimSpace(in.Content)
	if content == "" || len([]rune(content)) > maxQuestionRunes {
		return AiRun{}, false, fmt.Errorf("%w: run content must be 1..%d characters", ErrValidation, maxQuestionRunes)
	}
	in.Content = content
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	conv, err := s.getConversation(ctx, tx, p, in.ConversationID)
	if err != nil {
		return AiRun{}, false, err
	}

	fp := fingerprintRunStart(in)
	prevFP, prevID, found, err := s.idemLookup(ctx, tx, p.UserID, harnessRunStartOperation, in.IdempotencyKey)
	if err != nil {
		return AiRun{}, false, err
	}
	if found {
		if prevFP != fp {
			return AiRun{}, false, ErrIdempotencyReuse
		}
		run, err := s.getRunTx(ctx, tx, p, prevID)
		if err != nil {
			return AiRun{}, false, err
		}
		if err := tx.Commit(); err != nil {
			return AiRun{}, false, err
		}
		return run, true, nil
	}

	// The archived gate (ADR 0032 D1): a replayed key above still
	// replays (a retry is not a new run), but a NEW start on an archived
	// conversation is refused until an explicit restore. The check rides
	// the start's own transaction — with the archive write — so archive
	// and start linearize: either the run is accepted first and continues,
	// or the archive lands first and the start is refused.
	if conv.ArchivedAt != nil {
		return AiRun{}, false, ErrConversationArchived
	}

	// The deterministic auto-title (ADR 0032 D1): the FIRST run of a
	// conversation with no title stamps the title from the first user
	// content's first line (bounded, server-side, never a model). An
	// explicit rename overrides it and stays — the guard re-checks the
	// empty title at write time inside this transaction.
	if strings.TrimSpace(conv.Title) == "" {
		if title := autoTitleFromContent(in.Content); title != "" {
			if _, err := tx.ExecContext(ctx, `
				UPDATE ai_conversations SET title=?
				WHERE id=? AND household_id=? AND owner_user_id=?
				  AND (title IS NULL OR title='')`,
				title, conv.ID, p.HouseholdID, p.UserID); err != nil {
				return AiRun{}, false, err
			}
		}
	}

	messageID := newID()
	runID := newID()
	seq, err := nextConversationSeq(ctx, tx, conv.ID)
	if err != nil {
		return AiRun{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq,
			role, content, source_refs, created_at)
		VALUES (?,?,?,?,?, 'user', ?, '[]', ?)`,
		messageID, p.HouseholdID, p.UserID, conv.ID, seq, content, fmtTime(now)); err != nil {
		return AiRun{}, false, err
	}
	// The M5 transcript index (the run's user message is transcript
	// vocabulary; same tx, explicit write — the house pattern).
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_message_fts (message_id, content) VALUES (?,?)`,
		messageID, content); err != nil {
		return AiRun{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_runs (id, household_id, owner_user_id, conversation_id, user_message_id,
			status, provider_class, model_id, idem_key, idem_fingerprint, last_seq,
			created_at, updated_at)
		VALUES (?,?,?,?,?, 'queued', ?,?,?,?, 0, ?, ?)`,
		runID, p.HouseholdID, p.UserID, conv.ID, messageID,
		strings.TrimSpace(in.ProviderClass), strings.TrimSpace(in.ModelID),
		in.IdempotencyKey, fp, fmtTime(now), fmtTime(now)); err != nil {
		return AiRun{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_conversations SET updated_at=? WHERE id=? AND household_id=? AND owner_user_id=?`,
		fmtTime(now), conv.ID, p.HouseholdID, p.UserID); err != nil {
		return AiRun{}, false, err
	}
	if err := commitAuditTx(ctx, tx, harnessRunStartOperation, p.UserID, p.HouseholdID); err != nil {
		return AiRun{}, false, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessRunStartOperation, in.IdempotencyKey, fp, runID, now); err != nil {
		return AiRun{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, false, err
	}
	run, err := s.GetRun(ctx, p, runID)
	return run, false, err
}

func (s *HarnessStore) idemLookup(ctx context.Context, ex interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID, operation, key string) (fingerprint, resultID string, found bool, err error) {
	err = ex.QueryRowContext(ctx, `
		SELECT fingerprint, result_id FROM ai_idempotency
		WHERE principal_user_id=? AND operation=? AND idem_key=?`,
		userID, operation, key).Scan(&fingerprint, &resultID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return fingerprint, resultID, true, nil
}

func (s *HarnessStore) idemInsert(ctx context.Context, ex interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, userID, operation, key, fp, resultID string, now time.Time) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO ai_idempotency (principal_user_id, operation, idem_key, fingerprint, result_id, created_at)
		VALUES (?,?,?,?,?,?)`,
		userID, operation, key, fp, resultID, fmtTime(now))
	return err
}

// GetRun reads one run, owner-scoped (hidden ≡ missing).
func (s *HarnessStore) GetRun(ctx context.Context, p training.Principal, id string) (AiRun, error) {
	return s.getRunTx(ctx, s.DB, p, id)
}

func (s *HarnessStore) getRunTx(ctx context.Context, ex executor, p training.Principal, id string) (AiRun, error) {
	var run AiRun
	var started, finished, cancelAt sql.NullString
	var created, updated string
	var hardStopJSON, warningsJSON string
	err := ex.QueryRowContext(ctx, `
		SELECT id, conversation_id, user_message_id, status, provider_class, model_id,
			idem_key, started_at, finished_at, cancel_requested_at,
			failure_class, failure_detail, last_seq,
			hard_stop_json, warnings_json, warnings_acknowledged_at,
			created_at, updated_at
		FROM ai_runs
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).Scan(
		&run.ID, &run.ConversationID, &run.UserMessageID, &run.Status,
		&run.ProviderClass, &run.ModelID, &run.IdempotencyKey,
		&started, &finished, &cancelAt,
		&run.FailureClass, &run.FailureDetail, &run.LastSeq,
		&hardStopJSON, &warningsJSON, &run.WarningsAcknowledgedAt,
		&created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return AiRun{}, ErrRunNotFound
	}
	if err != nil {
		return AiRun{}, err
	}
	run.CreatedAt = parseTime(created)
	run.UpdatedAt = parseTime(updated)
	if started.Valid && strings.TrimSpace(started.String) != "" {
		t := parseTime(started.String)
		run.StartedAt = &t
	}
	if finished.Valid && strings.TrimSpace(finished.String) != "" {
		t := parseTime(finished.String)
		run.FinishedAt = &t
	}
	// The pre-screen findings: drifted JSON degrades to no findings
	// (the columns are written by SetRunPrescreen — always valid).
	if strings.TrimSpace(hardStopJSON) != "" {
		_ = json.Unmarshal([]byte(hardStopJSON), &run.HardStops)
	}
	if strings.TrimSpace(warningsJSON) != "" {
		_ = json.Unmarshal([]byte(warningsJSON), &run.Warnings)
	}
	return run, nil
}

// ListRuns lists the principal's runs, newest first, bounded; an empty
// conversationID lists every run the principal owns.
func (s *HarnessStore) ListRuns(ctx context.Context, p training.Principal, conversationID string, limit int) ([]AiRun, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	query := `
		SELECT id FROM ai_runs
		WHERE household_id=? AND owner_user_id=?`
	args := []any{p.HouseholdID, p.UserID}
	if strings.TrimSpace(conversationID) != "" {
		query += ` AND conversation_id=?`
		args = append(args, conversationID)
	}
	query += ` ORDER BY created_at DESC, id ASC LIMIT ?`
	args = append(args, limit)
	rows, err := s.DB.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]AiRun, 0, len(ids))
	for _, id := range ids {
		run, err := s.GetRun(ctx, p, id)
		if err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, nil
}

// MarkRunRunning transitions a queued run to running (started_at
// stamped). A run already terminal (cancelled before admission) is
// returned as-is — the caller decides; never an error.
func (s *HarnessStore) MarkRunRunning(ctx context.Context, p training.Principal, runID string, now time.Time) (AiRun, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET status='running', started_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status='queued'`,
		fmtTime(now), fmtTime(now), runID, p.HouseholdID, p.UserID)
	if err != nil {
		return AiRun{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		run, err := s.getRunTx(ctx, tx, p, runID)
		if err != nil {
			return AiRun{}, err
		}
		if err := tx.Commit(); err != nil {
			return AiRun{}, err
		}
		return run, nil
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, err
	}
	return s.GetRun(ctx, p, runID)
}

// CompleteRun transitions a running run to completed and writes the
// payload-free audit row (ai.run.finish) in the same transaction. A
// non-running run is returned as-is (idempotent terminal state).
func (s *HarnessStore) CompleteRun(ctx context.Context, p training.Principal, runID, modelID string, now time.Time) (AiRun, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET status='completed',
			model_id=COALESCE(NULLIF(?,''), model_id),
			finished_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status='running'`,
		modelID, fmtTime(now), fmtTime(now), runID, p.HouseholdID, p.UserID)
	if err != nil {
		return AiRun{}, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		if err := commitAuditTx(ctx, tx, "ai.run.finish", p.UserID, p.HouseholdID); err != nil {
			return AiRun{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, err
	}
	return s.GetRun(ctx, p, runID)
}

// FinalizeRun is the run's atomic terminal commit (ADR 0032 D2/D6): the
// assistant message (with its citations, grounding and the M5 FTS
// index), the conversation's updated_at stamp, the completed run row,
// the payload-free audit row (ai.run.finish) and the terminal run event
// all persist in ONE transaction — terminal status and terminal event
// can never be observed out of sync, and a crash cannot expose a
// committed answer without its terminal outcome. The run's status
// transition is conditional: a run already terminal (a cancel that
// raced the commit) stands as it is, while the message and the keyed
// event still record the honest outcome. Returns the committed
// message, the settled run and the terminal event — the runtime fans
// the event out to live subscribers after the commit.
func (s *HarnessStore) FinalizeRun(ctx context.Context, p training.Principal, run AiRun, final string, citations []Citation, grounding *AiMessageGrounding, modelID string, event RunEventInput, now time.Time) (AiMessage, AiRun, AiRunEvent, error) {
	content := strings.TrimSpace(final)
	if content == "" || len([]rune(content)) > messageContentLimit {
		return AiMessage{}, AiRun{}, AiRunEvent{}, fmt.Errorf("%w: message content must be 1..%d characters", ErrValidation, messageContentLimit)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// The transcript line (the CreateMessage shape: seq assignment, the
	// assistant message and its FTS index in the same transaction).
	seq, err := nextConversationSeq(ctx, tx, run.ConversationID)
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	refsJSON, err := json.Marshal(orEmpty(citations))
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	groundingJSON := ""
	if grounding != nil {
		b, merr := json.Marshal(grounding)
		if merr != nil {
			return AiMessage{}, AiRun{}, AiRunEvent{}, merr
		}
		groundingJSON = string(b)
	}
	messageID := newID()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq,
			role, content, source_refs, grounding, created_at)
		VALUES (?,?,?,?,?, 'assistant', ?,?,?,?)`,
		messageID, p.HouseholdID, p.UserID, run.ConversationID, seq,
		content, string(refsJSON), groundingJSON, fmtTime(now)); err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_message_fts (message_id, content) VALUES (?,?)`,
		messageID, content); err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_conversations SET updated_at=? WHERE id=? AND household_id=? AND owner_user_id=?`,
		fmtTime(now), run.ConversationID, p.HouseholdID, p.UserID); err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}

	// The completed run row (conditional — an already-terminal run's
	// state stands; the model stamp never overwrites a recorded one).
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET status='completed',
			model_id=COALESCE(NULLIF(?,''), model_id),
			finished_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status='running'`,
		modelID, fmtTime(now), fmtTime(now), run.ID, p.HouseholdID, p.UserID)
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		if err := commitAuditTx(ctx, tx, "ai.run.finish", p.UserID, p.HouseholdID); err != nil {
			return AiMessage{}, AiRun{}, AiRunEvent{}, err
		}
	}

	// The terminal event — same transaction, keyed dedup-safe.
	ev, err := s.appendRunEventTx(ctx, tx, p, run.ID, event)
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}

	// The settled run (the response shape) inside the transaction.
	done, err := s.getRunTx(ctx, tx, p, run.ID)
	if err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMessage{}, AiRun{}, AiRunEvent{}, err
	}
	msg := AiMessage{
		ID: messageID, ConversationID: run.ConversationID, Seq: seq,
		Role: "assistant", Content: content, SourceRefs: orEmpty(citations),
		Grounding: grounding, CreatedAt: now.UTC(),
	}
	if msg.SourceRefs == nil {
		msg.SourceRefs = []Citation{}
	}
	return msg, done, ev, nil
}

// FailRun transitions a queued/running run to failed with a failure
// class (the payload-free audit vocabulary — reasonClass labels and the
// harness's own queue_timeout/round_cap/retracted) and the ai.run.finish
// audit row in the same transaction.
func (s *HarnessStore) FailRun(ctx context.Context, p training.Principal, runID, class, detail string, now time.Time) (AiRun, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET status='failed', failure_class=?, failure_detail=?,
			finished_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status IN ('queued','running')`,
		class, detail, fmtTime(now), fmtTime(now), runID, p.HouseholdID, p.UserID)
	if err != nil {
		return AiRun{}, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		if err := commitAuditTx(ctx, tx, "ai.run.finish", p.UserID, p.HouseholdID); err != nil {
			return AiRun{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, err
	}
	return s.GetRun(ctx, p, runID)
}

// CancelRun cancels a queued or running run (cancel_requested_at
// stamped) with the payload-free audit row (ai.run.cancel). A terminal
// run is returned as-is: cancellation is an idempotent terminal state
// (API_CONTRACT §3.7).
func (s *HarnessStore) CancelRun(ctx context.Context, p training.Principal, runID string, now time.Time) (AiRun, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, err
	}
	defer func() { _ = tx.Rollback() }()
	run, err := s.getRunTx(ctx, tx, p, runID)
	if err != nil {
		return AiRun{}, err
	}
	if !IsTerminalRunStatus(run.Status) {
		res, err := tx.ExecContext(ctx, `
			UPDATE ai_runs SET status='cancelled',
				cancel_requested_at=COALESCE(cancel_requested_at, ?),
				finished_at=?, updated_at=?
			WHERE id=? AND household_id=? AND owner_user_id=? AND status IN ('queued','running')`,
			fmtTime(now), fmtTime(now), fmtTime(now), runID, p.HouseholdID, p.UserID)
		if err != nil {
			return AiRun{}, err
		}
		n, _ := res.RowsAffected()
		if n > 0 {
			if err := commitAuditTx(ctx, tx, "ai.run.cancel", p.UserID, p.HouseholdID); err != nil {
				return AiRun{}, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, err
	}
	return s.GetRun(ctx, p, runID)
}

// ---------- run events ----------

// AppendRunEvent appends one durable run event with its per-run
// monotonic seq (the ai_runs.last_seq counter moves with it). Dedup-
// safe: an event carrying an EventKey appends at most once per run —
// a replayed key returns the existing event instead of duplicating it.
func (s *HarnessStore) AppendRunEvent(ctx context.Context, p training.Principal, runID string, in RunEventInput) (AiRunEvent, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRunEvent{}, err
	}
	defer func() { _ = tx.Rollback() }()
	ev, err := s.appendRunEventTx(ctx, tx, p, runID, in)
	if err != nil {
		return AiRunEvent{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiRunEvent{}, err
	}
	return ev, nil
}

// appendRunEventTx is the transaction body shared by every append path
// (AppendRunEvent, the atomic final commit and the orphan recovery):
// keyed dedup, per-run seq assignment and the run's last_seq counter —
// one append, exactly once per event key.
func (s *HarnessStore) appendRunEventTx(ctx context.Context, ex executor, p training.Principal, runID string, in RunEventInput) (AiRunEvent, error) {
	payload := in.Payload
	if len(payload) == 0 {
		payload = json.RawMessage(`{}`)
	}
	now := s.clock()
	if strings.TrimSpace(in.EventKey) != "" {
		existing, err := s.getRunEventTx(ctx, ex, p, runID, in.EventKey)
		if err == nil {
			return existing, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return AiRunEvent{}, err
		}
	}
	var maxSeq int
	err := ex.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(seq), 0) FROM ai_run_events WHERE run_id=?`, runID).Scan(&maxSeq)
	if err != nil {
		return AiRunEvent{}, err
	}
	seq := maxSeq + 1
	var key any
	if strings.TrimSpace(in.EventKey) != "" {
		key = in.EventKey
	}
	if _, err := ex.ExecContext(ctx, `
		INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq,
			event_type, event_key, payload, payload_ref, created_at)
		VALUES (?,?,?,?,?,?,?,?,?)`,
		runID, p.HouseholdID, p.UserID, seq, in.EventType, key,
		string(payload), in.PayloadRef, fmtTime(now)); err != nil {
		return AiRunEvent{}, err
	}
	if _, err := ex.ExecContext(ctx, `
		UPDATE ai_runs SET last_seq=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		seq, fmtTime(now), runID, p.HouseholdID, p.UserID); err != nil {
		return AiRunEvent{}, err
	}
	return AiRunEvent{
		RunID: runID, Seq: seq, EventType: in.EventType,
		EventKey: strings.TrimSpace(in.EventKey), Payload: payload,
		PayloadRef: in.PayloadRef, CreatedAt: now.UTC(),
	}, nil
}

func (s *HarnessStore) getRunEventTx(ctx context.Context, ex executor, p training.Principal, runID, key string) (AiRunEvent, error) {
	var ev AiRunEvent
	var keyVal sql.NullString
	var created string
	var payload string
	err := ex.QueryRowContext(ctx, `
		SELECT run_id, seq, event_type, event_key, payload, payload_ref, created_at
		FROM ai_run_events
		WHERE run_id=? AND household_id=? AND owner_user_id=? AND event_key=?`,
		runID, p.HouseholdID, p.UserID, key).Scan(
		&ev.RunID, &ev.Seq, &ev.EventType, &keyVal, &payload, &ev.PayloadRef, &created)
	if err != nil {
		return AiRunEvent{}, err
	}
	ev.EventKey = keyVal.String
	ev.Payload = json.RawMessage(payload)
	ev.CreatedAt = parseTime(created)
	return ev, nil
}

// ListRunEvents replays a run's events in seq order, strictly after
// afterSeq (the Last-Event-ID resume semantics: the client's last seen
// seq is exclusive, so replay neither duplicates nor loses). limit <= 0
// means "all".
func (s *HarnessStore) ListRunEvents(ctx context.Context, p training.Principal, runID string, afterSeq, limit int) ([]AiRunEvent, error) {
	query := `
		SELECT run_id, seq, event_type, event_key, payload, payload_ref, created_at
		FROM ai_run_events
		WHERE run_id=? AND household_id=? AND owner_user_id=? AND seq > ?
		ORDER BY seq ASC`
	args := []any{runID, p.HouseholdID, p.UserID, afterSeq}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := s.DB.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiRunEvent
	for rows.Next() {
		var ev AiRunEvent
		var keyVal sql.NullString
		var created string
		var payload string
		if err := rows.Scan(&ev.RunID, &ev.Seq, &ev.EventType, &keyVal, &payload, &ev.PayloadRef, &created); err != nil {
			return nil, err
		}
		ev.EventKey = keyVal.String
		ev.Payload = json.RawMessage(payload)
		ev.CreatedAt = parseTime(created)
		out = append(out, ev)
	}
	return out, rows.Err()
}

// ---------- tool calls ----------

// StartToolCall records one tool execution as started (per-run seq
// assignment inside the transaction).
func (s *HarnessStore) StartToolCall(ctx context.Context, p training.Principal, runID, toolName, domain string, args json.RawMessage, now time.Time) (AiToolCall, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiToolCall{}, err
	}
	defer func() { _ = tx.Rollback() }()
	var maxSeq int
	err = tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(seq), 0) FROM ai_tool_calls WHERE run_id=?`, runID).Scan(&maxSeq)
	if err != nil {
		return AiToolCall{}, err
	}
	seq := maxSeq + 1
	if len(args) == 0 {
		args = json.RawMessage(`{}`)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_tool_calls (run_id, household_id, owner_user_id, seq,
			tool_name, domain, args, result, status, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,'','started',?,?)`,
		runID, p.HouseholdID, p.UserID, seq, toolName, domain, string(args),
		fmtTime(now), fmtTime(now)); err != nil {
		return AiToolCall{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiToolCall{}, err
	}
	return AiToolCall{
		RunID: runID, Seq: seq, ToolName: toolName, Domain: domain,
		Args: args, Status: "started", CreatedAt: now.UTC(), UpdatedAt: now.UTC(),
	}, nil
}

// FinishToolCall settles one started tool call (ok/failed/cancelled)
// with its result document (the {data, completeness} envelope or the
// error shape) — never a second start.
func (s *HarnessStore) FinishToolCall(ctx context.Context, p training.Principal, runID string, seq int, status string, result json.RawMessage, now time.Time) error {
	// "blocked" is the M4 write gate's verdict (ADR 0029 D3): the call
	// completed — it was gated, not failed (the result carries the
	// reason).
	if status != "ok" && status != "failed" && status != "cancelled" && status != "blocked" {
		return fmt.Errorf("%w: tool call status must be ok/failed/cancelled/blocked", ErrValidation)
	}
	res, err := s.DB.ExecContext(ctx, `
		UPDATE ai_tool_calls SET status=?, result=?, updated_at=?
		WHERE run_id=? AND household_id=? AND owner_user_id=? AND seq=? AND status='started'`,
		status, string(result), fmtTime(now), runID, p.HouseholdID, p.UserID, seq)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrRunNotFound
	}
	return nil
}

// ListToolCalls returns a run's tool calls in seq order, owner-scoped.
func (s *HarnessStore) ListToolCalls(ctx context.Context, p training.Principal, runID string) ([]AiToolCall, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT run_id, seq, tool_name, domain, args, result, status, result_ref, created_at, updated_at
		FROM ai_tool_calls
		WHERE run_id=? AND household_id=? AND owner_user_id=?
		ORDER BY seq ASC`, runID, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiToolCall
	for rows.Next() {
		var call AiToolCall
		var argsRaw, resultRaw, created, updated string
		if err := rows.Scan(&call.RunID, &call.Seq, &call.ToolName, &call.Domain,
			&argsRaw, &resultRaw, &call.Status, &call.ResultRef, &created, &updated); err != nil {
			return nil, err
		}
		call.Args = json.RawMessage(argsRaw)
		if strings.TrimSpace(resultRaw) != "" {
			call.Result = json.RawMessage(resultRaw)
		}
		call.CreatedAt = parseTime(created)
		call.UpdatedAt = parseTime(updated)
		out = append(out, call)
	}
	return out, rows.Err()
}

// ---------- proposals (ADR 0027 M1c; ADR 0026 S5b seam) ----------

// CreateProposal persists a run's proposal with its FIRST proposed
// change: the proposal is durable from the first write call on — it
// survives the run, and a retraction marks it stale instead of silently
// discarding it (DESIGN §5.1). Multiple write calls in one run append
// to the same proposal (ONE proposal with N changes — the coach
// pattern), never a second card.
func (s *HarnessStore) CreateProposal(ctx context.Context, p training.Principal, run AiRun, change ProposedTool, now time.Time) (AiProposal, error) {
	changes, err := json.Marshal([]ProposedTool{change})
	if err != nil {
		return AiProposal{}, err
	}
	id := newID()
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO ai_proposals (id, run_id, conversation_id, household_id, owner_user_id,
			status, changes, outcomes, created_at)
		VALUES (?,?,?,?,?, 'pending', ?, '{}', ?)`,
		id, run.ID, run.ConversationID, p.HouseholdID, p.UserID,
		string(changes), fmtTime(now)); err != nil {
		return AiProposal{}, err
	}
	return AiProposal{
		ID: id, RunID: run.ID, ConversationID: run.ConversationID,
		Status: ProposalStatusPending, Changes: []ProposedTool{change},
		Outcomes: map[string]AiProposalOutcome{}, CreatedAt: now.UTC(),
	}, nil
}

// AppendProposalChange adds one more proposed change to a run's
// proposal. A proposal that was already resolved becomes pending again:
// a new undecided change arrived and the card is decidable once more.
// A stale proposal stays stale (retraction is terminal for the run
// that retracted it).
func (s *HarnessStore) AppendProposalChange(ctx context.Context, p training.Principal, id string, change ProposedTool, now time.Time) error {
	prop, err := s.GetProposal(ctx, p, id)
	if err != nil {
		return err
	}
	changes := append(orEmpty(prop.Changes), change)
	changesJSON, err := json.Marshal(changes)
	if err != nil {
		return err
	}
	status := prop.Status
	var decided any
	if status == ProposalStatusResolved {
		status = ProposalStatusPending
	} else if prop.DecidedAt != nil {
		decided = fmtTime(*prop.DecidedAt)
	}
	if _, err := s.DB.ExecContext(ctx, `
		UPDATE ai_proposals SET changes=?, status=?, decided_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		string(changesJSON), status, decided, id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	return nil
}

// GetProposal reads one proposal, owner-scoped: another principal's
// (or a deleted run's) proposal is hidden ≡ missing.
func (s *HarnessStore) GetProposal(ctx context.Context, p training.Principal, id string) (AiProposal, error) {
	return s.getProposal(ctx, s.DB, p, id)
}

func (s *HarnessStore) getProposal(ctx context.Context, ex executor, p training.Principal, id string) (AiProposal, error) {
	var prop AiProposal
	var changesJSON, outcomesJSON, created string
	var decided sql.NullString
	err := ex.QueryRowContext(ctx, `
		SELECT run_id, conversation_id, status, changes, outcomes, created_at, decided_at
		FROM ai_proposals
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).Scan(
		&prop.RunID, &prop.ConversationID, &prop.Status,
		&changesJSON, &outcomesJSON, &created, &decided)
	if errors.Is(err, sql.ErrNoRows) {
		return AiProposal{}, ErrProposalNotFound
	}
	if err != nil {
		return AiProposal{}, err
	}
	prop.ID = id
	s.scanProposalPayloads(&prop, changesJSON, outcomesJSON)
	prop.CreatedAt = parseTime(created)
	if decided.Valid {
		t := parseTime(decided.String)
		prop.DecidedAt = &t
	}
	return prop, nil
}

// scanProposalPayloads decodes the changes/outcomes JSON columns; an
// unreadable column degrades to empty, never to a failed read (the row
// is the record; the payloads are its content).
func (s *HarnessStore) scanProposalPayloads(prop *AiProposal, changesJSON, outcomesJSON string) {
	prop.Changes = []ProposedTool{}
	if json.Unmarshal([]byte(changesJSON), &prop.Changes) != nil || prop.Changes == nil {
		prop.Changes = []ProposedTool{}
	}
	prop.Outcomes = map[string]AiProposalOutcome{}
	if json.Unmarshal([]byte(outcomesJSON), &prop.Outcomes) != nil || prop.Outcomes == nil {
		prop.Outcomes = map[string]AiProposalOutcome{}
	}
}

// ListProposals lists a conversation's proposals, newest first, bounded
// (the conversation check first: another principal's conversation is
// hidden ≡ missing — the ListMessages rule).
func (s *HarnessStore) ListProposals(ctx context.Context, p training.Principal, conversationID string, limit int) ([]AiProposal, error) {
	if _, err := s.getConversation(ctx, s.DB, p, conversationID); err != nil {
		return nil, err
	}
	return s.listProposals(ctx, s.DB, p, conversationID, limit)
}

func (s *HarnessStore) listProposals(ctx context.Context, ex executor, p training.Principal, conversationID string, limit int) ([]AiProposal, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT id FROM ai_proposals
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?
		ORDER BY created_at DESC, id DESC LIMIT ?`,
		conversationID, p.HouseholdID, p.UserID, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]AiProposal, 0, len(ids))
	for _, id := range ids {
		prop, err := s.getProposal(ctx, ex, p, id)
		if err != nil {
			return nil, err
		}
		out = append(out, prop)
	}
	return out, nil
}

// ConversationSnapshot is ONE consistent read of a conversation's
// reload/bootstrap state (ADR 0032 D6): every field comes from a single
// SQLite read transaction, so the client never races itself between the
// transcript, the run and the resume cursor. The run is the latest
// ACTIVE one, else the latest run (nullable — a conversation without
// runs has none); last_event_id is that run's latest durable SSE event
// id ("<runID>:<seq>", empty while the run has no events) — the SSE
// ?after= cursor the reload needs, with no second request required.
func (s *HarnessStore) ConversationSnapshot(ctx context.Context, p training.Principal, conversationID string) (AiConversationSnapshot, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiConversationSnapshot{}, err
	}
	defer func() { _ = tx.Rollback() }()
	snap := AiConversationSnapshot{}
	conv, err := s.getConversation(ctx, tx, p, conversationID)
	if err != nil {
		return AiConversationSnapshot{}, err
	}
	snap.Conversation = conv
	msgs, err := s.listMessages(ctx, tx, p, conversationID, 0, 0)
	if err != nil {
		return AiConversationSnapshot{}, err
	}
	if msgs == nil {
		msgs = []AiMessage{}
	}
	snap.Messages = msgs
	props, err := s.listProposals(ctx, tx, p, conversationID, 0)
	if err != nil {
		return AiConversationSnapshot{}, err
	}
	if props == nil {
		props = []AiProposal{}
	}
	snap.Proposals = props
	// The transcript high-water mark: the newest live seq the client's
	// view reaches (redacted lines and system rows are not transcript).
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(seq), 0) FROM ai_messages
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?
		  AND redacted=0 AND role IN ('user','assistant')`,
		conversationID, p.HouseholdID, p.UserID).Scan(&snap.TranscriptHighWater); err != nil {
		return AiConversationSnapshot{}, err
	}
	// The run to resume: the latest ACTIVE one, else the latest run.
	var runID string
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM ai_runs
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?
		ORDER BY CASE WHEN status IN ('queued','running') THEN 0 ELSE 1 END,
			created_at DESC, id DESC
		LIMIT 1`,
		conversationID, p.HouseholdID, p.UserID).Scan(&runID)
	switch {
	case err == nil:
		run, rerr := s.getRunTx(ctx, tx, p, runID)
		if rerr != nil {
			return AiConversationSnapshot{}, rerr
		}
		snap.Run = &run
		var maxSeq int
		if err := tx.QueryRowContext(ctx, `
			SELECT COALESCE(MAX(seq), 0) FROM ai_run_events WHERE run_id=?`,
			runID).Scan(&maxSeq); err != nil {
			return AiConversationSnapshot{}, err
		}
		if maxSeq > 0 {
			snap.LastEventID = fmt.Sprintf("%s:%d", runID, maxSeq)
		}
	case errors.Is(err, sql.ErrNoRows):
		// A conversation without runs: the nullable run and the empty
		// cursor are the honest state.
	default:
		return AiConversationSnapshot{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiConversationSnapshot{}, err
	}
	return snap, nil
}

// MarkProposalStaleByRun fails a run's pending proposals closed (the
// retraction path): pending → stale; resolved/stale rows stand. It
// never silently discards — the UI labels stale proposals and retry
// starts a new run (DESIGN §5.1). Returns how many rows it marked.
func (s *HarnessStore) MarkProposalStaleByRun(ctx context.Context, p training.Principal, runID string, now time.Time) (int, error) {
	res, err := s.DB.ExecContext(ctx, `
		UPDATE ai_proposals SET status='stale'
		WHERE run_id=? AND household_id=? AND owner_user_id=? AND status='pending'`,
		runID, p.HouseholdID, p.UserID)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// LookupProposalResolve is the decision's replay probe (the
// LookupRunStart pattern): the same key with the same fingerprint
// replays the proposal as it stands; a different fingerprint — or the
// key's use on another proposal — is ErrIdempotencyReuse.
func (s *HarnessStore) LookupProposalResolve(ctx context.Context, p training.Principal, proposalID, key, fingerprint string) (AiProposal, bool, error) {
	prevFP, prevID, found, err := s.idemLookup(ctx, s.DB, p.UserID, harnessProposalResolveOperation, key)
	if err != nil || !found {
		return AiProposal{}, false, err
	}
	if prevFP != fingerprint || prevID != proposalID {
		return AiProposal{}, false, ErrIdempotencyReuse
	}
	prop, err := s.GetProposal(ctx, p, proposalID)
	if err != nil {
		return AiProposal{}, false, err
	}
	return prop, true, nil
}

// ResolveProposalCommit settles one decision in a single transaction:
// the outcomes/status/decided_at update, the payload-free audit row
// (ai.proposal.resolve) and the idempotency record. A replayed key
// with a different payload is ErrIdempotencyReuse (the StartRun
// pattern: the in-transaction re-check makes the settle race-free).
func (s *HarnessStore) ResolveProposalCommit(ctx context.Context, p training.Principal, id string, outcomes map[string]AiProposalOutcome, status string, decidedAt *time.Time, key, fingerprint string, now time.Time) (AiProposal, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiProposal{}, err
	}
	defer func() { _ = tx.Rollback() }()

	prevFP, prevID, found, err := s.idemLookup(ctx, tx, p.UserID, harnessProposalResolveOperation, key)
	if err != nil {
		return AiProposal{}, err
	}
	if found {
		if prevFP != fingerprint || prevID != id {
			return AiProposal{}, ErrIdempotencyReuse
		}
		prop, err := s.getProposal(ctx, tx, p, id)
		if err != nil {
			return AiProposal{}, err
		}
		if err := tx.Commit(); err != nil {
			return AiProposal{}, err
		}
		return prop, nil
	}

	if outcomes == nil {
		outcomes = map[string]AiProposalOutcome{}
	}
	outcomesJSON, err := json.Marshal(outcomes)
	if err != nil {
		return AiProposal{}, err
	}
	var decided any
	if decidedAt != nil {
		decided = fmtTime(*decidedAt)
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE ai_proposals SET outcomes=?, status=?, decided_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		string(outcomesJSON), status, decided, id, p.HouseholdID, p.UserID)
	if err != nil {
		return AiProposal{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return AiProposal{}, ErrProposalNotFound
	}
	// Payload-free: the decision's shape and actor, never the payloads.
	if err := commitAuditTx(ctx, tx, harnessProposalResolveOperation, p.UserID, p.HouseholdID); err != nil {
		return AiProposal{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessProposalResolveOperation, key, fingerprint, id, now); err != nil {
		return AiProposal{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiProposal{}, err
	}
	return s.GetProposal(ctx, p, id)
}

// ---------- context snapshots ----------

// CreateContextSnapshot records one run's reference-only context
// snapshot (refs + hashes, never payload copies — ADR 0028).
func (s *HarnessStore) CreateContextSnapshot(ctx context.Context, p training.Principal, runID string, refs []ContextRef, now time.Time) (AiContextSnapshot, error) {
	refsJSON, err := json.Marshal(orEmpty(refs))
	if err != nil {
		return AiContextSnapshot{}, err
	}
	id := newID()
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO ai_context_snapshots (id, run_id, household_id, owner_user_id,
			refs, state, created_at)
		VALUES (?,?,?,?,?,'valid',?)`,
		id, runID, p.HouseholdID, p.UserID, string(refsJSON), fmtTime(now)); err != nil {
		return AiContextSnapshot{}, err
	}
	return AiContextSnapshot{
		ID: id, RunID: runID, Refs: orEmpty(refs), State: "valid", CreatedAt: now.UTC(),
	}, nil
}

// GetSnapshot reads one snapshot, owner-scoped.
func (s *HarnessStore) GetSnapshot(ctx context.Context, p training.Principal, id string) (AiContextSnapshot, error) {
	var snap AiContextSnapshot
	var refsRaw string
	var created string
	var revalidated, retracted sql.NullString
	err := s.DB.QueryRowContext(ctx, `
		SELECT id, run_id, refs, state, revalidated_at, retracted_at, retraction_reason, created_at
		FROM ai_context_snapshots
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).Scan(
		&snap.ID, &snap.RunID, &refsRaw, &snap.State, &revalidated, &retracted, &snap.RetractionReason, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return AiContextSnapshot{}, ErrSnapshotNotFound
	}
	if err != nil {
		return AiContextSnapshot{}, err
	}
	snap.CreatedAt = parseTime(created)
	if revalidated.Valid && strings.TrimSpace(revalidated.String) != "" {
		t := parseTime(revalidated.String)
		snap.RevalidatedAt = &t
	}
	if retracted.Valid && strings.TrimSpace(retracted.String) != "" {
		t := parseTime(retracted.String)
		snap.RetractedAt = &t
	}
	_ = json.Unmarshal([]byte(refsRaw), &snap.Refs)
	if snap.Refs == nil {
		snap.Refs = []ContextRef{}
	}
	return snap, nil
}

// RevalidateSnapshot stamps a successful revalidation.
func (s *HarnessStore) RevalidateSnapshot(ctx context.Context, p training.Principal, id string, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `
		UPDATE ai_context_snapshots SET revalidated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND state='valid'`,
		fmtTime(now), id, p.HouseholdID, p.UserID)
	return err
}

// RetractSnapshot fails a snapshot closed (ADR 0028): the run's context
// changed under it — deleted or superseded refs — and the uncommitted
// output is discarded, never silently revised.
func (s *HarnessStore) RetractSnapshot(ctx context.Context, p training.Principal, id, reason string, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `
		UPDATE ai_context_snapshots SET state='retracted', retracted_at=?, retraction_reason=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND state='valid'`,
		fmtTime(now), reason, id, p.HouseholdID, p.UserID)
	return err
}

// ---------- orphan recovery ----------

// RecoverOrphans marks runs left queued/running at startup interrupted:
// the process that owned them is gone, so say so plainly rather than
// leaving a spinner that never resolves (the coach service's own
// argument, ADR 0026 S4). Each orphan gets its terminal status, exactly
// ONE durable run.interrupted event (the event_key dedup makes the
// append idempotent — a marker an earlier pass already left is never
// duplicated) and the payload-free audit row in one transaction. It is
// startup-only by design: a browser disconnect never reaches it, and
// partial streamed content never gains a completed assistant message.
func (s *HarnessStore) RecoverOrphans(ctx context.Context, now time.Time) (int, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, household_id, owner_user_id FROM ai_runs
		WHERE status IN ('queued','running')
		ORDER BY created_at ASC, id ASC`)
	if err != nil {
		return 0, err
	}
	type orphan struct{ id, household, owner string }
	var orphans []orphan
	for rows.Next() {
		var o orphan
		if err := rows.Scan(&o.id, &o.household, &o.owner); err != nil {
			rows.Close()
			return 0, err
		}
		orphans = append(orphans, o)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	for _, o := range orphans {
		p := training.Principal{UserID: o.owner, HouseholdID: o.household}
		tx, err := s.DB.BeginTx(ctx, nil)
		if err != nil {
			return 0, err
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE ai_runs SET status='interrupted', finished_at=?, updated_at=?
			WHERE id=? AND household_id=? AND owner_user_id=? AND status IN ('queued','running')`,
			fmtTime(now), fmtTime(now), o.id, o.household, o.owner)
		if err != nil {
			_ = tx.Rollback()
			return 0, err
		}
		n, _ := res.RowsAffected()
		if n > 0 {
			payload, _ := json.Marshal(map[string]any{"reason": "restart"})
			// The terminal event rides the SAME transaction as the
			// status transition, keyed-dedup safe; last_seq moves with
			// the append.
			if _, err := s.appendRunEventTx(ctx, tx, p, o.id, RunEventInput{
				EventType: RunEventInterrupted,
				EventKey:  RunEventInterrupted,
				Payload:   payload,
			}); err != nil {
				_ = tx.Rollback()
				return 0, err
			}
			if err := commitAuditTx(ctx, tx, "ai.run.interrupted", p.UserID, p.HouseholdID); err != nil {
				_ = tx.Rollback()
				return 0, err
			}
		}
		if err := tx.Commit(); err != nil {
			return 0, err
		}
	}
	return len(orphans), nil
}
