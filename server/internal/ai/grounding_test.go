// grounding_test.go — the M4 grounding stage (ADR 0029 D4): citation
// extraction, the run-local evidence set (search / get-by-ID /
// get-by-source captures), the mechanical attribution check (including
// provenance drift), the semantic verifier's strict-schema verdict,
// the bounded correction retry and the ONE answer repair, and the
// honest labels — "verified" only ever through the verifier.
package ai

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// ---------- helpers ----------

// groundingAssistantMessage returns the run's persisted assistant
// message (the grounding record's carrier).
func groundingAssistantMessage(t *testing.T, w *harnessWorld, run AiRun) AiMessage {
	t.Helper()
	msgs, err := w.store.ListMessages(context.Background(), w.alice, run.ConversationID)
	if err != nil {
		t.Fatal(err)
	}
	var last AiMessage
	found := false
	for _, m := range msgs {
		if m.Role == "assistant" {
			last, found = m, true
		}
	}
	if !found {
		t.Fatal("no assistant message persisted")
	}
	return last
}

func groundedRun(t *testing.T, rt *Runtime, w *harnessWorld, fake *fakeToolLoop, content, key string) AiRun {
	t.Helper()
	run := safetyStartRun(t, rt, w, w.alice, content, key)
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status = %s (failure_class=%s detail=%s)", run.Status, run.FailureClass, run.FailureDetail)
	}
	return run
}

// ---------- citation extraction ----------

func TestExtractCitedClaims(t *testing.T) {
	cases := []struct {
		text string
		want []string
	}{
		{"The ACWR gap [MON-07] matters.", []string{"MON-07"}},
		{"Grouped: [SAF-29, SAF-65] and [SAF-73].", []string{"SAF-29", "SAF-65", "SAF-73"}},
		{"Dedup [STR-01] then [STR-01] again.", []string{"STR-01"}},
		{"No brackets here.", nil},
		{"Prose bracket [like this] is not a claim.", nil},
		{"Lowercase [str-01] is not the ID shape.", nil},
		{"Five digits [STR-01111] is not the ID shape.", nil},
		{"First-appearance order [MON-07, STR-01] beats [STR-01].", []string{"MON-07", "STR-01"}},
	}
	for _, c := range cases {
		got := extractCitedClaims(c.text)
		if len(got) == 0 && len(c.want) == 0 {
			continue
		}
		if strings.Join(got, ",") != strings.Join(c.want, ",") {
			t.Errorf("extract(%q) = %v, want %v", c.text, got, c.want)
		}
	}
}

// ---------- the quiet path ----------

func TestGroundingNoCitations(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "A plain answer with no claims cited."}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "hello", "k-g-none")

	msg := groundingAssistantMessage(t, w, run)
	if msg.Grounding != nil {
		t.Fatalf("grounding = %+v, want nil (an uncited answer carries no record)", msg.Grounding)
	}
	// No verifier round: the budget is spent only on cited answers.
	if n := fake.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (no verifier for an uncited answer)", n)
	}
}

// ---------- the verified path ----------

