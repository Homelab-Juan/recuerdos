// accounting.go — the per-provider-call token accounting plane (ADR
// 0032 D3): every provider inference attempt — assistant rounds,
// retries and compaction calls — records ONE payload-free row (the
// ai_provider_calls ledger, migration 00031): the run/conversation
// linkage, the call's kind and round/attempt position, the provider/
// model/shim identity, the effective capacity the estimate was judged
// against, the estimator version + estimated prompt tokens + component
// breakdown, the provider-reported usage WHEN reported (NULL = not
// reported, never zero), the outcome and the timestamps. No prompt or
// completion payload rides: the breakdown is component TOKENS, the
// outcome a label.
//
// The rows calibrate the conservative estimator (D3):
// SummarizeProviderCalls aggregates estimated vs actual per run; the
// calibration comparison itself is the orchestrator's / live evals'
// job. Scope: owner-scoped like every plane — the run/conversation
// foreign keys enforce (household_id, owner_user_id) on write, and
// every read re-scopes (hidden ≡ missing).
package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// The call-kind vocabulary (ADR 0032 D3: "assistant rounds, retries
// and compaction calls"). The column is deliberately free-form — the
// vocabulary grows with the planes that record attempts — so the store
// validates (non-empty, bounded) rather than pinning a CHECK.
const (
	ProviderCallKindAssistant  = "assistant"
	ProviderCallKindCompaction = "compaction"
)

// The outcome vocabulary: every attempt ends in exactly one. An EMPTY
// outcome means the row is still OPEN (inserted, not yet finished).
const (
	ProviderCallOutcomeOpen     = ""
	ProviderCallOutcomeOK       = "ok"
	ProviderCallOutcomeFailed   = "failed"
	ProviderCallOutcomeCanceled = "canceled"
)

// The label bounds (the house bounds its text fields; the failure class
// is a short label — reasonClass's taxonomy — never a detail dump).
const (
	providerCallKindMaxRunes    = 32
	providerCallOutcomeMaxRunes = 32
	providerCallFailureMaxRunes = 64
)

// ErrProviderCallNotFound is the hidden≡missing error: an accounting id
// the principal does not have — or a row that is already closed
// (FinishProviderCall closes an OPEN row exactly once).
var ErrProviderCallNotFound = errors.New("ai: provider call not found")

// AiProviderCall is ONE provider inference attempt's accounting row
// (migration 00031). The actual token columns are sql.NullInt64: a nil
// Valid is the honest "the engine did not report it" — never zero-for-
// unknown (D3). The breakdown is the estimator's component verdict
// (PromptBreakdown), not a payload.
type AiProviderCall struct {
	ID             string `json:"id"`
	RunID          string `json:"run_id"`
	ConversationID string `json:"conversation_id"`
	// CallKind is the attempt's purpose (ProviderCallKind* or the
	// orchestrator's own bounded label).
	CallKind string `json:"call_kind"`
	// Round/Attempt are the call's position in its run (round >= 0,
	// attempt >= 1).
	Round   int `json:"round"`
	Attempt int `json:"attempt"`
	// Provider/Model/ShimID/ShimVersion are the inference identity
	// ("" = not reported; the shim version's explicit unknown is
	// ToolLoopShimVersionUnknown, recorded as-is).
	Provider    string `json:"provider,omitempty"`
	Model       string `json:"model,omitempty"`
	ShimID      string `json:"shim_id,omitempty"`
	ShimVersion string `json:"shim_version,omitempty"`
	// ContextCapacityTokens is the effective capacity the estimate was
	// judged against (0 = unknown). EstimatorVersion + the estimate +
	// the breakdown are what EVERY attempt records — a failed attempt
	// without usage still carries them (D3).
	ContextCapacityTokens int             `json:"context_capacity_tokens"`
	EstimatorVersion      string          `json:"estimator_version,omitempty"`
	EstimatedPromptTokens int             `json:"estimated_prompt_tokens"`
	Breakdown             PromptBreakdown `json:"breakdown"`
	// Actual* are the provider-reported usage (NULL = not reported).
	ActualPromptTokens     sql.NullInt64 `json:"actual_prompt_tokens"`
	ActualCompletionTokens sql.NullInt64 `json:"actual_completion_tokens"`
	ActualCachedTokens     sql.NullInt64 `json:"actual_cached_tokens"`
	// Outcome is '' while open; ProviderCallOutcome* once closed.
	FailureClass string     `json:"failure_class,omitempty"`
	Outcome      string     `json:"outcome"`
	StartedAt    time.Time  `json:"started_at"`
	FinishedAt   *time.Time `json:"finished_at,omitempty"`
}

