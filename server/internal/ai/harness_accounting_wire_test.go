// harness_accounting_wire_test.go — the ADR 0032 D3 wiring's tests:
// every provider inference call the runtime makes records ONE
// ai_provider_calls row (the estimate + identity + capacity at call
// time; the outcome + reported usage at finish), the complete-prompt
// budget gates every normal round BEFORE inference, and an accounting
// storage failure never breaks a run. The compaction plane's seams
// (callProvider + providerCallMeta's Summary/OutputReservation) are
// exercised through the same helper here — the summarization itself is
// the next slice (D4/D5).
package ai

import (
	"context"
	"strings"
	"testing"
	"time"
)

// ---------- fakes: the identity + capacity + usage seam ----------

// wireToolLoop extends the fake provider seam with the ADR 0032 D3
// surfaces: the serving shim's identity (ToolLoopShimIdentity), the
// negotiated context ceiling (the optional capacity seam) and the
// provider-reported usage stamped on every round's result.
type wireToolLoop struct {
	*fakeToolLoop
	shimID      string
	shimVersion string
	maxCtx      int
	usage       *ToolLoopUsage
}

func (f *wireToolLoop) ShimID() string { return f.shimID }

func (f *wireToolLoop) ShimVersion() string { return f.shimVersion }

func (f *wireToolLoop) Capabilities() Capabilities {
	return Capabilities{Chat: true, ToolCalling: true, Streaming: true, MaxContextTokens: f.maxCtx}
}

func (f *wireToolLoop) ToolLoop(ctx context.Context, req ToolLoopRequest) (ToolLoopResult, error) {
	res, err := f.fakeToolLoop.ToolLoop(ctx, req)
	if err == nil && f.usage != nil {
		res.Usage = f.usage
	}
	return res, err
}

func wireI64(n int64) *int64 { return &n }

// wireProviderCalls lists one run's accounting rows (the test's read
// seam — the store's own ListProviderCalls is the contract).
func wireProviderCalls(t *testing.T, w *harnessWorld, runID string) []AiProviderCall {
	t.Helper()
	calls, err := w.store.ListProviderCalls(context.Background(), w.alice, runID)
	if err != nil {
		t.Fatal(err)
	}
	return calls
}

// ---------- the config surface (D3) ----------

func TestConfigContextBudgetEnvDefaults(t *testing.T) {
	cfg, err := ConfigFromEnv(func(string) (string, bool) { return "", false })
	if err != nil {
		t.Fatalf("defaults: %v", err)
	}
	if cfg.ContextBudget != DefaultContextBudgetConfig() {
		t.Errorf("budget = %+v, want the defaults %+v", cfg.ContextBudget, DefaultContextBudgetConfig())
	}
}

func TestConfigContextBudgetEnvOverrides(t *testing.T) {
	env := map[string]string{
		"AI_HARNESS_CONTEXT_MAX_TOKENS":       "65536",
		"AI_HARNESS_OUTPUT_RESERVE_TOKENS":    "400",
		"AI_HARNESS_SAFETY_MARGIN_TOKENS":     "256",
		"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "0.6",
		"AI_HARNESS_COMPACTION_TARGET_RATIO":  "0.4",
		"AI_HARNESS_COMPACTION_ENABLED":       "0",
	}
	lookup := func(k string) (string, bool) { v, ok := env[k]; return v, ok }
	cfg, err := ConfigFromEnv(lookup)
	if err != nil {
		t.Fatalf("overrides: %v", err)
	}
	want := ContextBudgetConfig{
		ContextMaxTokens: 65536, OutputReserveTokens: 400, SafetyMarginTokens: 256,
		CompactionTriggerRatio: 0.6, CompactionTargetRatio: 0.4, CompactionEnabled: false,
	}
	if cfg.ContextBudget != want {
		t.Errorf("budget = %+v, want %+v", cfg.ContextBudget, want)
	}
}

