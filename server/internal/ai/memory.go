// memory.go — the Personal Context memory plane (ADR 0028; migration
// 00020). Items are immutable revisions (§1.3): one row per revision,
// grouped by topic_key, linked by supersedes/superseded_by. Origin,
// provenance, confidence and visibility are server-stamped — the model
// never supplies principal/owner/household/visibility (§1.4/§1.6/§1.7);
// inferred items default private + pending (§1.6/§1.8) and approval
// creates a new user_declared revision linked to the inferred source
// (the origin flips via a new revision, never mutation).
//
// Retrieval has two paths (§1.7): the always-injected bounded
// deterministic block (MemoryBlockItems + buildMemoryBlock) and the
// typed memory.search tool (SearchMemory — the SQL prefilter runs BEFORE
// the FTS ranking/limit). Both exclude pending, rejected, superseded,
// expired, conflicting and deleted items. "Conflicting" (two live rows
// on one topic) and "expired" (the validity window past) are DERIVED
// states — never statuses of their own.
//
// FTS5 (§2) indexes LIVE items only: one row per live revision, purged
// on rejection/supersession-purge/deletion. modernc.org/sqlite/vec stays
// unimported — no embeddings provider in the picture.
package ai

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// Memory domain errors (the ai package vocabulary).
var (
	ErrMemoryNotFound     = errors.New("ai: memory item not found")
	ErrMemoryNotDecidable = errors.New("ai: memory item is not decidable in its current state")
)

// Memory kinds (ADR 0028 §1.2 — the closed set).
const (
	MemoryKindProfile    = "profile"
	MemoryKindPreference = "preference"
	MemoryKindFact       = "fact"
	MemoryKindGoal       = "goal"
	MemoryKindRule       = "rule"
	MemoryKindConstraint = "constraint"
	MemoryKindHabit      = "habit"
)

var memoryKinds = map[string]bool{
	MemoryKindProfile: true, MemoryKindPreference: true, MemoryKindFact: true,
	MemoryKindGoal: true, MemoryKindRule: true, MemoryKindConstraint: true,
	MemoryKindHabit: true,
}

// Memory status vocabulary (ai_memory_items.status). "Conflicting" and
// "expired" are derived, never statuses: a topic with two live rows is
// a conflict flagged for review (§1.3); a validity window past is expiry.
const (
	MemoryStatusPending    = "pending"
	MemoryStatusLive       = "live"
	MemoryStatusRejected   = "rejected"
	MemoryStatusSuperseded = "superseded"
	MemoryStatusDeleted    = "deleted"
)

// Memory origin (§1.4 — immutable per revision; the backend stamps it,
// the model never supplies it).
const (
	MemoryOriginUserDeclared = "user_declared"
	MemoryOriginAIInferred   = "ai_inferred"
)

// Memory confidence (§1.5 — inferred items only; user-declared items are
// asserted, never confidence-scored). The shape is a provisional discrete
// ordinal (M3 default — the ADR's open decision on scale/label shape and
// its rendering stays open); the AI cannot raise confidence, and approval
// never inherits it (the user's confirmation is what changes asserted status).
const (
	MemoryConfidenceLow    = "low"
	MemoryConfidenceMedium = "medium"
	MemoryConfidenceHigh   = "high"
)

var memoryConfidences = map[string]bool{
	MemoryConfidenceLow: true, MemoryConfidenceMedium: true, MemoryConfidenceHigh: true,
}

// Memory visibility (§1.6 — server-derived; inferred items default private
// and the AI cannot change it; private is owner-only, shared carries
// household membership with attribution).
const (
	MemoryVisibilityPrivate = "private"
	MemoryVisibilityShared  = "shared"
)

// Memory domain scopes (§1.2 — the common-fields scope label).
const (
	MemoryDomainGeneral  = "general"
	MemoryDomainFinance  = "finance"
	MemoryDomainHealth   = "health"
	MemoryDomainTraining = "training"
)

var memoryDomains = map[string]bool{
	MemoryDomainGeneral: true, MemoryDomainFinance: true,
	MemoryDomainHealth: true, MemoryDomainTraining: true,
}