// ProviderCallFinish closes one accounting row: the outcome, the
// failure class ("" = none — reasonClass's taxonomy or the orchestrator's
// own label) and the provider-reported usage. A nil actual is the honest
// "not reported" — the column stores NULL, never zero; a failed attempt
// may carry no usage at all (the estimate and the outcome still ride).
type ProviderCallFinish struct {
	Outcome                string
	FailureClass           string
	ActualPromptTokens     *int64
	ActualCompletionTokens *int64
	ActualCachedTokens     *int64
}

// ProviderCallSummary aggregates one run's accounting rows — the
// estimator's calibration basis (D3: the estimate is calibrated against
// actual reported provider usage). The Actual* totals sum ONLY the
// reporting calls: a run whose engine reported no usage at all leaves
// them NULL (never zero), and CallsWithUsage says how many rows carried
// any actual.
type ProviderCallSummary struct {
	Calls                  int           `json:"calls"`
	CallsWithUsage         int           `json:"calls_with_usage"`
	EstimatedPromptTokens  int           `json:"estimated_prompt_tokens"`
	ActualPromptTokens     sql.NullInt64 `json:"actual_prompt_tokens"`
	ActualCompletionTokens sql.NullInt64 `json:"actual_completion_tokens"`
	ActualCachedTokens     sql.NullInt64 `json:"actual_cached_tokens"`
}

