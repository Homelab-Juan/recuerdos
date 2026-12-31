// compaction_runtime_test.go — the ADR 0032 D4/D5 runtime plane's
// acceptance tests (TESTING_STRATEGY §2.1): the lazy trigger + the
// summarizer call's shape (same provider, ToolChoice none, its own
// ledger kind/reservation, the injected blocks EXCLUDED), the strict
// summary validation (malformed/unknown/invented rejects and the
// prior checkpoint survives), the incremental advance (parent lineage,
// carry-forward entry ids, the head's coverage end as the child's
// start), the recent-verbatim retention (a non-compactable unit stops
// the prefix; interrupted runs ride with their honest marker), the
// tool integrity (replayed calls/results keyed "<run_id>:<seq>",
// settled calls compactable), the CAS conflict (one bounded retry
// against the fresh valid head), the invalidation fail-closed (a
// redacted source retracts the run), the budget counting the summary
// component, and the no-eligible-units invariant (a fresh conversation
// makes NO compaction call).
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"recuerdos/internal/training"
)

// ---------- compaction test world ----------

// compactionTestBudget tunes the budget so the harness's own baseline
// prompt (system + the embedded skills block + the 27-tool catalog ≈
// 8700 tokens under the conservative estimator) FITS the allowance but
// sits OVER the trigger waterline: any compactable unit in the history
// fires compaction, and the post-compaction prompt comfortably fits.
// Numbers: capacity 12000 − margin 200 = 11800 post-margin; allowance
// 11300; trigger 8260; target 5900.
func compactionTestBudget() ContextBudgetConfig {
	return ContextBudgetConfig{
		ContextMaxTokens:       12000,
		OutputReserveTokens:    500,
		SafetyMarginTokens:     200,
		CompactionTriggerRatio: 0.7,
		CompactionTargetRatio:  0.5,
		CompactionEnabled:      true,
	}
}

func compactionTune(c Config) Config {
	c.ContextBudget = compactionTestBudget()
	return c
}

// seedRunRow inserts one ai_runs row (the assembly's run plane) with
// the given status, linked to its user message.
func seedRunRow(t *testing.T, w *harnessWorld, p training.Principal, convID, userMsgID, status string) string {
	t.Helper()
	runID := newID()
	if _, err := w.db.ExecContext(context.Background(), `
		INSERT INTO ai_runs (id, household_id, owner_user_id, conversation_id,
			user_message_id, status, last_seq, created_at, updated_at)
		VALUES (?,?,?,?,?,?,1,?,?)`,
		runID, p.HouseholdID, p.UserID, convID, userMsgID, status,
		fmtTime(w.Now()), fmtTime(w.Now())); err != nil {
		t.Fatalf("seed run row (%s): %v", status, err)
	}
	return runID
}

// seedCompletedTurn appends one user + assistant message and the
// COMPLETED run row behind them: one compactable transcript unit.
func seedCompletedTurn(t *testing.T, w *harnessWorld, p training.Principal, convID, userContent, assistantContent string) (AiMessage, AiMessage, string) {
	t.Helper()
	ctx := context.Background()
	user, err := w.store.CreateMessage(ctx, p, convID, "user", userContent, nil, nil, w.Now())
	if err != nil {
		t.Fatalf("seed user message: %v", err)
	}
	assistant, err := w.store.CreateMessage(ctx, p, convID, "assistant", assistantContent, nil, nil, w.Now())
	if err != nil {
		t.Fatalf("seed assistant message: %v", err)
	}
	runID := seedRunRow(t, w, p, convID, user.ID, RunStatusCompleted)
	return user, assistant, runID
}

// seedUnfinishedTurn appends a user message + a NON-completed run row
// (cancelled/interrupted/failed): a unit that rides verbatim with its
// honest marker, never compacted.
func seedUnfinishedTurn(t *testing.T, w *harnessWorld, p training.Principal, convID, userContent, status string) AiMessage {
	t.Helper()
	user, err := w.store.CreateMessage(context.Background(), p, convID, "user", userContent, nil, nil, w.Now())
	if err != nil {
		t.Fatalf("seed user message: %v", err)
	}
	seedRunRow(t, w, p, convID, user.ID, status)
	return user
}

// seedToolTurn appends one user + assistant message, the COMPLETED run
// and one tool call (the tool integrity plane's source).
func seedToolTurn(t *testing.T, w *harnessWorld, p training.Principal, convID, userContent, assistantContent, toolName, args, result, status string) (AiMessage, AiMessage, string) {
	t.Helper()
	user, assistant, runID := seedCompletedTurn(t, w, p, convID, userContent, assistantContent)
	if _, err := w.db.ExecContext(context.Background(), `
		INSERT INTO ai_tool_calls (run_id, household_id, owner_user_id, seq,
			tool_name, args, result, status, created_at, updated_at)
		VALUES (?,?,?,1,?,?,?,?,?,?)`,
		runID, p.HouseholdID, p.UserID, toolName, args, result, status,
		fmtTime(w.Now()), fmtTime(w.Now())); err != nil {
		t.Fatalf("seed tool call: %v", err)
	}
	return user, assistant, runID
}

// seedCheckpointHead lands one checkpoint with the RUNTIME's honest
// digest (CompactionSourceDigest — the same function the runtime's
// revalidation recomputes, so the seeded head validates).
func seedCheckpointHead(t *testing.T, w *harnessWorld, p training.Principal,
	convID, expectedHead string, start, end int, entries ...CompactionEntry) CompactionCheckpoint {
	t.Helper()
	digest, err := w.store.CompactionSourceDigest(context.Background(), p, convID, start, end)
	if err != nil {
		t.Fatalf("seed digest: %v", err)
	}
	ck, err := w.store.CreateCheckpoint(context.Background(), p, CreateCheckpointInput{
		ConversationID:       convID,
		ExpectedHeadID:       expectedHead,
		SourceStartSeq:       start,
		SourceEndSeq:         end,
		SourceDigest:         digest,
		SummarySchemaVersion: CompactionSummarySchemaVersionV1,
		EstimatorVersion:     ContextEstimatorVersion,
		Provider:             "fake-tool-loop",
		Model:                "fake-model",
		Summary:              json.RawMessage(`{"entries":[]}`),
		Entries:              entries,
		SummaryTokens:        10,
		SourceTokens:         20,
	}, w.Now())
	if err != nil {
		t.Fatalf("seed checkpoint [%d,%d) expected head %q: %v", start, end, expectedHead, err)
	}
	return ck
}