func TestGroundingVerified(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		// Round 0: the model reaches the KB.
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		// Round 1: the answer cites the claim it just retrieved.
		{content: "Acute:chronic workload ratio thresholds do not predict injury on their own [MON-07]."},
		// Round 2: the semantic verifier's strict-schema verdict.
		{content: `{"supported":true,"strength":"strong"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "does ACWR predict injury?", "k-g-ver")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil {
		t.Fatal("grounding = nil, want a record")
	}
	if g.Label != GroundingLabelVerified || g.Mechanical != GroundingMechanicalPassed {
		t.Errorf("label/mechanical = %s/%s, want verified/passed", g.Label, g.Mechanical)
	}
	if len(g.CitedClaims) != 1 || g.CitedClaims[0] != "MON-07" {
		t.Errorf("cited = %v, want [MON-07]", g.CitedClaims)
	}
	if g.Semantic == nil || g.Semantic.Status != GroundingSemanticVerified ||
		g.Semantic.Supported == nil || !*g.Semantic.Supported || g.Semantic.Strength != "strong" {
		t.Errorf("semantic = %+v, want verified/true/strong", g.Semantic)
	}

	// The verifier round: a SEPARATE pass — no tools, the answer +
	// the run's own evidence entries as its payload.
	calls := fake.callList()
	if len(calls) != 3 {
		t.Fatalf("provider calls = %d, want 3", len(calls))
	}
	v := calls[2]
	if len(v.Tools) != 0 {
		t.Errorf("verifier round tools = %d, want 0", len(v.Tools))
	}
	if len(v.Messages) == 0 || v.Messages[0].Role != ToolLoopRoleUser ||
		!strings.Contains(v.Messages[0].Content, "cited_claims") ||
		!strings.Contains(v.Messages[0].Content, "MON-07") {
		t.Errorf("verifier payload = %+v, want the answer + cited_claims", v.Messages)
	}

	// The run.finished payload carries the grounding summary.
	fin := safetyRunEvents(t, w, run.ID, RunEventFinished)
	if len(fin) != 1 {
		t.Fatalf("run.finished events = %d", len(fin))
	}
	sum, _ := fin[0]["grounding"].(map[string]any)
	if sum == nil || sum["label"] != GroundingLabelVerified {
		t.Errorf("run.finished grounding = %v, want the verified summary", fin[0]["grounding"])
	}

	// The record persists (the message row is the contract).
	fresh, err := w.store.GetMessage(context.Background(), w.alice, msg.ID)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.Grounding == nil || fresh.Grounding.Label != GroundingLabelVerified {
		t.Errorf("persisted grounding = %+v, want the verified record", fresh.Grounding)
	}
	// Owner scope: bob cannot see alice's message (hence its record).
	if _, err := w.store.GetMessage(context.Background(), w.bob, msg.ID); !errors.Is(err, ErrMessageNotFound) {
		t.Errorf("bob GetMessage = %v, want ErrMessageNotFound", err)
	}
}

func TestGroundingGetByIDCapture(t *testing.T) {
	// evidence.get by ID feeds the run set the same way a search does.
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.get", Arguments: `{"id":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "The claim holds [MON-07]."},
		{content: `{"supported":true,"strength":"moderate"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "tell me about MON-07", "k-g-getid")

	msg := groundingAssistantMessage(t, w, run)
	if msg.Grounding == nil || msg.Grounding.Label != GroundingLabelVerified {
		t.Fatalf("grounding = %+v, want verified", msg.Grounding)
	}
}

func TestRunEvidenceVerifierPayloadIncludesStructuredClaimFields(t *testing.T) {
	const (
		claimID    = "MON-09"
		number     = "g = 0.35 (95% CI 0.16-0.54); I2 = 95.8%"
		population = "team-sport athletes; 16 studies, 797 athletes pooled"
		usedFor    = "weighing ACWR evidence"
	)

	match := EvidenceMatch{
		ID: claimID, Summary: "Elevated ACWR showed a small-to-moderate association with injury.",
		Number: number, Population: population, UsedFor: usedFor, Contested: true,
		Quote:  "Elevated ACWR showed a small-to-moderate association with higher injury risk.",
		Source: EvidenceMatchSource{Key: "Ding2026", Title: "Training load meta-analysis", Level: "systematic-review"},
	}
	ev := newRunEvidence()
	ev.capture(map[string]any{"matches": []EvidenceMatch{match}})

	entry, ok := ev.entries[claimID]
	if !ok {
		t.Fatalf("captured entries = %v, want %s", ev.entries, claimID)
	}
	payload := entry.verifierPayload()
	for key, want := range map[string]string{
		"number": number, "population": population, "used_for": usedFor,
	} {
		if got, ok := payload[key].(string); !ok || got != want {
			t.Errorf("verifier payload %s = %v, want %q", key, payload[key], want)
		}
	}

	found := true
	claim := &AiEvidenceClaim{
		ID: claimID, SourceKey: "Ding2026", Summary: match.Summary,
		Number: number, Population: population, UsedFor: usedFor,
		Quote: match.Quote, Contested: true,
	}
	byID := newRunEvidence()
	byID.capture(map[string]any{
		"found": &found, "claim": claim,
		"source": &AiEvidenceSource{Key: "Ding2026", Title: "Training load meta-analysis", Level: "systematic-review"},
	})
	byIDPayload := byID.entries[claimID].verifierPayload()
	for key, want := range map[string]string{
		"number": number, "population": population, "used_for": usedFor,
	} {
		if got, ok := byIDPayload[key].(string); !ok || got != want {
			t.Errorf("evidence.get verifier payload %s = %v, want %q", key, byIDPayload[key], want)
		}
	}
}

func TestGroundingVerifierPromptUsesStructuredClaimFields(t *testing.T) {
	for _, field := range []string{"summary", "number", "population", "used_for", "quote"} {
		if !strings.Contains(groundingVerifierSystem, field) {
			t.Errorf("grounding verifier prompt does not name %q", field)
		}
	}
}

func TestGroundingRepairInstructionIsFinalAnswerOnly(t *testing.T) {
	instruction := groundingRepairInstruction([]string{"MON-32"})
	for _, want := range []string{
		"only the final user-facing answer", "do not mention the verifier",
		"prior draft", "dropped claims", "at most three concise bullets",
		"Every factual sentence must end with", "do not add a different claim ID",
	} {
		if !strings.Contains(instruction, want) {
			t.Errorf("grounding repair instruction missing %q", want)
		}
	}
}

func TestGroundingBareSourceEntry(t *testing.T) {
	// evidence.get by source yields BARE ID references: attribution is
	// checked against the source key only (the run never saw content).
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.get", Arguments: `{"source":"Impellizzeri2020b"}`},
		}}, finish: "tool_calls"},
		{content: "The workload claim [MON-07] belongs to that source."},
		{content: `{"supported":true,"strength":"weak"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "what does Impellizzeri2020b say?", "k-g-src")

	msg := groundingAssistantMessage(t, w, run)
	if msg.Grounding == nil || msg.Grounding.Label != GroundingLabelVerified {
		t.Fatalf("grounding = %+v, want verified via the bare entry", msg.Grounding)
	}
	if msg.Grounding.Mechanical != GroundingMechanicalPassed {
		t.Errorf("mechanical = %s, want passed", msg.Grounding.Mechanical)
	}
}

// ---------- attribution failures ----------

func TestGroundingOutsideRunSet(t *testing.T) {
	w := newHarnessWorld(t)
	// The answer cites a claim the run NEVER retrieved: outside the
	// run's evidence set, whatever the KB holds. No verifier round —
	// broken attribution fails first.
	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: "Strength work reduces injuries [STR-01]."},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "is strength work worth it?", "k-g-out")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelUngrounded {
		t.Fatalf("grounding = %+v, want ungrounded", g)
	}
	if len(g.Failures) != 1 || g.Failures[0] != "STR-01: outside-run-set" {
		t.Errorf("failures = %v, want [STR-01: outside-run-set]", g.Failures)
	}
	if g.Semantic != nil {
		t.Errorf("semantic = %+v, want nil (the verifier never ran)", g.Semantic)
	}
	if n := fake.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (no verifier after a mechanical failure)", n)
	}
}