// Bounds (the curated constants — the honest v1 posture).
const (
	// MemoryBlockLimit bounds the always-injected block (decision 8: a
	// curated constant like similarDefaultLimit — the block is bounded
	// prompt coherence, never an unbounded memory dump).
	MemoryBlockLimit = 10
	// memoryStatementLimit bounds one revision's statement (runes): a
	// statement is a fact, not a payload.
	memoryStatementLimit = 500
	// memoryTopicKeyLimit bounds the topic key (runes).
	memoryTopicKeyLimit = 100
	// memoryDetailsLimitBytes bounds the structured details document.
	memoryDetailsLimitBytes = 2000
	// memoryEntityRefsLimit bounds the entity reference list (and each
	// reference's runes).
	memoryEntityRefsLimit = 20
	memoryEntityRefLimit  = 100
	// memorySearchDefaultLimit / memorySearchMaxLimit bound the
	// memory.search tool's limit (the schema's 1..20 mirrors them).
	memorySearchDefaultLimit = 10
	memorySearchMaxLimit     = 20
)

// memorySecretPattern is the curated v1 secret heuristic (§1.7: secrets/
// credentials are rejected): a key/value shape (password: x, token=y,
// api_key=z) in a statement means it carries a credential, not a fact.
// A heuristic by design — documented, not overclaimed.
var memorySecretPattern = regexp.MustCompile(`(?i)(password|passwd|token|secret|api[_-]?key)\s*[:=]`)

// AiMemoryItem is one memory revision as the wire sees it (snake_case,
// the harness resources' convention). OwnerUserID/OwnerName carry the
// attribution a shared item's viewer sees (§1.6); Conflicting is the
// derived flag (two live rows on the topic — surfaced for review, never
// silently resolved).
type AiMemoryItem struct {
	ID                   string         `json:"id"`
	TopicKey             string         `json:"topic_key"`
	Kind                 string         `json:"kind"`
	Status               string         `json:"status"`
	Revision             int            `json:"revision"`
	Origin               string         `json:"origin"`
	Confidence           *string        `json:"confidence,omitempty"`
	Visibility           string         `json:"visibility"`
	Statement            string         `json:"statement"`
	Details              map[string]any `json:"details,omitempty"`
	DomainScope          string         `json:"domain_scope"`
	EntityRefs           []string       `json:"entity_refs,omitempty"`
	ValidFrom            *time.Time     `json:"valid_from,omitempty"`
	ValidUntil           *time.Time     `json:"valid_until,omitempty"`
	Supersedes           string         `json:"supersedes,omitempty"`
	SupersededBy         string         `json:"superseded_by,omitempty"`
	SourceKind           string         `json:"source_kind"`
	SourceRunID          string         `json:"source_run_id,omitempty"`
	SourceConversationID string         `json:"source_conversation_id,omitempty"`
	SourceMessageID      string         `json:"source_message_id,omitempty"`
	SourceTool           string         `json:"source_tool,omitempty"`
	OwnerUserID          string         `json:"owner_user_id"`
	OwnerName            string         `json:"owner_name,omitempty"`
	Conflicting          bool           `json:"conflicting"`
	RecordedAt           time.Time      `json:"recorded_at"`
	UpdatedAt            time.Time      `json:"updated_at"`
	DeletedAt            *time.Time     `json:"deleted_at,omitempty"`
}

// MemoryItemInput is what a write path supplies — every other field is
// server-stamped (the model never supplies principal/owner/household/
// visibility/origin/status). TopicKey is the direct path's; the revise
// path keeps the old row's topic (a revision edits one item, it never
// renames its topic).
type MemoryItemInput struct {
	TopicKey    string
	Kind        string
	Statement   string
	Details     map[string]any
	DomainScope string
	EntityRefs  []string
	ValidFrom   *time.Time
	ValidUntil  *time.Time
	// Visibility is the direct user-declared path's owner declaration
	// ("" = private). The capture path ignores it: inferred items default
	// private and the AI cannot change visibility (§1.6).
	Visibility string
	// Confidence is the capture path's model-proposed label (validated
	// against the enum; nil = none given — never invented). The direct
	// path is asserted, never confidence-scored (§1.5).
	Confidence *string
}