func TestConfigContextBudgetEnvFailClosed(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
	}{
		{"malformed max", map[string]string{"AI_HARNESS_CONTEXT_MAX_TOKENS": "abc"}},
		{"zero max", map[string]string{"AI_HARNESS_CONTEXT_MAX_TOKENS": "0"}},
		{"negative reserve", map[string]string{"AI_HARNESS_OUTPUT_RESERVE_TOKENS": "-1"}},
		{"reserve overflows the max", map[string]string{"AI_HARNESS_OUTPUT_RESERVE_TOKENS": "999999"}},
		{"malformed ratio", map[string]string{"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "high"}},
		{"target above trigger", map[string]string{
			"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "0.4",
			"AI_HARNESS_COMPACTION_TARGET_RATIO":  "0.6",
		}},
		{"malformed enabled", map[string]string{"AI_HARNESS_COMPACTION_ENABLED": "maybe"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			lookup := func(k string) (string, bool) { v, ok := c.env[k]; return v, ok }
			if _, err := ConfigFromEnv(lookup); err == nil {
				t.Errorf("ConfigFromEnv(%v) = nil error, want the fail-closed refusal", c.env)
			}
		})
	}
}

func TestNewRuntimeContextBudgetNormalization(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "ok"}}}

	// The zero-value Config is the "unset" shape (the other knobs'
	// posture): the production defaults stand, the runtime builds.
	rt, err := NewRuntime(w.store, fake, nil, nil, Config{
		Enabled: true, Timeout: time.Second,
	}, nil)
	if err != nil {
		t.Fatalf("zero-value budget: %v", err)
	}
	if rt.budget.Config() != DefaultContextBudgetConfig() {
		t.Errorf("budget = %+v, want the defaults %+v", rt.budget.Config(), DefaultContextBudgetConfig())
	}

	// An explicitly set INVALID budget refuses startup (fail-closed):
	// the reserve + margin leave no room inside the maximum.
	if _, err := NewRuntime(w.store, fake, nil, nil, Config{
		Enabled: true, Timeout: time.Second,
		ContextBudget: ContextBudgetConfig{
			ContextMaxTokens: 100, OutputReserveTokens: 80, SafetyMarginTokens: 40,
			CompactionTriggerRatio: 0.7, CompactionTargetRatio: 0.5, CompactionEnabled: true,
		},
	}, nil); err == nil {
		t.Error("NewRuntime with an invalid explicit budget = nil error, want the refusal")
	}
}

// ---------- the per-call accounting row (D3) ----------

func TestProviderCallAccountingRound(t *testing.T) {
	w := newHarnessWorld(t)
	usage := &ToolLoopUsage{
		PromptTokens: wireI64(1234), CompletionTokens: wireI64(56), CachedTokens: wireI64(7),
	}
	fake := &wireToolLoop{
		fakeToolLoop: &fakeToolLoop{rounds: []fakeRound{{content: "A plain answer."}}},
		shimID:       "test-shim", shimVersion: "1.2.3",
		usage: usage,
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(cfg Config) Config {
		cfg.Model = "configured-model"
		return cfg
	})
	run := safetyStartRun(t, rt, w, w.alice, "hello", "k-wire-round")
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (%s %s)", run.Status, run.FailureClass, run.FailureDetail)
	}

	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 1 {
		t.Fatalf("accounting rows = %d, want 1 (one provider call, one row)", len(calls))
	}
	row := calls[0]
	if row.RunID != run.ID || row.ConversationID != run.ConversationID {
		t.Errorf("row linkage = %s/%s, want the run's %s/%s",
			row.RunID, row.ConversationID, run.ID, run.ConversationID)
	}
	if row.CallKind != ProviderCallKindAssistant || row.Round != 0 || row.Attempt != 1 {
		t.Errorf("row position = %s@(%d,%d), want assistant@(0,1)", row.CallKind, row.Round, row.Attempt)
	}
	if row.Provider != "fake-tool-loop" {
		t.Errorf("provider = %q, want the seam's class", row.Provider)
	}
	// The model is the TRUTH AT CALL TIME: the request pins nothing, so
	// the configured model (AI_PROVIDER_MODEL) rides — the resolved
	// model rides the run's own record at commit, never this row.
	if row.Model != "configured-model" {
		t.Errorf("row model = %q, want the configured model", row.Model)
	}
	if row.ShimID != "test-shim" || row.ShimVersion != "1.2.3" {
		t.Errorf("shim identity = %q/%q, want the reported pair", row.ShimID, row.ShimVersion)
	}
	// No negotiated capacity → the deployment maximum stands alone.
	if row.ContextCapacityTokens != defaultContextMaxTokens {
		t.Errorf("capacity = %d, want the deployment max %d", row.ContextCapacityTokens, defaultContextMaxTokens)
	}
	if row.EstimatorVersion != ContextEstimatorVersion {
		t.Errorf("estimator = %q, want %q", row.EstimatorVersion, ContextEstimatorVersion)
	}
	if row.EstimatedPromptTokens <= 0 {
		t.Errorf("estimate = %d, want a positive count", row.EstimatedPromptTokens)
	}
	// The component breakdown: the embedded skills block and the tool
	// catalog are counted apart from the transcript (D3).
	if row.Breakdown.Skills <= 0 {
		t.Errorf("breakdown.skills = %d, want the installed block counted", row.Breakdown.Skills)
	}
	if row.Breakdown.Tools <= 0 {
		t.Errorf("breakdown.tools = %d, want the catalog counted", row.Breakdown.Tools)
	}
	if row.Breakdown.System <= 0 || row.Breakdown.Transcript <= 0 || row.Breakdown.Framing <= 0 {
		t.Errorf("breakdown = %+v, want system/transcript/framing counted", row.Breakdown)
	}
	// The finish: the outcome and the provider-reported usage.
	if row.Outcome != ProviderCallOutcomeOK {
		t.Errorf("outcome = %q, want ok", row.Outcome)
	}
	if row.FailureClass != "" {
		t.Errorf("failure class = %q, want none", row.FailureClass)
	}
	if !row.ActualPromptTokens.Valid || row.ActualPromptTokens.Int64 != 1234 ||
		!row.ActualCompletionTokens.Valid || row.ActualCompletionTokens.Int64 != 56 ||
		!row.ActualCachedTokens.Valid || row.ActualCachedTokens.Int64 != 7 {
		t.Errorf("usage = %+v/%+v/%+v, want the reported 1234/56/7",
			row.ActualPromptTokens, row.ActualCompletionTokens, row.ActualCachedTokens)
	}
	if row.FinishedAt == nil {
		t.Error("finished_at = nil, want the finish stamp")
	}
}

