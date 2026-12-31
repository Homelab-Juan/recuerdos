package ai

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// ---------- memory decisions (approve / reject / revise / delete) ----------

// The ai_idempotency operations of the memory plane (the reuse pattern:
// no new idempotency table — migration 00014's ai_idempotency carries
// them like ai.run.start / ai.proposal.resolve).
const (
	harnessMemoryCaptureOperation = "ai.memory.capture"
	harnessMemoryApproveOperation = "ai.memory.approve"
	harnessMemoryRejectOperation  = "ai.memory.reject"
	harnessMemoryReviseOperation  = "ai.memory.revise"
	harnessMemoryDeleteOperation  = "ai.memory.delete"
)

// fingerprintMemoryDecision is the decision idempotency fingerprint: the
// action + the item (the revise path adds the payload's own fingerprint
// — the same key with a different edit is a reuse conflict, the
// proposal-decide rule).
func fingerprintMemoryDecision(action, id string, payloadFP ...string) string {
	joined := action + "\x00" + id
	if len(payloadFP) > 0 {
		joined += "\x00" + payloadFP[0]
	}
	h := sha256.Sum256([]byte(joined))
	return hex.EncodeToString(h[:])
}

// memoryReplay probes the decision idempotency record before any
// mutation (the LookupRunStart pattern): a replayed key with the same
// fingerprint returns the recorded result; a different fingerprint is
// ErrIdempotencyReuse.
func (s *HarnessStore) memoryReplay(ctx context.Context, tx *sql.Tx, p training.Principal,
	operation, id, key, fingerprint string) (AiMemoryItem, bool, error) {
	prevFP, prevID, found, err := s.idemLookup(ctx, tx, p.UserID, operation, key)
	if err != nil || !found {
		return AiMemoryItem{}, found, err
	}
	if prevFP != fingerprint {
		return AiMemoryItem{}, false, ErrIdempotencyReuse
	}
	item, err := getMemoryRow(ctx, tx, p, prevID)
	if err != nil {
		return AiMemoryItem{}, false, err
	}
	return item, true, nil
}

// ApproveMemory is the §1.9 approval surface over a pending item: a NEW
// user_declared LIVE revision linked to the inferred source — the origin
// flips via a new revision, never mutation (§1.6). The pending row is
// superseded and its text purged (M3 default 2: no history-permission
// mechanism exists, so the purge branch is the only one); the new
// revision carries the topic/kind/structure over with origin
// user_declared, confidence NULL (asserted — approval never inherits
// confidence, §1.5) and the source's visibility (inferred items are
// private). Provenance is preserved: the run/conversation/message/tool
// refs carry over, linking the asserted revision to its inferred source.
func (s *HarnessStore) ApproveMemory(ctx context.Context, p training.Principal, id, key string, now time.Time) (AiMemoryItem, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return AiMemoryItem{}, ErrIdempotencyKeyReq
	}
	fingerprint := fingerprintMemoryDecision("approve", id)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if item, replayed, err := s.memoryReplay(ctx, tx, p, harnessMemoryApproveOperation, id, key, fingerprint); err != nil {
		return AiMemoryItem{}, err
	} else if replayed {
		if err := tx.Commit(); err != nil {
			return AiMemoryItem{}, err
		}
		return item, nil
	}

	item, err := getMemoryRow(ctx, tx, p, id)
	if err != nil {
		if errors.Is(err, ErrMemoryNotFound) {
			return AiMemoryItem{}, err
		}
		return AiMemoryItem{}, err
	}
	if item.Status != MemoryStatusPending {
		return AiMemoryItem{}, fmt.Errorf("%w: only a pending item can be approved (status %q)", ErrMemoryNotDecidable, item.Status)
	}

	newID := newID()
	rev, err := nextMemoryRevision(ctx, tx, p.HouseholdID, p.UserID, item.TopicKey)
	if err != nil {
		return AiMemoryItem{}, err
	}
	// The pending row: superseded, text purged (the purge branch), linked
	// forward. It was pending — never in the FTS index (live-only).
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_memory_items SET status='superseded', statement='', details='{}',
			entity_refs='[]', superseded_by=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status='pending'`,
		newID, fmtTime(now), id, p.HouseholdID, p.UserID); err != nil {
		return AiMemoryItem{}, err
	}
	// The new user_declared revision: the structure carries over, the
	// origin flips, confidence is never inherited, provenance preserved.
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_memory_items (id, household_id, owner_user_id, topic_key, kind,
			status, revision, origin, confidence, visibility, statement, details,
			domain_scope, entity_refs, valid_from, valid_until, supersedes,
			source_kind, source_run_id, source_conversation_id, source_message_id,
			source_tool, recorded_at, updated_at)
		VALUES (?,?,?,?,?, 'live', ?, 'user_declared', NULL, ?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?)`,
		newID, p.HouseholdID, p.UserID, item.TopicKey, item.Kind, rev,
		item.Visibility, item.Statement, mustJSON(orNilMap(item.Details)),
		item.DomainScope, mustJSON(orEmpty(item.EntityRefs)),
		timePtr(item.ValidFrom), timePtr(item.ValidUntil), id,
		item.SourceKind, item.SourceRunID, item.SourceConversationID,
		item.SourceMessageID, item.SourceTool, fmtTime(now), fmtTime(now)); err != nil {
		return AiMemoryItem{}, err
	}
	if err := insertMemoryFts(ctx, tx, newID, item.Statement); err != nil {
		return AiMemoryItem{}, err
	}
	if err := commitAuditTx(ctx, tx, harnessMemoryApproveOperation, p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessMemoryApproveOperation, key, fingerprint, newID, now); err != nil {
		return AiMemoryItem{}, err
	}
	// ADR 0032 D5: the pending row is superseded — a dead provenance
	// source. Propagate INSIDE this tx (the supersession marker above is
	// already stamped, so the resolver reads it honestly): checkpoints
	// citing the superseded revision invalidate (precisely or
	// conservatively). The common approval shape — nothing cited the
	// inferred row, the memory simply becomes live under the new
	// revision — walks to a no-op.
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMemory, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return getMemoryRow(ctx, s.DB, p, newID)
}

