// accounting_test.go — the per-provider-call accounting plane tests
// (ADR 0032 D3): the insert/finish lifecycle with the estimate riding
// every attempt (failed attempts included), the NULL-not-zero actuals,
// the two-principal isolation (hidden ≡ missing on list/finish/summary,
// the run/conversation foreign keys enforcing scope on write) and the
// calibration summary (estimated vs actual, usage-only rows counted
// honestly).
package ai

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/training"
)

// ---------- test world ----------

// newAccountingWorld seeds one conversation + one run per principal and
// returns the store, the principals and the run ids.
func newAccountingWorld(t *testing.T) (*HarnessStore, training.Principal, training.Principal, string, string) {
	t.Helper()
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "week", w.Now())
	if err != nil {
		t.Fatalf("create conversation: %v", err)
	}
	run, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "how was my week?", IdempotencyKey: "k-acct",
		ProviderClass: "homelab-llm", ModelID: "fake-model",
	}, w.Now())
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	return w.store, w.alice, w.bob, conv.ID, run.ID
}

func testProviderCall(runID, convID string) AiProviderCall {
	return AiProviderCall{
		RunID:                 runID,
		ConversationID:        convID,
		CallKind:              ProviderCallKindAssistant,
		Round:                 0,
		Attempt:               1,
		Provider:              "homelab-llm",
		Model:                 "fake-model",
		ShimID:                "fake",
		ShimVersion:           ToolLoopShimVersionUnknown,
		ContextCapacityTokens: defaultContextMaxTokens,
		EstimatorVersion:      ContextEstimatorVersion,
		EstimatedPromptTokens: 1234,
		Breakdown: PromptBreakdown{
			System: 100, Transcript: 1100, Framing: 34, OutputReservation: 800,
		},
	}
}

// ---------- the insert/finish lifecycle ----------

// TestProviderCallInsertFinishRoundTrip: the estimate + identity +
// breakdown ride the insert; the finish closes the row with the
// outcome and the reported actuals; the read-back is faithful and the
// row is OPEN (”) until closed.
func TestProviderCallInsertFinishRoundTrip(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)

	in := testProviderCall(runID, convID)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)
	inserted, err := store.InsertProviderCall(ctx, alice, in, start)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}
	if inserted.ID == "" {
		t.Fatal("insert minted no id")
	}
	if !inserted.StartedAt.Equal(start) {
		t.Errorf("started_at = %v, want %v", inserted.StartedAt, start)
	}
	if inserted.FinishedAt != nil {
		t.Errorf("finished_at = %v, want nil (open row)", inserted.FinishedAt)
	}

	got, err := store.GetProviderCall(ctx, alice, inserted.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.CallKind != ProviderCallKindAssistant || got.Round != 0 || got.Attempt != 1 {
		t.Errorf("kind/round/attempt = %q/%d/%d", got.CallKind, got.Round, got.Attempt)
	}
	if got.Provider != "homelab-llm" || got.Model != "fake-model" ||
		got.ShimID != "fake" || got.ShimVersion != ToolLoopShimVersionUnknown {
		t.Errorf("identity = %+v", got)
	}
	if got.ContextCapacityTokens != defaultContextMaxTokens || got.EstimatorVersion != ContextEstimatorVersion ||
		got.EstimatedPromptTokens != 1234 {
		t.Errorf("estimate = %+v", got)
	}
	if got.Breakdown != in.Breakdown {
		t.Errorf("breakdown = %+v, want %+v", got.Breakdown, in.Breakdown)
	}
	if got.Outcome != ProviderCallOutcomeOpen {
		t.Errorf("outcome = %q, want open", got.Outcome)
	}
	if got.ActualPromptTokens.Valid || got.ActualCompletionTokens.Valid || got.ActualCachedTokens.Valid {
		t.Errorf("actuals = %+v, want all NULL (not reported)", got)
	}

	// The finish: the outcome + the reported usage close the row.
	prompt, completion, cached := int64(1300), int64(56), int64(789)
	finished, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
		Outcome:                ProviderCallOutcomeOK,
		ActualPromptTokens:     &prompt,
		ActualCompletionTokens: &completion,
		ActualCachedTokens:     &cached,
	}, start.Add(time.Second))
	if err != nil {
		t.Fatalf("finish: %v", err)
	}
	if finished.Outcome != ProviderCallOutcomeOK {
		t.Errorf("outcome = %q", finished.Outcome)
	}
	if finished.FinishedAt == nil || !finished.FinishedAt.Equal(start.Add(time.Second)) {
		t.Errorf("finished_at = %v", finished.FinishedAt)
	}
	if !finished.ActualPromptTokens.Valid || finished.ActualPromptTokens.Int64 != 1300 {
		t.Errorf("actual_prompt = %+v", finished.ActualPromptTokens)
	}
	if !finished.ActualCompletionTokens.Valid || finished.ActualCompletionTokens.Int64 != 56 {
		t.Errorf("actual_completion = %+v", finished.ActualCompletionTokens)
	}
	if !finished.ActualCachedTokens.Valid || finished.ActualCachedTokens.Int64 != 789 {
		t.Errorf("actual_cached = %+v", finished.ActualCachedTokens)
	}
	// The estimate NEVER changes on finish: it was the truth at call time.
	if finished.EstimatedPromptTokens != 1234 || finished.Breakdown != in.Breakdown {
		t.Errorf("finish changed the estimate: %+v", finished)
	}

	// A second finish is hidden ≡ missing (the row is closed).
	if _, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeOK,
	}, start.Add(2*time.Second)); !errors.Is(err, ErrProviderCallNotFound) {
		t.Errorf("second finish err = %v, want ErrProviderCallNotFound", err)
	}
}