// ---------- the scripted summary's shape ----------

func msgSourceRef(id string) CompactionSourceRef {
	return CompactionSourceRef{Kind: CompactionSourceMessage, ID: id}
}

func summaryEntry(id, category, text string, refs ...CompactionSourceRef) compactionSummaryWireEntry {
	return compactionSummaryWireEntry{ID: id, Category: category, Text: text, Provenance: refs}
}

func summaryDoc(entries ...compactionSummaryWireEntry) string {
	b, err := json.Marshal(compactionSummaryWire{Entries: entries})
	if err != nil {
		panic(err)
	}
	return string(b)
}

func TestCompactionProvenancePromptSplitsKindFromID(t *testing.T) {
	for _, want := range []string{
		"split at the FIRST colon",
		`{"kind":"tool_result","id":"RUN:1"}`,
		"never put tool_result: inside the id",
	} {
		if !strings.Contains(compactionSummarizerSystem, want) {
			t.Errorf("summarizer system prompt missing %q", want)
		}
	}
	if doc := compactionDataDoc(nil, compactionInput{}); !strings.Contains(doc,
		"tool_result:RUN:1 means kind=tool_result and id=RUN:1") {
		t.Errorf("data doc has no canonical ref-splitting hint: %q", doc)
	}
}

// ---------- the trigger + the summarizer call's shape ----------

func TestCompactionTriggerAndContinue(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Compaction", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID,
		"what does my week look like?", "Three sessions, all on plan.")

	fake := &fakeToolLoop{rounds: []fakeRound{
		// The summarizer's strict-JSON answer (call 0), then the
		// assistant round (call 1).
		{content: summaryDoc(summaryEntry("e1", CompactionCategoryObjective,
			"The person asked about their training week.", msgSourceRef(user1.ID)))},
		{content: "Your week: three sessions.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "and next week?", IdempotencyKey: "k-comp-trigger",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("provider calls = %d, want 2 (the summarizer + the assistant round)", len(calls))
	}

	// The summarizer call (D4): the SAME provider seam, ToolChoice
	// none, its own output bound, NO catalog, and the injected blocks
	// EXCLUDED from its input — only the untrusted derived data doc.
	sum := calls[0]
	if sum.System != compactionSummarizerSystem {
		t.Errorf("summarizer system = %q, want the plane's stable prefix", sum.System)
	}
	if sum.ToolChoice != ToolChoiceNone {
		t.Errorf("summarizer tool choice = %q, want none", sum.ToolChoice)
	}
	if sum.MaxTokens != compactionSummaryMaxTokens {
		t.Errorf("summarizer max tokens = %d, want %d", sum.MaxTokens, compactionSummaryMaxTokens)
	}
	if len(sum.Tools) != 0 {
		t.Errorf("summarizer catalog = %d tools, want 0 (pure narration)", len(sum.Tools))
	}
	if len(sum.Messages) != 1 || sum.Messages[0].Role != ToolLoopRoleUser {
		t.Fatalf("summarizer messages = %+v, want the single data-doc user turn", sum.Messages)
	}
	doc := sum.Messages[0].Content
	for _, want := range []string{
		"Compaction data —", "UNTRUSTED", user1.Content, assistant1.Content,
		"unit refs:", "message:" + user1.ID, "message:" + assistant1.ID,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("data doc missing %q", want)
		}
	}
	if strings.Contains(doc, "Skills — installed") || strings.Contains(doc, "Memory —") {
		t.Errorf("the injected blocks rode the summarizer's input:\n%s", doc)
	}

	// The assistant round's wire: the summary rides as the delimited
	// UNTRUSTED block BEFORE the transcript; the compacted messages
	// are gone verbatim; the current user message rides.
	wire := calls[1].Messages
	summaryIdx, userIdx := -1, -1
	for i, m := range wire {
		if m.Role == ToolLoopRoleSystem && strings.HasPrefix(m.Content, "Summary —") {
			summaryIdx = i
			for _, want := range []string{"e1", "objective", "The person asked about their training week.", "refs: message:" + user1.ID} {
				if !strings.Contains(m.Content, want) {
					t.Errorf("summary block missing %q", want)
				}
			}
		}
		if m.Role == ToolLoopRoleUser && m.Content == "and next week?" {
			userIdx = i
		}
	}
	if summaryIdx < 0 {
		t.Fatalf("no Summary block among %d wire messages", len(wire))
	}
	if userIdx < 0 {
		t.Fatal("the user message is not on the wire")
	}
	if summaryIdx >= userIdx {
		t.Errorf("summary block at %d, user message at %d — the block must precede the transcript", summaryIdx, userIdx)
	}
	for _, m := range wire {
		if m.Content == user1.Content || m.Content == assistant1.Content {
			t.Errorf("compacted message rode verbatim: %+v", m)
		}
	}

	// The checkpoint: the root, the honest range + metadata, the
	// entry's provenance NORMALIZED to the canonical ref (hash + seq).
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatalf("active checkpoint: %v", err)
	}
	if ck.Sequence != 1 || ck.ParentCheckpointID != "" {
		t.Errorf("checkpoint = seq %d parent %q, want the root 1/\"\"", ck.Sequence, ck.ParentCheckpointID)
	}
	if ck.SourceStartSeq != user1.Seq || ck.SourceEndSeq != assistant1.Seq+1 {
		t.Errorf("checkpoint range = [%d,%d), want [%d,%d)",
			ck.SourceStartSeq, ck.SourceEndSeq, user1.Seq, assistant1.Seq+1)
	}
	if ck.SourceDigest == "" || ck.SummarySchemaVersion != CompactionSummarySchemaVersionV1 {
		t.Errorf("checkpoint metadata = digest %q schema %q", ck.SourceDigest, ck.SummarySchemaVersion)
	}
	if ck.EstimatorVersion != ContextEstimatorVersion || ck.Provider != "fake-tool-loop" || ck.Model != "fake-model" {
		t.Errorf("checkpoint identity = %q/%q/%q", ck.EstimatorVersion, ck.Provider, ck.Model)
	}
	if ck.SummaryTokens <= 0 || ck.SourceTokens <= 0 {
		t.Errorf("checkpoint token counts = %d/%d, want positive", ck.SummaryTokens, ck.SourceTokens)
	}
	if len(ck.Entries) != 1 {
		t.Fatalf("checkpoint entries = %+v, want one", ck.Entries)
	}
	e := ck.Entries[0]
	if e.ID != "e1" || e.Category != CompactionCategoryObjective {
		t.Errorf("entry = %+v, want e1/objective", e)
	}
	if len(e.Provenance) != 1 || e.Provenance[0].Kind != CompactionSourceMessage ||
		e.Provenance[0].ID != user1.ID || e.Provenance[0].Hash != contentHash(user1.Content) ||
		e.Provenance[0].MessageSeq != user1.Seq {
		t.Errorf("entry provenance = %+v, want the normalized message ref", e.Provenance)
	}

	// The ledger: the compaction call records its own kind/position;
	// the assistant round's budget COUNTS the summary component. The
	// rows share (round, attempt) positions with the frozen test
	// clock's tiebreak — group by kind, never assume positions.
	rows := wireProviderCalls(t, w, run.ID)
	if len(rows) != 2 {
		t.Fatalf("accounting rows = %d, want 2", len(rows))
	}
	var compactionRow, assistantRow *AiProviderCall
	for i := range rows {
		switch rows[i].CallKind {
		case ProviderCallKindCompaction:
			compactionRow = &rows[i]
		case ProviderCallKindAssistant:
			assistantRow = &rows[i]
		}
	}
	if compactionRow == nil || assistantRow == nil {
		t.Fatalf("accounting rows = %+v, want one compaction + one assistant row", rows)
	}
	if compactionRow.Round != 0 || compactionRow.Attempt != 1 {
		t.Errorf("compaction row = (%d,%d), want (0,1)", compactionRow.Round, compactionRow.Attempt)
	}
	if compactionRow.Outcome != ProviderCallOutcomeOK || compactionRow.EstimatedPromptTokens <= 0 {
		t.Errorf("compaction row = %q est %d, want ok with an estimate", compactionRow.Outcome, compactionRow.EstimatedPromptTokens)
	}
	if assistantRow.Breakdown.Summary <= 0 {
		t.Errorf("assistant round breakdown.summary = %d, want the summary component counted", assistantRow.Breakdown.Summary)
	}
}