// RejectMemory is the terminal rejection: over a pending item (the
// review queue's "no") and over a conflicting LIVE pair (the review
// surface resolves a conflict by rejecting one row — the other stands;
// nothing is silently overwritten). The row is the record: status
// rejected, text kept, FTS purged (the live-only invariant).
func (s *HarnessStore) RejectMemory(ctx context.Context, p training.Principal, id, key string, now time.Time) (AiMemoryItem, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return AiMemoryItem{}, ErrIdempotencyKeyReq
	}
	fingerprint := fingerprintMemoryDecision("reject", id)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if item, replayed, err := s.memoryReplay(ctx, tx, p, harnessMemoryRejectOperation, id, key, fingerprint); err != nil {
		return AiMemoryItem{}, err
	} else if replayed {
		if err := tx.Commit(); err != nil {
			return AiMemoryItem{}, err
		}
		return item, nil
	}

	item, err := getMemoryRow(ctx, tx, p, id)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if item.Status != MemoryStatusPending && item.Status != MemoryStatusLive {
		return AiMemoryItem{}, fmt.Errorf("%w: only a pending or live item can be rejected (status %q)", ErrMemoryNotDecidable, item.Status)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_memory_items SET status='rejected', updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status IN ('pending','live')`,
		fmtTime(now), id, p.HouseholdID, p.UserID); err != nil {
		return AiMemoryItem{}, err
	}
	if item.Status == MemoryStatusLive {
		if err := deleteMemoryFts(ctx, tx, id); err != nil {
			return AiMemoryItem{}, err
		}
	}
	if err := commitAuditTx(ctx, tx, harnessMemoryRejectOperation, p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessMemoryRejectOperation, key, fingerprint, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	// ADR 0032 D5: rejection removes the pending/live source — the row
	// stays as the record (text kept), but the ref no longer resolves.
	// Propagate INSIDE this tx so checkpoints citing it cannot survive
	// the rejection through a summary.
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMemory, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return getMemoryRow(ctx, s.DB, p, id)
}

// ReviseMemory is the owner's edit of a LIVE item — the deletion
// table's edit/supersession row: an immutable new revision, the old one
// immediately excluded (status superseded, text purged per M3 default 2,
// linked forward), FTS purged and re-indexed for the new revision. The
// new revision is user_declared and asserted (confidence NULL); the
// topic never changes (a revision edits one item, it never renames its
// topic); provenance carries over (linked to the source).
func (s *HarnessStore) ReviseMemory(ctx context.Context, p training.Principal, id string, in MemoryItemInput, key string, now time.Time) (AiMemoryItem, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return AiMemoryItem{}, ErrIdempotencyKeyReq
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()

	old, err := getMemoryRow(ctx, tx, p, id)
	if err != nil {
		return AiMemoryItem{}, err
	}
	// The topic is the old row's; the fingerprint covers the edit's
	// content (same key + a different edit is a reuse conflict). An
	// empty domain scope in the edit carries the old row's over (the
	// owner edits the content, not the scope label).
	in.TopicKey = old.TopicKey
	if strings.TrimSpace(in.DomainScope) == "" {
		in.DomainScope = old.DomainScope
	}
	if err := validateMemoryInput(&in); err != nil {
		return AiMemoryItem{}, err
	}
	fingerprint := fingerprintMemoryDecision("revise", id, fingerprintMemoryInput(in))
	if item, replayed, err := s.memoryReplay(ctx, tx, p, harnessMemoryReviseOperation, id, key, fingerprint); err != nil {
		return AiMemoryItem{}, err
	} else if replayed {
		if err := tx.Commit(); err != nil {
			return AiMemoryItem{}, err
		}
		return item, nil
	}
	if old.Status != MemoryStatusLive {
		return AiMemoryItem{}, fmt.Errorf("%w: only a live item can be revised (status %q)", ErrMemoryNotDecidable, old.Status)
	}

	newID := newID()
	rev, err := nextMemoryRevision(ctx, tx, p.HouseholdID, p.UserID, old.TopicKey)
	if err != nil {
		return AiMemoryItem{}, err
	}
	// The old revision: immediately excluded — superseded, text purged
	// (the purge branch), FTS purged (live-only invariant).
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_memory_items SET status='superseded', statement='', details='{}',
			entity_refs='[]', superseded_by=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND status='live'`,
		newID, fmtTime(now), id, p.HouseholdID, p.UserID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := deleteMemoryFts(ctx, tx, id); err != nil {
		return AiMemoryItem{}, err
	}
	// The new user_declared revision: the owner's asserted edit.
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_memory_items (id, household_id, owner_user_id, topic_key, kind,
			status, revision, origin, confidence, visibility, statement, details,
			domain_scope, entity_refs, valid_from, valid_until, supersedes,
			source_kind, source_run_id, source_conversation_id, source_message_id,
			source_tool, recorded_at, updated_at)
		VALUES (?,?,?,?,?, 'live', ?, 'user_declared', NULL, ?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?)`,
		newID, p.HouseholdID, p.UserID, old.TopicKey, in.Kind, rev,
		old.Visibility, in.Statement, mustJSON(orNilMap(in.Details)),
		in.DomainScope, mustJSON(orEmpty(in.EntityRefs)),
		timePtr(in.ValidFrom), timePtr(in.ValidUntil), id,
		old.SourceKind, old.SourceRunID, old.SourceConversationID,
		old.SourceMessageID, old.SourceTool, fmtTime(now), fmtTime(now)); err != nil {
		return AiMemoryItem{}, err
	}
	if err := insertMemoryFts(ctx, tx, newID, in.Statement); err != nil {
		return AiMemoryItem{}, err
	}
	if err := commitAuditTx(ctx, tx, harnessMemoryReviseOperation, p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessMemoryReviseOperation, key, fingerprint, newID, now); err != nil {
		return AiMemoryItem{}, err
	}
	// ADR 0032 D5: the old revision is superseded and purged — summaries
	// that used it must not survive through compaction. Propagate INSIDE
	// this tx (the supersession + FTS purge above are already stamped):
	// precise entry redaction when safe, conservative whole-checkpoint +
	// descendant invalidation otherwise.
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMemory, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return getMemoryRow(ctx, s.DB, p, newID)
}

// DeleteMemory is the deletion table's memory row (§3): the item, ALL
// its revisions and text; its FTS rows; only NON-CONTENT deletion
// markers remain, for propagation (fail-closed snapshots, derivative
// invalidation). The topic's whole revision chain is marked deleted
// (statement/details/entity_refs purged, deleted_at stamped); FTS rows
// purged; dependency-linked PENDING proposals carrying a capture_memory
// change on the topic are marked stale (the capture would resurrect a
// deleted topic — the card is labelled, retry starts a new run). The
// conversation is untouched: the user may delete memory without
// deleting the conversation.
func (s *HarnessStore) DeleteMemory(ctx context.Context, p training.Principal, id, key string, now time.Time) (AiMemoryItem, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return AiMemoryItem{}, ErrIdempotencyKeyReq
	}
	fingerprint := fingerprintMemoryDecision("delete", id)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiMemoryItem{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if item, replayed, err := s.memoryReplay(ctx, tx, p, harnessMemoryDeleteOperation, id, key, fingerprint); err != nil {
		return AiMemoryItem{}, err
	} else if replayed {
		if err := tx.Commit(); err != nil {
			return AiMemoryItem{}, err
		}
		return item, nil
	}

	item, err := getMemoryRow(ctx, tx, p, id)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if item.Status != MemoryStatusPending && item.Status != MemoryStatusLive {
		// A deleted marker (or a settled row) left normal reads: hidden ≡ missing.
		return AiMemoryItem{}, ErrMemoryNotFound
	}

	// The topic's revision ids (markers included — they are the
	// propagation record; their FTS rows go with them).
	rows, err := tx.QueryContext(ctx, `
		SELECT id FROM ai_memory_items
		WHERE household_id=? AND owner_user_id=? AND topic_key=?`,
		p.HouseholdID, p.UserID, item.TopicKey)
	if err != nil {
		return AiMemoryItem{}, err
	}
	var chainIDs []string
	for rows.Next() {
		var rowID string
		if err := rows.Scan(&rowID); err != nil {
			rows.Close()
			return AiMemoryItem{}, err
		}
		chainIDs = append(chainIDs, rowID)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return AiMemoryItem{}, err
	}

	// The markers: status deleted, content purged, deleted_at stamped.
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_memory_items SET status='deleted', statement='', details='{}',
			entity_refs='[]', deleted_at=?, updated_at=?
		WHERE household_id=? AND owner_user_id=? AND topic_key=? AND status IN ('pending','live')`,
		fmtTime(now), fmtTime(now), p.HouseholdID, p.UserID, item.TopicKey); err != nil {
		return AiMemoryItem{}, err
	}
	for _, chainID := range chainIDs {
		if err := deleteMemoryFts(ctx, tx, chainID); err != nil {
			return AiMemoryItem{}, err
		}
	}

	// Dependency-linked pending proposals: a capture_memory change on
	// the deleted topic would resurrect it — mark those proposals stale
	// (the mechanism the retraction path already uses; the UI labels
	// stale proposals, retry starts a new run).
	if err := s.staleCaptureProposals(ctx, tx, p, item.TopicKey); err != nil {
		return AiMemoryItem{}, err
	}

	if err := commitAuditTx(ctx, tx, harnessMemoryDeleteOperation, p.UserID, p.HouseholdID); err != nil {
		return AiMemoryItem{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, harnessMemoryDeleteOperation, key, fingerprint, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	// ADR 0032 D5: the item is deleted — a dead provenance source for
	// every checkpoint that cited it. Propagate INSIDE this tx (the
	// markers above are stamped): precise entry redaction when safe,
	// conservative whole-checkpoint + descendant invalidation otherwise.
	// Personal Context deletion cannot be bypassed through a summary.
	if err := s.propagateSourceInvalidation(ctx, tx, p, CompactionSourceMemory, id, now); err != nil {
		return AiMemoryItem{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiMemoryItem{}, err
	}
	return item, nil
}

// staleCaptureProposals marks the principal's PENDING proposals whose
// changes carry a capture_memory tool call on the given topic stale —
// the deletion table's "dependency-linked pending proposals are
// invalidated" row, through the mechanism the retraction path already
// owns. Matching is exact (parsed changes, not a JSON LIKE).
func (s *HarnessStore) staleCaptureProposals(ctx context.Context, tx *sql.Tx, p training.Principal, topicKey string) error {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, changes FROM ai_proposals
		WHERE household_id=? AND owner_user_id=? AND status='pending'`,
		p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	type staleRef struct {
		id string
	}
	var stale []staleRef
	for rows.Next() {
		var id, changesRaw string
		if err := rows.Scan(&id, &changesRaw); err != nil {
			rows.Close()
			return err
		}
		var changes []ProposedTool
		if json.Unmarshal([]byte(changesRaw), &changes) != nil {
			continue // an unreadable payload carries no capture change
		}
		for _, change := range changes {
			if change.Tool != "capture_memory" {
				continue
			}
			var args struct {
				Topic string `json:"topic"`
			}
			if json.Unmarshal(change.Args, &args) != nil {
				continue
			}
			if strings.TrimSpace(args.Topic) == topicKey {
				stale = append(stale, staleRef{id: id})
				break
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, ref := range stale {
		if _, err := tx.ExecContext(ctx, `
			UPDATE ai_proposals SET status='stale'
			WHERE id=? AND household_id=? AND owner_user_id=? AND status='pending'`,
			ref.id, p.HouseholdID, p.UserID); err != nil {
			return err
		}
	}
	return nil
}

func mustJSON(v any) string {
	raw, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(raw)
}

// ---------- memory reads ----------

// visibleMemoryWhere is the one visibility rule every read path shares
// (§1.6): the principal's OWN items, or SHARED items of other household
// members with attribution. Private items of other members are hidden ≡
// missing — never filtered after the fact (AGENTS §6).
const visibleMemoryWhere = `
	m.household_id=?
	AND ((m.owner_user_id=?) OR (m.owner_user_id!=? AND m.visibility=?))`

func visibleMemoryArgs(p training.Principal) []any {
	return []any{p.HouseholdID, p.UserID, p.UserID, MemoryVisibilityShared}
}

// GetMemory reads one memory item as the principal sees it: own pending/
// live items, or other members' shared LIVE items. Rejected,
// superseded, deleted and out-of-window items leave normal reads (§4
// invariant); hidden ≡ missing.
func (s *HarnessStore) GetMemory(ctx context.Context, p training.Principal, id string) (AiMemoryItem, error) {
	item, err := getVisibleMemoryRow(ctx, s.DB, p, id)
	if err != nil {
		return AiMemoryItem{}, err
	}
	if item.Status != MemoryStatusPending && item.Status != MemoryStatusLive {
		return AiMemoryItem{}, ErrMemoryNotFound
	}
	if memoryOutOfWindow(item, s.clock()) {
		return AiMemoryItem{}, ErrMemoryNotFound
	}
	if err := s.flagConflicts(ctx, p, []AiMemoryItem{item}); err != nil {
		return AiMemoryItem{}, err
	}
	return item, nil
}

// ListMemory lists the principal's reviewable memory: their OWN pending
// and live items (the review queue + the asserted items) plus OTHER
// members' shared LIVE items with attribution. Rejected/superseded/
// deleted rows leave normal reads; out-of-window items too. Order: the
// pending review queue first, then recorded_at DESC, id ASC (bounded).
func (s *HarnessStore) ListMemory(ctx context.Context, p training.Principal, limit int) ([]AiMemoryItem, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `
		SELECT m.id FROM ai_memory_items m
		WHERE`+visibleMemoryWhere+`
		AND ((m.owner_user_id=? AND m.status IN ('pending','live'))
			OR (m.owner_user_id!=? AND m.status='live'))
		AND (m.valid_from IS NULL OR m.valid_from<=?)
		AND (m.valid_until IS NULL OR m.valid_until>=?)
		ORDER BY (m.status='pending') DESC, m.recorded_at DESC, m.id ASC
		LIMIT ?`,
		append(visibleMemoryArgs(p),
			p.UserID, p.UserID, fmtTime(now), fmtTime(now), limit)...)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	out := make([]AiMemoryItem, 0, len(ids))
	for _, id := range ids {
		item, err := s.GetMemory(ctx, p, id)
		if err != nil {
			if errors.Is(err, ErrMemoryNotFound) {
				continue // a race with a concurrent decision: the row left normal reads
			}
			return nil, err
		}
		out = append(out, item)
	}
	if err := s.flagConflicts(ctx, p, out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetMemoryItems reads several items by id in one visible-scope query —
// the snapshot revalidation path (one query, not N). Markers INCLUDED
// (deleted/superseded/rejected rows are visible: revalidation needs the
// precise reason); no status/validity filter — revalidation applies
// those itself. Hidden ≡ missing for everything else.
func (s *HarnessStore) GetMemoryItems(ctx context.Context, p training.Principal, ids []string) (map[string]AiMemoryItem, error) {
	out := map[string]AiMemoryItem{}
	if len(ids) == 0 {
		return out, nil
	}
	args := make([]any, 0, len(ids)+4)
	placeholders := make([]string, 0, len(ids))
	for _, id := range ids {
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	args = append(args, visibleMemoryArgs(p)...)
	rows, err := s.DB.QueryContext(ctx, `
		SELECT `+memoryColumns+`
		FROM ai_memory_items m
		LEFT JOIN users u ON u.id = m.owner_user_id
		WHERE m.id IN (`+strings.Join(placeholders, ",")+`) AND`+visibleMemoryWhere,
		args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		item, err := scanMemoryItem(rows.Scan)
		if err != nil {
			return nil, err
		}
		out[item.ID] = item
	}
	return out, rows.Err()
}

// flagConflicts stamps the derived conflict flag: two live rows on one
// topic of one owner (a topic with a single live row is not a conflict;
// rejected/superseded/deleted rows never count).
func (s *HarnessStore) flagConflicts(ctx context.Context, p training.Principal, items []AiMemoryItem) error {
	if len(items) == 0 {
		return nil
	}
	owners := map[string]bool{}
	topics := map[string]bool{}
	for _, item := range items {
		owners[item.OwnerUserID] = true
		topics[item.TopicKey] = true
	}
	ownerList := make([]string, 0, len(owners))
	for o := range owners {
		ownerList = append(ownerList, o)
	}
	topicList := make([]string, 0, len(topics))
	for tk := range topics {
		topicList = append(topicList, tk)
	}
	args := append([]any{p.HouseholdID}, ownerList2any(ownerList)...)
	args = append(args, topicList2any(topicList)...)
	rows, err := s.DB.QueryContext(ctx, `
		SELECT owner_user_id, topic_key, COUNT(*) AS n FROM ai_memory_items
		WHERE household_id=? AND status='live'
			AND owner_user_id IN (`+placeholdersOf(len(ownerList))+`)
			AND topic_key IN (`+placeholdersOf(len(topicList))+`)
		GROUP BY owner_user_id, topic_key HAVING COUNT(*) > 1`,
		args...)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	conflicted := map[string]bool{}
	for rows.Next() {
		var owner, topic string
		var n int
		if err := rows.Scan(&owner, &topic, &n); err != nil {
			return err
		}
		conflicted[owner+"\x00"+topic] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range items {
		items[i].Conflicting = conflicted[items[i].OwnerUserID+"\x00"+items[i].TopicKey]
	}
	return nil
}

func ownerList2any(in []string) []any {
	out := make([]any, 0, len(in))
	for _, s := range in {
		out = append(out, s)
	}
	return out
}

func topicList2any(in []string) []any {
	out := make([]any, 0, len(in))
	for _, s := range in {
		out = append(out, s)
	}
	return out
}

func placeholdersOf(n int) string {
	ph := make([]string, n)
	for i := range ph {
		ph[i] = "?"
	}
	return strings.Join(ph, ",")
}

// ---------- retrieval (ADR 0028 §1.7) ----------

// MemoryBlockItems is the always-injected bounded deterministic block's
// source: the principal's OWN live items plus OTHER members' shared live
// items, validity-window filtered, CONFLICTING topics excluded (they
// surface for review instead — §1.3), ordered deterministically —
// user-declared first (asserted before suggested), then recorded_at
// DESC, id ASC. Bounded to MemoryBlockLimit (decision 8: a curated
// constant, like similarDefaultLimit). The egress rule decides WHETHER
// this runs (memoryEgressAllowed): an external provider without consent
// gets nothing (fail closed until U-20).
func (s *HarnessStore) MemoryBlockItems(ctx context.Context, p training.Principal, now time.Time) ([]AiMemoryItem, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT m.id FROM ai_memory_items m
		WHERE`+visibleMemoryWhere+`
		AND m.status='live'
		AND (m.valid_from IS NULL OR m.valid_from<=?)
		AND (m.valid_until IS NULL OR m.valid_until>=?)
		AND (SELECT COUNT(*) FROM ai_memory_items o
			WHERE o.household_id=m.household_id AND o.owner_user_id=m.owner_user_id
			  AND o.topic_key=m.topic_key AND o.status='live') = 1
		ORDER BY (m.origin='user_declared') DESC, m.recorded_at DESC, m.id ASC
		LIMIT ?`,
		append(visibleMemoryArgs(p), fmtTime(now), fmtTime(now), MemoryBlockLimit)...)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	out := make([]AiMemoryItem, 0, len(ids))
	for _, id := range ids {
		item, err := getVisibleMemoryRow(ctx, s.DB, p, id)
		if err != nil {
			if errors.Is(err, ErrMemoryNotFound) {
				continue // a race: the row left the block's scope
			}
			return nil, err
		}
		out = append(out, item)
	}
	return out, nil
}

// memoryFtsExpression is the shared house tokenizer (search.go's
// ftsExpression — ONE discipline for all three M5 corpora); the alias
// keeps the memory call sites reading as memory.
func memoryFtsExpression(query string) (string, bool) { return ftsExpression(query) }

// memoryPrefilter is the SQL prefilter that runs BEFORE the FTS
// ranking/limit (§1.7): the one visibility rule, status live, the
// validity window and the conflict exclusion. "The prefilter scopes by
// principal/visibility/validity; ranking narrows within it."
const memoryPrefilter = `
	SELECT m.id FROM ai_memory_items m
	WHERE m.household_id=?
	AND ((m.owner_user_id=?) OR (m.owner_user_id!=? AND m.visibility=?))
	AND m.status='live'
	AND (m.valid_from IS NULL OR m.valid_from<=?)
	AND (m.valid_until IS NULL OR m.valid_until>=?)
	AND (SELECT COUNT(*) FROM ai_memory_items o
		WHERE o.household_id=m.household_id AND o.owner_user_id=m.owner_user_id
		  AND o.topic_key=m.topic_key AND o.status='live') = 1`

// SearchMemory is the memory.search tool's store path: the SQL
// PREFILTER (the one visibility rule, status live, validity window,
// conflict exclusion) runs BEFORE the FTS5 ranking/limit — bm25 narrows
// within the prefiltered set, never outside it. Live-only FTS rows are
// the search surface: pending, rejected, superseded, expired, conflicting
// and deleted items can never surface. Ties break deterministically
// (bm25, then item id). Audited payload-free. Returns the matches and
// the prefiltered match total (the honest truncation basis).
func (s *HarnessStore) SearchMemory(ctx context.Context, p training.Principal, query string, limit int, now time.Time) ([]AiMemoryItem, int, error) {
	if limit <= 0 || limit > memorySearchMaxLimit {
		limit = memorySearchDefaultLimit
	}
	match, ok := memoryFtsExpression(query)
	if !ok {
		return nil, 0, nil
	}
	prefilterArgs := append(visibleMemoryArgs(p), fmtTime(now), fmtTime(now))

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = tx.Rollback() }()

	// The total: the same prefilter + match, no limit (the truncation
	// basis — the envelope's completeness label is honest about it).
	var total int
	err = tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM (`+memoryPrefilter+`) pf
		JOIN ai_memory_fts f ON f.item_id = pf.id
		WHERE ai_memory_fts MATCH ?`,
		append(append([]any{}, prefilterArgs...), match)...).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT pf.id FROM (`+memoryPrefilter+`) pf
		JOIN ai_memory_fts ON ai_memory_fts.item_id = pf.id
		WHERE ai_memory_fts MATCH ?
		ORDER BY bm25(ai_memory_fts), pf.id ASC
		LIMIT ?`,
		append(append([]any{}, prefilterArgs...), match, limit)...)
	if err != nil {
		return nil, 0, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, 0, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, 0, err
	}
	rows.Close()

	// Load the full rows (attribution + parsed payloads), preserving the
	// ranked order. The visible-scope read serves both scopes in one
	// query — the held tx never needs a second connection.
	out := make([]AiMemoryItem, 0, len(ids))
	for _, id := range ids {
		item, err := getVisibleMemoryRow(ctx, tx, p, id)
		if err != nil {
			if errors.Is(err, ErrMemoryNotFound) {
				continue // a race: the row left the prefilter
			}
			_ = tx.Rollback()
			return nil, 0, err
		}
		out = append(out, item)
	}
	// Payload-free audit: the search happened, never its content.
	if err := commitAuditTx(ctx, tx, "ai.memory.search", p.UserID, p.HouseholdID); err != nil {
		return nil, 0, err
	}
	if err := tx.Commit(); err != nil {
		return nil, 0, err
	}
	return out, total, nil
}