// TestProviderCallFailedAttemptWithoutUsage: a failed attempt records
// the estimate + outcome + failure class even with NO usage — the
// actuals stay NULL, never zero (D3).
func TestProviderCallFailedAttemptWithoutUsage(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	in := testProviderCall(runID, convID)
	in.EstimatedPromptTokens = 500
	inserted, err := store.InsertProviderCall(ctx, alice, in, start)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}
	finished, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
		Outcome:      ProviderCallOutcomeFailed,
		FailureClass: "provider_timeout",
	}, start.Add(90*time.Second))
	if err != nil {
		t.Fatalf("finish: %v", err)
	}
	if finished.Outcome != ProviderCallOutcomeFailed || finished.FailureClass != "provider_timeout" {
		t.Errorf("outcome/class = %q/%q", finished.Outcome, finished.FailureClass)
	}
	if finished.ActualPromptTokens.Valid || finished.ActualCompletionTokens.Valid || finished.ActualCachedTokens.Valid {
		t.Errorf("actuals = %+v, want NULL (no usage reported — never zero)", finished)
	}
	if finished.EstimatedPromptTokens != 500 {
		t.Errorf("estimate lost on failure: %d", finished.EstimatedPromptTokens)
	}
}

// TestProviderCallValidation: the store's fail-closed validation —
// empty kind, negative round, zero attempt, foreign-scope ids, the
// outcome vocabulary and the bounded labels.
func TestProviderCallValidation(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	t.Run("insert validation", func(t *testing.T) {
		bad := []struct {
			name string
			mut  func(*AiProviderCall)
		}{
			{"empty kind", func(c *AiProviderCall) { c.CallKind = "  " }},
			{"oversized kind", func(c *AiProviderCall) { c.CallKind = strings.Repeat("k", providerCallKindMaxRunes+1) }},
			{"no run", func(c *AiProviderCall) { c.RunID = "" }},
			{"no conversation", func(c *AiProviderCall) { c.ConversationID = "" }},
			{"negative round", func(c *AiProviderCall) { c.Round = -1 }},
			{"zero attempt", func(c *AiProviderCall) { c.Attempt = 0 }},
			{"negative estimate", func(c *AiProviderCall) { c.EstimatedPromptTokens = -5 }},
			{"negative capacity", func(c *AiProviderCall) { c.ContextCapacityTokens = -1 }},
		}
		for _, tc := range bad {
			in := testProviderCall(runID, convID)
			tc.mut(&in)
			if _, err := store.InsertProviderCall(ctx, alice, in, start); !errors.Is(err, ErrValidation) {
				t.Errorf("%s: err = %v, want ErrValidation", tc.name, err)
			}
		}
	})

	t.Run("finish validation", func(t *testing.T) {
		inserted, err := store.InsertProviderCall(ctx, alice, testProviderCall(runID, convID), start)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
			Outcome: "exploded",
		}, start); !errors.Is(err, ErrValidation) {
			t.Errorf("unknown outcome err = %v, want ErrValidation", err)
		}
		if _, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
			Outcome:      ProviderCallOutcomeFailed,
			FailureClass: strings.Repeat("f", providerCallFailureMaxRunes+1),
		}, start); !errors.Is(err, ErrValidation) {
			t.Errorf("oversized failure class err = %v, want ErrValidation", err)
		}
		if _, err := store.FinishProviderCall(ctx, alice, "no-such-id", ProviderCallFinish{
			Outcome: ProviderCallOutcomeOK,
		}, start); !errors.Is(err, ErrProviderCallNotFound) {
			t.Errorf("unknown id err = %v, want ErrProviderCallNotFound", err)
		}
	})

	t.Run("foreign run is a constraint failure", func(t *testing.T) {
		in := testProviderCall("run-that-is-not-alices", convID)
		if _, err := store.InsertProviderCall(ctx, alice, in, start); err == nil {
			t.Error("insert on a foreign run succeeded, want the run FK to refuse")
		}
	})
}

