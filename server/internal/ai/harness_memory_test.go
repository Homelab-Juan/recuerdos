// harness_memory_test.go — the M3 run-loop integration (ADR 0028;
// TESTING_STRATEGY §2.1 M3 gate): the injected bounded deterministic
// block behind the egress rule, memory refs riding the snapshot, the
// memory.search tool's in-run execution, capture_memory through the
// proposal plane into a pending ai_inferred revision, the revalidation
// reasons for memory refs (deleted/superseded/expired — fail closed, no
// silent revision switch, streamed tokens retracted), and the negative:
// no automatic memory creation from tool output.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// memorySnapshotRefs reads a run's snapshot refs (the store-level seam
// the runtime tests use: ordered refs + hashes, never memory text).
func memorySnapshotRefs(t *testing.T, rt *Runtime, w *harnessWorld, runID string) []ContextRef {
	t.Helper()
	var snapID string
	err := w.db.QueryRowContext(context.Background(),
		`SELECT id FROM ai_context_snapshots WHERE run_id=?`, runID).Scan(&snapID)
	if err != nil {
		t.Fatalf("snapshot for run %s: %v", runID, err)
	}
	snap, err := rt.GetSnapshot(context.Background(), w.alice, snapID)
	if err != nil {
		t.Fatalf("get snapshot: %v", err)
	}
	return snap.Refs
}

func memoryRefIDs(refs []ContextRef) []string {
	var out []string
	for _, ref := range refs {
		if ref.Kind == "memory" {
			out = append(out, ref.ID)
		}
	}
	return out
}

// memoryBlockContent returns the injected memory block's content. The
// skills block rides FIRST (M4 — installed content, every class), so
// the memory block is found by its header, never by index.
func memoryBlockContent(t *testing.T, msgs []ToolLoopMessage) string {
	t.Helper()
	for _, m := range msgs {
		if m.Role == ToolLoopRoleSystem && strings.HasPrefix(m.Content, "Memory —") {
			return m.Content
		}
	}
	t.Fatalf("no memory block among %d messages", len(msgs))
	return ""
}

// ---------- the injected block: egress rule + placement ----------

func TestMemoryBlockInjection(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "diet", Kind: MemoryKindPreference,
		Statement: "prefers olive oil over butter",
	})

	fake := &fakeToolLoop{
		name:   "homelab-llm", // the local class: egress allowed
		rounds: []fakeRound{{content: "Understood.", finish: "stop"}},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Memory")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hello", IdempotencyKey: "k-inject",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	// The blocks ride as system-role messages BEFORE the transcript —
	// skills FIRST, memory second (never in the System field, which is
	// prefix-cached stable).
	calls := fake.callList()
	if len(calls) != 1 {
		t.Fatalf("provider calls = %d, want 1", len(calls))
	}
	msgs := calls[0].Messages
	if len(msgs) < 3 {
		t.Fatalf("round messages = %+v, want the skills block + the memory block + the user message", msgs)
	}
	if msgs[0].Role != ToolLoopRoleSystem || !strings.Contains(msgs[0].Content, "Skills — installed advisory instructions") {
		t.Errorf("messages[0] = %+v, want the untrusted skills block", msgs[0])
	}
	if msgs[1].Role != ToolLoopRoleSystem || !strings.Contains(msgs[1].Content, "Memory —") {
		t.Errorf("messages[1] = %+v, want the memory block", msgs[1])
	}
	if !strings.Contains(msgs[1].Content, "prefers olive oil over butter") {
		t.Errorf("block content missing the statement: %q", msgs[1].Content)
	}
	if !strings.Contains(msgs[1].Content, "[asserted]") || !strings.Contains(msgs[1].Content, "diet") {
		t.Errorf("block line missing the asserted label/topic: %q", msgs[1].Content)
	}
	if msgs[2].Role != ToolLoopRoleUser || msgs[2].Content != "hello" {
		t.Errorf("the user message does not follow the blocks: %+v", msgs[2])
	}

	// The snapshot carries the memory ref (ordered refs + hashes).
	refs := memorySnapshotRefs(t, rt, w, run.ID)
	memIDs := memoryRefIDs(refs)
	if len(memIDs) != 1 || memIDs[0] != item.ID {
		t.Fatalf("memory refs = %v, want [%s]", memIDs, item.ID)
	}
	for _, ref := range refs {
		if ref.Kind == "memory" && ref.Hash != contentHash(item.Statement) {
			t.Errorf("memory ref hash = %q, want the statement's hash", ref.Hash)
		}
	}
}