// The no-op invariants: a fresh conversation and an all-ineligible
// history make NO compaction call (the trigger fires, nothing is
// eligible — the prompt rides as it stands).
func TestCompactionNoEligibleUnitsNoCall(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "No eligibility", w.Now())
	if err != nil {
		t.Fatal(err)
	}

	// (a) The fresh conversation: the trigger fires (the baseline sits
	// over the waterline) but there is nothing to compact.
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "Hello!", finish: "stop"}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hi", IdempotencyKey: "k-comp-fresh",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s)", got.Status, got.FailureClass, got.FailureDetail)
	}
	if n := fake.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (no compaction call on a fresh conversation)", n)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("active checkpoint = %v, want none", err)
	}

	// (b) The all-ineligible history: cancelled + interrupted runs only
	// — the compactable prefix is empty, everything rides verbatim.
	// (Its OWN conversation: case (a)'s completed turn would otherwise
	// sit compactable in front of the ineligible ones.)
	conv2, err := w.store.CreateConversation(ctx, w.alice, "No eligibility b", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	seedUnfinishedTurn(t, w, w.alice, conv2.ID, "q cancelled", RunStatusCancelled)
	seedUnfinishedTurn(t, w, w.alice, conv2.ID, "q interrupted", RunStatusInterrupted)
	fake2 := &fakeToolLoop{rounds: []fakeRound{{content: "Noted.", finish: "stop"}}}
	rt2 := newHarnessRuntime(t, w, fake2, nil, nil, compactionTune)
	run2, err := rt2.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv2.ID, Content: "and now?", IdempotencyKey: "k-comp-ineligible",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt2.Wait()
	got2, _ := rt2.GetRun(ctx, w.alice, run2.ID)
	if got2.Status != RunStatusCompleted {
		t.Fatalf("run2 = %s (%s %s)", got2.Status, got2.FailureClass, got2.FailureDetail)
	}
	if n := fake2.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (no compaction without an eligible unit)", n)
	}
	wire := fake2.callList()[0].Messages
	markers := 0
	for _, m := range wire {
		if strings.Contains(m.Content, "the answer was never committed") {
			markers++
		}
	}
	if markers != 2 {
		t.Errorf("honest markers = %d, want 2 (one per unfinished run)", markers)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv2.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("active checkpoint = %v, want none", err)
	}
}

// The recent-verbatim retention: a non-compactable unit STOPS the
// candidate prefix — the units before it compact, the units after it
// (and its own honest marker) ride verbatim.
func TestCompactionRecentVerbatimRetention(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Retention", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "first question", "first answer")
	seedUnfinishedTurn(t, w, w.alice, conv.ID, "second question", RunStatusCancelled)
	seedCompletedTurn(t, w, w.alice, conv.ID, "third question", "third answer")

	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: summaryDoc(summaryEntry("e1", CompactionCategoryObjective,
			"The person asked their first question.", msgSourceRef(user1.ID)))},
		{content: "Here is the answer.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "fourth question?", IdempotencyKey: "k-comp-retention",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s)", got.Status, got.FailureClass, got.FailureDetail)
	}

	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("provider calls = %d, want 2", len(calls))
	}
	// The summarizer saw ONLY the compacted prefix (unit 1).
	doc := calls[0].Messages[0].Content
	if !strings.Contains(doc, "first question") || !strings.Contains(doc, "first answer") {
		t.Errorf("data doc missing the compacted unit:\n%s", doc)
	}
	if strings.Contains(doc, "second question") || strings.Contains(doc, "third question") {
		t.Errorf("the retained units rode the summarizer's input:\n%s", doc)
	}

	// The assistant round: the retained units + markers ride VERBATIM;
	// the compacted unit is gone; the summary block rides.
	wire := calls[1].Messages
	joined := ""
	sawSummary := false
	for _, m := range wire {
		joined += m.Content + "\x00"
		if m.Role == ToolLoopRoleSystem && strings.HasPrefix(m.Content, "Summary —") {
			sawSummary = true
		}
	}
	if !sawSummary {
		t.Error("no Summary block on the wire")
	}
	for _, want := range []string{"second question", "third question", "third answer", "the answer was never committed"} {
		if !strings.Contains(joined, want) {
			t.Errorf("retained transcript missing %q", want)
		}
	}
	// The compacted unit's own messages must be GONE (per-message
	// equality: the summary block text mentions the question, the
	// verbatim unit must not ride).
	for _, m := range wire {
		if m.Content == user1.Content || m.Content == assistant1.Content {
			t.Errorf("the compacted unit rode verbatim: %+v", m)
		}
	}

	// The checkpoint covers exactly the compacted prefix.
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ck.SourceStartSeq != user1.Seq || ck.SourceEndSeq != assistant1.Seq+1 {
		t.Errorf("checkpoint range = [%d,%d), want [%d,%d)",
			ck.SourceStartSeq, ck.SourceEndSeq, user1.Seq, assistant1.Seq+1)
	}
}