func TestProviderCallAccountingFailedCall(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{{err: ErrProviderDown}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := safetyStartRun(t, rt, w, w.alice, "hello", "k-wire-failed")
	if run.Status != RunStatusFailed {
		t.Fatalf("run status = %s, want failed", run.Status)
	}

	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 1 {
		t.Fatalf("accounting rows = %d, want 1", len(calls))
	}
	row := calls[0]
	// A FAILED attempt still carries the estimate + identity + capacity
	// (D3) — and no usage (NULL = not reported, never zero).
	if row.EstimatedPromptTokens <= 0 {
		t.Errorf("estimate = %d, want the failed attempt's estimate too", row.EstimatedPromptTokens)
	}
	if row.Outcome != ProviderCallOutcomeFailed {
		t.Errorf("outcome = %q, want failed", row.Outcome)
	}
	if row.FailureClass != "provider_unavailable" {
		t.Errorf("failure class = %q, want the reasonClass taxonomy's label", row.FailureClass)
	}
	if row.ActualPromptTokens.Valid || row.ActualCompletionTokens.Valid || row.ActualCachedTokens.Valid {
		t.Errorf("usage = %+v, want NULL (the provider never answered)", row.ActualPromptTokens)
	}
	if row.ShimID != "" || row.ShimVersion != ToolLoopShimVersionUnknown {
		t.Errorf("shim identity = %q/%q, want the honest unknowns", row.ShimID, row.ShimVersion)
	}
}

// ---------- the fit gate (D3) ----------

// tightBudget is the budget-exceeded tuning: a deployment maximum the
// harness's own prompt cannot fit (allowance 2000−100−500 = 1400
// tokens — the skills block + catalog + transcript alone exceed it).
func tightBudget() ContextBudgetConfig {
	return ContextBudgetConfig{
		ContextMaxTokens: 2000, OutputReserveTokens: 500, SafetyMarginTokens: 100,
		CompactionTriggerRatio: 0.7, CompactionTargetRatio: 0.5, CompactionEnabled: true,
	}
}

func TestProviderCallContextBudgetExceeded(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "An answer that never gets sent."}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(cfg Config) Config {
		cfg.ContextBudget = tightBudget()
		return cfg
	})
	run := safetyStartRun(t, rt, w, w.alice, "hello", "k-wire-budget")

	if run.Status != RunStatusFailed {
		t.Fatalf("run status = %s, want failed", run.Status)
	}
	if run.FailureClass != providerCallFailureContextBudget {
		t.Errorf("failure class = %q, want %q", run.FailureClass, providerCallFailureContextBudget)
	}
	if !strings.Contains(run.FailureDetail, "context budget exceeded") {
		t.Errorf("failure detail = %q, want the budget's refusal", run.FailureDetail)
	}
	// The honest refusal: NO inference, and the run.failed event says so.
	if n := fake.callCount(); n != 0 {
		t.Errorf("provider calls = %d, want 0 (the gate refuses BEFORE inference)", n)
	}
	types := harnessEventTypes(t, w, w.alice, run.ID)
	found := false
	for _, ty := range types {
		if ty == RunEventFailed {
			found = true
		}
	}
	if !found {
		t.Errorf("event types = %v, want run.failed", types)
	}

	// The ledger row records the refusal WITH its numbers (the estimate
	// against the allowance) — the failed attempt is never silent.
	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 1 {
		t.Fatalf("accounting rows = %d, want 1", len(calls))
	}
	row := calls[0]
	if row.Outcome != ProviderCallOutcomeFailed || row.FailureClass != providerCallFailureContextBudget {
		t.Errorf("row = %q/%q, want failed/%q", row.Outcome, row.FailureClass, providerCallFailureContextBudget)
	}
	if row.ContextCapacityTokens != tightBudget().ContextMaxTokens {
		t.Errorf("capacity = %d, want the tuned deployment max", row.ContextCapacityTokens)
	}
	if row.EstimatedPromptTokens <= 0 {
		t.Errorf("estimate = %d, want the over-capacity prompt's estimate", row.EstimatedPromptTokens)
	}
}