func TestMemoryBlockEgress(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "diet", Kind: MemoryKindPreference, Statement: "prefers olive oil",
	})

	// An unknown provider class (the fake's historical name) gets
	// NOTHING — fail closed until U-20's consent plumbing.
	unknown := &fakeToolLoop{rounds: []fakeRound{{content: "ok", finish: "stop"}}}
	rtUnknown := newHarnessRuntime(t, w, unknown, nil, nil, nil)
	convU, err := rtUnknown.CreateConversation(ctx, w.alice, "Egress unknown")
	if err != nil {
		t.Fatal(err)
	}
	runU, err := rtUnknown.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convU.ID, Content: "hello", IdempotencyKey: "k-egress-u",
	})
	if err != nil {
		t.Fatal(err)
	}
	rtUnknown.Wait()
	callsU := unknown.callList()
	if len(callsU) != 1 {
		t.Fatalf("calls = %d", len(callsU))
	}
	for _, m := range callsU[0].Messages {
		// The skills block rides for EVERY class (it is installed
		// content, not personal data); the MEMORY block is what the
		// egress rule gates.
		if m.Role == ToolLoopRoleSystem && !strings.HasPrefix(m.Content, "Skills —") {
			t.Errorf("unknown class got a system block beyond skills: %q", m.Content)
		}
	}
	if refs := memoryRefIDs(memorySnapshotRefs(t, rtUnknown, w, runU.ID)); len(refs) != 0 {
		t.Errorf("unknown class snapshot memory refs = %v, want none", refs)
	}

	// The deterministic class (the other local class) gets the block.
	det := &fakeToolLoop{
		name:   "deterministic",
		rounds: []fakeRound{{content: "ok", finish: "stop"}},
	}
	rtDet := newHarnessRuntime(t, w, det, nil, nil, nil)
	convD, err := rtDet.CreateConversation(ctx, w.alice, "Egress deterministic")
	if err != nil {
		t.Fatal(err)
	}
	runD, err := rtDet.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convD.ID, Content: "hello", IdempotencyKey: "k-egress-d",
	})
	if err != nil {
		t.Fatal(err)
	}
	rtDet.Wait()
	callsD := det.callList()
	if len(callsD) != 1 || len(callsD[0].Messages) < 2 ||
		callsD[0].Messages[1].Role != ToolLoopRoleSystem ||
		!strings.Contains(callsD[0].Messages[1].Content, "prefers olive oil") {
		t.Fatalf("deterministic class block = %+v, want the memory block", callsD)
	}
	if refs := memoryRefIDs(memorySnapshotRefs(t, rtDet, w, runD.ID)); len(refs) != 1 {
		t.Errorf("deterministic class memory refs = %v, want 1", refs)
	}

	// The egress helper itself: the class mapping is the provider
	// seam's name (admission stamps it).
	if !memoryEgressAllowed(string(ClassHomelabLLM)) || !memoryEgressAllowed(string(ClassDeterministic)) {
		t.Errorf("local classes refused memory egress")
	}
	if memoryEgressAllowed(string(ClassExternal)) || memoryEgressAllowed("") || memoryEgressAllowed("fake-tool-loop") {
		t.Errorf("external/unknown classes got memory egress (want fail closed)")
	}
}

// ---------- block ordering inside the injection ----------