func TestGroundingQuoteDrift(t *testing.T) {
	// The stored quotation moves AFTER the run captured it: the
	// mechanical check compares against the STORE (provenance drift),
	// not against the run's copy.
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "The claim [MON-07]."},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()
	// The drift lands between the tool call (round 0) and the final
	// answer (round 1): the hook fires when the provider is called.
	fake.hook = func(round int) {
		if round == 1 {
			if _, err := w.db.ExecContext(ctx,
				`UPDATE ai_evidence_claims SET quote = quote || ' DRIFTED' WHERE id='MON-07'`); err != nil {
				t.Errorf("drift update: %v", err)
			}
		}
	}
	run := groundedRun(t, rt, w, fake, "what does MON-07 say?", "k-g-drift")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelUngrounded {
		t.Fatalf("grounding = %+v, want ungrounded (quote drift)", g)
	}
	if len(g.Failures) != 1 || !strings.Contains(g.Failures[0], "quote-drift") {
		t.Errorf("failures = %v, want quote-drift", g.Failures)
	}
}

// ---------- the semantic verifier's failure paths ----------

func TestGroundingVerifierUnavailable(t *testing.T) {
	// The verifier is DOWN (both attempts): the answer is cited, never
	// verified — the honest label (DATA_GOVERNANCE §8).
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "The claim [MON-07]."},
		{err: errors.New("verifier down")},
		{err: errors.New("verifier down")},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "what does MON-07 say?", "k-g-down")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelCited {
		t.Fatalf("grounding = %+v, want cited", g)
	}
	if g.Semantic == nil || g.Semantic.Status != GroundingSemanticUnvalidated {
		t.Errorf("semantic = %+v, want unvalidated", g.Semantic)
	}
	if n := fake.callCount(); n != 4 {
		t.Errorf("provider calls = %d, want 4 (verifier + ONE bounded retry)", n)
	}
}