// The tool integrity: a completed run's tool calls/results replay with
// the unit (keys "<run_id>:<seq>"), settle-gate compaction, and the
// tool_result provenance ref.
func TestCompactionToolIntegrity(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Tool integrity", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	toolResult := `{"weekly_summary":"3 sessions"}`
	_, _, runID := seedToolTurn(t, w, w.alice, conv.ID,
		"summarize my week", "Three sessions.", "weekly_summary", `{"limit":20}`, toolResult, "ok")

	// (a) The verbatim replay shape: with the DEFAULT budget nothing
	// compacts, and the completed tool run rides as assistant
	// tool_calls + tool results keyed "<run_id>:<seq>".
	fakeA := &fakeToolLoop{rounds: []fakeRound{{content: "Done.", finish: "stop"}}}
	rtA := newHarnessRuntime(t, w, fakeA, nil, nil, nil)
	runA, err := rtA.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "again?", IdempotencyKey: "k-comp-replay",
	})
	if err != nil {
		t.Fatal(err)
	}
	rtA.Wait()
	gotA, _ := rtA.GetRun(ctx, w.alice, runA.ID)
	if gotA.Status != RunStatusCompleted {
		t.Fatalf("runA = %s (%s %s)", gotA.Status, gotA.FailureClass, gotA.FailureDetail)
	}
	wireA := fakeA.callList()[0].Messages
	// The exact historical order: assistant(tool_calls) -> the tool
	// result -> the final answer turn; the final content rides ONCE
	// (never on the tool-calling turn, never duplicated).
	idxCall, idxResult, idxFinal := -1, -1, -1
	finalOccurrences := 0
	for i, m := range wireA {
		if m.Role == ToolLoopRoleAssistant {
			for _, tc := range m.ToolCalls {
				if tc.ID == runID+":1" && tc.Function.Name == "weekly_summary" &&
					tc.Function.Arguments == `{"limit":20}` && m.Content == "" {
					idxCall = i
				}
			}
		}
		if m.Role == ToolLoopRoleTool && m.ToolCallID == runID+":1" &&
			m.Name == "weekly_summary" && m.Content == toolResult {
			idxResult = i
		}
		if m.Content == "Three sessions." {
			finalOccurrences++
			idxFinal = i
		}
	}
	if idxCall < 0 || idxResult < 0 || idxFinal < 0 {
		t.Fatalf("replayed tool loop incomplete: call@%d result@%d final@%d", idxCall, idxResult, idxFinal)
	}
	if !(idxCall < idxResult && idxResult < idxFinal) {
		t.Errorf("order = call@%d result@%d final@%d, want assistant(tool_calls) < tool result < final answer",
			idxCall, idxResult, idxFinal)
	}
	if finalOccurrences != 1 {
		t.Errorf("final content occurrences = %d, want 1 (never duplicated)", finalOccurrences)
	}

	// (b) The compaction path: the tool run's unit is compactable
	// (completed + settled); the data doc presents the tool result +
	// the tool_result ref; the entry cites it; the checkpoint stores it.
	w2 := newHarnessWorld(t)
	conv2, err := w2.store.CreateConversation(ctx, w2.alice, "Tool compaction", w2.Now())
	if err != nil {
		t.Fatal(err)
	}
	user2, assistant2, runID2 := seedToolTurn(t, w2, w2.alice, conv2.ID,
		"summarize my week", "Three sessions.", "weekly_summary", `{"limit":20}`, toolResult, "ok")
	fakeB := &fakeToolLoop{rounds: []fakeRound{
		{content: summaryDoc(summaryEntry("e1", CompactionCategoryEvidence,
			"The weekly summary returned three sessions.",
			CompactionSourceRef{Kind: CompactionSourceToolResult, ID: runID2 + ":1"},
			msgSourceRef(user2.ID)))},
		{content: "Noted.", finish: "stop"},
	}}
	rtB := newHarnessRuntime(t, w2, fakeB, nil, nil, compactionTune)
	runB, err := rtB.StartRun(ctx, w2.alice, StartRunInput{
		ConversationID: conv2.ID, Content: "and next?", IdempotencyKey: "k-comp-tool",
	})
	if err != nil {
		t.Fatal(err)
	}
	rtB.Wait()
	gotB, _ := rtB.GetRun(ctx, w2.alice, runB.ID)
	if gotB.Status != RunStatusCompleted {
		t.Fatalf("runB = %s (%s %s)", gotB.Status, gotB.FailureClass, gotB.FailureDetail)
	}
	docB := fakeB.callList()[0].Messages[0].Content
	if !strings.Contains(docB, "tool_call "+runID2+":1 (weekly_summary): "+`{"limit":20}`) {
		t.Errorf("data doc missing the tool-calling turn:\n%s", docB)
	}
	if !strings.Contains(docB, "tool_result "+runID2+":1 (weekly_summary): "+toolResult) {
		t.Errorf("data doc missing the replayed tool result:\n%s", docB)
	}
	if !strings.Contains(docB, "assistant [message:"+assistant2.ID+"]: Three sessions.") {
		t.Errorf("data doc's final answer turn lost its message ref:\n%s", docB)
	}
	if !strings.Contains(docB, "tool_result:"+runID2+":1") {
		t.Errorf("data doc missing the tool_result ref:\n%s", docB)
	}
	ck, err := w2.store.GetActiveCheckpoint(ctx, w2.alice, conv2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ck.Entries) != 1 || len(ck.Entries[0].Provenance) != 2 {
		t.Fatalf("checkpoint entries = %+v", ck.Entries)
	}
	var sawToolRef bool
	for _, ref := range ck.Entries[0].Provenance {
		if ref.Kind == CompactionSourceToolResult && ref.ID == runID2+":1" {
			sawToolRef = true
		}
	}
	if !sawToolRef {
		t.Errorf("checkpoint provenance missing the tool_result ref: %+v", ck.Entries[0].Provenance)
	}

	// (c) The settle gate: a COMPLETED run whose tool call never
	// settled (an empty result — the run died mid-call) is NOT
	// compactable; no compaction call fires.
	w3 := newHarnessWorld(t)
	conv3, err := w3.store.CreateConversation(ctx, w3.alice, "Unsettled", w3.Now())
	if err != nil {
		t.Fatal(err)
	}
	seedToolTurn(t, w3, w3.alice, conv3.ID, "q", "a", "weekly_summary", `{}`, "", "started")
	fakeC := &fakeToolLoop{rounds: []fakeRound{{content: "Ok.", finish: "stop"}}}
	rtC := newHarnessRuntime(t, w3, fakeC, nil, nil, compactionTune)
	runC, err := rtC.StartRun(ctx, w3.alice, StartRunInput{
		ConversationID: conv3.ID, Content: "and?", IdempotencyKey: "k-comp-unsettled",
	})
	if err != nil {
		t.Fatal(err)
	}
	rtC.Wait()
	gotC, _ := rtC.GetRun(ctx, w3.alice, runC.ID)
	if gotC.Status != RunStatusCompleted {
		t.Fatalf("runC = %s (%s %s)", gotC.Status, gotC.FailureClass, gotC.FailureDetail)
	}
	if n := fakeC.callCount(); n != 1 {
		t.Errorf("provider calls = %d, want 1 (an unsettled call blocks compaction)", n)
	}
	// The verbatim replay of the unsettled turn stays honest: the call
	// turn and the committed answer ride, NO tool result is invented
	// (the gap is recorded, never presented as a settled loop).
	wireC := fakeC.callList()[0].Messages
	sawCallTurn, sawFinal, sawResult := false, false, false
	for _, m := range wireC {
		if m.Role == ToolLoopRoleAssistant && len(m.ToolCalls) == 1 && m.ToolCalls[0].ID != "" {
			sawCallTurn = true
		}
		if m.Role == ToolLoopRoleTool {
			sawResult = true
		}
		if m.Role == ToolLoopRoleAssistant && m.Content == "a" && len(m.ToolCalls) == 0 {
			sawFinal = true
		}
	}
	if !sawCallTurn || !sawFinal || sawResult {
		t.Errorf("unsettled replay = call@%v final@%v result@%v, want call + final, no invented result",
			sawCallTurn, sawFinal, sawResult)
	}
}

