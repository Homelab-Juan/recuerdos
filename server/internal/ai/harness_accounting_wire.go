// harness_accounting_wire.go — the ADR 0032 D3 wiring: every provider
// inference call the harness runtime makes goes through ONE helper
// (Runtime.callProvider) that records the per-call accounting row
// (ai_provider_calls, migration 00031) around the provider call and
// judges the assembled prompt through the context-budget calculator
// (context_budget.go).
//
// The helper is the compaction plane's reuse seam too (D4/D5): a
// compaction call is one more callProvider invocation with its own
// kind, ledger position, summary component and output reservation.
//
// Honesty rules (D3):
//   - the row rides the INSERT BEFORE the call with the estimate, the
//     identity and the capacity the verdict was judged against; the
//     FINISH closes it with the outcome and the provider-reported
//     usage (NULL = not reported, never zero);
//   - a failed accounting write never crashes the run: it logs
//     payload-free and the call proceeds (the ledger is the
//     calibration basis, never the correctness mechanism);
//   - the fit gate refuses a prompt that cannot fit the effective
//     capacity BEFORE inference — the run fails context_budget_exceeded
//     instead of sending the engine over capacity.
package ai

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"recuerdos/internal/training"
)

// The call kinds beyond the accounting vocabulary's two (ADR 0032 D3:
// the column is deliberately free-form — "the vocabulary grows with the
// planes that record attempts"): the M4 grounding stage's passes
// (verifier, its bounded correction retry, the answer repair, the
// post-repair verdict) and the M7 review worker's rounds record under
// their own bounded labels.
const (
	ProviderCallKindGrounding = "grounding"
	ProviderCallKindReview    = "review"
)

// providerCallFailureContextBudget is the budget's honest refusal
// label: the assembled prompt cannot fit the effective capacity. It
// rides BOTH the accounting row's failure class and the run's
// failure_class — the one label, two surfaces.
const providerCallFailureContextBudget = "context_budget_exceeded"

// errContextBudgetExceeded is the budget's refusal error (D3): the run
// fails with this class instead of calling the provider. The refusal
// carries the numbers (the estimate vs the allowance) — the run record's
// failure detail is a label for the UI and the payload-free logs.
var errContextBudgetExceeded = errors.New("ai: context budget exceeded")

// providerCallMeta describes one inference attempt for the ledger and
// the budget (ADR 0032 D3).
type providerCallMeta struct {
	// CallKind is the attempt's purpose (ProviderCallKind* or the
	// plane's own bounded label).
	CallKind string
	// Round/Attempt are the call's position in its run (round >= 0,
	// attempt >= 1). Calls that continue a run AFTER the tool loop
	// (the grounding stage, the review worker) take positions that
	// never collide with the loop's own rounds.
	Round   int
	Attempt int
	// Prompt carries the run's injected system blocks: the budget
	// counts them apart from the transcript (the wire still carries
	// them as leading system-role turns in the request's Messages;
	// this is the component truth). The transcript itself rides the
	// request — zero value = the request carries no blocks.
	Prompt runPrompt
	// Summary is the active compaction checkpoint's summary for THIS
	// call's budget component (D4/D5). "" falls back to the run
	// prompt's Summary (prompt.Summary) — the compaction plane's own
	// calls and the grounded-answer repairs both judge through the
	// prompt's summary without restating it.
	Summary string
	// OutputReservation overrides the budget's output reservation for
	// this call (<= 0 = the request's MaxTokens, else the config's).
	OutputReservation int
	// RequireFit refuses the call WITHOUT inference when the budget
	// does not fit (the run fails context_budget_exceeded — D3).
	RequireFit bool
}

// callProvider is ONE provider inference attempt: the accounting row
// opens with the estimate + identity + capacity, the provider runs, the
// row closes with the outcome and the reported usage. Every ToolLoop
// call path in the runtime goes through here (assistant rounds, the
// grounding stage, the review worker) so the ledger stays complete and
// the compaction plane can reuse the same seam (D3/D4).
func (r *Runtime) callProvider(ctx context.Context, p training.Principal, run AiRun, meta providerCallMeta, req ToolLoopRequest) (ToolLoopResult, error) {
	budget := r.budget.Budget(r.providerContextMax(), r.budgetInput(meta, req))

	callID := r.beginProviderCall(ctx, p, run, meta, budget, req)

	if meta.RequireFit && !budget.Fits {
		// The honest refusal (D3): the prompt cannot fit the effective
		// capacity — no inference, and the ledger says why.
		r.finishProviderCall(ctx, p, callID, ProviderCallFinish{
			Outcome:      ProviderCallOutcomeFailed,
			FailureClass: providerCallFailureContextBudget,
		})
		return ToolLoopResult{}, fmt.Errorf("%w: the prompt estimates %d tokens against a %d-token allowance",
			errContextBudgetExceeded, budget.TotalTokens, budget.PromptAllowanceTokens)
	}

	result, err := r.provider.ToolLoop(ctx, req)

	fin := ProviderCallFinish{Outcome: ProviderCallOutcomeOK}
	switch {
	case err == nil:
	case errors.Is(err, ErrProviderCanceled) || errors.Is(err, context.Canceled):
		fin.Outcome = ProviderCallOutcomeCanceled
	default:
		fin.Outcome = ProviderCallOutcomeFailed
		fin.FailureClass = reasonClass(err)
	}
	if result.Usage != nil {
		fin.ActualPromptTokens = result.Usage.PromptTokens
		fin.ActualCompletionTokens = result.Usage.CompletionTokens
		fin.ActualCachedTokens = result.Usage.CachedTokens
	}
	r.finishProviderCall(ctx, p, callID, fin)
	return result, err
}