// InsertProviderCall records the START of one provider inference
// attempt: the estimate (the budget's verdict + breakdown), the identity
// and the capacity go in at call time; the outcome and the actuals
// follow via FinishProviderCall. The run/conversation foreign keys
// enforce the principal's scope — a foreign run or conversation is a
// constraint failure, never a silent row. `now` stamps started_at; an
// empty ID is minted (the house pattern).
func (s *HarnessStore) InsertProviderCall(ctx context.Context, p training.Principal, call AiProviderCall, now time.Time) (AiProviderCall, error) {
	call.CallKind = strings.TrimSpace(call.CallKind)
	if call.CallKind == "" {
		return AiProviderCall{}, fmt.Errorf("%w: provider call kind required", ErrValidation)
	}
	if len([]rune(call.CallKind)) > providerCallKindMaxRunes {
		return AiProviderCall{}, fmt.Errorf("%w: provider call kind must be ≤%d characters", ErrValidation, providerCallKindMaxRunes)
	}
	if strings.TrimSpace(call.RunID) == "" || strings.TrimSpace(call.ConversationID) == "" {
		return AiProviderCall{}, fmt.Errorf("%w: provider call run and conversation required", ErrValidation)
	}
	if call.Round < 0 {
		return AiProviderCall{}, fmt.Errorf("%w: provider call round must be ≥ 0", ErrValidation)
	}
	if call.Attempt < 1 {
		return AiProviderCall{}, fmt.Errorf("%w: provider call attempt must be ≥ 1", ErrValidation)
	}
	if call.ContextCapacityTokens < 0 || call.EstimatedPromptTokens < 0 {
		return AiProviderCall{}, fmt.Errorf("%w: provider call token counts must be ≥ 0", ErrValidation)
	}

	id := strings.TrimSpace(call.ID)
	if id == "" {
		id = newID()
	}
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO ai_provider_calls (id, household_id, owner_user_id, run_id, conversation_id,
			call_kind, round, attempt, provider, model, shim_id, shim_version,
			context_capacity_tokens, estimator_version, estimated_prompt_tokens, breakdown,
			outcome, failure_class, started_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'','',?)`,
		// 16 placeholders (id … breakdown) + the two open-row literals
		// (outcome, failure_class) + started_at = 19 values.
		id, p.HouseholdID, p.UserID, call.RunID, call.ConversationID,
		call.CallKind, call.Round, call.Attempt, call.Provider, call.Model,
		call.ShimID, call.ShimVersion, call.ContextCapacityTokens, call.EstimatorVersion,
		call.EstimatedPromptTokens, jsonDocument(call.Breakdown), fmtTime(now)); err != nil {
		return AiProviderCall{}, err
	}
	call.ID = id
	call.Outcome = ProviderCallOutcomeOpen
	call.FailureClass = ""
	call.StartedAt = now.UTC()
	call.FinishedAt = nil
	return call, nil
}

// FinishProviderCall closes one OPEN accounting row with its outcome,
// failure class and the provider-reported usage (nil actual = not
// reported = NULL, never zero). Hidden ≡ missing: an id the principal
// does not have — or a row that is already closed — is
// ErrProviderCallNotFound. The estimate and the identity never change:
// they were the truth at call time.
func (s *HarnessStore) FinishProviderCall(ctx context.Context, p training.Principal, callID string, fin ProviderCallFinish, now time.Time) (AiProviderCall, error) {
	fin.Outcome = strings.TrimSpace(fin.Outcome)
	switch fin.Outcome {
	case ProviderCallOutcomeOK, ProviderCallOutcomeFailed, ProviderCallOutcomeCanceled:
	default:
		return AiProviderCall{}, fmt.Errorf("%w: provider call outcome must be ok/failed/canceled", ErrValidation)
	}
	fin.FailureClass = strings.TrimSpace(fin.FailureClass)
	if len([]rune(fin.FailureClass)) > providerCallFailureMaxRunes {
		return AiProviderCall{}, fmt.Errorf("%w: provider call failure class must be ≤%d characters", ErrValidation, providerCallFailureMaxRunes)
	}
	res, err := s.DB.ExecContext(ctx, `
		UPDATE ai_provider_calls
		SET outcome=?, failure_class=?, actual_prompt_tokens=?, actual_completion_tokens=?,
		    actual_cached_tokens=?, finished_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND outcome=''`,
		fin.Outcome, fin.FailureClass,
		nullInt64(fin.ActualPromptTokens), nullInt64(fin.ActualCompletionTokens), nullInt64(fin.ActualCachedTokens),
		fmtTime(now), strings.TrimSpace(callID), p.HouseholdID, p.UserID)
	if err != nil {
		return AiProviderCall{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return AiProviderCall{}, ErrProviderCallNotFound
	}
	return s.providerCallRow(ctx, p, callID)
}

// GetProviderCall reads one accounting row, owner-scoped (hidden ≡
// missing).
func (s *HarnessStore) GetProviderCall(ctx context.Context, p training.Principal, callID string) (AiProviderCall, error) {
	return s.providerCallRow(ctx, p, callID)
}

// ListProviderCalls returns a run's accounting rows in (round, attempt)
// order, owner-scoped. A run the principal does not have yields NONE of
// them (hidden ≡ missing — the empty list, not an error).
func (s *HarnessStore) ListProviderCalls(ctx context.Context, p training.Principal, runID string) ([]AiProviderCall, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, run_id, conversation_id, call_kind, round, attempt,
			provider, model, shim_id, shim_version,
			context_capacity_tokens, estimator_version, estimated_prompt_tokens, breakdown,
			actual_prompt_tokens, actual_completion_tokens, actual_cached_tokens,
			outcome, failure_class, started_at, finished_at
		FROM ai_provider_calls
		WHERE run_id=? AND household_id=? AND owner_user_id=?
		ORDER BY round ASC, attempt ASC, started_at ASC`,
		runID, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiProviderCall
	for rows.Next() {
		call, err := scanProviderCall(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, call)
	}
	return out, rows.Err()
}