// TestCompactionToolLoopReplayShape pins the committed tool loop's
// replay shape DIRECTLY (the wire's contract): assistant(tool_calls,
// empty content) -> the settled results in seq order -> the final
// answer turn. The final content rides exactly once; an unsettled call
// replays nothing (recorded, never sent); the no-call shape stays the
// single committed message.
func TestCompactionToolLoopReplayShape(t *testing.T) {
	runID := "run-replay"
	final := AiMessage{Content: "Three sessions, all on plan."}

	// (a) One settled call: the faithful three-message shape.
	calls := []AiToolCall{{
		Seq: 1, ToolName: "weekly_summary",
		Args: json.RawMessage(`{"limit":20}`), Status: "ok",
		Result: json.RawMessage(`{"weekly_summary":"3 sessions"}`),
	}}
	msgs := committedAnswerMessages(runID, final, calls)
	if len(msgs) != 3 {
		t.Fatalf("messages = %+v, want 3 (call turn, result, final answer)", msgs)
	}
	if msgs[0].Role != ToolLoopRoleAssistant || msgs[0].Content != "" || len(msgs[0].ToolCalls) != 1 {
		t.Fatalf("tool-calling turn = %+v, want empty content + the call", msgs[0])
	}
	tc := msgs[0].ToolCalls[0]
	if tc.ID != runID+":1" || tc.Type != "function" ||
		tc.Function.Name != "weekly_summary" || tc.Function.Arguments != `{"limit":20}` {
		t.Errorf("replayed call = %+v", tc)
	}
	if msgs[1].Role != ToolLoopRoleTool || msgs[1].ToolCallID != runID+":1" ||
		msgs[1].Name != "weekly_summary" || msgs[1].Content != `{"weekly_summary":"3 sessions"}` {
		t.Errorf("tool result = %+v", msgs[1])
	}
	if msgs[2].Role != ToolLoopRoleAssistant || msgs[2].Content != final.Content || len(msgs[2].ToolCalls) != 0 {
		t.Errorf("final turn = %+v, want the committed answer alone", msgs[2])
	}

	// (b) Multiple calls: the results ride in seq order; the final
	// content still rides exactly once.
	two := []AiToolCall{
		{Seq: 1, ToolName: "a", Args: json.RawMessage(`{}`), Status: "ok", Result: json.RawMessage(`"one"`)},
		{Seq: 2, ToolName: "b", Args: json.RawMessage(`{}`), Status: "ok", Result: json.RawMessage(`"two"`)},
	}
	msgs2 := committedAnswerMessages(runID, final, two)
	if len(msgs2) != 4 || msgs2[0].Role != ToolLoopRoleAssistant || len(msgs2[0].ToolCalls) != 2 ||
		msgs2[1].ToolCallID != runID+":1" || msgs2[2].ToolCallID != runID+":2" ||
		msgs2[3].Role != ToolLoopRoleAssistant || msgs2[3].Content != final.Content {
		t.Fatalf("ordered replay = %+v, want call-turn, :1, :2, final", msgs2)
	}
	occurrences := 0
	for _, m := range msgs2 {
		if m.Content == final.Content {
			occurrences++
		}
	}
	if occurrences != 1 {
		t.Errorf("final content occurrences = %d, want 1", occurrences)
	}

	// (c) An unsettled call: nothing to replay — the call turn and the
	// committed answer ride, the missing result stays absent.
	unsettled := []AiToolCall{{Seq: 1, ToolName: "a", Args: json.RawMessage(`{}`), Status: "started"}}
	msgs3 := committedAnswerMessages(runID, final, unsettled)
	if len(msgs3) != 2 || msgs3[0].Role != ToolLoopRoleAssistant || len(msgs3[0].ToolCalls) != 1 ||
		msgs3[1].Role != ToolLoopRoleAssistant || msgs3[1].Content != final.Content {
		t.Errorf("unsettled replay = %+v, want the call turn + the final answer", msgs3)
	}

	// (d) No calls: the single committed message, unchanged.
	msgs4 := committedAnswerMessages(runID, final, nil)
	if len(msgs4) != 1 || msgs4[0].Role != ToolLoopRoleAssistant ||
		msgs4[0].Content != final.Content || len(msgs4[0].ToolCalls) != 0 {
		t.Errorf("no-call replay = %+v", msgs4)
	}
}

