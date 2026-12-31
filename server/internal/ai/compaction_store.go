// compaction_store.go — the compaction checkpoint plane (ADR 0032 D4/D5;
// migration 00032): versioned, immutable, conversation-scoped summaries
// with entry-level provenance and deletion/invalidation semantics.
//
// The shape follows the ADR: a conversation has ONE active head pointer
// replaced atomically by compare-and-swap against the expected head
// (id + sequence) — concurrent compaction attempts cannot overwrite a
// newer valid checkpoint, and a losing CAS is a conflict (ErrCheckpoint
// Conflict), never a silent overwrite. Every checkpoint records its
// parent lineage, the covered source message-seq range (END EXCLUSIVE)
// and the source digest; a child's range must EXTEND the head's coverage
// and be monotonic. Each summary entry carries its OWN provenance refs
// {kind, id, hash, conversation/seq where relevant} — never one global
// reference list — and the provenance table is indexed for precise
// invalidation: "which entries cite source X" is one query.
//
// Deletion semantics (D5): on source deletion/supersession the default
// is to invalidate the entire checkpoint and ALL descendants (derived
// payload purged immediately, head cleared when the head leaves); an
// entry is redacted precisely only when EVERY one of its refs is gone
// and NO live descendant carries the same entry id. RedactMessage,
// DeleteConversation and the memory paths (InvalidateMemorySource — the
// memory_decisions.go hooks) propagate through the same walker.
//
// Owner-scoped like every harness plane: hidden ≡ missing.
package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// Compaction plane errors (the ai package vocabulary, extended).
var (
	// ErrCheckpointConflict is the CAS's honest loser: the expected
	// active head moved (a concurrent/preceding compaction landed) or
	// the new checkpoint's source range does not extend the head's
	// coverage monotonically. The OLD head stays intact.
	ErrCheckpointConflict = errors.New("ai: compaction checkpoint conflict")
	// ErrCheckpointNotFound is the hidden≡missing read of the plane: no
	// such checkpoint in the principal's scope, no active head, or the
	// head's checkpoint is invalidated (an invalidated checkpoint never
	// returns active).
	ErrCheckpointNotFound = errors.New("ai: compaction checkpoint not found")
)

// Compaction entry categories (ADR 0032 D4's versioned structured
// summary schema — ai_compaction_entries.category). The vocabulary is
// the schema's; a new category is a summary_schema_version bump.
const (
	CompactionCategoryObjective    = "objective"
	CompactionCategoryConstraints  = "constraints"
	CompactionCategoryDecision     = "decision"
	CompactionCategoryPreference   = "preference"
	CompactionCategoryCurrentState = "current_state"
	CompactionCategoryUnresolved   = "unresolved"
	CompactionCategoryPending      = "pending"
	CompactionCategoryEntity       = "entity"
	CompactionCategoryEvidence     = "evidence"
	CompactionCategoryUncertainty  = "uncertainty"
)

var compactionEntryCategories = map[string]bool{
	CompactionCategoryObjective:    true,
	CompactionCategoryConstraints:  true,
	CompactionCategoryDecision:     true,
	CompactionCategoryPreference:   true,
	CompactionCategoryCurrentState: true,
	CompactionCategoryUnresolved:   true,
	CompactionCategoryPending:      true,
	CompactionCategoryEntity:       true,
	CompactionCategoryEvidence:     true,
	CompactionCategoryUncertainty:  true,
}

// Provenance reference kinds (ai_compaction_provenance.ref_kind). Each
// resolves against its own plane at validation time:
//   - message:      an ai_messages row (the checkpoint's conversation);
//   - tool_result:  an ai_tool_calls row, keyed "<run_id>:<seq>";
//   - evidence:     an ai_evidence_claims id OR ai_evidence_sources key
//     (the global KB — no owner scope);
//   - memory:       an ai_memory_items revision (pending/live resolve;
//     superseded/rejected/deleted are gone);
//   - record:       a domain record id — existence lives in the domain
//     plane, outside the ai package: shape-validated only
//     (documented gap; the runtime's own revalidation
//     owns the deep check).
const (
	CompactionSourceMessage    = "message"
	CompactionSourceToolResult = "tool_result"
	CompactionSourceEvidence   = "evidence"
	CompactionSourceMemory     = "memory"
	CompactionSourceRecord     = "record"
)

var compactionSourceKinds = map[string]bool{
	CompactionSourceMessage:    true,
	CompactionSourceToolResult: true,
	CompactionSourceEvidence:   true,
	CompactionSourceMemory:     true,
	CompactionSourceRecord:     true,
}

// CompactionSummarySchemaVersionV1 is the versioned structured-summary
// schema's first version (ADR 0032 D4): the checkpoint's
// summary_schema_version rides with the summary payload; a schema change
// is a new version, never a silent re-interpretation.
const CompactionSummarySchemaVersionV1 = "compaction.summary.v1"

// CompactionSourceRef is one entry-level provenance reference: kind + id
// (+ hash where the source has a content digest; conversation/seq where
// relevant). Refs must resolve to sources presented to the summarizer —
// unknown or invented references reject the checkpoint (D5).
type CompactionSourceRef struct {
	Kind           string `json:"kind"`
	ID             string `json:"id"`
	Hash           string `json:"hash,omitempty"`
	ConversationID string `json:"conversation_id,omitempty"`
	// MessageSeq is the referenced message's ai_messages.seq (message
	// refs where relevant; 0 = unset).
	MessageSeq int `json:"message_seq,omitempty"`
}