func TestMemoryBlockOrderInRun(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// Asserted items first, then any inferred live row (the origin
	// ordering guard — a live inferred row is unreachable through the
	// store paths, approval always yields user_declared).
	mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "order-asserted", Kind: MemoryKindFact, Statement: "asserted ordering fact",
	})
	inferredItem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "order-inferred", Kind: MemoryKindFact, Statement: "inferred ordering fact",
	})
	w.SetNow(w.Now().Add(time.Minute))
	if _, err := w.db.ExecContext(ctx,
		`UPDATE ai_memory_items SET origin='ai_inferred' WHERE id=?`, inferredItem.ID); err != nil {
		t.Fatal(err)
	}

	fake := &fakeToolLoop{
		name:   "homelab-llm",
		rounds: []fakeRound{{content: "ok", finish: "stop"}},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Order")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hello", IdempotencyKey: "k-order",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	if got, err := rt.GetRun(ctx, w.alice, run.ID); err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}
	calls := fake.callList()
	if len(calls) != 1 {
		t.Fatalf("calls = %d", len(calls))
	}
	content := memoryBlockContent(t, calls[0].Messages)
	assertedIdx := strings.Index(content, "asserted ordering fact")
	inferredIdx := strings.Index(content, "inferred ordering fact")
	if assertedIdx < 0 || inferredIdx < 0 {
		t.Fatalf("block missing an item: %q", content)
	}
	if assertedIdx > inferredIdx {
		t.Errorf("inferred line precedes the asserted line: %q", content)
	}
}

// ---------- memory.search in-run ----------