// validateMemoryInput is the shared semantic boundary of every write
// path: bounded topic/statement, the closed kind/scope sets, the secret
// and full-payload heuristics, bounded details/entity refs and a sane
// validity window. The tool schema (validateHarnessArgs) checks the wire
// shape; this checks the meaning.
func validateMemoryInput(in *MemoryItemInput) error {
	in.TopicKey = strings.TrimSpace(in.TopicKey)
	if in.TopicKey == "" || len([]rune(in.TopicKey)) > memoryTopicKeyLimit {
		return fmt.Errorf("%w: memory topic must be 1..%d characters", ErrValidation, memoryTopicKeyLimit)
	}
	if !memoryKinds[in.Kind] {
		return fmt.Errorf("%w: memory kind must be one of profile/preference/fact/goal/rule/constraint/habit", ErrValidation)
	}
	in.Statement = strings.TrimSpace(in.Statement)
	if in.Statement == "" || len([]rune(in.Statement)) > memoryStatementLimit {
		return fmt.Errorf("%w: memory statement must be 1..%d characters", ErrValidation, memoryStatementLimit)
	}
	// Secrets/credentials and full payloads are rejected (§1.7): the
	// curated heuristics are documented, not overclaimed.
	if memorySecretPattern.MatchString(in.Statement) {
		return fmt.Errorf("%w: memory statement looks like it carries a secret (a key: value pair)", ErrValidation)
	}
	if strings.HasPrefix(in.Statement, "{") || strings.HasPrefix(in.Statement, "[") {
		return fmt.Errorf("%w: memory statement looks like a full payload, not a statement", ErrValidation)
	}
	if in.DomainScope == "" {
		in.DomainScope = MemoryDomainGeneral
	}
	if !memoryDomains[in.DomainScope] {
		return fmt.Errorf("%w: memory domain scope must be one of finance/health/training/general", ErrValidation)
	}
	if in.Details != nil {
		raw, err := json.Marshal(in.Details)
		if err != nil {
			return fmt.Errorf("%w: memory details must be a JSON object", ErrValidation)
		}
		if len(raw) > memoryDetailsLimitBytes {
			return fmt.Errorf("%w: memory details must be at most %d bytes", ErrValidation, memoryDetailsLimitBytes)
		}
	}
	for _, ref := range in.EntityRefs {
		ref = strings.TrimSpace(ref)
		if ref == "" || len([]rune(ref)) > memoryEntityRefLimit {
			return fmt.Errorf("%w: each memory entity reference must be 1..%d characters", ErrValidation, memoryEntityRefLimit)
		}
	}
	if len(in.EntityRefs) > memoryEntityRefsLimit {
		return fmt.Errorf("%w: memory carries at most %d entity references", ErrValidation, memoryEntityRefsLimit)
	}
	if in.ValidFrom != nil && in.ValidUntil != nil && in.ValidFrom.After(*in.ValidUntil) {
		return fmt.Errorf("%w: memory valid_from must not be after valid_until", ErrValidation)
	}
	return nil
}

// memoryOutOfWindow reports whether an item's validity window excludes
// it at now (not yet valid, or expired). Derived state — the queries and
// the revalidation path both apply it; nothing stamps it.
func memoryOutOfWindow(item AiMemoryItem, now time.Time) bool {
	if item.ValidFrom != nil && item.ValidFrom.After(now) {
		return true
	}
	if item.ValidUntil != nil && item.ValidUntil.Before(now) {
		return true
	}
	return false
}

// memoryCreate is the internal creation shape: the stamped fields both
// creation paths share.
type memoryCreate struct {
	topicKey, kind, statement                                      string
	details                                                        map[string]any
	domainScope                                                    string
	entityRefs                                                     []string
	validFrom, validUntil                                          *time.Time
	origin, status, visibility                                     string
	confidence                                                     *string
	sourceKind                                                     string
	sourceRunID, sourceConversationID, sourceMessageID, sourceTool string
}

// memoryColumns is the shared projection of one item row (+ the owner's
// attribution name via the users join — shared items carry it).
const memoryColumns = `
	m.id, m.topic_key, m.kind, m.status, m.revision, m.origin, m.confidence,
	m.visibility, m.statement, m.details, m.domain_scope, m.entity_refs,
	m.valid_from, m.valid_until, m.supersedes, m.superseded_by,
	m.source_kind, m.source_run_id, m.source_conversation_id, m.source_message_id,
	m.source_tool, m.recorded_at, m.deleted_at, m.updated_at,
	m.owner_user_id, COALESCE(u.login_name, '')`

