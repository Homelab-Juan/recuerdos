// harness_review_store.go — the M7 background review records (ADR 0027
// D6; migration 00027).
//
// Owner-scoped like every plane — (household_id, owner_user_id) on
// every query; the partner's view is hidden ≡ missing
// (ErrReviewNotFound, the 404 at the route and the empty attach on the
// batch paths). One record per target: UNIQUE per
// (household, owner, target_kind, target_id) — the target IS the key
// (no idempotency row needed; recorded). A retry replaces a FAILED
// record; an ok record is replayed as-is (the request path never
// re-enqueues it).
//
// The audit is payload-free (the house pattern): ai.review.request at
// the EXPLICIT door (every request — enqueue or replay; the automatic
// proposal trigger is not a request and writes none) and
// ai.review.complete at every settle (the worker's record write and
// the queue-expiry refusal share one transaction — every settle is
// audited).
package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// The review audit operations (payload-free, the house pattern).
const (
	harnessReviewRequestOperation  = "ai.review.request"
	harnessReviewCompleteOperation = "ai.review.complete"
)

// ErrReviewNotFound is the hidden≡missing error: a review record the
// principal does not have (404 at the route; an absent attach on the
// batch paths — never an empty shell).
var ErrReviewNotFound = errors.New("ai: review not found")

// ReviewInput is one settle's payload: the record the worker (or the
// queue-expiry refusal) writes. State decides which fields are
// meaningful — ok carries the verdict + flags + note, failed carries
// the failure class; the model/version stamp rides every record that
// reached a provider.
type ReviewInput struct {
	TargetKind    string
	TargetID      string
	State         string
	Verdict       string
	Flags         []AiReviewFlag
	Note          string
	ProviderClass string
	ModelID       string
	FailureClass  string
}

// UpsertReview writes one review record + the payload-free
// ai.review.complete audit row in ONE transaction (the MCP upsert's
// pattern). UNIQUE per target: a retry replaces the failed record; the
// created_at of the first write stands (the record's age is the
// target's, not the attempt's).
func (s *HarnessStore) UpsertReview(ctx context.Context, p training.Principal, in ReviewInput, now time.Time) (AiReview, error) {
	flagsRaw := "[]"
	if len(in.Flags) > 0 {
		b, err := json.Marshal(in.Flags)
		if err != nil {
			return AiReview{}, err
		}
		flagsRaw = string(b)
	}

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiReview{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_reviews
		(id, household_id, owner_user_id, target_kind, target_id, state,
		 verdict, flags, note, provider_class, model_id, failure_class,
		 created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT (household_id, owner_user_id, target_kind, target_id) DO UPDATE SET
			state=excluded.state, verdict=excluded.verdict, flags=excluded.flags,
			note=excluded.note, provider_class=excluded.provider_class,
			model_id=excluded.model_id, failure_class=excluded.failure_class,
			updated_at=excluded.updated_at`,
		newID(), p.HouseholdID, p.UserID, in.TargetKind, in.TargetID, in.State,
		in.Verdict, flagsRaw, in.Note, in.ProviderClass, in.ModelID, in.FailureClass,
		fmtTime(now), fmtTime(now)); err != nil {
		return AiReview{}, err
	}
	if err := commitAuditTx(ctx, tx, harnessReviewCompleteOperation, p.UserID, p.HouseholdID); err != nil {
		return AiReview{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiReview{}, err
	}
	return s.GetReview(ctx, p, in.TargetKind, in.TargetID)
}

// GetReview reads one review record, owner-scoped (hidden ≡ missing).
func (s *HarnessStore) GetReview(ctx context.Context, p training.Principal, targetKind, targetID string) (AiReview, error) {
	var rev AiReview
	var flagsRaw, created, updated string
	err := s.DB.QueryRowContext(ctx, `
		SELECT id, target_kind, target_id, state, verdict, flags, note,
		       provider_class, model_id, failure_class, created_at, updated_at
		FROM ai_reviews
		WHERE household_id=? AND owner_user_id=? AND target_kind=? AND target_id=?`,
		p.HouseholdID, p.UserID, targetKind, targetID).
		Scan(&rev.ID, &rev.TargetKind, &rev.TargetID, &rev.State, &rev.Verdict,
			&flagsRaw, &rev.Note, &rev.ProviderClass, &rev.ModelID, &rev.FailureClass,
			&created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return AiReview{}, ErrReviewNotFound
	}
	if err != nil {
		return AiReview{}, err
	}
	rev.Flags = decodeReviewFlags(flagsRaw)
	rev.CreatedAt = parseTime(created)
	rev.UpdatedAt = parseTime(updated)
	return rev, nil
}

// ReviewsForProposals batch-attaches review records to proposals (the
// list/detail surface): ONE owner-scoped query, keyed by proposal id —
// a proposal without a record simply has no key (absent ≡ hidden).
func (s *HarnessStore) ReviewsForProposals(ctx context.Context, p training.Principal, ids []string) (map[string]AiReview, error) {
	return s.reviewsForTargets(ctx, p, ReviewTargetProposal, ids)
}

// ReviewsForRuns batch-attaches review records to runs (the run DTO
// surface): ONE owner-scoped query, keyed by run id.
func (s *HarnessStore) ReviewsForRuns(ctx context.Context, p training.Principal, ids []string) (map[string]AiReview, error) {
	return s.reviewsForTargets(ctx, p, ReviewTargetRun, ids)
}

func (s *HarnessStore) reviewsForTargets(ctx context.Context, p training.Principal, targetKind string, ids []string) (map[string]AiReview, error) {
	out := map[string]AiReview{}
	if len(ids) == 0 {
		return out, nil
	}
	args := make([]any, 0, len(ids)+3)
	placeholders := make([]string, 0, len(ids))
	for _, id := range ids {
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	args = append(args, p.HouseholdID, p.UserID)
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, target_kind, target_id, state, verdict, flags, note,
		       provider_class, model_id, failure_class, created_at, updated_at
		FROM ai_reviews
		WHERE target_kind=? AND target_id IN (`+strings.Join(placeholders, ",")+`)
		  AND household_id=? AND owner_user_id=?`,
		append([]any{targetKind}, args...)...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var rev AiReview
		var flagsRaw, created, updated string
		if err := rows.Scan(&rev.ID, &rev.TargetKind, &rev.TargetID, &rev.State,
			&rev.Verdict, &flagsRaw, &rev.Note, &rev.ProviderClass, &rev.ModelID,
			&rev.FailureClass, &created, &updated); err != nil {
			return nil, err
		}
		rev.Flags = decodeReviewFlags(flagsRaw)
		rev.CreatedAt = parseTime(created)
		rev.UpdatedAt = parseTime(updated)
		out[rev.TargetID] = rev
	}
	return out, rows.Err()
}

// RecordReviewRequest writes the payload-free ai.review.request audit
// row — the EXPLICIT door's every request (enqueue or replay). The
// automatic proposal trigger is not a request and writes none (the
// record + its complete audit say what happened).
func (s *HarnessStore) RecordReviewRequest(ctx context.Context, p training.Principal) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := commitAuditTx(ctx, tx, harnessReviewRequestOperation, p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

// decodeReviewFlags reads the flags column ("" / "null" / "[]" all
// decode to absent — the honest empty state).
func decodeReviewFlags(raw string) []AiReviewFlag {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "null" || trimmed == "[]" {
		return nil
	}
	var flags []AiReviewFlag
	if err := json.Unmarshal([]byte(trimmed), &flags); err != nil {
		return nil
	}
	return flags
}