// ---------- principal isolation (hidden ≡ missing) ----------

// TestProviderCallPrincipalIsolation: the two-principal shape AGENTS §8
// demands — bob sees NONE of alice's calls (list empty, finish missing,
// summary zero), and bob's own insert on alice's run is refused by the
// run foreign key.
func TestProviderCallPrincipalIsolation(t *testing.T) {
	ctx := context.Background()
	store, alice, bob, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	inserted, err := store.InsertProviderCall(ctx, alice, testProviderCall(runID, convID), start)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}

	// Bob's list: hidden ≡ missing — the empty list, not an error.
	visible, err := store.ListProviderCalls(ctx, bob, runID)
	if err != nil {
		t.Fatalf("bob list: %v", err)
	}
	if len(visible) != 0 {
		t.Errorf("bob sees %d calls, want 0 (hidden ≡ missing)", len(visible))
	}

	// Bob's finish: missing.
	if _, err := store.FinishProviderCall(ctx, bob, inserted.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeOK,
	}, start); !errors.Is(err, ErrProviderCallNotFound) {
		t.Errorf("bob finish err = %v, want ErrProviderCallNotFound", err)
	}

	// Bob's summary: zero rows (not alice's numbers).
	sum, err := store.SummarizeProviderCalls(ctx, bob, runID)
	if err != nil {
		t.Fatalf("bob summary: %v", err)
	}
	if sum.Calls != 0 || sum.CallsWithUsage != 0 || sum.EstimatedPromptTokens != 0 {
		t.Errorf("bob summary = %+v, want zero", sum)
	}

	// Bob's OWN run: his call, his numbers.
	bobConv, err := store.CreateConversation(ctx, bob, "bob", start)
	if err != nil {
		t.Fatal(err)
	}
	bobRun, _, err := store.StartRun(ctx, bob, StartRunInput{
		ConversationID: bobConv.ID, Content: "my week?", IdempotencyKey: "k-acct-bob",
	}, start)
	if err != nil {
		t.Fatal(err)
	}
	bobInsert, err := store.InsertProviderCall(ctx, bob, testProviderCall(bobRun.ID, bobConv.ID), start)
	if err != nil {
		t.Fatalf("bob insert: %v", err)
	}
	// Alice's list over BOB's run: nothing.
	if visible, err := store.ListProviderCalls(ctx, alice, bobRun.ID); err != nil || len(visible) != 0 {
		t.Errorf("alice over bob's run = %+v (%v), want empty", visible, err)
	}
	// Bob's list over his run: his call.
	if visible, err := store.ListProviderCalls(ctx, bob, bobRun.ID); err != nil || len(visible) != 1 ||
		visible[0].ID != bobInsert.ID {
		t.Errorf("bob over his run = %+v (%v), want his call", visible, err)
	}
}

// ---------- list + summary ----------