// beginProviderCall records the attempt's START: the estimate (the
// budget's verdict + breakdown), the identity and the capacity go in at
// call time (D3). A failed write logs payload-free and returns "" — the
// run continues without the row (the ledger is never the correctness
// mechanism).
func (r *Runtime) beginProviderCall(ctx context.Context, p training.Principal, run AiRun, meta providerCallMeta, budget PromptBudget, req ToolLoopRequest) string {
	row, err := r.store.InsertProviderCall(ctx, p, AiProviderCall{
		RunID:                 run.ID,
		ConversationID:        run.ConversationID,
		CallKind:              meta.CallKind,
		Round:                 meta.Round,
		Attempt:               meta.Attempt,
		Provider:              r.provider.Name(),
		Model:                 r.callModel(req),
		ShimID:                r.shimID(),
		ShimVersion:           r.shimVersion(),
		ContextCapacityTokens: budget.EffectiveCapacityTokens,
		EstimatorVersion:      r.budget.EstimatorVersion(),
		EstimatedPromptTokens: budget.TotalTokens,
		Breakdown:             budget.Breakdown,
	}, r.now())
	if err != nil {
		r.logger.Warn("harness provider call accounting insert failed",
			"run", run.ID, "call_kind", meta.CallKind, "error", err)
		return ""
	}
	return row.ID
}

// finishProviderCall closes one OPEN accounting row with its outcome,
// failure class and the reported usage (nil actual = not reported =
// NULL, never zero). An empty callID is the insert's failure — nothing
// to close. The finish outlives the call's context: a cancel that caused
// the failure must not lose the row that reports it (settleProviderError's
// own rule).
func (r *Runtime) finishProviderCall(ctx context.Context, p training.Principal, callID string, fin ProviderCallFinish) {
	if callID == "" {
		return
	}
	if _, err := r.store.FinishProviderCall(context.WithoutCancel(ctx), p, callID, fin, r.now()); err != nil {
		r.logger.Warn("harness provider call accounting finish failed",
			"call", callID, "error", err)
	}
}

// budgetInput judges the request through the calculator's components:
// the stable system prefix, the injected blocks apart from the
// transcript, the tool catalog, the summary (the compaction plane's
// D4/D5 component) and the transcript — the exact wire shape the
// provider sees.
func (r *Runtime) budgetInput(meta providerCallMeta, req ToolLoopRequest) PromptBudgetInput {
	// The injected blocks ride the wire as leading system-role turns;
	// the budget counts them apart from the transcript (meta.Prompt
	// carries them), so strip them from the counted messages.
	transcript := req.Messages
	for len(transcript) > 0 && transcript[0].Role == ToolLoopRoleSystem {
		transcript = transcript[1:]
	}
	// The summary component: the call's own Summary, else the run
	// prompt's — the grounded-answer repairs (and every other path
	// that passes the prompt) count the summary their prompt carries
	// without restating it here.
	summary := meta.Summary
	if summary == "" {
		summary = meta.Prompt.Summary
	}
	return PromptBudgetInput{
		System:            req.System,
		Safety:            meta.Prompt.Safety,
		Skills:            meta.Prompt.Skills,
		PersonalContext:   meta.Prompt.PersonalContext,
		Summary:           summary,
		Tools:             req.Tools,
		Messages:          transcript,
		OutputReservation: meta.OutputReservation,
	}
}

// callModel is the accounting row's model: the request's pin, else the
// configured model (AI_PROVIDER_MODEL), else "" — the honest "not
// reported at call time" (the resolved model rides the run's own record
// at commit).
func (r *Runtime) callModel(req ToolLoopRequest) string {
	if m := strings.TrimSpace(req.Model); m != "" {
		return m
	}
	return r.model
}

// toolLoopCapacity is the OPTIONAL capacity seam (ADR 0032 D3): a
// ToolLoopProvider that negotiates its context ceiling reports it via
// Capabilities; the budget judges against min(negotiated, deployment
// max). Absent or zero → the deployment maximum stands alone (the
// honest "not negotiated" — D3: the deployment maximum is enforced;
// provider capacity alone is not sufficient).
type toolLoopCapacity interface {
	Capabilities() Capabilities
}

// providerContextMax reports the provider's negotiated context ceiling
// (0 = not negotiated).
func (r *Runtime) providerContextMax() int {
	if cp, ok := r.provider.(toolLoopCapacity); ok {
		return cp.Capabilities().MaxContextTokens
	}
	return 0
}

// shimID reports the serving shim's id ("" when the provider does not
// implement the identity seam or the engine reports none).
func (r *Runtime) shimID() string {
	if id, ok := r.provider.(ToolLoopShimIdentity); ok {
		return id.ShimID()
	}
	return ""
}

// shimVersion reports the serving shim's version — the explicit
// ToolLoopShimVersionUnknown when the provider lacks the identity seam
// (the accounting record carries it as-is; blank is never a value).
func (r *Runtime) shimVersion() string {
	if id, ok := r.provider.(ToolLoopShimIdentity); ok {
		return id.ShimVersion()
	}
	return ToolLoopShimVersionUnknown
}

// nextLedgerRound returns the run's next free ledger round: the calls
// that continue a run's rounds AFTER the tool loop (the review worker)
// take positions that never collide with the loop's own. A failed
// ledger read degrades to 0 — the started_at ordering still separates
// the rows honestly.
func (r *Runtime) nextLedgerRound(ctx context.Context, p training.Principal, runID string) int {
	calls, err := r.store.ListProviderCalls(ctx, p, runID)
	if err != nil {
		r.logger.Warn("harness provider call ledger read failed", "run", runID, "error", err)
		return 0
	}
	next := 0
	for _, c := range calls {
		if c.Round >= next {
			next = c.Round + 1
		}
	}
	return next
}