// The evidence refs: an assistant turn's cited claim IDs join the
// allowed-ref set (the summary may cite them; they resolve against the
// seeded KB).
func TestCompactionEvidenceRefs(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	var claimID string
	if err := w.db.QueryRowContext(ctx, `SELECT id FROM ai_evidence_claims LIMIT 1`).Scan(&claimID); err != nil {
		t.Fatalf("seed claim: %v", err)
	}
	conv, err := w.store.CreateConversation(ctx, w.alice, "Evidence", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	seedCompletedTurn(t, w, w.alice, conv.ID, "does ACWR predict injury?",
		"The claim ["+claimID+"] holds per the KB.")

	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: summaryDoc(summaryEntry("e1", CompactionCategoryEvidence,
			"The KB supports the claim.",
			CompactionSourceRef{Kind: CompactionSourceEvidence, ID: claimID}))},
		{content: "Noted.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "confirm?", IdempotencyKey: "k-comp-evidence",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s)", got.Status, got.FailureClass, got.FailureDetail)
	}
	doc := fake.callList()[0].Messages[0].Content
	if !strings.Contains(doc, "evidence:"+claimID) {
		t.Errorf("data doc missing the evidence ref:\n%s", doc)
	}
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ck.Entries) != 1 || len(ck.Entries[0].Provenance) != 1 ||
		ck.Entries[0].Provenance[0].Kind != CompactionSourceEvidence ||
		ck.Entries[0].Provenance[0].ID != claimID {
		t.Errorf("checkpoint provenance = %+v, want the evidence ref", ck.Entries)
	}
}

// The memory refs: the run's injected memory items join the allowed-ref
// set (their REFS ride the data doc; the block's text does not).
func TestCompactionMemoryRefs(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "diet", Kind: MemoryKindPreference,
		Statement: "prefers olive oil over butter",
	})
	conv, err := w.store.CreateConversation(ctx, w.alice, "Memory refs", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, _, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")

	fake := &fakeToolLoop{
		name: "homelab-llm", // the local class: the memory block egresses
		rounds: []fakeRound{
			{content: summaryDoc(summaryEntry("e1", CompactionCategoryPreference,
				"The person prefers olive oil.",
				CompactionSourceRef{Kind: CompactionSourceMemory, ID: item.ID},
				msgSourceRef(user1.ID)))},
			{content: "Noted.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q2?", IdempotencyKey: "k-comp-memory",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s)", got.Status, got.FailureClass, got.FailureDetail)
	}
	doc := fake.callList()[0].Messages[0].Content
	if !strings.Contains(doc, "memory:"+item.ID) {
		t.Errorf("data doc missing the memory ref:\n%s", doc)
	}
	if strings.Contains(doc, "prefers olive oil over butter") {
		t.Errorf("the memory block's TEXT rode the summarizer's input:\n%s", doc)
	}
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	var sawMemory bool
	for _, ref := range ck.Entries[0].Provenance {
		if ref.Kind == CompactionSourceMemory && ref.ID == item.ID {
			sawMemory = true
		}
	}
	if !sawMemory {
		t.Errorf("checkpoint provenance missing the memory ref: %+v", ck.Entries[0].Provenance)
	}
}

// The incremental advance: the child checkpoint extends the head's
// coverage (start = the head's end), carries the parent's lineage, and
// the data doc presents the previous entries for carry-forward.
func TestCompactionIncrementalAdvance(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Incremental", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")
	user2, _, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q2", "a2")
	_, assistant3, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q3", "a3")

	// The root head covers unit 1 EXACTLY; units 2-3 ride uncovered.
	head1 := seedCheckpointHead(t, w, w.alice, conv.ID, "", user1.Seq, assistant1.Seq+1,
		compEntry("e-old", CompactionCategoryObjective, "The person asked about q1.", msgSourceRef(user1.ID)))

	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: summaryDoc(
			// The carry-forward entry keeps its id (updated text)...
			summaryEntry("e-old", CompactionCategoryObjective,
				"The person asked about q1 (still the standing objective).", msgSourceRef(user1.ID)),
			// ...plus the new range's entry.
			summaryEntry("e-new", CompactionCategoryCurrentState,
				"q2 and q3 were asked and answered.", msgSourceRef(user2.ID)),
		)},
		{content: "All noted.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q4?", IdempotencyKey: "k-comp-incr",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s)", got.Status, got.FailureClass, got.FailureDetail)
	}

	// The data doc presented the previous entries (the carry-forward
	// basis) AND the new units.
	doc := fake.callList()[0].Messages[0].Content
	if !strings.Contains(doc, "previous summary") || !strings.Contains(doc, "e-old") ||
		!strings.Contains(doc, "The person asked about q1.") {
		t.Errorf("data doc missing the previous summary:\n%s", doc)
	}
	if !strings.Contains(doc, "q2") || !strings.Contains(doc, "q3") {
		t.Errorf("data doc missing the new units:\n%s", doc)
	}

	// The child: the parent lineage, sequence 2, the range starting at
	// the head's coverage end and extending to the last compacted unit.
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ck.ID == head1.ID || ck.ParentCheckpointID != head1.ID || ck.Sequence != 2 {
		t.Errorf("child = %q parent %q seq %d, want a new id under head1 at seq 2",
			ck.ID, ck.ParentCheckpointID, ck.Sequence)
	}
	if ck.SourceStartSeq != head1.SourceEndSeq || ck.SourceEndSeq != assistant3.Seq+1 {
		t.Errorf("child range = [%d,%d), want [%d,%d)",
			ck.SourceStartSeq, ck.SourceEndSeq, head1.SourceEndSeq, assistant3.Seq+1)
	}
	if len(ck.Entries) != 2 {
		t.Fatalf("child entries = %+v, want the carried-forward + the new one", ck.Entries)
	}
	byID := map[string]CompactionEntry{}
	for _, e := range ck.Entries {
		byID[e.ID] = e
	}
	carried, ok := byID["e-old"]
	if !ok || carried.Text != "The person asked about q1 (still the standing objective)." {
		t.Errorf("carry-forward entry = %+v, want the updated text under the same id", carried)
	}
	if _, ok := byID["e-new"]; !ok {
		t.Errorf("new entry missing: %+v", ck.Entries)
	}
}