func TestMemorySearchToolInRun(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	for i, stmt := range []string{"olive oil first", "olive oil second", "olive oil third"} {
		mustMemoryCreate(t, w, w.alice, MemoryItemInput{
			TopicKey: "olive-" + string(rune('a'+i)), Kind: MemoryKindPreference, Statement: stmt,
		})
	}
	rowsBefore := func() int {
		var n int
		if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_memory_items`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := rowsBefore()

	fake := &fakeToolLoop{
		name: "homelab-llm",
		rounds: []fakeRound{
			{toolCalls: []ToolLoopToolCall{{
				ID: "call_s1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "memory.search",
					Arguments: `{"query":"olive oil","limit":2}`},
			}}, finish: "tool_calls"},
			{content: "Three olive oil memories exist; two shown.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Search")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "what do you know about olive oil?", IdempotencyKey: "k-search",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	// The tool row is ok and its result carries the matches + the
	// honest truncation label (total 3 > page 2).
	rows, err := rt.ListToolCalls(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Status != "ok" || rows[0].ToolName != "memory.search" {
		t.Fatalf("tool rows = %+v, want one ok memory.search", rows)
	}
	var result struct {
		Data struct {
			Matches []map[string]any `json:"matches"`
			Total   int              `json:"total"`
		} `json:"data"`
		Completeness struct {
			Truncated bool `json:"truncated"`
		} `json:"completeness"`
	}
	if err := json.Unmarshal(rows[0].Result, &result); err != nil {
		t.Fatalf("decode tool result: %v", err)
	}
	if result.Data.Total != 3 || len(result.Data.Matches) != 2 {
		t.Errorf("result = total %d / %d matches, want 3/2 (the page is bounded, the total honest)",
			result.Data.Total, len(result.Data.Matches))
	}
	if !result.Completeness.Truncated {
		t.Errorf("completeness.truncated = false, want true (total > page)")
	}
	// The result rode back to the model (round 2's messages). The page
	// is a bounded slice of the three equal-ranked matches — assert the
	// honest total + a match, never a specific tie order.
	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("calls = %d, want 2", len(calls))
	}
	var sawToolResult bool
	for _, m := range calls[1].Messages {
		if m.Role == ToolLoopRoleTool && strings.Contains(m.Content, `"total":3`) &&
			strings.Contains(m.Content, "olive oil") {
			sawToolResult = true
		}
	}
	if !sawToolResult {
		t.Errorf("round 2 messages carry no search result: %+v", calls[1].Messages)
	}
	// The search audited payload-free and created NO memory (no
	// automatic memory creation from tool output).
	if n := auditCount(t, w, "ai.memory.search"); n != 1 {
		t.Errorf("search audit rows = %d, want 1", n)
	}
	if after := rowsBefore(); after != before {
		t.Errorf("memory rows %d -> %d, want unchanged (search creates nothing)", before, after)
	}
	// No memory refs in the snapshot: the block was empty (no live
	// items existed at run start... the three ARE live — the block
	// carries them; the search itself adds no refs).
	refs := memoryRefIDs(memorySnapshotRefs(t, rt, w, run.ID))
	if len(refs) != 3 {
		t.Errorf("snapshot memory refs = %d, want 3 (the block's items)", len(refs))
	}
}

// ---------- capture_memory through the proposal plane ----------

func TestCaptureMemoryProposalFlow(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	fake := &fakeToolLoop{
		name: "homelab-llm",
		rounds: []fakeRound{
			{toolCalls: []ToolLoopToolCall{{
				ID: "call_c1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "capture_memory",
					Arguments: `{"topic":"sleep","kind":"habit","statement":"usually in bed before midnight","confidence":"medium","visibility":"shared"}`},
			}}, finish: "tool_calls"},
			{content: "Noted — it waits for your confirmation.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Capture")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "remember my sleep schedule", IdempotencyKey: "k-cap",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	// ONE proposal with the capture change; the card line is the verb.
	props, err := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(props) != 1 || len(props[0].Changes) != 1 {
		t.Fatalf("proposals = %+v, want one with one change", props)
	}
	change := props[0].Changes[0]
	if change.Tool != "capture_memory" || change.Description != "Capture a memory" {
		t.Errorf("change = %q/%q, want capture_memory/'Capture a memory'", change.Tool, change.Description)
	}

	// The resolve executes through the store: ONE pending ai_inferred
	// revision with the run's provenance. Visibility is NOT offered to
	// the model (the wire carried it; the parse ignores it — §1.6).
	res, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID: props[0].ID, Accepted: []string{change.ID}, IdempotencyKey: "resolve-1",
	})
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if res.Proposal.Status != ProposalStatusResolved {
		t.Errorf("proposal status = %q, want resolved", res.Proposal.Status)
	}
	items, err := w.store.ListMemory(ctx, w.alice, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("memory items = %d, want 1", len(items))
	}
	item := items[0]
	if item.Status != MemoryStatusPending || item.Origin != MemoryOriginAIInferred {
		t.Errorf("captured item = %q/%q, want pending/ai_inferred", item.Status, item.Origin)
	}
	if item.Visibility != MemoryVisibilityPrivate {
		t.Errorf("visibility = %q, want private (the model's shared is ignored)", item.Visibility)
	}
	if item.Confidence == nil || *item.Confidence != MemoryConfidenceMedium {
		t.Errorf("confidence = %v, want the model's validated proposal (medium)", item.Confidence)
	}
	if item.SourceRunID != run.ID || item.SourceConversationID != conv.ID || item.SourceTool != "capture_memory" {
		t.Errorf("provenance = %+v, want the run's refs", item)
	}
	if n := auditCount(t, w, harnessMemoryCaptureOperation); n != 1 {
		t.Errorf("capture audit rows = %d, want 1", n)
	}

	// A replayed resolve replays the outcome — and CaptureMemory's own
	// idempotency keeps it at ONE pending row.
	if _, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID: props[0].ID, Accepted: []string{change.ID}, IdempotencyKey: "resolve-1",
	}); err != nil {
		t.Fatalf("resolve replay: %v", err)
	}
	if items2, _ := w.store.ListMemory(ctx, w.alice, 50); len(items2) != 1 {
		t.Errorf("memory items after replay = %d, want 1", len(items2))
	}
}

// ---------- revalidation: the memory reasons (fail closed) ----------

// runMemoryRetracted runs one scripted round whose hook mutates memory
// mid-run, and returns the retracted run + its snapshot.
func runMemoryRetracted(t *testing.T, w *harnessWorld, hook func(int)) (AiRun, AiContextSnapshot, []AiRunEvent) {
	t.Helper()
	ctx := context.Background()
	fake := &fakeToolLoop{
		name:   "homelab-llm",
		hook:   hook,
		rounds: []fakeRound{{deltas: []string{"thinking… "}, content: "done", finish: "stop"}},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Retract")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hello", IdempotencyKey: "k-" + hookLabel(hook),
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	var snapID string
	if err := w.db.QueryRowContext(ctx,
		`SELECT id FROM ai_context_snapshots WHERE run_id=?`, run.ID).Scan(&snapID); err != nil {
		t.Fatal(err)
	}
	snap, err := rt.GetSnapshot(ctx, w.alice, snapID)
	if err != nil {
		t.Fatal(err)
	}
	events, err := w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	// The settled run row (StartRun's return is the queued admission).
	settled, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	return settled, snap, events
}

func hookLabel(f func(int)) string {
	// Distinct idempotency keys per hook (one conversation per test).
	if f == nil {
		return "nil"
	}
	return "h"
}

func TestMemoryRevalidateDeleted(t *testing.T) {
	w := newHarnessWorld(t)
	item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "retract-del", Kind: MemoryKindFact, Statement: "deleted mid-run",
	})
	run, snap, events := runMemoryRetracted(t, w, func(int) {
		if _, err := w.store.DeleteMemory(context.Background(), w.alice, item.ID, "dl-mid", w.Now()); err != nil {
			t.Errorf("mid-run delete: %v", err)
		}
	})
	if run.Status != RunStatusFailed {
		t.Errorf("run status = %q, want failed (retracted)", run.Status)
	}
	if snap.State != "retracted" || snap.RetractionReason != "deleted" {
		t.Errorf("snapshot = %q/%q, want retracted/deleted", snap.State, snap.RetractionReason)
	}
	// The streamed tokens are marked retracted — the run.retracted
	// event follows the message.delta events (never silently revised).
	var sawDelta, sawRetracted bool
	for _, ev := range events {
		if ev.EventType == RunEventMessageDelta {
			sawDelta = true
		}
		if ev.EventType == RunEventRetracted {
			sawRetracted = true
		}
	}
	if !sawDelta || !sawRetracted {
		t.Errorf("events delta=%v retracted=%v, want both (tokens streamed, then retracted)", sawDelta, sawRetracted)
	}
}

func TestMemoryRevalidateSuperseded(t *testing.T) {
	w := newHarnessWorld(t)
	item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "retract-super", Kind: MemoryKindFact, Statement: "superseded mid-run",
	})
	run, snap, _ := runMemoryRetracted(t, w, func(int) {
		if _, err := w.store.ReviseMemory(context.Background(), w.alice, item.ID,
			MemoryItemInput{Kind: MemoryKindFact, Statement: "superseded mid-run v2"},
			"rv-mid", w.Now()); err != nil {
			t.Errorf("mid-run revise: %v", err)
		}
	})
	if run.Status != RunStatusFailed {
		t.Errorf("run status = %q, want failed (retracted)", run.Status)
	}
	if snap.State != "retracted" || snap.RetractionReason != "superseded" {
		t.Errorf("snapshot = %q/%q, want retracted/superseded (no silent revision switch)",
			snap.State, snap.RetractionReason)
	}
}

func TestMemoryRevalidateExpired(t *testing.T) {
	w := newHarnessWorld(t)
	mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "retract-exp", Kind: MemoryKindFact, Statement: "expires mid-run",
		ValidUntil: timeAt(w.Now(), time.Hour),
	})
	run, snap, _ := runMemoryRetracted(t, w, func(int) {
		// The run's clock moves past the item's validity window.
		w.SetNow(w.Now().Add(2 * time.Hour))
	})
	if run.Status != RunStatusFailed {
		t.Errorf("run status = %q, want failed (retracted)", run.Status)
	}
	if snap.State != "retracted" || snap.RetractionReason != "expired" {
		t.Errorf("snapshot = %q/%q, want retracted/expired", snap.State, snap.RetractionReason)
	}
}

// ---------- the negative: no automatic memory from tool output ----------

func TestNoAutoMemoryFromToolOutput(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// A read-only run (the training registry unavailable is fine — the
	// fake never calls it): no memory rows, no memory refs.
	fake := &fakeToolLoop{
		name:   "homelab-llm",
		rounds: []fakeRound{{content: "Nothing to report.", finish: "stop"}},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "NoAuto")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "how am I doing?", IdempotencyKey: "k-noauto",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}
	var n int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_memory_items`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Errorf("memory rows = %d, want 0 (no automatic memory creation)", n)
	}
	if refs := memoryRefIDs(memorySnapshotRefs(t, rt, w, run.ID)); len(refs) != 0 {
		t.Errorf("memory refs = %v, want none", refs)
	}
	// An empty memory injects NO memory block. The skills block rides
	// regardless — it is installed content, never personal data, so
	// the memory egress rule does not gate it.
	calls := fake.callList()
	if len(calls) != 1 {
		t.Fatalf("calls = %d", len(calls))
	}
	for _, m := range calls[0].Messages {
		if m.Role == ToolLoopRoleSystem && strings.HasPrefix(m.Content, "Memory —") {
			t.Errorf("empty memory injected a memory block: %q", m.Content)
		}
	}
}