// scanMemoryItem scans one memoryColumns row. The attribution name is
// empty for the owner's own rows in practice (the join always resolves);
// unreadable JSON columns degrade to empty, never to a failed read (the
// scanProposalPayloads posture).
func scanMemoryItem(scan func(dest ...any) error) (AiMemoryItem, error) {
	var item AiMemoryItem
	var confidence, validFrom, validUntil, supersedes, supersededBy, deletedAt sql.NullString
	var detailsRaw, entityRefsRaw string
	var recordedAtRaw, updatedAtRaw string
	err := scan(&item.ID, &item.TopicKey, &item.Kind, &item.Status, &item.Revision,
		&item.Origin, &confidence, &item.Visibility, &item.Statement, &detailsRaw,
		&item.DomainScope, &entityRefsRaw, &validFrom, &validUntil, &supersedes,
		&supersededBy, &item.SourceKind, &item.SourceRunID, &item.SourceConversationID,
		&item.SourceMessageID, &item.SourceTool, &recordedAtRaw, &deletedAt,
		&updatedAtRaw, &item.OwnerUserID, &item.OwnerName)
	if err != nil {
		return AiMemoryItem{}, err
	}
	item.RecordedAt = parseTime(recordedAtRaw)
	item.UpdatedAt = parseTime(updatedAtRaw)
	if confidence.Valid && strings.TrimSpace(confidence.String) != "" {
		c := strings.TrimSpace(confidence.String)
		item.Confidence = &c
	}
	item.Details = map[string]any{}
	if json.Unmarshal([]byte(detailsRaw), &item.Details) != nil || item.Details == nil {
		item.Details = map[string]any{}
	}
	item.EntityRefs = []string{}
	if json.Unmarshal([]byte(entityRefsRaw), &item.EntityRefs) != nil || item.EntityRefs == nil {
		item.EntityRefs = []string{}
	}
	if validFrom.Valid && strings.TrimSpace(validFrom.String) != "" {
		t := parseTime(validFrom.String)
		item.ValidFrom = &t
	}
	if validUntil.Valid && strings.TrimSpace(validUntil.String) != "" {
		t := parseTime(validUntil.String)
		item.ValidUntil = &t
	}
	item.Supersedes = supersedes.String
	item.SupersededBy = supersededBy.String
	if deletedAt.Valid && strings.TrimSpace(deletedAt.String) != "" {
		t := parseTime(deletedAt.String)
		item.DeletedAt = &t
	}
	return item, nil
}

// nextMemoryRevision is the topic's next monotonic revision: MAX over
// ALL the topic's rows (deletion markers included — the revision counter
// never restarts, so a recreated topic chain continues honestly).
func nextMemoryRevision(ctx context.Context, ex executor, household, owner, topicKey string) (int, error) {
	var maxRev int
	err := ex.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(revision), 0) FROM ai_memory_items
		WHERE household_id=? AND owner_user_id=? AND topic_key=?`,
		household, owner, topicKey).Scan(&maxRev)
	if err != nil {
		return 0, err
	}
	return maxRev + 1, nil
}

func insertMemoryFts(ctx context.Context, ex executor, id, statement string) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO ai_memory_fts (item_id, statement) VALUES (?,?)`, id, statement)
	return err
}

func deleteMemoryFts(ctx context.Context, ex executor, id string) error {
	_, err := ex.ExecContext(ctx, `
		DELETE FROM ai_memory_fts WHERE item_id=?`, id)
	return err
}