// TestProviderCallListOrderingAndSummary: the run's calls list in
// (round, attempt) order; the summary aggregates the estimate over
// EVERY row and the actuals over the reporting rows only (the
// calibration basis — a no-usage row contributes NULL, never zero).
func TestProviderCallListOrderingAndSummary(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	// Round 0 attempt 1: reported usage. Round 0 attempt 2 (a retry):
	// failed, NO usage. Round 1: reported usage.
	first := testProviderCall(runID, convID)
	first.Round, first.Attempt = 0, 1
	first, err := store.InsertProviderCall(ctx, alice, first, start)
	if err != nil {
		t.Fatal(err)
	}
	p, c, cached := int64(1000), int64(40), int64(200)
	if _, err := store.FinishProviderCall(ctx, alice, first.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeOK, ActualPromptTokens: &p,
		ActualCompletionTokens: &c, ActualCachedTokens: &cached,
	}, start.Add(time.Second)); err != nil {
		t.Fatal(err)
	}

	retry := testProviderCall(runID, convID)
	retry.Round, retry.Attempt = 0, 2
	retry.EstimatedPromptTokens = 900
	retry, err = store.InsertProviderCall(ctx, alice, retry, start.Add(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.FinishProviderCall(ctx, alice, retry.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeFailed, FailureClass: "provider_bad_response",
	}, start.Add(3*time.Second)); err != nil {
		t.Fatal(err)
	}

	second := testProviderCall(runID, convID)
	second.Round, second.Attempt = 1, 1
	second, err = store.InsertProviderCall(ctx, alice, second, start.Add(4*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	p2 := int64(1100)
	if _, err := store.FinishProviderCall(ctx, alice, second.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeOK, ActualPromptTokens: &p2,
	}, start.Add(5*time.Second)); err != nil {
		t.Fatal(err)
	}

	// The list: (round, attempt) order.
	calls, err := store.ListProviderCalls(ctx, alice, runID)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(calls) != 3 {
		t.Fatalf("list = %d calls, want 3", len(calls))
	}
	type pos struct{ round, attempt int }
	got := []pos{{calls[0].Round, calls[0].Attempt}, {calls[1].Round, calls[1].Attempt}, {calls[2].Round, calls[2].Attempt}}
	want := []pos{{0, 1}, {0, 2}, {1, 1}}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order = %+v, want %+v", got, want)
		}
	}

	// The summary: 3 calls, 2 with usage; the estimate over all three;
	// the actuals over the reporting rows only.
	sum, err := store.SummarizeProviderCalls(ctx, alice, runID)
	if err != nil {
		t.Fatalf("summary: %v", err)
	}
	if sum.Calls != 3 || sum.CallsWithUsage != 2 {
		t.Errorf("calls/with_usage = %d/%d, want 3/2", sum.Calls, sum.CallsWithUsage)
	}
	if sum.EstimatedPromptTokens != 1234+900+1234 {
		t.Errorf("estimated = %d, want %d", sum.EstimatedPromptTokens, 1234+900+1234)
	}
	if !sum.ActualPromptTokens.Valid || sum.ActualPromptTokens.Int64 != 1000+1100 {
		t.Errorf("actual_prompt = %+v, want 2100 (the reporting rows)", sum.ActualPromptTokens)
	}
	if !sum.ActualCompletionTokens.Valid || sum.ActualCompletionTokens.Int64 != 40 {
		t.Errorf("actual_completion = %+v, want 40", sum.ActualCompletionTokens)
	}
	if !sum.ActualCachedTokens.Valid || sum.ActualCachedTokens.Int64 != 200 {
		t.Errorf("actual_cached = %+v, want 200", sum.ActualCachedTokens)
	}
}

// TestProviderCallSummaryNoUsageAtAll: a run whose engine reported NO
// usage at all leaves the actual totals NULL (never zero) — the honest
// calibration basis (D3).
func TestProviderCallSummaryNoUsageAtAll(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	inserted, err := store.InsertProviderCall(ctx, alice, testProviderCall(runID, convID), start)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeCanceled,
	}, start.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	sum, err := store.SummarizeProviderCalls(ctx, alice, runID)
	if err != nil {
		t.Fatalf("summary: %v", err)
	}
	if sum.Calls != 1 || sum.CallsWithUsage != 0 {
		t.Errorf("calls/with_usage = %d/%d, want 1/0", sum.Calls, sum.CallsWithUsage)
	}
	if sum.ActualPromptTokens.Valid || sum.ActualCompletionTokens.Valid || sum.ActualCachedTokens.Valid {
		t.Errorf("actuals = %+v, want all NULL (never zero-for-unknown)", sum)
	}
}

// TestProviderCallCompactionKind: the compaction call records under its
// own kind (the vocabulary's second member) with its own reservation —
// the ledger tells assistant rounds and compaction calls apart.
func TestProviderCallCompactionKind(t *testing.T) {
	ctx := context.Background()
	store, alice, _, convID, runID := newAccountingWorld(t)
	start := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)

	in := testProviderCall(runID, convID)
	in.CallKind = ProviderCallKindCompaction
	in.Round = 9 // the compaction call's position is the orchestrator's
	in.Breakdown.Summary = 50
	in.Breakdown.OutputReservation = 200
	inserted, err := store.InsertProviderCall(ctx, alice, in, start)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}
	if _, err := store.FinishProviderCall(ctx, alice, inserted.ID, ProviderCallFinish{
		Outcome: ProviderCallOutcomeOK,
	}, start.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	got, err := store.GetProviderCall(ctx, alice, inserted.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.CallKind != ProviderCallKindCompaction {
		t.Errorf("kind = %q", got.CallKind)
	}
	if got.Breakdown.Summary != 50 || got.Breakdown.OutputReservation != 200 {
		t.Errorf("breakdown = %+v", got.Breakdown)
	}
}