// ---------- the injected block + the capture tool's wire shape ----------

// buildMemoryBlock renders the always-injected bounded block (ADR 0028
// §1.7): one labelled line per item, in the store's deterministic order
// (user-declared first, recorded_at DESC, id ASC — MemoryBlockItems
// already bounds it to MemoryBlockLimit). The inferred label is visible
// to model and user (§1.9); shared items carry their attribution; the
// block never re-states confidence (a provisional label, not a fact the
// model should lean on) and never re-states visibility beyond the
// shared attribution.
func buildMemoryBlock(items []AiMemoryItem, viewer training.Principal) string {
	var b strings.Builder
	b.WriteString("Memory — what the person has confirmed or the AI inferred (bounded, asserted items first):\n")
	for _, it := range items {
		origin := "asserted"
		if it.Origin == MemoryOriginAIInferred {
			origin = "inferred"
		}
		attribution := ""
		if it.OwnerUserID != viewer.UserID && it.OwnerName != "" {
			attribution = " (shared by " + it.OwnerName + ")"
		}
		fmt.Fprintf(&b, "- [%s%s] %s: %s\n", origin, attribution, it.TopicKey, it.Statement)
	}
	return b.String()
}

// memoryToolArgs is capture_memory's wire shape (the snake_case harness
// convention): the model supplies the item's content; visibility/origin/
// status/confidence-shape are NOT model-controllable beyond the bounded
// confidence proposal (visibility is not even offered — §1.6: the AI
// cannot change it). The injected idempotency_key rides in the same
// object (unknown properties tolerated — the registry posture).
type memoryToolArgs struct {
	Topic       string         `json:"topic"`
	Kind        string         `json:"kind"`
	Statement   string         `json:"statement"`
	Details     map[string]any `json:"details"`
	DomainScope string         `json:"domain_scope"`
	EntityRefs  []string       `json:"entity_refs"`
	ValidFrom   *string        `json:"valid_from"`
	ValidUntil  *string        `json:"valid_until"`
	Confidence  *string        `json:"confidence"`
}