func TestProviderCallCapacitySeam(t *testing.T) {
	// (a) A negotiated ceiling BELOW the deployment max becomes the
	// effective capacity — the row records it, and the run fits.
	w := newHarnessWorld(t)
	fake := &wireToolLoop{
		fakeToolLoop: &fakeToolLoop{rounds: []fakeRound{{content: "A plain answer."}}},
		maxCtx:       50_000,
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := safetyStartRun(t, rt, w, w.alice, "hello", "k-wire-cap-a")
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (%s)", run.Status, run.FailureClass)
	}
	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 1 {
		t.Fatalf("accounting rows = %d, want 1", len(calls))
	}
	if calls[0].ContextCapacityTokens != 50_000 {
		t.Errorf("capacity = %d, want the negotiated 50000", calls[0].ContextCapacityTokens)
	}

	// (b) A negotiated ceiling that cannot hold the prompt refuses the
	// run — and the row records the capacity it was judged against.
	w2 := newHarnessWorld(t)
	fake2 := &wireToolLoop{
		fakeToolLoop: &fakeToolLoop{rounds: []fakeRound{{content: "A plain answer."}}},
		maxCtx:       2_000,
	}
	rt2 := newHarnessRuntime(t, w2, fake2, nil, nil, nil)
	run2 := safetyStartRun(t, rt2, w2, w2.alice, "hello", "k-wire-cap-b")
	if run2.Status != RunStatusFailed || run2.FailureClass != providerCallFailureContextBudget {
		t.Fatalf("run = %s/%s, want failed/%s", run2.Status, run2.FailureClass, providerCallFailureContextBudget)
	}
	if n := fake2.callCount(); n != 0 {
		t.Errorf("provider calls = %d, want 0", n)
	}
	calls2 := wireProviderCalls(t, w2, run2.ID)
	if len(calls2) != 1 || calls2[0].ContextCapacityTokens != 2_000 {
		t.Errorf("rows = %+v, want one row judged against capacity 2000", calls2)
	}
}

// ---------- the accounting failure never breaks a run ----------

func TestProviderCallStorageFailureDoesNotBreakRun(t *testing.T) {
	w := newHarnessWorld(t)
	if _, err := w.db.ExecContext(context.Background(), `DROP TABLE ai_provider_calls`); err != nil {
		t.Fatal(err)
	}
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "A plain answer."}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := safetyStartRun(t, rt, w, w.alice, "hello", "k-wire-nostorage")

	// The ledger is the calibration basis, never the correctness
	// mechanism: the insert's failure logs payload-free and the run
	// completes normally.
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (%s %s), want completed", run.Status, run.FailureClass, run.FailureDetail)
	}
	if n := fake.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (the call rides anyway)", n)
	}
}

// ---------- the plane kinds (D3: the vocabulary grows) ----------