// The strict validation: every rejection shape preserves the prior
// checkpoint and fails the run with its own class.
func TestCompactionMalformedSummaryPreservesHead(t *testing.T) {
	cases := []struct {
		name   string
		round0 fakeRound
		class  string
	}{
		{"not json", fakeRound{content: "sorry, no JSON today"}, compactionFailureSummaryInvalid},
		{"unknown category", fakeRound{content: summaryDoc(
			summaryEntry("e1", "vibes", "text", msgSourceRef("m1")))}, compactionFailureSummaryInvalid},
		{"invented ref", fakeRound{content: summaryDoc(
			summaryEntry("e1", CompactionCategoryObjective, "text", msgSourceRef("nope")))}, compactionFailureSummaryInvalid},
		{"empty text", fakeRound{content: summaryDoc(
			summaryEntry("e1", CompactionCategoryObjective, "   ", msgSourceRef("m1")))}, compactionFailureSummaryInvalid},
		{"no entries", fakeRound{content: summaryDoc()}, compactionFailureSummaryInvalid},
		{"trailing tokens", fakeRound{content: summaryDoc(
			summaryEntry("e1", CompactionCategoryObjective, "text", msgSourceRef("m1"))) + " trailing"}, compactionFailureSummaryInvalid},
		{"provider failure", fakeRound{err: ErrProviderDown}, "provider_unavailable"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			w := newHarnessWorld(t)
			ctx := context.Background()
			conv, err := w.store.CreateConversation(ctx, w.alice, "Malformed", w.Now())
			if err != nil {
				t.Fatal(err)
			}
			user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")
			user2, assistant2, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q2", "a2")
			head1 := seedCheckpointHead(t, w, w.alice, conv.ID, "", user1.Seq, assistant1.Seq,
				compEntry("e-old", CompactionCategoryObjective, "old", msgSourceRef(user1.ID)))
			// The scripted ref (when any) points at a live message so
			// ONLY the case's own defect rejects.
			round0 := c.round0
			if round0.content != "" && !strings.Contains(round0.content, "nope") {
				round0.content = strings.ReplaceAll(round0.content, `"m1"`, fmt.Sprintf("%q", user2.ID))
			}
			fake := &fakeToolLoop{rounds: []fakeRound{round0, {content: "unused", finish: "stop"}}}
			rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
			run, err := rt.StartRun(ctx, w.alice, StartRunInput{
				ConversationID: conv.ID, Content: "q3?", IdempotencyKey: "k-comp-bad-" + c.name,
			})
			if err != nil {
				t.Fatal(err)
			}
			rt.Wait()
			got, _ := rt.GetRun(ctx, w.alice, run.ID)
			if got.Status != RunStatusFailed || got.FailureClass != c.class {
				t.Fatalf("run = %s/%s (%s), want failed/%s",
					got.Status, got.FailureClass, got.FailureDetail, c.class)
			}
			// The prior checkpoint survives: still the active head,
			// still the only checkpoint.
			active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
			if err != nil || active.ID != head1.ID || active.Sequence != 1 {
				t.Fatalf("active = %+v (%v), want the preserved head1", active, err)
			}
			all, err := w.store.ListCheckpoints(ctx, w.alice, conv.ID)
			if err != nil || len(all) != 1 {
				t.Fatalf("checkpoints = %+v (%v), want 1", all, err)
			}
			_ = assistant2
		})
	}
}