// ---------- the capture tool's wire parser (unit) ----------

func TestMemoryItemFromToolArgs(t *testing.T) {
	in, err := memoryItemFromToolArgs(json.RawMessage(`{"topic":"diet","kind":"preference","statement":"prefers olive oil","confidence":"low","domain_scope":"health","details":{"a":1},"entity_refs":["r"],"valid_from":"2026-01-01","valid_until":"2026-12-31","idempotency_key":"fp"}`))
	if err != nil {
		t.Fatal(err)
	}
	if in.TopicKey != "diet" || in.Kind != "preference" || in.Statement != "prefers olive oil" ||
		in.DomainScope != "health" || in.Confidence == nil || *in.Confidence != "low" ||
		in.Details["a"] != json.Number("1") || len(in.EntityRefs) != 1 ||
		in.ValidFrom == nil || in.ValidUntil == nil {
		t.Errorf("parsed = %+v, want the full wire shape (idempotency_key tolerated)", in)
	}
	if in.ValidFrom.Format(time.DateOnly) != "2026-01-01" || in.ValidUntil.Format(time.DateOnly) != "2026-12-31" {
		t.Errorf("dates = %v/%v, want the wire dates", in.ValidFrom, in.ValidUntil)
	}

	// Empty/null args shape into the zero input (the store's validation
	// boundary rejects it honestly).
	for _, raw := range []string{``, `null`, `{}`} {
		empty, err := memoryItemFromToolArgs(json.RawMessage(raw))
		if err != nil {
			t.Errorf("%q: %v", raw, err)
		}
		if empty.TopicKey != "" || empty.Kind != "" {
			t.Errorf("%q parsed non-empty: %+v", raw, empty)
		}
	}
	// Malformed shapes fail the ErrValidation taxonomy.
	for _, raw := range []string{`[1,2]`, `"str"`, `{"a":1} {"b":2}`, `{"topic":"t","valid_from":"tomorrow"}`} {
		if _, err := memoryItemFromToolArgs(json.RawMessage(raw)); !errors.Is(err, ErrValidation) {
			t.Errorf("%q: err = %v, want ErrValidation", raw, err)
		}
	}
}