func TestProviderCallGroundingKind(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		// Round 0: the model reaches the KB.
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		// Round 1: the cited answer.
		{content: "The ACWR claim [MON-07] holds."},
		// Round 2: the verifier's strict-schema verdict.
		{content: `{"supported":true,"strength":"strong"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := safetyStartRun(t, rt, w, w.alice, "does ACWR predict injury?", "k-wire-ground")
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (%s)", run.Status, run.FailureClass)
	}

	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 3 {
		t.Fatalf("accounting rows = %d, want 3 (two rounds + the verifier)", len(calls))
	}
	// The tool loop's rounds record as "assistant" at their loop
	// positions.
	for i, want := range []struct {
		round, attempt int
		kind           string
	}{{0, 1, ProviderCallKindAssistant}, {1, 1, ProviderCallKindAssistant}} {
		if calls[i].Round != want.round || calls[i].Attempt != want.attempt || calls[i].CallKind != want.kind {
			t.Errorf("row %d = %s@(%d,%d), want %s@(%d,%d)",
				i, calls[i].CallKind, calls[i].Round, calls[i].Attempt, want.kind, want.round, want.attempt)
		}
	}
	// The grounding stage's verifier continues the run's round
	// numbering AFTER the settling round — never a collision.
	v := calls[2]
	if v.CallKind != ProviderCallKindGrounding {
		t.Errorf("verifier kind = %q, want %q", v.CallKind, ProviderCallKindGrounding)
	}
	if v.Round != 2 || v.Attempt != 1 {
		t.Errorf("verifier position = (%d,%d), want (2,1) — the settling round + 1", v.Round, v.Attempt)
	}
	if v.Outcome != ProviderCallOutcomeOK {
		t.Errorf("verifier outcome = %q, want ok", v.Outcome)
	}
	if v.RunID != run.ID || v.ConversationID != run.ConversationID {
		t.Errorf("verifier linkage = %s/%s, want the run's", v.RunID, v.ConversationID)
	}
	// The verifier pass carries no catalog (ToolChoice none): its
	// breakdown counts the system prompt + transcript, no tools.
	if v.Breakdown.Tools != 0 {
		t.Errorf("verifier breakdown.tools = %d, want 0 (no catalog on the pass)", v.Breakdown.Tools)
	}
	if v.Breakdown.System <= 0 || v.EstimatedPromptTokens <= 0 {
		t.Errorf("verifier breakdown/estimate = %+v/%d, want counted", v.Breakdown, v.EstimatedPromptTokens)
	}
}

func TestProviderCallReviewKind(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		// The run: a write proposal (rounds 0-1).
		{toolCalls: []ToolLoopToolCall{{ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}}},
			finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		// The proposal review: a malformed verdict (round 2, attempt 1)
		// then the bounded correction retry (round 2, attempt 2).
		{content: "Looks great!", finish: "stop"},
		{content: `{"verdict": "supports", "flags": [], "note": "sound"}`, finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := safetyStartRun(t, rt, w, w.alice, "make me a plan", "k-wire-review")
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (%s)", run.Status, run.FailureClass)
	}

	calls := wireProviderCalls(t, w, run.ID)
	if len(calls) != 4 {
		t.Fatalf("accounting rows = %d, want 4 (two rounds + the review's two attempts)", len(calls))
	}
	// The review's ledger position continues the run's rounds: the
	// review rows sit AFTER the loop's own positions (nextLedgerRound).
	r1, r2 := calls[2], calls[3]
	if r1.CallKind != ProviderCallKindReview || r2.CallKind != ProviderCallKindReview {
		t.Errorf("review kinds = %q/%q, want %q", r1.CallKind, r2.CallKind, ProviderCallKindReview)
	}
	if r1.Round != 2 || r2.Round != 2 {
		t.Errorf("review rounds = %d/%d, want 2 (the run's next free round)", r1.Round, r2.Round)
	}
	if r1.Attempt != 1 || r2.Attempt != 2 {
		t.Errorf("review attempts = %d/%d, want 1/2 (the bounded retry shares the round)", r1.Attempt, r2.Attempt)
	}
	// Both review rows link to the ORIGIN run + its conversation —
	// even though the trigger targeted the run's proposal.
	for i, row := range []AiProviderCall{r1, r2} {
		if row.RunID != run.ID || row.ConversationID != run.ConversationID {
			t.Errorf("review row %d linkage = %s/%s, want the origin run's %s/%s",
				i, row.RunID, row.ConversationID, run.ID, run.ConversationID)
		}
	}
	// The provider answered both times: the rows are ok (the malformed
	// verdict is the review plane's failure, not the call's).
	if r1.Outcome != ProviderCallOutcomeOK || r2.Outcome != ProviderCallOutcomeOK {
		t.Errorf("review outcomes = %q/%q, want ok/ok", r1.Outcome, r2.Outcome)
	}
}