// CompactionEntry is one structured-summary entry with its OWN exact
// provenance (D5 — never one global reference list). ID is stable within
// its checkpoint; incremental compaction may carry an entry forward
// under the same id (the descendant-dependency rule reads that).
// Redacted is the precise-redaction marker: a redacted entry keeps its
// row + provenance (the record), its text is purged.
type CompactionEntry struct {
	ID         string                `json:"id"`
	Category   string                `json:"category"`
	Text       string                `json:"text"`
	Redacted   bool                  `json:"redacted"`
	Provenance []CompactionSourceRef `json:"provenance,omitempty"`
}

// CompactionCheckpoint is one immutable, conversation-scoped compaction
// version (ADR 0032 D5). Entries ride on the full reads (GetCheckpoint/
// GetActiveCheckpoint/ListCheckpoints-by-id); metadata-only reads leave
// them nil. InvalidatedAt/InvalidationReason/Redacted are the deletion
// markers: an invalidated checkpoint keeps its row, purges its derived
// text and never returns active.
type CompactionCheckpoint struct {
	ID                   string            `json:"id"`
	ConversationID       string            `json:"conversation_id"`
	Sequence             int               `json:"sequence"`
	ParentCheckpointID   string            `json:"parent_checkpoint_id,omitempty"`
	SourceStartSeq       int               `json:"source_start_seq"`
	SourceEndSeq         int               `json:"source_end_seq"`
	SourceDigest         string            `json:"source_digest"`
	SummarySchemaVersion string            `json:"summary_schema_version"`
	EstimatorVersion     string            `json:"estimator_version,omitempty"`
	Provider             string            `json:"provider,omitempty"`
	Model                string            `json:"model,omitempty"`
	ShimID               string            `json:"shim_id,omitempty"`
	ShimVersion          string            `json:"shim_version,omitempty"`
	Summary              json.RawMessage   `json:"summary"`
	Entries              []CompactionEntry `json:"entries,omitempty"`
	SummaryTokens        int               `json:"summary_tokens"`
	SourceTokens         int               `json:"source_tokens"`
	CreatedAt            time.Time         `json:"created_at"`
	InvalidatedAt        *time.Time        `json:"invalidated_at,omitempty"`
	InvalidationReason   string            `json:"invalidation_reason,omitempty"`
	Redacted             bool              `json:"redacted"`
}

// CreateCheckpointInput is one compaction attempt's payload. The CAS is
// explicit: ExpectedHeadID is the active head the attempt read ("" = no
// head expected — the root case); the store swaps the head against it
// atomically. The parent lineage is derived from the head (never
// caller-supplied against a different head). The source range
// [SourceStartSeq, SourceEndSeq) is END EXCLUSIVE on the ai_messages.seq
// scale and must extend the head's coverage monotonically.
type CreateCheckpointInput struct {
	ConversationID       string
	ExpectedHeadID       string
	SourceStartSeq       int
	SourceEndSeq         int
	SourceDigest         string
	SummarySchemaVersion string
	EstimatorVersion     string
	Provider             string
	Model                string
	ShimID               string
	ShimVersion          string
	Summary              json.RawMessage
	Entries              []CompactionEntry
	SummaryTokens        int
	SourceTokens         int
}

// CompactionSourceProblem is one unresolved provenance ref at
// ValidateCheckpointSources: the entry's ref that no longer (or never)
// resolves, with the honest reason.
type CompactionSourceProblem struct {
	CheckpointID string              `json:"checkpoint_id"`
	EntryID      string              `json:"entry_id"`
	Ref          CompactionSourceRef `json:"ref"`
	Reason       string              `json:"reason"`
}

// ---------- create (the CAS) ----------

// validateCreateCheckpoint is the shape gate: bounded vocabulary,
// non-empty digest/schema, a well-formed source range and entries that
// each carry at least one resolvable-shaped provenance ref (D5: refs are
// per entry, never a global list; an entry without provenance has no
// invalidation handle).
func validateCreateCheckpoint(in CreateCheckpointInput) error {
	if strings.TrimSpace(in.ConversationID) == "" {
		return fmt.Errorf("%w: checkpoint requires a conversation", ErrValidation)
	}
	if strings.TrimSpace(in.SourceDigest) == "" {
		return fmt.Errorf("%w: checkpoint requires a source digest", ErrValidation)
	}
	if strings.TrimSpace(in.SummarySchemaVersion) == "" {
		return fmt.Errorf("%w: checkpoint requires a summary schema version", ErrValidation)
	}
	if in.SourceStartSeq < 1 {
		return fmt.Errorf("%w: checkpoint source_start_seq must be >= 1 (the ai_messages.seq scale)", ErrValidation)
	}
	if in.SourceEndSeq <= in.SourceStartSeq {
		return fmt.Errorf("%w: checkpoint source range must be non-empty (end exclusive)", ErrValidation)
	}
	if in.SummaryTokens < 0 || in.SourceTokens < 0 {
		return fmt.Errorf("%w: checkpoint token counts must be >= 0", ErrValidation)
	}
	if len(in.Summary) > 0 && !json.Valid(in.Summary) {
		return fmt.Errorf("%w: checkpoint summary must be a JSON document", ErrValidation)
	}
	if len(in.Entries) == 0 {
		return fmt.Errorf("%w: checkpoint requires at least one summary entry", ErrValidation)
	}
	seen := map[string]bool{}
	for i, e := range in.Entries {
		if strings.TrimSpace(e.ID) == "" {
			return fmt.Errorf("%w: entry %d requires a stable id", ErrValidation, i)
		}
		if seen[e.ID] {
			return fmt.Errorf("%w: duplicate entry id %q", ErrValidation, e.ID)
		}
		seen[e.ID] = true
		if !compactionEntryCategories[e.Category] {
			return fmt.Errorf("%w: entry %q has unknown category %q", ErrValidation, e.ID, e.Category)
		}
		if strings.TrimSpace(e.Text) == "" {
			return fmt.Errorf("%w: entry %q requires text", ErrValidation, e.ID)
		}
		if len(e.Provenance) == 0 {
			return fmt.Errorf("%w: entry %q requires at least one provenance ref", ErrValidation, e.ID)
		}
		for j, ref := range e.Provenance {
			if !compactionSourceKinds[ref.Kind] {
				return fmt.Errorf("%w: entry %q ref %d has unknown kind %q", ErrValidation, e.ID, j, ref.Kind)
			}
			if strings.TrimSpace(ref.ID) == "" {
				return fmt.Errorf("%w: entry %q ref %d requires an id", ErrValidation, e.ID, j)
			}
			if ref.MessageSeq < 0 {
				return fmt.Errorf("%w: entry %q ref %d message_seq must be >= 0", ErrValidation, e.ID, j)
			}
		}
	}
	return nil
}