// ---------- buildMemoryBlock (unit) ----------

func TestBuildMemoryBlockLabels(t *testing.T) {
	w := newHarnessWorld(t)
	own := AiMemoryItem{
		TopicKey: "diet", Origin: MemoryOriginUserDeclared,
		Statement: "own asserted fact", OwnerUserID: w.alice.UserID, OwnerName: "alice",
	}
	inferred := AiMemoryItem{
		TopicKey: "sleep", Origin: MemoryOriginAIInferred,
		Statement: "shared inferred fact", OwnerUserID: w.alice.UserID, OwnerName: "alice",
	}
	shared := AiMemoryItem{
		TopicKey: "music", Origin: MemoryOriginUserDeclared,
		Statement: "shared by bob", OwnerUserID: w.bob.UserID, OwnerName: "bob",
	}
	block := buildMemoryBlock([]AiMemoryItem{own, inferred, shared}, w.alice)
	if !strings.Contains(block, "[asserted] diet: own asserted fact") {
		t.Errorf("own asserted line missing: %q", block)
	}
	if !strings.Contains(block, "[inferred] sleep: shared inferred fact") {
		t.Errorf("inferred line missing its label: %q", block)
	}
	if !strings.Contains(block, "[asserted (shared by bob)] music: shared by bob") {
		t.Errorf("shared attribution missing: %q", block)
	}
	if strings.Contains(block, "alice (shared") {
		t.Errorf("the viewer's own item carries an attribution: %q", block)
	}
}