// memoryItemFromToolArgs parses one capture_memory change's canonical
// args into the creation input (the resolve path's seam). The store's
// validation boundary re-checks every bound — this parse only shapes.
func memoryItemFromToolArgs(args json.RawMessage) (MemoryItemInput, error) {
	var wire memoryToolArgs
	trimmed := bytes.TrimSpace(args)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		trimmed = json.RawMessage(`{}`)
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	if err := dec.Decode(&wire); err != nil {
		return MemoryItemInput{}, fmt.Errorf("%w: capture_memory arguments must be a JSON object", ErrValidation)
	}
	var trailing json.RawMessage
	if err := dec.Decode(&trailing); err == nil {
		return MemoryItemInput{}, fmt.Errorf("%w: capture_memory arguments must be a single JSON object", ErrValidation)
	}
	in := MemoryItemInput{
		TopicKey: wire.Topic, Kind: wire.Kind, Statement: wire.Statement,
		Details: wire.Details, DomainScope: wire.DomainScope,
		EntityRefs: wire.EntityRefs, Confidence: wire.Confidence,
	}
	var perr error
	in.ValidFrom, perr = parseMemoryDate("valid_from", wire.ValidFrom)
	if perr != nil {
		return MemoryItemInput{}, perr
	}
	in.ValidUntil, perr = parseMemoryDate("valid_until", wire.ValidUntil)
	if perr != nil {
		return MemoryItemInput{}, perr
	}
	return in, nil
}

// parseMemoryDate parses one optional YYYY-MM-DD wire date into a UTC
// instant (the schema's format hint; the registry's date posture).
func parseMemoryDate(prop string, raw *string) (*time.Time, error) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, nil
	}
	t, err := time.Parse(time.DateOnly, strings.TrimSpace(*raw))
	if err != nil {
		return nil, fmt.Errorf("%w: capture_memory argument %q must be a YYYY-MM-DD date", ErrValidation, prop)
	}
	return &t, nil
}