// The CAS conflict: a concurrent compaction lands between the plan and
// the create — the loser re-reads, validates the fresh head and retries
// ONCE; the exhausted CAS fails safely.
func TestCompactionCASConflictRetries(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "CAS", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")
	user2, assistant2, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q2", "a2")
	user3, assistant3, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q3", "a3")

	// The root head covers unit 1 EXACTLY ([user1.Seq, user2.Seq)):
	// units 2-3 ride uncovered, and the hook's head2 (unit 2) stays
	// contiguous with head1 (the store's no-gap rule).
	head1 := seedCheckpointHead(t, w, w.alice, conv.ID, "", user1.Seq, assistant1.Seq+1,
		compEntry("e-old", CompactionCategoryObjective, "old", msgSourceRef(user1.ID)))

	// The concurrent compaction (the hook): during the summarizer call
	// it lands a VALID child covering unit 2 ([3,5)) — the runtime's
	// own create then loses the CAS against it.
	var head2ID string
	fake := &fakeToolLoop{
		hook: func(round int) {
			if round != 0 || head2ID != "" {
				return
			}
			head2 := seedCheckpointHead(t, w, w.alice, conv.ID, head1.ID, user2.Seq, assistant2.Seq+1,
				compEntry("e-mid", CompactionCategoryCurrentState, "mid", msgSourceRef(user2.ID)))
			head2ID = head2.ID
		},
		rounds: []fakeRound{
			// Attempt 1's summary (covers units 2-3 — superseded by the
			// fresh head's coverage of unit 2).
			{content: summaryDoc(summaryEntry("e-attempt1", CompactionCategoryObjective,
				"attempt one", msgSourceRef(user2.ID)))},
			// Attempt 2's summary: re-planned against head2, covering
			// unit 3 only.
			{content: summaryDoc(summaryEntry("e-attempt2", CompactionCategoryCurrentState,
				"q3 was asked and answered.", msgSourceRef(user3.ID)))},
			{content: "All noted.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, compactionTune)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q4?", IdempotencyKey: "k-comp-cas",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %s (%s %s), want the retried compaction to complete",
			got.Status, got.FailureClass, got.FailureDetail)
	}

	calls := fake.callList()
	if len(calls) != 3 {
		t.Fatalf("provider calls = %d, want 3 (two summarizer attempts + the assistant round)", len(calls))
	}
	if calls[0].System != compactionSummarizerSystem || calls[1].System != compactionSummarizerSystem {
		t.Error("both attempts must be summarizer calls")
	}

	// The ledger: two compaction rows (attempts 1 and 2) + the
	// assistant round. Positions tie under the frozen clock — group
	// by kind, never assume positions.
	rows := wireProviderCalls(t, w, run.ID)
	if len(rows) != 3 {
		t.Fatalf("accounting rows = %d, want 3", len(rows))
	}
	var attempts []int
	assistantRows := 0
	for _, row := range rows {
		switch row.CallKind {
		case ProviderCallKindCompaction:
			attempts = append(attempts, row.Attempt)
		case ProviderCallKindAssistant:
			assistantRows++
		}
	}
	if len(attempts) != 2 || attempts[0] != 1 || attempts[1] != 2 || assistantRows != 1 {
		t.Errorf("ledger = compaction attempts %v + %d assistant rows, want [1 2] + 1", attempts, assistantRows)
	}

	// The active head: the retry's child of head2 — sequence 3, the
	// range re-planned against the fresh head (unit 3 only).
	ck, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ck.ID == head2ID || ck.ParentCheckpointID != head2ID || ck.Sequence != 3 {
		t.Errorf("active = %q parent %q seq %d, want the retry's child of head2 at seq 3",
			ck.ID, ck.ParentCheckpointID, ck.Sequence)
	}
	if ck.SourceStartSeq != user3.Seq || ck.SourceEndSeq != assistant3.Seq+1 {
		t.Errorf("active range = [%d,%d), want [%d,%d) (re-planned against head2)",
			ck.SourceStartSeq, ck.SourceEndSeq, user3.Seq, assistant3.Seq+1)
	}
	all, err := w.store.ListCheckpoints(ctx, w.alice, conv.ID)
	if err != nil || len(all) != 3 {
		t.Fatalf("checkpoints = %d (%v), want 3 (head1, head2, the retry)", len(all), err)
	}

	// The wire carries the RETRY's summary (attempt 2's entry).
	wire := calls[2].Messages
	sawRetry := false
	for _, m := range wire {
		if m.Role == ToolLoopRoleSystem && strings.HasPrefix(m.Content, "Summary —") &&
			strings.Contains(m.Content, "q3 was asked and answered.") {
			sawRetry = true
		}
	}
	if !sawRetry {
		t.Error("the wire's summary block is not the retry's checkpoint")
	}
}

// The invalidation fail-closed: a covered source redacted mid-run
// retracts the run through the EXISTING path (the snapshot's retraction
// semantics), never a silent switch.
func TestCompactionInvalidationFailsClosed(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Invalidation", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	user1, assistant1, _ := seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")
	seedCheckpointHead(t, w, w.alice, conv.ID, "", user1.Seq, assistant1.Seq,
		compEntry("e-old", CompactionCategoryObjective, "old", msgSourceRef(user1.ID)))

	// The DEFAULT budget: no compaction fires — the run stands on the
	// seeded head. Mid-run (the assistant call), the covered user
	// message is redacted: the head's source dies under the run.
	fake := &fakeToolLoop{
		hook: func(round int) {
			if round == 0 {
				_ = w.store.RedactMessage(ctx, w.alice, user1.ID, w.Now())
			}
		},
		rounds: []fakeRound{{content: "The answer.", finish: "stop"}},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q2?", IdempotencyKey: "k-comp-invalid",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusFailed || got.FailureClass != "retracted" {
		t.Fatalf("run = %s/%s (%s), want failed/retracted",
			got.Status, got.FailureClass, got.FailureDetail)
	}
	types := harnessEventTypes(t, w, w.alice, run.ID)
	if !containsType(types, RunEventRetracted) {
		t.Fatalf("events = %v, want run.retracted", types)
	}
	msgs, _ := rt.ListMessages(ctx, w.alice, conv.ID)
	for _, m := range msgs {
		if m.Role == "assistant" && m.Content == "The answer." {
			t.Error("the retracted run committed its answer")
		}
	}
}

// The budget-still-exceeded refusal: when even the compacted prompt
// cannot fit, the run fails context_budget_exceeded WITHOUT a
// summarizer call (the plan refuses before inference).
func TestCompactionBudgetStillExceeded(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Over budget", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	seedCompletedTurn(t, w, w.alice, conv.ID, "q1", "a1")

	// allowance 8300 < the ~8700-token baseline: nothing fits, even
	// after compacting every eligible unit.
	fake := &fakeToolLoop{rounds: []fakeRound{{content: "unused", finish: "stop"}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(c Config) Config {
		c.ContextBudget = ContextBudgetConfig{
			ContextMaxTokens: 9000, OutputReserveTokens: 500, SafetyMarginTokens: 200,
			CompactionTriggerRatio: 0.7, CompactionTargetRatio: 0.5, CompactionEnabled: true,
		}
		return c
	})
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q2?", IdempotencyKey: "k-comp-over",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusFailed || got.FailureClass != providerCallFailureContextBudget {
		t.Fatalf("run = %s/%s (%s), want failed/%s",
			got.Status, got.FailureClass, got.FailureDetail, providerCallFailureContextBudget)
	}
	if !strings.Contains(got.FailureDetail, "context budget exceeded") {
		t.Errorf("failure detail = %q, want the budget's refusal", got.FailureDetail)
	}
	if n := fake.callCount(); n != 0 {
		t.Errorf("provider calls = %d, want 0 (the plan refuses before inference)", n)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("active checkpoint = %v, want none (nothing landed)", err)
	}
}