// SummarizeProviderCalls aggregates a run's accounting rows for the
// estimator's calibration (D3). The actual totals sum ONLY the rows
// that reported usage; a run with no usage at all leaves them NULL. A
// run the principal does not have summarizes to ZERO rows (hidden ≡
// missing — the empty summary, not an error).
func (s *HarnessStore) SummarizeProviderCalls(ctx context.Context, p training.Principal, runID string) (ProviderCallSummary, error) {
	var sum ProviderCallSummary
	var calls, withUsage, estimated int
	err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*),
			COALESCE(SUM(estimated_prompt_tokens), 0),
			COALESCE(SUM(CASE WHEN actual_prompt_tokens IS NOT NULL
			      OR actual_completion_tokens IS NOT NULL
			      OR actual_cached_tokens IS NOT NULL THEN 1 ELSE 0 END), 0),
			SUM(actual_prompt_tokens), SUM(actual_completion_tokens), SUM(actual_cached_tokens)
		FROM ai_provider_calls
		WHERE run_id=? AND household_id=? AND owner_user_id=?`,
		runID, p.HouseholdID, p.UserID).
		Scan(&calls, &estimated, &withUsage, &sum.ActualPromptTokens, &sum.ActualCompletionTokens, &sum.ActualCachedTokens)
	if err != nil {
		return ProviderCallSummary{}, err
	}
	sum.Calls = calls
	sum.CallsWithUsage = withUsage
	sum.EstimatedPromptTokens = estimated
	return sum, nil
}

// providerCallRow reads one accounting row back, owner-scoped (hidden ≡
// missing).
func (s *HarnessStore) providerCallRow(ctx context.Context, p training.Principal, callID string) (AiProviderCall, error) {
	call, err := scanProviderCall(s.DB.QueryRowContext(ctx, `
		SELECT id, run_id, conversation_id, call_kind, round, attempt,
			provider, model, shim_id, shim_version,
			context_capacity_tokens, estimator_version, estimated_prompt_tokens, breakdown,
			actual_prompt_tokens, actual_completion_tokens, actual_cached_tokens,
			outcome, failure_class, started_at, finished_at
		FROM ai_provider_calls
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		strings.TrimSpace(callID), p.HouseholdID, p.UserID))
	if errors.Is(err, sql.ErrNoRows) {
		return AiProviderCall{}, ErrProviderCallNotFound
	}
	return call, err
}

// scanner is the read seam ListProviderCalls (rows) and providerCallRow
// (a row) share.
type scanner interface {
	Scan(dest ...any) error
}

func scanProviderCall(sc scanner) (AiProviderCall, error) {
	var call AiProviderCall
	var breakdownRaw, started, finished sql.NullString
	err := sc.Scan(&call.ID, &call.RunID, &call.ConversationID, &call.CallKind,
		&call.Round, &call.Attempt, &call.Provider, &call.Model, &call.ShimID, &call.ShimVersion,
		&call.ContextCapacityTokens, &call.EstimatorVersion, &call.EstimatedPromptTokens, &breakdownRaw,
		&call.ActualPromptTokens, &call.ActualCompletionTokens, &call.ActualCachedTokens,
		&call.Outcome, &call.FailureClass, &started, &finished)
	if err != nil {
		return AiProviderCall{}, err
	}
	if strings.TrimSpace(breakdownRaw.String) != "" {
		if err := json.Unmarshal([]byte(breakdownRaw.String), &call.Breakdown); err != nil {
			return AiProviderCall{}, fmt.Errorf("ai: decoding provider call breakdown: %w", err)
		}
	}
	if started.Valid {
		call.StartedAt = parseTime(started.String)
	}
	if finished.Valid {
		t := parseTime(finished.String)
		call.FinishedAt = &t
	}
	return call, nil
}

// nullInt64 maps an optional actual token count onto the SQL boundary:
// nil = not reported = NULL (the column's honest unknown), never zero.
func nullInt64(v *int64) any {
	if v == nil {
		return nil
	}
	return *v
}