// insertMemoryRow persists one creation and returns the scanned item
// (the row + the owner's attribution name). Live rows join the FTS
// index; pending/rejected rows never do (the live-only invariant).
func insertMemoryRow(ctx context.Context, ex executor, p training.Principal, c memoryCreate, revision int, now time.Time) (AiMemoryItem, error) {
	detailsJSON, err := json.Marshal(orNilMap(c.details))
	if err != nil {
		return AiMemoryItem{}, err
	}
	refsJSON, err := json.Marshal(orEmpty(c.entityRefs))
	if err != nil {
		return AiMemoryItem{}, err
	}
	var confidence any
	if c.confidence != nil {
		confidence = *c.confidence
	}
	id := newID()
	if _, err := ex.ExecContext(ctx, `
		INSERT INTO ai_memory_items (id, household_id, owner_user_id, topic_key, kind,
			status, revision, origin, confidence, visibility, statement, details,
			domain_scope, entity_refs, valid_from, valid_until, source_kind,
			source_run_id, source_conversation_id, source_message_id, source_tool,
			recorded_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, p.HouseholdID, p.UserID, c.topicKey, c.kind, c.status, revision,
		c.origin, confidence, c.visibility, c.statement, string(detailsJSON),
		c.domainScope, string(refsJSON),
		timePtr(c.validFrom), timePtr(c.validUntil), c.sourceKind,
		c.sourceRunID, c.sourceConversationID, c.sourceMessageID, c.sourceTool,
		fmtTime(now), fmtTime(now)); err != nil {
		return AiMemoryItem{}, err
	}
	if c.status == MemoryStatusLive {
		if err := insertMemoryFts(ctx, ex, id, c.statement); err != nil {
			return AiMemoryItem{}, err
		}
	}
	return getMemoryRow(ctx, ex, p, id)
}

func orNilMap(m map[string]any) map[string]any {
	if m == nil {
		return map[string]any{}
	}
	return m
}

func timePtr(t *time.Time) any {
	if t == nil {
		return nil
	}
	return fmtTime(*t)
}

// getMemoryRow reads one owner-scoped item row with its attribution
// (the creation/replay path: a fresh row or a replayed capture is
// always the principal's own). Hidden ≡ missing: no row is
// ErrMemoryNotFound.
func getMemoryRow(ctx context.Context, ex executor, p training.Principal, id string) (AiMemoryItem, error) {
	item, err := scanMemoryItem(func(dest ...any) error {
		return ex.QueryRowContext(ctx, `
			SELECT `+memoryColumns+`
			FROM ai_memory_items m
			LEFT JOIN users u ON u.id = m.owner_user_id
			WHERE m.id=? AND m.household_id=? AND m.owner_user_id=?`,
			id, p.HouseholdID, p.UserID).Scan(dest...)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return AiMemoryItem{}, ErrMemoryNotFound
	}
	return item, err
}

// getVisibleMemoryRow reads one item under the shared visibility rule
// (own OR shared) with its attribution — no status/validity filter
// (callers apply their own). One query serves both scopes, so a tx-
// holding caller never needs a second connection (MaxOpenConns(1)).
func getVisibleMemoryRow(ctx context.Context, ex executor, p training.Principal, id string) (AiMemoryItem, error) {
	item, err := scanMemoryItem(func(dest ...any) error {
		return ex.QueryRowContext(ctx, `
			SELECT `+memoryColumns+`
			FROM ai_memory_items m
			LEFT JOIN users u ON u.id = m.owner_user_id
			WHERE m.id=? AND`+visibleMemoryWhere,
			append([]any{id}, visibleMemoryArgs(p)...)...).Scan(dest...)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return AiMemoryItem{}, ErrMemoryNotFound
	}
	return item, err
}

// ---------- memory creation (the two honest paths) ----------

// CreateMemoryItem is the direct user-declared path (POST /api/v1/ai/
// memory): the owner declares a fact — origin user_declared, status
// LIVE, visibility the owner's declaration ("" = private), confidence
// never (asserted, §1.5). Provenance: source_kind "user", no run refs.
func (s *HarnessStore) CreateMemoryItem(ctx context.Context, p training.Principal, in MemoryItemInput, now time.Time) (AiMemoryItem, error) {
	if err := validateMemoryInput(&in); err != nil {
		return AiMemoryItem{}, err
	}
	visibility := strings.TrimSpace(in.Visibility)
	if visibility == "" {
		visibility = MemoryVisibilityPrivate
	}
	if visibility != MemoryVisibilityPrivate && visibility != MemoryVisibilityShared {
		return AiMemoryItem{}, fmt.Errorf("%w: memory visibility must be private or shared", ErrValidation)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()
	rev, err := nextMemoryRevision(ctx, tx, p.HouseholdID, p.UserID, in.TopicKey)
	if err != nil {
		return AiMemoryItem{}, err
	}
	item, err := insertMemoryRow(ctx, tx, p, memoryCreate{
		topicKey: in.TopicKey, kind: in.Kind, statement: in.Statement,
		details: in.Details, domainScope: in.DomainScope, entityRefs: in.EntityRefs,
		validFrom: in.ValidFrom, validUntil: in.ValidUntil,
		origin: MemoryOriginUserDeclared, status: MemoryStatusLive,
		visibility: visibility, sourceKind: "user",
	}, rev, now)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if err := commitAuditTx(ctx, tx, "ai.memory.create", p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return item, nil
}

// CaptureMemory is the resolved capture_memory path (the M1c proposal
// plane's memory write): ONE pending ai_inferred revision with the
// run's provenance — the item lands pending for the person's review
// (§1.8: AI proposals from any surface are pending review; there is no
// automatic memory creation). Inferred items default private (§1.6);
// confidence is the model's proposal, validated, never invented (nil
// stays nil). Idempotent on the change's key (the tool's stable
// fingerprint): a re-executed resolve replays the original item, never
// a second pending row.
func (s *HarnessStore) CaptureMemory(ctx context.Context, p training.Principal, runID, key string, in MemoryItemInput, now time.Time) (AiMemoryItem, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return AiMemoryItem{}, ErrIdempotencyKeyReq
	}
	if err := validateMemoryInput(&in); err != nil {
		return AiMemoryItem{}, err
	}
	if in.Confidence != nil && !memoryConfidences[*in.Confidence] {
		return AiMemoryItem{}, fmt.Errorf("%w: memory confidence must be one of low/medium/high", ErrValidation)
	}
	fingerprint := fingerprintMemoryInput(in)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()

	prevFP, prevID, found, err := s.idemLookup(ctx, tx, p.UserID, harnessMemoryCaptureOperation, key)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if found {
		if prevFP != fingerprint {
			return AiMemoryItem{}, ErrIdempotencyReuse
		}
		item, gerr := getMemoryRow(ctx, tx, p, prevID)
		if gerr != nil {
			return AiMemoryItem{}, gerr
		}
		if err := tx.Commit(); err != nil {
			return AiMemoryItem{}, err
		}
		return item, nil
	}

	run, err := s.getRunTx(ctx, tx, p, runID)
	if err != nil {
		return AiMemoryItem{}, err
	}
	rev, err := nextMemoryRevision(ctx, tx, p.HouseholdID, p.UserID, in.TopicKey)
	if err != nil {
		return AiMemoryItem{}, err
	}
	item, err := insertMemoryRow(ctx, tx, p, memoryCreate{
		topicKey: in.TopicKey, kind: in.Kind, statement: in.Statement,
		details: in.Details, domainScope: in.DomainScope, entityRefs: in.EntityRefs,
		validFrom: in.ValidFrom, validUntil: in.ValidUntil,
		origin: MemoryOriginAIInferred, status: MemoryStatusPending,
		visibility: MemoryVisibilityPrivate, confidence: in.Confidence,
		sourceKind: "conversation", sourceRunID: run.ID,
		sourceConversationID: run.ConversationID, sourceMessageID: run.UserMessageID,
		sourceTool: "capture_memory",
	}, rev, now)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if err := commitAuditTx(ctx, tx, harnessMemoryCaptureOperation, p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessMemoryCaptureOperation, key, fingerprint, item.ID, now); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return item, nil
}

// fingerprintMemoryInput is the capture idempotency fingerprint: the
// canonical content of the creation (the key's payload basis).
func fingerprintMemoryInput(in MemoryItemInput) string {
	detailsJSON, _ := json.Marshal(orNilMap(in.Details))
	refsJSON, _ := json.Marshal(orEmpty(in.EntityRefs))
	confidence := ""
	if in.Confidence != nil {
		confidence = *in.Confidence
	}
	validFrom, validUntil := "", ""
	if in.ValidFrom != nil {
		validFrom = fmtTime(*in.ValidFrom)
	}
	if in.ValidUntil != nil {
		validUntil = fmtTime(*in.ValidUntil)
	}
	h := sha256.Sum256([]byte(strings.Join([]string{
		in.TopicKey, in.Kind, in.Statement, string(detailsJSON),
		in.DomainScope, string(refsJSON), validFrom, validUntil,
		in.Visibility, confidence,
	}, "\x00")))
	return hex.EncodeToString(h[:])
}