// compactionHead is the active head row: the CAS's compare side.
type compactionHead struct {
	checkpointID string
	sequence     int
}

// readCompactionHead reads the conversation's active head (owner-scoped;
// hidden ≡ missing → exists=false).
func readCompactionHead(ctx context.Context, ex executor, p training.Principal, conversationID string) (compactionHead, bool, error) {
	var head compactionHead
	err := ex.QueryRowContext(ctx, `
		SELECT checkpoint_id, sequence FROM ai_compaction_head
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?`,
		conversationID, p.HouseholdID, p.UserID).
		Scan(&head.checkpointID, &head.sequence)
	if errors.Is(err, sql.ErrNoRows) {
		return compactionHead{}, false, nil
	}
	if err != nil {
		return compactionHead{}, false, err
	}
	return head, true, nil
}

// CreateCheckpoint lands ONE immutable compaction version with its
// entries + provenance and swaps the active head atomically (ADR 0032
// D5): the CAS compares against ExpectedHeadID ("" = no head expected —
// the root case); a losing CAS, a stale head or a non-monotonic source
// range is ErrCheckpointConflict and the OLD head stays intact (the tx
// rolls back — no orphan checkpoint row). The parent lineage and the
// next sequence are derived from the head, never caller-supplied.
func (s *HarnessStore) CreateCheckpoint(ctx context.Context, p training.Principal, in CreateCheckpointInput, now time.Time) (CompactionCheckpoint, error) {
	if err := validateCreateCheckpoint(in); err != nil {
		return CompactionCheckpoint{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// The conversation must be the principal's own and live (hidden ≡
	// missing — the same door every plane walks).
	if _, err := s.getConversation(ctx, tx, p, in.ConversationID); err != nil {
		return CompactionCheckpoint{}, err
	}

	head, headExists, err := readCompactionHead(ctx, tx, p, in.ConversationID)
	if err != nil {
		return CompactionCheckpoint{}, err
	}

	// The CAS + the monotonic-range rule (D5: the child EXTENDS the
	// head's coverage — start <= head.end (no uncovered gap) and end >
	// head.end (strict extension); the root starts at seq >= 1).
	var seq int
	var parentID any
	switch {
	case headExists:
		if in.ExpectedHeadID == "" {
			return CompactionCheckpoint{}, fmt.Errorf("%w: active head %q exists — the attempt must CAS against it", ErrCheckpointConflict, head.checkpointID)
		}
		if in.ExpectedHeadID != head.checkpointID {
			return CompactionCheckpoint{}, fmt.Errorf("%w: expected head %q, active head is %q", ErrCheckpointConflict, in.ExpectedHeadID, head.checkpointID)
		}
		parentID = head.checkpointID
		seq = head.sequence + 1
	default:
		if in.ExpectedHeadID != "" {
			return CompactionCheckpoint{}, fmt.Errorf("%w: expected head %q, but the conversation has no active head", ErrCheckpointConflict, in.ExpectedHeadID)
		}
		seq = 1
		parentID = nil
	}

	// The head's coverage the new range must extend (read inside the
	// tx — the head row is the compare side).
	if headExists {
		var headStart, headEnd int
		err := tx.QueryRowContext(ctx, `
			SELECT source_start_seq, source_end_seq FROM ai_compaction_checkpoints
			WHERE id=? AND household_id=? AND owner_user_id=?`,
			head.checkpointID, p.HouseholdID, p.UserID).Scan(&headStart, &headEnd)
		if err != nil {
			return CompactionCheckpoint{}, err
		}
		if in.SourceStartSeq > headEnd {
			return CompactionCheckpoint{}, fmt.Errorf("%w: source range [%d,%d) leaves a gap after the head's coverage [%d,%d)", ErrCheckpointConflict, in.SourceStartSeq, in.SourceEndSeq, headStart, headEnd)
		}
		if in.SourceEndSeq <= headEnd {
			return CompactionCheckpoint{}, fmt.Errorf("%w: source range [%d,%d) does not extend the head's coverage [%d,%d)", ErrCheckpointConflict, in.SourceStartSeq, in.SourceEndSeq, headStart, headEnd)
		}
	}

	id := newID()
	summary := strings.TrimSpace(string(in.Summary))
	if summary == "" {
		summary = "{}"
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_compaction_checkpoints (id, household_id, owner_user_id, conversation_id,
			sequence, parent_checkpoint_id, source_start_seq, source_end_seq, source_digest,
			summary_schema_version, estimator_version, provider, model, shim_id, shim_version,
			summary, summary_tokens, source_tokens, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, p.HouseholdID, p.UserID, in.ConversationID, seq, parentID,
		in.SourceStartSeq, in.SourceEndSeq, strings.TrimSpace(in.SourceDigest),
		strings.TrimSpace(in.SummarySchemaVersion), strings.TrimSpace(in.EstimatorVersion),
		strings.TrimSpace(in.Provider), strings.TrimSpace(in.Model),
		strings.TrimSpace(in.ShimID), strings.TrimSpace(in.ShimVersion),
		summary, in.SummaryTokens, in.SourceTokens, fmtTime(now)); err != nil {
		return CompactionCheckpoint{}, err
	}

	for i, e := range in.Entries {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO ai_compaction_entries (checkpoint_id, household_id, owner_user_id,
				conversation_id, entry_id, position, category, text)
			VALUES (?,?,?,?,?,?,?,?)`,
			id, p.HouseholdID, p.UserID, in.ConversationID, e.ID, i, e.Category, e.Text); err != nil {
			return CompactionCheckpoint{}, err
		}
		for j, ref := range e.Provenance {
			// The conversation column is NOT NULL ("" = unset): an
			// explicit nil would bypass the column default.
			refConv := ""
			if strings.TrimSpace(ref.ConversationID) != "" {
				refConv = strings.TrimSpace(ref.ConversationID)
			}
			var refSeq any
			if ref.MessageSeq > 0 {
				refSeq = ref.MessageSeq
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO ai_compaction_provenance (checkpoint_id, household_id, owner_user_id,
					conversation_id, entry_id, seq, ref_kind, ref_id, ref_hash, ref_conversation_id, ref_message_seq)
				VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
				id, p.HouseholdID, p.UserID, in.ConversationID, e.ID, j, ref.Kind,
				strings.TrimSpace(ref.ID), strings.TrimSpace(ref.Hash), refConv, refSeq); err != nil {
				return CompactionCheckpoint{}, err
			}
		}
	}

	// The atomic head swap (the CAS's write side): insert-on-absent or
	// conditional update against the expected head id + sequence. A
	// RowsAffected of 0 is the losing CAS — a conflict, the old head
	// intact.
	if headExists {
		res, err := tx.ExecContext(ctx, `
			UPDATE ai_compaction_head SET checkpoint_id=?, sequence=?, updated_at=?
			WHERE conversation_id=? AND household_id=? AND owner_user_id=?
			  AND checkpoint_id=? AND sequence=?`,
			id, seq, fmtTime(now), in.ConversationID, p.HouseholdID, p.UserID,
			head.checkpointID, head.sequence)
		if err != nil {
			return CompactionCheckpoint{}, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return CompactionCheckpoint{}, fmt.Errorf("%w: active head moved during the attempt", ErrCheckpointConflict)
		}
	} else {
		res, err := tx.ExecContext(ctx, `
			INSERT INTO ai_compaction_head (conversation_id, household_id, owner_user_id,
				checkpoint_id, sequence, updated_at)
			VALUES (?,?,?,?,?,?)
			ON CONFLICT(conversation_id) DO NOTHING`,
			in.ConversationID, p.HouseholdID, p.UserID, id, seq, fmtTime(now))
		if err != nil {
			return CompactionCheckpoint{}, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return CompactionCheckpoint{}, fmt.Errorf("%w: active head appeared during the attempt", ErrCheckpointConflict)
		}
	}

	if err := commitAuditTx(ctx, tx, "ai.compaction.create", p.UserID, p.HouseholdID); err != nil {
		return CompactionCheckpoint{}, err
	}
	if err := tx.Commit(); err != nil {
		return CompactionCheckpoint{}, err
	}
	return s.GetCheckpoint(ctx, p, id)
}

// ---------- reads ----------

const compactionCheckpointColumns = `id, conversation_id, sequence, parent_checkpoint_id,
	source_start_seq, source_end_seq, source_digest, summary_schema_version,
	estimator_version, provider, model, shim_id, shim_version, summary,
	summary_tokens, source_tokens, created_at, invalidated_at, invalidation_reason, redacted`

// getCheckpointRow reads ONE checkpoint's metadata (owner-scoped;
// hidden ≡ missing → ErrCheckpointNotFound). Entries stay nil.
func (s *HarnessStore) getCheckpointRow(ctx context.Context, ex executor, p training.Principal, id string) (CompactionCheckpoint, error) {
	var ck CompactionCheckpoint
	var parent sql.NullString
	var summary string
	var created string
	var invalidated sql.NullString
	var redacted int
	err := ex.QueryRowContext(ctx, `
		SELECT `+compactionCheckpointColumns+` FROM ai_compaction_checkpoints
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).
		Scan(&ck.ID, &ck.ConversationID, &ck.Sequence, &parent,
			&ck.SourceStartSeq, &ck.SourceEndSeq, &ck.SourceDigest, &ck.SummarySchemaVersion,
			&ck.EstimatorVersion, &ck.Provider, &ck.Model, &ck.ShimID, &ck.ShimVersion, &summary,
			&ck.SummaryTokens, &ck.SourceTokens, &created, &invalidated, &ck.InvalidationReason, &redacted)
	if errors.Is(err, sql.ErrNoRows) {
		return CompactionCheckpoint{}, ErrCheckpointNotFound
	}
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	ck.ParentCheckpointID = parent.String
	ck.Summary = json.RawMessage(summary)
	ck.CreatedAt = parseTime(created)
	ck.Redacted = redacted == 1
	if invalidated.Valid && strings.TrimSpace(invalidated.String) != "" {
		t := parseTime(invalidated.String)
		ck.InvalidatedAt = &t
	}
	return ck, nil
}

// loadCheckpointEntries loads a checkpoint's entries + their provenance
// refs (position/seq order). One join read; the tx-held caller never
// needs a second connection (MaxOpenConns(1)).
func loadCheckpointEntries(ctx context.Context, ex executor, p training.Principal, checkpointID string) ([]CompactionEntry, error) {
	rows, err := ex.QueryContext(ctx, `
		SELECT e.entry_id, e.category, e.text, e.position, e.redacted,
			pv.seq, pv.ref_kind, pv.ref_id, pv.ref_hash, pv.ref_conversation_id, pv.ref_message_seq
		FROM ai_compaction_entries e
		LEFT JOIN ai_compaction_provenance pv
			ON pv.checkpoint_id=e.checkpoint_id AND pv.household_id=e.household_id
			AND pv.owner_user_id=e.owner_user_id AND pv.entry_id=e.entry_id
		WHERE e.checkpoint_id=? AND e.household_id=? AND e.owner_user_id=?
		ORDER BY e.position ASC, e.entry_id ASC, pv.seq ASC`,
		checkpointID, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var order []string
	byID := map[string]*CompactionEntry{}
	for rows.Next() {
		var entryID, category, text string
		var position, redacted, refSeq int
		var refKind, refID, refHash, refConv string
		var refMsgSeq sql.NullInt64
		if err := rows.Scan(&entryID, &category, &text, &position, &redacted,
			&refSeq, &refKind, &refID, &refHash, &refConv, &refMsgSeq); err != nil {
			return nil, err
		}
		e, ok := byID[entryID]
		if !ok {
			e = &CompactionEntry{ID: entryID, Category: category, Text: text, Redacted: redacted == 1}
			byID[entryID] = e
			order = append(order, entryID)
		}
		if refKind != "" {
			ref := CompactionSourceRef{Kind: refKind, ID: refID, Hash: refHash, ConversationID: refConv}
			if refMsgSeq.Valid {
				ref.MessageSeq = int(refMsgSeq.Int64)
			}
			e.Provenance = append(e.Provenance, ref)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]CompactionEntry, 0, len(order))
	for _, k := range order {
		out = append(out, *byID[k])
	}
	return out, nil
}

// GetCheckpoint reads one checkpoint IN FULL (entries + provenance),
// owner-scoped: hidden ≡ missing. Invalidated checkpoints are readable
// (the record survives; the derived text is purged).
func (s *HarnessStore) GetCheckpoint(ctx context.Context, p training.Principal, id string) (CompactionCheckpoint, error) {
	ck, err := s.getCheckpointRow(ctx, s.DB, p, id)
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	entries, err := loadCheckpointEntries(ctx, s.DB, p, id)
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	ck.Entries = entries
	return ck, nil
}

// GetActiveCheckpoint reads the conversation's ACTIVE head checkpoint in
// full (the reload bootstrap's summary surface, D2/D5): owner-scoped
// hidden ≡ missing (a foreign conversation is ErrConversationNotFound);
// no head — or a head whose checkpoint is invalidated — is
// ErrCheckpointNotFound. An invalidated checkpoint NEVER returns active.
func (s *HarnessStore) GetActiveCheckpoint(ctx context.Context, p training.Principal, conversationID string) (CompactionCheckpoint, error) {
	if _, err := s.getConversation(ctx, s.DB, p, conversationID); err != nil {
		return CompactionCheckpoint{}, err
	}
	head, exists, err := readCompactionHead(ctx, s.DB, p, conversationID)
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	if !exists {
		return CompactionCheckpoint{}, ErrCheckpointNotFound
	}
	ck, err := s.GetCheckpoint(ctx, p, head.checkpointID)
	if err != nil {
		return CompactionCheckpoint{}, err
	}
	if ck.InvalidatedAt != nil {
		// Defensive: invalidation clears the head; a stale read never
		// presents an invalidated checkpoint as active.
		return CompactionCheckpoint{}, ErrCheckpointNotFound
	}
	return ck, nil
}

// ListCheckpoints lists a conversation's checkpoints (metadata only —
// entries stay nil; GetCheckpoint carries the payload), sequence order,
// owner-scoped hidden ≡ missing. Invalidated checkpoints are INCLUDED
// (the lineage record survives; their markers read honestly).
func (s *HarnessStore) ListCheckpoints(ctx context.Context, p training.Principal, conversationID string) ([]CompactionCheckpoint, error) {
	if _, err := s.getConversation(ctx, s.DB, p, conversationID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT `+compactionCheckpointColumns+` FROM ai_compaction_checkpoints
		WHERE conversation_id=? AND household_id=? AND owner_user_id=?
		ORDER BY sequence ASC`,
		conversationID, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []CompactionCheckpoint
	for rows.Next() {
		var ck CompactionCheckpoint
		var parent sql.NullString
		var summary string
		var created string
		var invalidated sql.NullString
		var redacted int
		if err := rows.Scan(&ck.ID, &ck.ConversationID, &ck.Sequence, &parent,
			&ck.SourceStartSeq, &ck.SourceEndSeq, &ck.SourceDigest, &ck.SummarySchemaVersion,
			&ck.EstimatorVersion, &ck.Provider, &ck.Model, &ck.ShimID, &ck.ShimVersion, &summary,
			&ck.SummaryTokens, &ck.SourceTokens, &created, &invalidated, &ck.InvalidationReason, &redacted); err != nil {
			return nil, err
		}
		ck.ParentCheckpointID = parent.String
		ck.Summary = json.RawMessage(summary)
		ck.CreatedAt = parseTime(created)
		ck.Redacted = redacted == 1
		if invalidated.Valid && strings.TrimSpace(invalidated.String) != "" {
			t := parseTime(invalidated.String)
			ck.InvalidatedAt = &t
		}
		out = append(out, ck)
	}
	return out, rows.Err()
}

// ---------- source validation ----------

// ValidateCheckpointSources verifies every provenance ref of one
// checkpoint: it exists in its plane, is not redacted/deleted/
// superseded, and its hash matches where applicable (D5: "references
// must resolve to sources presented to the summarizer; unknown or
// invented references reject the checkpoint"). Record refs are
// shape-checked only — domain-record existence lives outside the ai
// plane (documented gap). An empty problem list = every ref resolves.
func (s *HarnessStore) ValidateCheckpointSources(ctx context.Context, p training.Principal, id string) ([]CompactionSourceProblem, error) {
	ck, err := s.getCheckpointRow(ctx, s.DB, p, id)
	if err != nil {
		return nil, err
	}
	entries, err := loadCheckpointEntries(ctx, s.DB, p, id)
	if err != nil {
		return nil, err
	}
	var problems []CompactionSourceProblem
	for _, e := range entries {
		for _, ref := range e.Provenance {
			resolved, reason := s.resolveSourceRef(ctx, s.DB, p, ref)
			if !resolved {
				problems = append(problems, CompactionSourceProblem{
					CheckpointID: ck.ID, EntryID: e.ID, Ref: ref, Reason: reason,
				})
			}
		}
	}
	return problems, nil
}

// resolveSourceRef resolves ONE ref against its plane (the validation +
// the precise-redaction guard's shared resolver). Returns (resolved,
// reason): reason is "" when the ref resolves, the honest "gone" label
// otherwise.
func (s *HarnessStore) resolveSourceRef(ctx context.Context, ex executor, p training.Principal, ref CompactionSourceRef) (bool, string) {
	switch ref.Kind {
	case CompactionSourceMessage:
		var content, convID string
		var seq int
		var redacted int
		err := ex.QueryRowContext(ctx, `
			SELECT content, conversation_id, seq, redacted FROM ai_messages
			WHERE id=? AND household_id=? AND owner_user_id=?`,
			ref.ID, p.HouseholdID, p.UserID).Scan(&content, &convID, &seq, &redacted)
		if errors.Is(err, sql.ErrNoRows) {
			return false, "message not found"
		}
		if err != nil {
			return false, "message lookup failed"
		}
		if redacted == 1 {
			return false, "message redacted"
		}
		if ref.ConversationID != "" && ref.ConversationID != convID {
			return false, "message conversation mismatch"
		}
		if ref.MessageSeq > 0 && ref.MessageSeq != seq {
			return false, "message seq mismatch"
		}
		if ref.Hash != "" && ref.Hash != contentHash(content) {
			return false, "message hash mismatch"
		}
		return true, ""
	case CompactionSourceToolResult:
		runID, seqRaw, ok := strings.Cut(ref.ID, ":")
		if !ok || runID == "" {
			return false, "malformed tool_result ref (want <run_id>:<seq>)"
		}
		callSeq, cerr := strconv.Atoi(seqRaw)
		if cerr != nil || callSeq < 1 {
			return false, "malformed tool_result seq"
		}
		var result string
		err := ex.QueryRowContext(ctx, `
			SELECT result FROM ai_tool_calls
			WHERE run_id=? AND seq=? AND household_id=? AND owner_user_id=?`,
			runID, callSeq, p.HouseholdID, p.UserID).Scan(&result)
		if errors.Is(err, sql.ErrNoRows) {
			return false, "tool result not found"
		}
		if err != nil {
			return false, "tool result lookup failed"
		}
		if strings.TrimSpace(result) == "" {
			return false, "tool result purged"
		}
		return true, ""
	case CompactionSourceEvidence:
		// The global KB: a claim id OR a source key resolves (no owner
		// scope — research is not personal data).
		var n int
		err := ex.QueryRowContext(ctx, `
			SELECT (SELECT COUNT(*) FROM ai_evidence_claims WHERE id=?)
			     + (SELECT COUNT(*) FROM ai_evidence_sources WHERE key=?)`,
			ref.ID, ref.ID).Scan(&n)
		if err != nil {
			return false, "evidence lookup failed"
		}
		if n == 0 {
			return false, "evidence not found"
		}
		return true, ""
	case CompactionSourceMemory:
		var status, statement string
		err := ex.QueryRowContext(ctx, `
			SELECT status, statement FROM ai_memory_items
			WHERE id=? AND household_id=? AND owner_user_id=?`,
			ref.ID, p.HouseholdID, p.UserID).Scan(&status, &statement)
		if errors.Is(err, sql.ErrNoRows) {
			return false, "memory not found"
		}
		if err != nil {
			return false, "memory lookup failed"
		}
		switch status {
		case MemoryStatusDeleted, MemoryStatusSuperseded, MemoryStatusRejected:
			return false, "memory " + status
		}
		if ref.Hash != "" && ref.Hash != contentHash(statement) {
			return false, "memory hash mismatch"
		}
		return true, ""
	case CompactionSourceRecord:
		// The domain plane owns record existence (finance/health/
		// training records) — outside the ai package. Shape-validated
		// at create; treated as resolving here (documented gap).
		return true, ""
	default:
		return false, "unknown ref kind"
	}
}

// ---------- invalidation ----------

// descendantCheckpointIDs walks the lineage BELOW root (BFS over parent
// pointers, owner-scoped; excludes the root itself). The chain is linear
// (every parent is the head at its create time), so the walk is short.
func (s *HarnessStore) descendantCheckpointIDs(ctx context.Context, ex executor, p training.Principal, rootID string) ([]string, error) {
	var out []string
	seen := map[string]bool{rootID: true}
	frontier := []string{rootID}
	for len(frontier) > 0 {
		args := make([]any, 0, len(frontier)+3)
		placeholders := make([]string, 0, len(frontier))
		for _, id := range frontier {
			placeholders = append(placeholders, "?")
			args = append(args, id)
		}
		args = append(args, p.HouseholdID, p.UserID)
		rows, err := ex.QueryContext(ctx, `
			SELECT id FROM ai_compaction_checkpoints
			WHERE parent_checkpoint_id IN (`+strings.Join(placeholders, ",")+`)
			  AND household_id=? AND owner_user_id=?`,
			args...)
		if err != nil {
			return nil, err
		}
		var next []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			if !seen[id] {
				seen[id] = true
				out = append(out, id)
				next = append(next, id)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
		frontier = next
	}
	return out, nil
}

// purgeCheckpointsLocked marks the given checkpoints invalidated (the
// root + every descendant the caller computed), purges their derived
// payload text IMMEDIATELY (summary → '{}', entry text → ” with the
// redacted marker) and clears the head when the head's checkpoint is
// among them. Token counts are accounting metadata — they survive.
// Runs inside the caller's tx.
func (s *HarnessStore) purgeCheckpointsLocked(ctx context.Context, ex executor, p training.Principal, ids []string, conversationID, reason string, now time.Time) error {
	ph := make([]string, len(ids))
	inArgs := make([]any, 0, len(ids))
	for i, id := range ids {
		ph[i] = "?"
		inArgs = append(inArgs, id)
	}
	inClause := strings.Join(ph, ",")
	scopeArgs := append(append([]any{}, inArgs...), p.HouseholdID, p.UserID)
	if _, err := ex.ExecContext(ctx, `
		UPDATE ai_compaction_checkpoints
		SET invalidated_at=?, invalidation_reason=?, redacted=1, summary='{}'
		WHERE id IN (`+inClause+`) AND household_id=? AND owner_user_id=?
		  AND invalidated_at IS NULL`,
		append([]any{fmtTime(now), reason}, scopeArgs...)...); err != nil {
		return err
	}
	if _, err := ex.ExecContext(ctx, `
		UPDATE ai_compaction_entries SET text='', redacted=1
		WHERE checkpoint_id IN (`+inClause+`) AND household_id=? AND owner_user_id=?
		  AND redacted=0`,
		scopeArgs...); err != nil {
		return err
	}
	// The head leaves when its checkpoint is among the invalidated set
	// (the chain is linear: an ancestor's invalidation cascades to the
	// head's own checkpoint).
	if _, err := ex.ExecContext(ctx, `
		DELETE FROM ai_compaction_head
		WHERE checkpoint_id IN (`+inClause+`) AND household_id=? AND owner_user_id=?
		  AND conversation_id=?`,
		append(append([]any{}, scopeArgs...), conversationID)...); err != nil {
		return err
	}
	return nil
}

// InvalidateCheckpoint invalidates one checkpoint AND ALL its descendants
// (the conservative default, D5): every derived payload text is purged
// immediately, the markers are stamped with the reason, and the head is
// cleared when it leaves. Idempotent: an already-invalidated checkpoint
// is a no-op (its recorded reason stands). Runs in one tx — a failed
// invalidation leaves the plane intact.
func (s *HarnessStore) InvalidateCheckpoint(ctx context.Context, p training.Principal, id, reason string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	ck, err := s.getCheckpointRow(ctx, tx, p, id)
	if err != nil {
		return err
	}
	if ck.InvalidatedAt != nil {
		return nil // idempotent: the record + its original reason stand.
	}
	if strings.TrimSpace(reason) == "" {
		reason = "invalidated"
	}
	desc, err := s.descendantCheckpointIDs(ctx, tx, p, id)
	if err != nil {
		return err
	}
	if err := s.purgeCheckpointsLocked(ctx, tx, p, append([]string{id}, desc...), ck.ConversationID, strings.TrimSpace(reason), now); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, "ai.compaction.invalidate", p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

// RedactCheckpointEntry is the PRECISE entry-level redaction (D5: "an
// entry is redacted only when its provenance makes precise removal safe
// and cannot leave residual content"). Fail-closed guards, all enforced
// in one tx:
//
//   - the checkpoint must be live (invalidated checkpoints are purged
//     whole — nothing left to redact precisely);
//   - EVERY ref of the entry must no longer resolve (the source check
//     the caller ran — the store re-verifies: a still-resolving ref
//     means residual content would linger);
//   - NO live descendant may carry the same entry id (a descendant that
//     carried the entry forward depends on it — the whole-checkpoint
//     invalidation is the honest fallback there).
//
// Anything else is ErrValidation; the fallback whole invalidation is
// InvalidateCheckpoint. On success the entry's text is purged with the
// redacted marker — the provenance rows survive as the record — and the
// checkpoint STAYS active for its other entries.
func (s *HarnessStore) RedactCheckpointEntry(ctx context.Context, p training.Principal, checkpointID, entryID string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	ck, err := s.getCheckpointRow(ctx, tx, p, checkpointID)
	if err != nil {
		return err
	}
	if ck.InvalidatedAt != nil {
		return fmt.Errorf("%w: checkpoint %q is already invalidated — nothing to redact precisely", ErrValidation, checkpointID)
	}
	entries, err := loadCheckpointEntries(ctx, tx, p, checkpointID)
	if err != nil {
		return err
	}
	var target *CompactionEntry
	for i := range entries {
		if entries[i].ID == entryID {
			target = &entries[i]
			break
		}
	}
	if target == nil {
		return fmt.Errorf("%w: entry %q not in checkpoint %q", ErrValidation, entryID, checkpointID)
	}
	// Guard 1: every ref must be gone (the source check, re-verified).
	for _, ref := range target.Provenance {
		if resolved, _ := s.resolveSourceRef(ctx, tx, p, ref); resolved {
			return fmt.Errorf("%w: entry %q ref %s:%s still resolves — precise redaction would leave residual content", ErrValidation, entryID, ref.Kind, ref.ID)
		}
	}
	// Guard 2: no live descendant carries the entry forward.
	desc, err := s.descendantCheckpointIDs(ctx, tx, p, checkpointID)
	if err != nil {
		return err
	}
	for _, descID := range desc {
		descEntries, err := loadCheckpointEntries(ctx, tx, p, descID)
		if err != nil {
			return err
		}
		for _, de := range descEntries {
			if de.ID == entryID {
				return fmt.Errorf("%w: descendant checkpoint %q carries entry %q — whole invalidation is the honest fallback", ErrValidation, descID, entryID)
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_compaction_entries SET text='', redacted=1
		WHERE checkpoint_id=? AND entry_id=? AND household_id=? AND owner_user_id=? AND redacted=0`,
		checkpointID, entryID, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, "ai.compaction.redact", p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------- source-deletion propagation ----------

// propagateSourceInvalidation is the deletion/supersession walker
// (D5): the live checkpoints citing source (kind, refID) are found
// through the provenance index; for each, every affected entry is
// examined —
//
//   - if EVERY affected entry's refs are ALL gone AND no live descendant
//     carries any affected entry id → PRECISE entry redaction (the
//     checkpoint stays active for its other entries);
//   - otherwise → the CONSERVATIVE whole-checkpoint invalidation with
//     all descendants (the default).
//
// A source that still resolves changes nothing (the walk is a no-op —
// the callers stamp the source's marker BEFORE calling). Runs inside
// the caller's tx so the resolver reads the marker honestly.
func (s *HarnessStore) propagateSourceInvalidation(ctx context.Context, ex executor, p training.Principal, kind, refID string, now time.Time) error {
	// The trigger check: the source itself must be gone (redacted,
	// purged, superseded, deleted, missing). A live source propagates
	// nothing — the walk exists for deletion/supersession, not for
	// every citation.
	ref := CompactionSourceRef{Kind: kind, ID: refID}
	if resolved, _ := s.resolveSourceRef(ctx, ex, p, ref); resolved {
		return nil
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT DISTINCT c.id FROM ai_compaction_checkpoints c
		JOIN ai_compaction_provenance pv
			ON pv.checkpoint_id=c.id AND pv.household_id=c.household_id
			AND pv.owner_user_id=c.owner_user_id
		WHERE pv.ref_kind=? AND pv.ref_id=?
		  AND c.household_id=? AND c.owner_user_id=? AND c.invalidated_at IS NULL
		ORDER BY c.sequence ASC`,
		kind, refID, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	for _, id := range ids {
		ck, err := s.getCheckpointRow(ctx, ex, p, id)
		if err != nil {
			if errors.Is(err, ErrCheckpointNotFound) {
				continue
			}
			return err
		}
		if ck.InvalidatedAt != nil {
			continue // a preceding whole-invalidation in this walk purged it.
		}
		entries, err := loadCheckpointEntries(ctx, ex, p, id)
		if err != nil {
			return err
		}
		var affected []CompactionEntry
		for _, e := range entries {
			for _, ref := range e.Provenance {
				if ref.Kind == kind && ref.ID == refID {
					affected = append(affected, e)
					break
				}
			}
		}
		if len(affected) == 0 {
			continue
		}
		// Precise iff every affected entry's refs are ALL gone...
		precise := true
		for _, e := range affected {
			for _, ref := range e.Provenance {
				if resolved, _ := s.resolveSourceRef(ctx, ex, p, ref); resolved {
					precise = false
					break
				}
			}
			if !precise {
				break
			}
		}
		// ...AND no live descendant carries any affected entry id.
		var desc []string
		if precise {
			desc, err = s.descendantCheckpointIDs(ctx, ex, p, id)
			if err != nil {
				return err
			}
		outer:
			for _, descID := range desc {
				descEntries, derr := loadCheckpointEntries(ctx, ex, p, descID)
				if derr != nil {
					return derr
				}
				for _, de := range descEntries {
					for _, ae := range affected {
						if de.ID == ae.ID {
							precise = false
							break outer
						}
					}
				}
			}
		}
		if precise {
			for _, e := range affected {
				if _, err := ex.ExecContext(ctx, `
					UPDATE ai_compaction_entries SET text='', redacted=1
					WHERE checkpoint_id=? AND entry_id=? AND household_id=? AND owner_user_id=? AND redacted=0`,
					id, e.ID, p.HouseholdID, p.UserID); err != nil {
					return err
				}
			}
			continue
		}
		// The conservative default: the whole checkpoint + descendants.
		if desc == nil {
			desc, err = s.descendantCheckpointIDs(ctx, ex, p, id)
			if err != nil {
				return err
			}
		}
		reason := fmt.Sprintf("source %s:%s invalidated", kind, refID)
		if err := s.purgeCheckpointsLocked(ctx, ex, p, append([]string{id}, desc...), ck.ConversationID, reason, now); err != nil {
			return err
		}
	}
	return nil
}

// InvalidateMemorySource is the memory plane's propagation hook (D5:
// "dependent context references — including Personal Context refs that
// contributed to summarized turns — propagate invalidation so Personal
// Context deletion cannot be bypassed through a summary"). Supersession
// (ReviseMemory/ApproveMemory), rejection and deletion of one memory
// item invalidate the checkpoints citing it — precisely when safe,
// conservatively otherwise. The memory planes own their own txs
// (memory_decisions.go — ApproveMemory, ReviseMemory, DeleteMemory);
// their wiring calls the locked walker inside those txs. This exported
// form opens its own tx for standalone calls (and for the unwired
// paths today).
func (s *HarnessStore) InvalidateMemorySource(ctx context.Context, p training.Principal, itemID string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMemory, itemID, now); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, "ai.compaction.memory_invalidate", p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}