func TestGroundingMalformedThenCorrected(t *testing.T) {
	// A malformed verdict gets the ONE bounded retry with the
	// correction turn (the ask.go validator pattern); the corrected
	// verdict is what counts.
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "The claim [MON-07]."},
		{content: "Looks supported to me — no JSON here."},
		{content: `{"supported":true,"strength":"strong"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "what does MON-07 say?", "k-g-malformed")

	msg := groundingAssistantMessage(t, w, run)
	if msg.Grounding == nil || msg.Grounding.Label != GroundingLabelVerified {
		t.Fatalf("grounding = %+v, want verified after the correction retry", msg.Grounding)
	}
	// The retry carries the correction as an extra user turn.
	calls := fake.callList()
	if len(calls) != 4 {
		t.Fatalf("provider calls = %d, want 4", len(calls))
	}
	retry := calls[3]
	if len(retry.Messages) != 2 || retry.Messages[1].Role != ToolLoopRoleUser ||
		!strings.Contains(retry.Messages[1].Content, "exactly one JSON object") {
		t.Errorf("retry messages = %+v, want the correction turn", retry.Messages)
	}
}

func TestGroundingMalformedTwice(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "The claim [MON-07]."},
		{content: "no verdict"},
		{content: "still no verdict"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "what does MON-07 say?", "k-g-malformed2")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelCited {
		t.Fatalf("grounding = %+v, want cited", g)
	}
	if g.Semantic == nil || g.Semantic.Status != GroundingSemanticUnvalidated {
		t.Errorf("semantic = %+v, want unvalidated", g.Semantic)
	}
}

// ---------- the ONE answer repair ----------

func TestGroundingUnsupportedThenRepairVerified(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "ACWR predicts injury perfectly [MON-07]."},
		{content: `{"supported":false,"strength":"weak"}`},
		// The repair round: the model restates within the evidence.
		{content: "ACWR alone does not predict injury [MON-07]."},
		{content: `{"supported":true,"strength":"moderate"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "does ACWR predict injury?", "k-g-repair")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelVerified {
		t.Fatalf("grounding = %+v, want verified after the repair", g)
	}
	if g.Semantic.Strength != "moderate" {
		t.Errorf("strength = %s, want moderate (the post-repair verdict)", g.Semantic.Strength)
	}
	// The PERSISTED answer is the repaired one.
	if !strings.Contains(msg.Content, "does not predict") {
		t.Errorf("persisted answer = %q, want the repaired text", msg.Content)
	}
	// The repair round: the conversation + the repair instruction, no
	// tools (a narration retry).
	calls := fake.callList()
	if len(calls) != 5 {
		t.Fatalf("provider calls = %d, want 5", len(calls))
	}
	repair := calls[3]
	if len(repair.Tools) != 0 {
		t.Errorf("repair round tools = %d, want 0", len(repair.Tools))
	}
	last := repair.Messages[len(repair.Messages)-1]
	if last.Role != ToolLoopRoleUser || !strings.Contains(last.Content, "did not support") {
		t.Errorf("repair last turn = %+v, want the repair instruction", last)
	}
}

func TestGroundingRepairFails(t *testing.T) {
	// The repair echoes the overclaim and the second verdict still
	// says unsupported: the honest label is CITED, never verified.
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "ACWR predicts injury perfectly [MON-07]."},
		{content: `{"supported":false,"strength":"weak"}`},
		{content: "ACWR predicts injury perfectly [MON-07]."}, // the echo
		{content: `{"supported":false,"strength":"weak"}`},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "does ACWR predict injury?", "k-g-repairfail")

	msg := groundingAssistantMessage(t, w, run)
	g := msg.Grounding
	if g == nil || g.Label != GroundingLabelCited {
		t.Fatalf("grounding = %+v, want cited", g)
	}
	if g.Semantic == nil || g.Semantic.Status != GroundingSemanticUnsupported {
		t.Errorf("semantic = %+v, want unsupported", g.Semantic)
	}
	if g.Semantic.Supported == nil || *g.Semantic.Supported {
		t.Errorf("supported = %v, want false", g.Semantic.Supported)
	}
	// The echo is not a repair: the ORIGINAL answer stands.
	if !strings.Contains(msg.Content, "predicts injury perfectly") {
		t.Errorf("persisted answer = %q, want the original", msg.Content)
	}
}

func TestGroundingRepairDropsEveryClaim(t *testing.T) {
	// The repaired answer cites nothing: no evidence claim, no
	// grounding record — the honest absence.
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"MON-07"}`},
		}}, finish: "tool_calls"},
		{content: "ACWR predicts injury perfectly [MON-07]."},
		{content: `{"supported":false,"strength":"weak"}`},
		{content: "ACWR alone is not enough to predict anything."},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run := groundedRun(t, rt, w, fake, "does ACWR predict injury?", "k-g-repairdrop")

	msg := groundingAssistantMessage(t, w, run)
	if msg.Grounding != nil {
		t.Errorf("grounding = %+v, want nil (the repair dropped every claim)", msg.Grounding)
	}
}
