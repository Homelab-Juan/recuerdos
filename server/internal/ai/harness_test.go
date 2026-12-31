// harness_test.go — the M1a acceptance tests (TESTING_STRATEGY §2.1):
// fake-provider end-to-end multi-round tool loop with streaming delta
// reassembly; idempotent run starts; two-principal conversation/run
// isolation; SSE Last-Event-ID replay/dedup; cancellation (mid-run and
// while queued); bounded FIFO cap + queue-timeout refusal; fail-closed
// snapshot revalidation; orphan recovery; payload-free audit/logs;
// owner-scoped SQL; catalog drift against both registries; and the args
// validation the shim does not do (M0).
package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/health"
	"recuerdos/internal/platform"
	"recuerdos/internal/training"
)

// ---------- fake provider (the M1a seam implementation) ----------

// fakeRound is one scripted round of the fake ToolLoopProvider.
type fakeRound struct {
	deltas    []string // streamed text deltas (message.delta events)
	content   string   // final assistant content
	toolCalls []ToolLoopToolCall
	frames    []fakeFrame // split tool-call frames (index reassembly, M0)
	finish    string      // "" = "stop"
	block     bool        // wait for ctx cancellation, then return its error
	err       error       // return this error instead of a round (the provider-failure path — the M4 grounding tests' verifier outage)
}

// fakeFrame is one streamed tool-call delta frame (the OpenAI
// delta.tool_calls shape: index/id/name/JSON-string argument fragment).
type fakeFrame struct {
	Index int
	ID    string
	Name  string
	Args  string
}

type fakeCallRecord struct {
	Round    int
	Tools    []ToolDescriptor
	Messages []ToolLoopMessage
	// The request's framing surfaces (additive, D4's summarizer-call
	// assertions): the system prefix, the tool-choice policy and the
	// output bound the call carried.
	System     string
	ToolChoice ToolChoice
	MaxTokens  int
}

// fakeToolLoop implements ToolLoopProvider: scripted multi-round
// responses, streaming frames and an optional per-round hook. Rounds are
// consumed globally in call order (one run per fake except the cap
// tests, which use blockEvery).
type fakeToolLoop struct {
	mu         sync.Mutex
	rounds     []fakeRound
	calls      []fakeCallRecord
	blockEvery bool
	hook       func(round int)
	// name overrides the seam's provider name (the run's provider
	// class — admission stamps it from Name()). Empty keeps the
	// historical "fake-tool-loop"; the memory-block tests set
	// "homelab-llm"/"deterministic" to exercise the egress rule.
	name string
}

func (f *fakeToolLoop) Name() string {
	if f.name != "" {
		return f.name
	}
	return "fake-tool-loop"
}

func (f *fakeToolLoop) ToolLoop(ctx context.Context, req ToolLoopRequest) (ToolLoopResult, error) {
	f.mu.Lock()
	round := len(f.calls)
	f.calls = append(f.calls, fakeCallRecord{
		Round:      round,
		Tools:      append([]ToolDescriptor(nil), req.Tools...),
		Messages:   append([]ToolLoopMessage(nil), req.Messages...),
		System:     req.System,
		ToolChoice: req.ToolChoice,
		MaxTokens:  req.MaxTokens,
	})
	var rnd fakeRound
	if round < len(f.rounds) {
		rnd = f.rounds[round]
	}
	block := f.blockEvery || (round < len(f.rounds) && f.rounds[round].block)
	hook := f.hook
	f.mu.Unlock()

	if block {
		<-ctx.Done()
		return ToolLoopResult{}, ctx.Err()
	}
	if hook != nil {
		hook(round)
	}
	if round >= len(f.rounds) {
		return ToolLoopResult{}, fmt.Errorf("fake: no scripted round %d", round)
	}
	if rnd.err != nil {
		return ToolLoopResult{}, rnd.err
	}
	finish := rnd.finish
	if finish == "" {
		finish = "stop"
	}
	calls := rnd.toolCalls
	if len(rnd.frames) > 0 {
		calls = reassembleToolFrames(rnd.frames)
	}
	var msgs []ToolLoopMessage
	if rnd.content != "" || len(calls) > 0 {
		msgs = append(msgs, ToolLoopMessage{
			Role: ToolLoopRoleAssistant, Content: rnd.content, ToolCalls: calls,
		})
	}
	if req.Events != nil {
		for _, d := range rnd.deltas {
			req.Events <- ToolLoopEvent{Kind: "delta", Text: d}
		}
		for i := range calls {
			call := calls[i]
			req.Events <- ToolLoopEvent{Kind: "tool_call", ToolCall: &call}
		}
	}
	return ToolLoopResult{Messages: msgs, FinishReason: finish, Model: "fake-model"}, nil
}

func (f *fakeToolLoop) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

func (f *fakeToolLoop) callList() []fakeCallRecord {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeCallRecord(nil), f.calls...)
}

// reassembleToolFrames merges streamed tool-call frames by index (the
// M0 contract: delta.tool_calls frames carry index/id/type/
// function.name/JSON-string argument fragments; the adapter — here the
// fake — reassembles them before the loop sees a call).
func reassembleToolFrames(frames []fakeFrame) []ToolLoopToolCall {
	type acc struct {
		id, name string
		args     strings.Builder
	}
	var order []int
	byIndex := map[int]*acc{}
	for _, fr := range frames {
		a, ok := byIndex[fr.Index]
		if !ok {
			a = &acc{}
			byIndex[fr.Index] = a
			order = append(order, fr.Index)
		}
		if a.id == "" {
			a.id = fr.ID
		}
		if a.name == "" {
			a.name = fr.Name
		}
		a.args.WriteString(fr.Args)
	}
	out := make([]ToolLoopToolCall, 0, len(order))
	for _, idx := range order {
		a := byIndex[idx]
		out = append(out, ToolLoopToolCall{
			ID: a.id, Type: "function",
			Function: ToolLoopFunctionCall{Name: a.name, Arguments: a.args.String()},
		})
	}
	return out
}

// ---------- test world ----------

type harnessWorld struct {
	db    *sql.DB
	store *HarnessStore
	alice training.Principal
	bob   training.Principal

	mu  sync.Mutex
	now time.Time
}

func newHarnessWorld(t *testing.T) *harnessWorld {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	// Two principals of ONE household (the two-principal isolation shape
	// AGENTS §8 demands): owner scoping is (household, owner_user).
	seed := []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u-alice', 'alice', 'x', 't', 't')`, nil},
		{`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u-bob', 'bob', 'x', 't', 't')`, nil},
		{`INSERT INTO households (id, name, created_at, updated_at) VALUES ('h-1', 'Home', 't', 't')`, nil},
		{`INSERT INTO household_memberships (id, user_id, household_id, role, created_at, updated_at) VALUES ('m-alice', 'u-alice', 'h-1', 'owner', 't', 't')`, nil},
		{`INSERT INTO household_memberships (id, user_id, household_id, role, created_at, updated_at) VALUES ('m-bob', 'u-bob', 'h-1', 'member', 't', 't')`, nil},
	}
	for _, s := range seed {
		if _, err := db.ExecContext(ctx, s.sql, s.args...); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	w := &harnessWorld{
		db:    db,
		store: &HarnessStore{DB: db},
		alice: training.Principal{UserID: "u-alice", HouseholdID: "h-1"},
		bob:   training.Principal{UserID: "u-bob", HouseholdID: "h-1"},
		now:   time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC),
	}
	w.store.Now = w.Now
	return w
}

func (w *harnessWorld) Now() time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.now
}

func (w *harnessWorld) SetNow(t time.Time) {
	w.mu.Lock()
	w.now = t
	w.mu.Unlock()
}

func newHarnessRuntime(t *testing.T, w *harnessWorld, provider ToolLoopProvider, trainingProv ToolProvider, healthProv HealthToolProvider, tune func(Config) Config) *Runtime {
	t.Helper()
	cfg := Config{
		Enabled:             true,
		Timeout:             5 * time.Second,
		HarnessConcurrency:  2,
		HarnessQueueTimeout: 30 * time.Second,
		HarnessMaxRounds:    8,
	}
	if tune != nil {
		cfg = tune(cfg)
	}
	rt, err := NewRuntime(w.store, provider, trainingProv, healthProv, cfg, nil)
	if err != nil {
		t.Fatalf("new runtime: %v", err)
	}
	rt.now = w.Now
	return rt
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(2 * time.Millisecond)
	}
	t.Fatal("condition never met within 3s")
}

func lastUserContent(msgs []ToolLoopMessage) string {
	out := ""
	for _, m := range msgs {
		if m.Role == ToolLoopRoleUser {
			out = m.Content
		}
	}
	return out
}

func drainEvents(t *testing.T, ch <-chan AiRunEvent, timeout time.Duration) []AiRunEvent {
	t.Helper()
	var out []AiRunEvent
	deadline := time.After(timeout)
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				return out
			}
			out = append(out, ev)
		case <-deadline:
			t.Fatal("event stream did not close within the deadline")
		}
	}
}

func harnessEventTypes(t *testing.T, w *harnessWorld, p training.Principal, runID string) []string {
	t.Helper()
	evs, err := w.store.ListRunEvents(context.Background(), p, runID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]string, 0, len(evs))
	for _, ev := range evs {
		out = append(out, ev.EventType)
	}
	return out
}

func auditCount(t *testing.T, w *harnessWorld, eventType string) int {
	t.Helper()
	var n int
	err := w.db.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM audit_events WHERE event_type=?`, eventType).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// ---------- end-to-end: multi-round tool loop ----------

func TestHarnessMultiRoundToolLoop(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	stub.byUser["u-bob"] = map[string]any{}
	fake := &fakeToolLoop{rounds: []fakeRound{
		{
			toolCalls: []ToolLoopToolCall{{
				ID: "call_1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "weekly_summary", Arguments: `{}`},
			}},
			finish: "tool_calls",
		},
		{
			deltas:  []string{"Your week", ": 3 sessions."},
			content: "Your week: 3 sessions.",
			finish:  "stop",
		},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()

	conv, err := rt.CreateConversation(ctx, w.alice, "Week review")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "how was my week?", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	// The run completed with the model recorded.
	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusCompleted || got.ModelID != "fake-model" {
		t.Fatalf("run = %+v, want completed with the fake model", got)
	}
	if got.ProviderClass != "fake-tool-loop" {
		t.Fatalf("run provider class = %q, want the provider seam's name", got.ProviderClass)
	}
	if got.StartedAt == nil || got.FinishedAt == nil {
		t.Fatalf("run timing not recorded: %+v", got)
	}

	// Two provider rounds; the second one saw the tool result.
	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("provider calls = %d, want 2", len(calls))
	}
	if len(calls[0].Tools) != len(harnessCatalog()) {
		t.Errorf("round 1 catalog = %d descriptors, want %d", len(calls[0].Tools), len(harnessCatalog()))
	}
	if lastUserContent(calls[0].Messages) != "how was my week?" {
		t.Errorf("round 1 user turn = %q", lastUserContent(calls[0].Messages))
	}
	var toolMsg *ToolLoopMessage
	for i := range calls[1].Messages {
		if calls[1].Messages[i].Role == ToolLoopRoleTool {
			toolMsg = &calls[1].Messages[i]
		}
	}
	if toolMsg == nil || toolMsg.ToolCallID != "call_1" || !strings.Contains(toolMsg.Content, "weekly_summary") {
		t.Fatalf("round 2 tool message = %+v", toolMsg)
	}

	// The tool executed through the registry with the derived principal.
	toolCalls := stub.callList()
	if len(toolCalls) != 1 || toolCalls[0].Name != "weekly_summary" || toolCalls[0].UserID != "u-alice" {
		t.Fatalf("registry calls = %+v", toolCalls)
	}

	// The transcript: user message + committed assistant message with
	// tool+label citations.
	msgs, err := rt.ListMessages(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || msgs[0].Role != "user" || msgs[1].Role != "assistant" {
		t.Fatalf("messages = %+v", msgs)
	}
	if msgs[1].Content != "Your week: 3 sessions." {
		t.Errorf("assistant content = %q", msgs[1].Content)
	}
	if len(msgs[1].SourceRefs) != 1 || msgs[1].SourceRefs[0].Tool != "weekly_summary" || len(msgs[1].SourceRefs[0].Labels) == 0 {
		t.Errorf("assistant source refs = %+v", msgs[1].SourceRefs)
	}

	// The tool call record: ok, named, domain-labelled, args persisted.
	rows, err := rt.ListToolCalls(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].ToolName != "weekly_summary" || rows[0].Domain != HarnessDomainTraining || rows[0].Status != "ok" {
		t.Fatalf("tool call rows = %+v", rows)
	}

	// Ordered persisted events: run.started, tool_call_started,
	// tool_call_result, message.delta×2, run.finished — strictly
	// increasing seqs, SSE ids "<runID>:<seq>".
	evs, err := w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	wantTypes := []string{
		RunEventStarted, RunEventToolCallStarted, RunEventToolCallResult,
		RunEventMessageDelta, RunEventMessageDelta, RunEventFinished,
	}
	if len(evs) != len(wantTypes) {
		t.Fatalf("events = %d (%v), want %d", len(evs), harnessEventTypes(t, w, w.alice, run.ID), len(wantTypes))
	}
	for i, ev := range evs {
		if ev.EventType != wantTypes[i] {
			t.Errorf("event %d = %q, want %q", i, ev.EventType, wantTypes[i])
		}
		if ev.Seq != i+1 {
			t.Errorf("event %d seq = %d, want %d", i, ev.Seq, i+1)
		}
		if ev.SSEID() != fmt.Sprintf("%s:%d", run.ID, i+1) {
			t.Errorf("event %d SSE id = %q", i, ev.SSEID())
		}
	}

	// The context snapshot: reference-only (the user message by ref +
	// hash), revalidated, never retracted.
	var snapID string
	err = w.db.QueryRowContext(ctx,
		`SELECT id FROM ai_context_snapshots WHERE run_id=?`, run.ID).Scan(&snapID)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	snap, err := rt.GetSnapshot(ctx, w.alice, snapID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.State != "valid" || len(snap.Refs) != 1 || snap.Refs[0].Kind != "message" || snap.Refs[0].Hash == "" {
		t.Fatalf("snapshot = %+v", snap)
	}
	if snap.RevalidatedAt == nil {
		t.Errorf("snapshot was never revalidated: %+v", snap)
	}

	// Payload-free audit: run start + finish, details '{}'.
	if auditCount(t, w, "ai.run.start") != 1 || auditCount(t, w, "ai.run.finish") != 1 {
		t.Errorf("audit counts: start=%d finish=%d",
			auditCount(t, w, "ai.run.start"), auditCount(t, w, "ai.run.finish"))
	}
	var nonEmpty int
	err = w.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM audit_events WHERE details <> '{}'`).Scan(&nonEmpty)
	if err != nil || nonEmpty != 0 {
		t.Errorf("audit rows carrying payloads: %d (%v)", nonEmpty, err)
	}
}

// TestHarnessStreamingDeltaReassembly proves the streaming contract:
// tool-call arguments arrive as split index-tagged frames (the qwen4-tools
// shim's delta.tool_calls shape, M0), the seam reassembles them, and
// text deltas persist in order as durable events.
func TestHarnessStreamingDeltaReassembly(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	fake := &fakeToolLoop{rounds: []fakeRound{
		{
			frames: []fakeFrame{
				{Index: 0, ID: "call_9", Name: "list_workouts", Args: `{"lim`},
				{Index: 0, ID: "call_9", Name: "list_workouts", Args: `it":20}`},
			},
			deltas: []string{"Looking", " at", " your", " week."},
			finish: "tool_calls",
		},
		{
			deltas:  []string{"Done."},
			content: "Done.",
			finish:  "stop",
		},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()

	conv, err := rt.CreateConversation(ctx, w.alice, "")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "summarize", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v", got)
	}
	// The reassembled call executed with the FULL arguments.
	rows, _ := rt.ListToolCalls(ctx, w.alice, run.ID)
	if len(rows) != 1 || rows[0].ToolName != "list_workouts" || string(rows[0].Args) != `{"limit":20}` {
		t.Fatalf("tool call rows = %+v", rows)
	}
	// Every streamed delta persisted, in order, before the commit.
	evs, _ := w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	var deltas []string
	for _, ev := range evs {
		if ev.EventType == RunEventMessageDelta {
			var payload struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal(ev.Payload, &payload)
			deltas = append(deltas, payload.Text)
		}
	}
	want := []string{"Looking", " at", " your", " week.", "Done."}
	if strings.Join(deltas, "|") != strings.Join(want, "|") {
		t.Fatalf("deltas = %q, want %q", deltas, want)
	}
}

// ---------- idempotency + single-flight ----------

func TestHarnessRunIdempotency(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()

	conv, err := rt.CreateConversation(ctx, w.alice, "Idempotency")
	if err != nil {
		t.Fatal(err)
	}
	in := StartRunInput{ConversationID: conv.ID, Content: "how was my week?", IdempotencyKey: "k-1"}
	run1, err := rt.StartRun(ctx, w.alice, in)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return fake.callCount() >= 1 })

	// Same key + same payload replays the original run: no second run
	// row, no second user message, no second queue entry.
	run2, err := rt.StartRun(ctx, w.alice, in)
	if err != nil {
		t.Fatal(err)
	}
	if run2.ID != run1.ID {
		t.Fatalf("replay returned a new run: %q vs %q", run2.ID, run1.ID)
	}
	var runs, msgs int
	_ = w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_runs WHERE conversation_id=?`, conv.ID).Scan(&runs)
	_ = w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_messages WHERE conversation_id=?`, conv.ID).Scan(&msgs)
	if runs != 1 || msgs != 1 {
		t.Fatalf("rows after replay: runs=%d msgs=%d, want 1/1", runs, msgs)
	}

	// Same key + different payload is a conflict.
	_, err = rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "different question", IdempotencyKey: "k-1",
	})
	if !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("different payload err = %v, want ErrIdempotencyReuse", err)
	}

	// A different key on the same conversation hits the single-flight
	// gate while the first run is active.
	_, err = rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "another question", IdempotencyKey: "k-2",
	})
	if !errors.Is(err, ErrConversationBusy) {
		t.Fatalf("busy err = %v, want ErrConversationBusy", err)
	}

	if _, err := rt.CancelRun(ctx, w.alice, run1.ID); err != nil {
		t.Fatal(err)
	}
	rt.Wait()
}

func TestHarnessRunIdempotencyKeyRequired(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()
	conv, _ := rt.CreateConversation(ctx, w.alice, "Keys")
	_, err := rt.StartRun(ctx, w.alice, StartRunInput{ConversationID: conv.ID, Content: "q"})
	if !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("err = %v, want ErrIdempotencyKeyReq", err)
	}
}

// ---------- two-principal isolation ----------

func TestHarnessTwoPrincipalIsolation(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()

	aliceConv, err := rt.CreateConversation(ctx, w.alice, "Alice's week")
	if err != nil {
		t.Fatal(err)
	}
	aliceRun, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: aliceConv.ID, Content: "how was my week?", IdempotencyKey: "k-a",
	})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return fake.callCount() >= 1 })

	// Bob sees none of it: hidden ≡ missing on every path.
	if _, err := rt.GetConversation(ctx, w.bob, aliceConv.ID); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("bob conversation err = %v", err)
	}
	if _, err := rt.GetRun(ctx, w.bob, aliceRun.ID); !errors.Is(err, ErrRunNotFound) {
		t.Errorf("bob run err = %v", err)
	}
	convs, err := rt.ListConversations(ctx, w.bob, 10, "")
	if err != nil || len(convs) != 0 {
		t.Errorf("bob conversations = %+v (%v)", convs, err)
	}
	runs, err := rt.ListRuns(ctx, w.bob, "", 10)
	if err != nil || len(runs) != 0 {
		t.Errorf("bob runs = %+v (%v)", runs, err)
	}
	if _, err := rt.ListMessages(ctx, w.bob, aliceConv.ID); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("bob messages err = %v", err)
	}
	if _, _, err := rt.Subscribe(ctx, w.bob, aliceRun.ID, ""); !errors.Is(err, ErrRunNotFound) {
		t.Errorf("bob subscribe err = %v", err)
	}
	if _, err := rt.EventsAfter(ctx, w.bob, aliceRun.ID, ""); err != nil {
		// The store's owner-scoped query finds no run's events for Bob:
		// an empty replay, never Alice's events.
		t.Logf("bob events err = %v (empty replay is the contract)", err)
	}

	// Bob's own conversation/run path works and stays his.
	bobConv, err := rt.CreateConversation(ctx, w.bob, "Bob's week")
	if err != nil {
		t.Fatal(err)
	}
	bobRun, err := rt.StartRun(ctx, w.bob, StartRunInput{
		ConversationID: bobConv.ID, Content: "my week", IdempotencyKey: "k-b",
	})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return fake.callCount() >= 2 })
	bobRuns, _ := rt.ListRuns(ctx, w.bob, "", 10)
	if len(bobRuns) != 1 || bobRuns[0].ID != bobRun.ID {
		t.Fatalf("bob runs = %+v", bobRuns)
	}
	aliceConvs, _ := rt.ListConversations(ctx, w.alice, 10, "")
	if len(aliceConvs) != 1 || aliceConvs[0].ID != aliceConv.ID {
		t.Fatalf("alice conversations = %+v (bob's must not leak)", aliceConvs)
	}

	for _, id := range []string{aliceRun.ID, bobRun.ID} {
		if _, err := rt.CancelRun(ctx, principalFor(w, id == bobRun.ID), id); err != nil {
			t.Fatal(err)
		}
	}
	rt.Wait()
}

func principalFor(w *harnessWorld, bob bool) training.Principal {
	if bob {
		return w.bob
	}
	return w.alice
}

// ---------- SSE replay / dedup ----------

func TestHarnessSSEReplayDedup(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "weekly_summary", Arguments: `{}`},
		}}, finish: "tool_calls"},
		{content: "Done.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()

	conv, _ := rt.CreateConversation(ctx, w.alice, "Replay")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "week", IdempotencyKey: "k-1",
	})
	rt.Wait()

	all, err := w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) < 2 {
		t.Fatalf("events = %d", len(all))
	}
	// Monotonic per-run seqs, unique SSE ids.
	seen := map[int]bool{}
	for i, ev := range all {
		if ev.Seq != i+1 || seen[ev.Seq] {
			t.Fatalf("event %d seq = %d (monotonicity/dedup broken)", i, ev.Seq)
		}
		seen[ev.Seq] = true
	}

	// Replay from a Last-Event-ID: exactly the events after it, no
	// duplicates, no losses. The cut is the FIRST event's id: the replay
	// then delivers every remaining event, in order.
	cut := all[0].Seq
	replay, err := rt.EventsAfter(ctx, w.alice, run.ID, fmt.Sprintf("%s:%d", run.ID, cut))
	if err != nil {
		t.Fatal(err)
	}
	if len(replay) != len(all)-1 {
		t.Fatalf("replay = %d events, want %d", len(replay), len(all)-1)
	}
	for i, ev := range replay {
		if ev.Seq != all[i+1].Seq || ev.EventType != all[i+1].EventType {
			t.Fatalf("replay event %d = %+v vs %+v", i, ev, all[i+1])
		}
	}
	// Empty Last-Event-ID replays everything; malformed/foreign ids are
	// validation errors.
	fromStart, _ := rt.EventsAfter(ctx, w.alice, run.ID, "")
	if len(fromStart) != len(all) {
		t.Fatalf("full replay = %d, want %d", len(fromStart), len(all))
	}
	if _, err := rt.EventsAfter(ctx, w.alice, run.ID, "other-run:3"); !errors.Is(err, ErrValidation) {
		t.Errorf("foreign Last-Event-ID err = %v", err)
	}
	if _, err := rt.EventsAfter(ctx, w.alice, run.ID, run.ID+":abc"); !errors.Is(err, ErrValidation) {
		t.Errorf("malformed Last-Event-ID err = %v", err)
	}

	// Subscribe on a terminal run: the replay delivers the tail and the
	// channel closes — the SSE resume contract end to end.
	subCtx, subCancel := context.WithCancel(ctx)
	defer subCancel()
	ch, unsub, err := rt.Subscribe(subCtx, w.alice, run.ID, fmt.Sprintf("%s:%d", run.ID, cut))
	if err != nil {
		t.Fatal(err)
	}
	got := drainEvents(t, ch, 3*time.Second)
	unsub()
	if len(got) != len(replay) {
		t.Fatalf("subscribe delivered %d events, want %d", len(got), len(replay))
	}
	for i := range got {
		if got[i].Seq != replay[i].Seq {
			t.Fatalf("subscribe event %d = %+v vs %+v", i, got[i], replay[i])
		}
	}
}

// TestHarnessSubscribeLiveTail checks the live path: a subscriber
// attached mid-run receives the terminal event exactly once, with
// strictly increasing seqs (the watermark dedups replay/live overlap).
func TestHarnessSubscribeLiveTail(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()

	conv, _ := rt.CreateConversation(ctx, w.alice, "Live")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "week", IdempotencyKey: "k-1",
	})
	waitFor(t, func() bool { return fake.callCount() >= 1 })

	subCtx, subCancel := context.WithCancel(ctx)
	defer subCancel()
	ch, unsub, err := rt.Subscribe(subCtx, w.alice, run.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt.CancelRun(ctx, w.alice, run.ID); err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got := drainEvents(t, ch, 3*time.Second)
	unsub()

	seen := map[int]bool{}
	last := 0
	var terminal string
	for _, ev := range got {
		if seen[ev.Seq] || ev.Seq <= last {
			t.Fatalf("duplicate/out-of-order event seq %d (after %d)", ev.Seq, last)
		}
		seen[ev.Seq] = true
		last = ev.Seq
		if isTerminalRunEventType(ev.EventType) {
			terminal = ev.EventType
		}
	}
	if terminal != RunEventCancelled {
		t.Fatalf("terminal event = %q, want %q (events: %v)", terminal, RunEventCancelled, harnessEventTypes(t, w, w.alice, run.ID))
	}
}

// ---------- cancellation ----------

func TestHarnessCancelMidRun(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()

	conv, _ := rt.CreateConversation(ctx, w.alice, "Cancel")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "week", IdempotencyKey: "k-1",
	})
	waitFor(t, func() bool { return fake.callCount() >= 1 })

	if _, err := rt.CancelRun(ctx, w.alice, run.ID); err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusCancelled {
		t.Fatalf("run status = %q, want cancelled", got.Status)
	}
	// The cancellation event exists exactly once; no assistant message
	// was committed.
	types := harnessEventTypes(t, w, w.alice, run.ID)
	cancelled := 0
	for _, tp := range types {
		if tp == RunEventCancelled {
			cancelled++
		}
	}
	if cancelled != 1 {
		t.Fatalf("run.cancelled events = %d (%v)", cancelled, types)
	}
	msgs, _ := rt.ListMessages(ctx, w.alice, conv.ID)
	for _, m := range msgs {
		if m.Role == "assistant" {
			t.Fatalf("assistant message committed on a cancelled run: %+v", m)
		}
	}
	if auditCount(t, w, "ai.run.cancel") != 1 {
		t.Errorf("ai.run.cancel audit rows = %d", auditCount(t, w, "ai.run.cancel"))
	}
	// Cancelling again is an idempotent terminal state.
	again, err := rt.CancelRun(ctx, w.alice, run.ID)
	if err != nil || again.Status != RunStatusCancelled {
		t.Fatalf("second cancel = %+v (%v)", again, err)
	}
}

func TestHarnessQueuedRunCancel(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(c Config) Config {
		c.HarnessConcurrency = 1
		return c
	})
	ctx := context.Background()

	convA, _ := rt.CreateConversation(ctx, w.alice, "A")
	convB, _ := rt.CreateConversation(ctx, w.alice, "B")
	runA, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convA.ID, Content: "a", IdempotencyKey: "k-a",
	})
	waitFor(t, func() bool { return fake.callCount() >= 1 })
	runB, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convB.ID, Content: "b", IdempotencyKey: "k-b",
	})

	// B waits (cap 1): queued, never admitted.
	bStatus, _ := rt.GetRun(ctx, w.alice, runB.ID)
	if bStatus.Status != RunStatusQueued {
		t.Fatalf("run B status = %q, want queued", bStatus.Status)
	}
	if _, err := rt.CancelRun(ctx, w.alice, runB.ID); err != nil {
		t.Fatal(err)
	}
	bAfter, _ := rt.GetRun(ctx, w.alice, runB.ID)
	if bAfter.Status != RunStatusCancelled {
		t.Fatalf("cancelled queued run status = %q", bAfter.Status)
	}
	if fake.callCount() != 1 {
		t.Errorf("cancelled queued run reached the provider: %d calls", fake.callCount())
	}
	// B's cancellation event exists; B never started.
	bTypes := harnessEventTypes(t, w, w.alice, runB.ID)
	if len(bTypes) != 1 || bTypes[0] != RunEventCancelled {
		t.Fatalf("run B events = %v, want exactly [run.cancelled]", bTypes)
	}

	if _, err := rt.CancelRun(ctx, w.alice, runA.ID); err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	aTypes := harnessEventTypes(t, w, w.alice, runA.ID)
	if len(aTypes) < 2 || aTypes[0] != RunEventStarted || aTypes[len(aTypes)-1] != RunEventCancelled {
		t.Fatalf("run A events = %v", aTypes)
	}
}

// ---------- bounded FIFO cap + queue timeout ----------

func TestHarnessCapFIFO(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(c Config) Config {
		c.HarnessConcurrency = 2
		c.HarnessQueueTimeout = 30 * time.Second
		return c
	})
	ctx := context.Background()

	// Three conversations, three runs: cap 2 admits the first two in
	// start order; the third waits in process.
	var runIDs [3]string
	for i, content := range []string{"first", "second", "third"} {
		conv, _ := rt.CreateConversation(ctx, w.alice, fmt.Sprintf("C%d", i))
		run, err := rt.StartRun(ctx, w.alice, StartRunInput{
			ConversationID: conv.ID, Content: content, IdempotencyKey: fmt.Sprintf("k-%d", i),
		})
		if err != nil {
			t.Fatalf("start %d: %v", i, err)
		}
		runIDs[i] = run.ID
	}
	waitFor(t, func() bool { return fake.callCount() >= 2 })

	// The third run waits: queued, provider untouched by it.
	third, _ := rt.GetRun(ctx, w.alice, runIDs[2])
	if third.Status != RunStatusQueued {
		t.Fatalf("third run status = %q, want queued (cap 2)", third.Status)
	}
	// Deterministic FIFO admission: the two admitted calls are exactly
	// the first two starts. Arrival order at the provider is NOT part
	// of the guarantee — both goroutines race through admission and
	// reach ToolLoop concurrently, so compare as a set (the queue's
	// pump order is the FIFO contract; the provider's arrival order is
	// the scheduler's).
	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("admitted calls = %d, want 2", len(calls))
	}
	admitted := map[string]bool{}
	for _, c := range calls {
		admitted[lastUserContent(c.Messages)] = true
	}
	if !admitted["first"] || !admitted["second"] || len(admitted) != 2 {
		t.Fatalf("FIFO admission broken: admitted = %v, want {first, second}", admitted)
	}

	// The waiting run cancels while waiting (never reaches the provider).
	if _, err := rt.CancelRun(ctx, w.alice, runIDs[2]); err != nil {
		t.Fatal(err)
	}
	if fake.callCount() != 2 {
		t.Errorf("cancelled queued run reached the provider: %d calls", fake.callCount())
	}
	for _, id := range runIDs[:2] {
		if _, err := rt.CancelRun(ctx, w.alice, id); err != nil {
			t.Fatal(err)
		}
	}
	rt.Wait()
}

func TestHarnessQueueTimeoutRefusal(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{blockEvery: true}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(c Config) Config {
		c.HarnessConcurrency = 1
		c.HarnessQueueTimeout = 40 * time.Millisecond
		return c
	})
	ctx := context.Background()

	convA, _ := rt.CreateConversation(ctx, w.alice, "A")
	convB, _ := rt.CreateConversation(ctx, w.alice, "B")
	runA, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convA.ID, Content: "a", IdempotencyKey: "k-a",
	})
	waitFor(t, func() bool { return fake.callCount() >= 1 })
	runB, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convB.ID, Content: "b", IdempotencyKey: "k-b",
	})

	// The bounded wait expires: a clear refusal (queue_timeout), not an
	// unbounded pile-up. The refusal's row and its run.failed event land
	// in two steps, so poll both together — a status flip alone is not
	// yet the full record.
	deadline := time.Now().Add(2 * time.Second)
	var b AiRun
	var types []string
	for time.Now().Before(deadline) {
		b, _ = rt.GetRun(ctx, w.alice, runB.ID)
		if b.Status == RunStatusFailed {
			types = harnessEventTypes(t, w, w.alice, runB.ID)
			if len(types) == 1 && types[0] == RunEventFailed {
				break
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	if b.Status != RunStatusFailed || b.FailureClass != "queue_timeout" {
		t.Fatalf("queued run = %+v, want failed/queue_timeout", b)
	}
	if len(types) != 1 || types[0] != RunEventFailed {
		t.Fatalf("refused run events = %v", types)
	}
	if _, err := rt.CancelRun(ctx, w.alice, runA.ID); err != nil {
		t.Fatal(err)
	}
	rt.Wait()
}

// ---------- fail-closed snapshot revalidation ----------

func TestHarnessSnapshotRetraction(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	ctx := context.Background()

	// A prior transcript the new run's context consumes.
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Retract", w.now)
	oldUser, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "user", "old question", nil, nil, w.now)
	oldAssistant, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "assistant", "old answer", nil, nil, w.now)

	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "weekly_summary", Arguments: `{}`},
		}}, finish: "tool_calls"},
		{
			deltas:  []string{"final ", "answer"},
			content: "final answer",
			finish:  "stop",
		},
	}}
	// During the second model call, the prior assistant message is
	// redacted (deleted): the run's context changed under it.
	fake.hook = func(round int) {
		if round == 1 {
			_ = w.store.RedactMessage(ctx, w.alice, oldAssistant.ID, w.now)
		}
	}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)

	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "new question", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusFailed || got.FailureClass != "retracted" {
		t.Fatalf("run = %+v, want failed/retracted", got)
	}

	// The tool call from round 1 DID execute (it ran before the
	// redaction); its record stands.
	rows, _ := rt.ListToolCalls(ctx, w.alice, run.ID)
	if len(rows) != 1 || rows[0].Status != "ok" {
		t.Fatalf("tool call rows = %+v", rows)
	}

	// Retracted markers: run.retracted + run.failed, and NO committed
	// assistant message (uncommitted output discarded — the deltas
	// streamed as events, the message never landed).
	types := harnessEventTypes(t, w, w.alice, run.ID)
	if !containsType(types, RunEventRetracted) || !containsType(types, RunEventFailed) {
		t.Fatalf("events = %v, want retracted + failed", types)
	}
	if containsType(types, RunEventFinished) {
		t.Fatalf("retracted run finished: %v", types)
	}
	msgs, _ := rt.ListMessages(ctx, w.alice, conv.ID)
	for _, m := range msgs {
		if m.Role == "assistant" {
			t.Fatalf("assistant message committed on a retracted run: %+v", m)
		}
	}

	// The snapshot carries the retraction state.
	var snapID string
	_ = w.db.QueryRowContext(ctx,
		`SELECT id FROM ai_context_snapshots WHERE run_id=?`, run.ID).Scan(&snapID)
	snap, err := rt.GetSnapshot(ctx, w.alice, snapID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.State != "retracted" || snap.RetractionReason != "deleted" || snap.RetractedAt == nil {
		t.Fatalf("snapshot = %+v, want retracted/deleted", snap)
	}
	// The snapshot carries all three context refs (the two prior
	// transcript messages + this run's user message); the retracted ref
	// is the redacted assistant message.
	if len(snap.Refs) != 3 {
		t.Fatalf("snapshot refs = %+v, want three context messages", snap.Refs)
	}
	ids := map[string]bool{}
	for _, ref := range snap.Refs {
		ids[ref.ID] = true
	}
	if !ids[oldUser.ID] || !ids[oldAssistant.ID] {
		t.Fatalf("snapshot refs = %+v, want the prior transcript", snap.Refs)
	}
}

func containsType(types []string, want string) bool {
	for _, tp := range types {
		if tp == want {
			return true
		}
	}
	return false
}

// TestHarnessRoundCap: a tool loop that never settles fails honestly at
// the round cap — never an infinite retry.
func TestHarnessRoundCap(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	toolRound := fakeRound{toolCalls: []ToolLoopToolCall{{
		ID: "c", Type: "function",
		Function: ToolLoopFunctionCall{Name: "weekly_summary", Arguments: `{}`},
	}}, finish: "tool_calls"}
	fake := &fakeToolLoop{rounds: []fakeRound{toolRound, toolRound, toolRound}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, func(c Config) Config {
		c.HarnessMaxRounds = 2
		return c
	})
	ctx := context.Background()
	conv, _ := rt.CreateConversation(ctx, w.alice, "Cap")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "loop", IdempotencyKey: "k-1",
	})
	rt.Wait()

	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusFailed || got.FailureClass != "round_cap" {
		t.Fatalf("run = %+v, want failed/round_cap", got)
	}
	if fake.callCount() != 2 {
		t.Fatalf("provider calls = %d, want the cap (2)", fake.callCount())
	}
}

// TestHarnessToolValidation: the harness validates its own catalog and
// arguments (M0: the shim validates neither). An unknown tool and a
// missing required argument ride back as tool results — the model may
// correct within the round cap; neither reaches a registry.
func TestHarnessToolValidation(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{
			{ID: "c-bad", Type: "function", Function: ToolLoopFunctionCall{Name: "bogus_tool", Arguments: `{}`}},
			{ID: "c-missing", Type: "function", Function: ToolLoopFunctionCall{Name: "get_workout", Arguments: `{}`}},
		}, finish: "tool_calls"},
		{content: "Explained.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()
	conv, _ := rt.CreateConversation(ctx, w.alice, "Validate")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "check", IdempotencyKey: "k-1",
	})
	rt.Wait()

	got, _ := rt.GetRun(ctx, w.alice, run.ID)
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v, want completed (errors ride back, the loop settles)", got)
	}
	rows, _ := rt.ListToolCalls(ctx, w.alice, run.ID)
	if len(rows) != 2 || rows[0].Status != "failed" || rows[1].Status != "failed" {
		t.Fatalf("tool call rows = %+v", rows)
	}
	if len(stub.callList()) != 0 {
		t.Fatalf("registry executed despite invalid calls: %+v", stub.callList())
	}
	// Both error results fed back as tool messages.
	calls := fake.callList()
	if len(calls) < 2 {
		t.Fatalf("provider calls = %d", len(calls))
	}
	toolMsgs := 0
	for _, m := range calls[1].Messages {
		if m.Role == ToolLoopRoleTool && strings.Contains(m.Content, "error") {
			toolMsgs++
		}
	}
	if toolMsgs != 2 {
		t.Fatalf("error tool messages fed back = %d, want 2", toolMsgs)
	}
}

// ---------- orphan recovery ----------

func TestHarnessOrphanRecovery(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	conv, _ := w.store.CreateConversation(ctx, w.alice, "Orphans", w.now)
	runA, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "a", IdempotencyKey: "k-a",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}
	// One orphan left running, one left queued: both die with the
	// process that owned them.
	if _, err := w.store.MarkRunRunning(ctx, w.alice, runA.ID, w.now); err != nil {
		t.Fatal(err)
	}
	runB, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "b", IdempotencyKey: "k-b",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}

	n, err := w.store.RecoverOrphans(ctx, w.now)
	if err != nil || n != 2 {
		t.Fatalf("RecoverOrphans = %d (%v), want 2", n, err)
	}
	a, _ := w.store.GetRun(ctx, w.alice, runA.ID)
	b, _ := w.store.GetRun(ctx, w.alice, runB.ID)
	if a.Status != RunStatusInterrupted || b.Status != RunStatusInterrupted {
		t.Fatalf("orphan statuses = %q / %q", a.Status, b.Status)
	}
	if a.FinishedAt == nil {
		t.Errorf("interrupted run without finished_at: %+v", a)
	}
	// Each orphan carries its run.interrupted event + audit row.
	for _, id := range []string{runA.ID, runB.ID} {
		types := harnessEventTypes(t, w, w.alice, id)
		if len(types) != 1 || types[0] != RunEventInterrupted {
			t.Errorf("run %s events = %v", id, types)
		}
	}
	if auditCount(t, w, "ai.run.interrupted") != 2 {
		t.Errorf("audit rows = %d, want 2", auditCount(t, w, "ai.run.interrupted"))
	}
	// Idempotent: a second recovery finds nothing.
	n, err = w.store.RecoverOrphans(ctx, w.now)
	if err != nil || n != 0 {
		t.Fatalf("second RecoverOrphans = %d (%v)", n, err)
	}
}

// ---------- payload-free logs ----------

func TestHarnessLogsAndAuditPayloadFree(t *testing.T) {
	w := newHarnessWorld(t)
	stub := newStubProvider()
	stub.byUser["u-alice"] = testWeeklyData()
	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: "Your week: 3 sessions.", finish: "stop"},
	}}
	var logBuf strings.Builder
	rt, err := NewRuntime(w.store, fake, stub, nil, Config{
		Enabled: true, Timeout: 5 * time.Second,
		HarnessConcurrency: 2, HarnessQueueTimeout: time.Second, HarnessMaxRounds: 4,
	}, slog.New(slog.NewTextHandler(&logBuf, nil)))
	if err != nil {
		t.Fatal(err)
	}
	rt.now = w.Now
	ctx := context.Background()

	conv, _ := rt.CreateConversation(ctx, w.alice, "Logs")
	run, _ := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "how was my week?", IdempotencyKey: "k-1",
	})
	rt.Wait()

	if got, _ := rt.GetRun(ctx, w.alice, run.ID); got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v", got)
	}
	logs := logBuf.String()
	if logs == "" {
		t.Fatal("the runtime logged nothing")
	}
	// No payload in the logs: neither the question nor the answer.
	for _, forbidden := range []string{"how was my week?", "Your week: 3 sessions.", "weekly data"} {
		if strings.Contains(logs, forbidden) {
			t.Errorf("log carries payload %q:\n%s", forbidden, logs)
		}
	}
}

// ---------- owner-scoped SQL ----------

func TestHarnessOwnerScopedSQL(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	conv, _ := w.store.CreateConversation(ctx, w.alice, "Scoped", w.now)
	msg, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "user", "hello", nil, nil, w.now)
	run, _, _ := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "scoped run", IdempotencyKey: "k-1",
	}, w.now)
	if _, err := w.store.MarkRunRunning(ctx, w.alice, run.ID, w.now); err != nil {
		t.Fatal(err)
	}
	ev, _ := w.store.AppendRunEvent(ctx, w.alice, run.ID, RunEventInput{
		EventType: RunEventStarted, EventKey: "run.started",
	})
	if _, err := w.store.StartToolCall(ctx, w.alice, run.ID, "weekly_summary", HarnessDomainTraining, nil, w.now); err != nil {
		t.Fatal(err)
	}
	snap, _ := w.store.CreateContextSnapshot(ctx, w.alice, run.ID,
		[]ContextRef{{Kind: "message", ID: msg.ID, Hash: "h"}}, w.now)

	// Every table's row is invisible under Bob's scope, at the SQL level.
	scoped := []struct {
		table string
		id    string
	}{
		{"ai_conversations", conv.ID},
		{"ai_messages", msg.ID},
		{"ai_runs", run.ID},
		{"ai_context_snapshots", snap.ID},
	}
	for _, s := range scoped {
		var n int
		err := w.db.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM `+s.table+` WHERE id=? AND household_id=? AND owner_user_id=?`,
			s.id, w.bob.HouseholdID, w.bob.UserID).Scan(&n)
		if err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("%s row %s visible under bob's scope", s.table, s.id)
		}
	}
	for _, pair := range []struct {
		table string
		id    string
	}{
		{"ai_run_events", run.ID},
		{"ai_tool_calls", run.ID},
	} {
		var n int
		err := w.db.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM `+pair.table+` WHERE run_id=? AND household_id=? AND owner_user_id=?`,
			pair.id, w.bob.HouseholdID, w.bob.UserID).Scan(&n)
		if err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("%s rows visible under bob's scope", pair.table)
		}
	}
	// And visible under Alice's scope.
	var n int
	_ = w.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM ai_run_events WHERE run_id=? AND household_id=? AND owner_user_id=?`,
		run.ID, w.alice.HouseholdID, w.alice.UserID).Scan(&n)
	if n != 1 || ev.Seq != 1 {
		t.Fatalf("alice's event rows = %d (seq %d)", n, ev.Seq)
	}
}

// ---------- store lifecycle ----------

func TestHarnessStoreConversationLifecycle(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	t1 := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	c1, err := w.store.CreateConversation(ctx, w.alice, "Week review", t1)
	if err != nil {
		t.Fatal(err)
	}
	if c1.Title != "Week review" || c1.CreatedAt.IsZero() {
		t.Fatalf("conversation = %+v", c1)
	}
	w.SetNow(t1.Add(time.Hour))
	c2, err := w.store.CreateConversation(ctx, w.alice, "", t1.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if c2.Title != "" {
		t.Errorf("empty title = %q, want absent", c2.Title)
	}

	convs, err := w.store.ListConversations(ctx, w.alice, 10, "")
	if err != nil || len(convs) != 2 {
		t.Fatalf("list = %+v (%v)", convs, err)
	}
	if convs[0].ID != c2.ID {
		t.Errorf("list order = %q before %q, want newest activity first", convs[0].ID, c1.ID)
	}

	if err := w.store.DeleteConversation(ctx, w.alice, c1.ID, w.now); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.GetConversation(ctx, w.alice, c1.ID); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("deleted conversation err = %v, want hidden≡missing", err)
	}
	convs, _ = w.store.ListConversations(ctx, w.alice, 10, "")
	if len(convs) != 1 || convs[0].ID != c2.ID {
		t.Fatalf("list after delete = %+v", convs)
	}
	if err := w.store.DeleteConversation(ctx, w.alice, c1.ID, w.now); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("second delete err = %v", err)
	}
	if auditCount(t, w, "ai.conversation.delete") != 1 {
		t.Errorf("audit rows = %d", auditCount(t, w, "ai.conversation.delete"))
	}
}

func TestHarnessStoreMessageOrderingAndRedaction(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Ordering", w.now)

	m1, err := w.store.CreateMessage(ctx, w.alice, conv.ID, "user", "one", nil, nil, w.now)
	if err != nil {
		t.Fatal(err)
	}
	m2, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "assistant", "two", nil, nil, w.now)
	m3, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "user", "three", nil, nil, w.now)
	if m1.Seq != 1 || m2.Seq != 2 || m3.Seq != 3 {
		t.Fatalf("seqs = %d/%d/%d", m1.Seq, m2.Seq, m3.Seq)
	}
	msgs, _ := w.store.ListMessages(ctx, w.alice, conv.ID)
	if len(msgs) != 3 || msgs[0].ID != m1.ID || msgs[2].ID != m3.ID {
		t.Fatalf("list order = %+v", msgs)
	}
	before, _ := w.store.MessagesBefore(ctx, w.alice, conv.ID, m3.Seq, 10)
	if len(before) != 2 || before[0].ID != m1.ID || before[1].ID != m2.ID {
		t.Fatalf("messages before = %+v", before)
	}
	bounded, _ := w.store.MessagesBefore(ctx, w.alice, conv.ID, m3.Seq, 1)
	if len(bounded) != 1 || bounded[0].ID != m2.ID {
		t.Fatalf("bounded messages before = %+v", bounded)
	}

	if err := w.store.RedactMessage(ctx, w.alice, m2.ID, w.now); err != nil {
		t.Fatal(err)
	}
	if err := w.store.RedactMessage(ctx, w.alice, m2.ID, w.now); !errors.Is(err, ErrMessageNotFound) {
		t.Fatalf("second redaction err = %v", err)
	}
	msgs, _ = w.store.ListMessages(ctx, w.alice, conv.ID)
	if len(msgs) != 2 {
		t.Fatalf("redacted transcript = %+v", msgs)
	}
	redacted, err := w.store.GetMessage(ctx, w.alice, m2.ID)
	if err != nil || !redacted.Redacted || redacted.InvalidatedAt == nil {
		t.Fatalf("redacted message = %+v (%v) — the row survives as a marker", redacted, err)
	}
}

func TestHarnessStoreRunTransitions(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Transitions", w.now)

	run, replayed, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}, w.now)
	if err != nil || replayed {
		t.Fatalf("start = %+v (%v)", run, err)
	}
	if run.Status != RunStatusQueued {
		t.Fatalf("initial status = %q", run.Status)
	}
	// Store-level replay: same key + payload → the same run.
	replay, replayed2, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}, w.now)
	if err != nil || !replayed2 || replay.ID != run.ID {
		t.Fatalf("replay = %+v (%v)", replay, err)
	}

	running, err := w.store.MarkRunRunning(ctx, w.alice, run.ID, w.now)
	if err != nil || running.Status != RunStatusRunning || running.StartedAt == nil {
		t.Fatalf("mark running = %+v (%v)", running, err)
	}
	// Marking again is a no-op returning the current row.
	again, err := w.store.MarkRunRunning(ctx, w.alice, run.ID, w.now)
	if err != nil || again.Status != RunStatusRunning {
		t.Fatalf("second mark running = %+v (%v)", again, err)
	}

	completed, err := w.store.CompleteRun(ctx, w.alice, run.ID, "model-x", w.now)
	if err != nil || completed.Status != RunStatusCompleted || completed.ModelID != "model-x" || completed.FinishedAt == nil {
		t.Fatalf("complete = %+v (%v)", completed, err)
	}
	// Terminal transitions are idempotent no-ops.
	again, err = w.store.CompleteRun(ctx, w.alice, run.ID, "", w.now)
	if err != nil || again.Status != RunStatusCompleted {
		t.Fatalf("second complete = %+v (%v)", again, err)
	}
	again, err = w.store.FailRun(ctx, w.alice, run.ID, "x", "y", w.now)
	if err != nil || again.Status != RunStatusCompleted {
		t.Fatalf("fail on completed = %+v (%v)", again, err)
	}
	again, err = w.store.CancelRun(ctx, w.alice, run.ID, w.now)
	if err != nil || again.Status != RunStatusCompleted {
		t.Fatalf("cancel on completed = %+v (%v)", again, err)
	}
}

func TestHarnessStoreEventAppendDedup(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Events", w.now)
	run, _, _ := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}, w.now)

	// Keyed events append at most once per run.
	ev1, err := w.store.AppendRunEvent(ctx, w.alice, run.ID, RunEventInput{
		EventType: RunEventStarted, EventKey: "run.started",
		Payload: json.RawMessage(`{"provider_class":"fake"}`),
	})
	if err != nil || ev1.Seq != 1 {
		t.Fatalf("first event = %+v (%v)", ev1, err)
	}
	ev2, err := w.store.AppendRunEvent(ctx, w.alice, run.ID, RunEventInput{
		EventType: RunEventStarted, EventKey: "run.started",
		Payload: json.RawMessage(`{"provider_class":"fake"}`),
	})
	if err != nil || ev2.Seq != ev1.Seq {
		t.Fatalf("keyed replay = %+v (%v), want the same seq", ev2, err)
	}
	// Unkeyed events append freely, in seq order.
	for i := 0; i < 3; i++ {
		if _, err := w.store.AppendRunEvent(ctx, w.alice, run.ID, RunEventInput{
			EventType: RunEventMessageDelta,
			Payload:   json.RawMessage(`{"text":"x"}`),
		}); err != nil {
			t.Fatal(err)
		}
	}
	after, _ := w.store.ListRunEvents(ctx, w.alice, run.ID, ev1.Seq, 0)
	if len(after) != 3 || after[0].Seq != 2 || after[2].Seq != 4 {
		t.Fatalf("replay after seq %d = %+v", ev1.Seq, after)
	}
	current, _ := w.store.GetRun(ctx, w.alice, run.ID)
	if current.LastSeq != 4 {
		t.Fatalf("run last_seq = %d, want 4", current.LastSeq)
	}
}

func TestHarnessStoreSnapshots(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Snapshots", w.now)
	run, _, _ := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}, w.now)

	refs := []ContextRef{{Kind: "message", ID: "m-1", Hash: "aaa"}}
	snap, err := w.store.CreateContextSnapshot(ctx, w.alice, run.ID, refs, w.now)
	if err != nil || snap.State != "valid" {
		t.Fatalf("snapshot = %+v (%v)", snap, err)
	}
	got, err := w.store.GetSnapshot(ctx, w.alice, snap.ID)
	if err != nil || len(got.Refs) != 1 || got.Refs[0].Hash != "aaa" {
		t.Fatalf("get snapshot = %+v (%v)", got, err)
	}
	if _, err := w.store.GetSnapshot(ctx, w.bob, snap.ID); !errors.Is(err, ErrSnapshotNotFound) {
		t.Fatalf("bob snapshot err = %v", err)
	}
	if err := w.store.RevalidateSnapshot(ctx, w.alice, snap.ID, w.now); err != nil {
		t.Fatal(err)
	}
	got, _ = w.store.GetSnapshot(ctx, w.alice, snap.ID)
	if got.RevalidatedAt == nil {
		t.Fatalf("revalidation not stamped: %+v", got)
	}
	if err := w.store.RetractSnapshot(ctx, w.alice, snap.ID, "superseded", w.now); err != nil {
		t.Fatal(err)
	}
	got, _ = w.store.GetSnapshot(ctx, w.alice, snap.ID)
	if got.State != "retracted" || got.RetractionReason != "superseded" || got.RetractedAt == nil {
		t.Fatalf("retracted snapshot = %+v", got)
	}
	// Retraction is terminal for the snapshot (no error, no state change).
	if err := w.store.RetractSnapshot(ctx, w.alice, snap.ID, "deleted", w.now); err != nil {
		t.Fatal(err)
	}
	got, _ = w.store.GetSnapshot(ctx, w.alice, snap.ID)
	if got.RetractionReason != "superseded" {
		t.Fatalf("second retraction overwrote: %+v", got)
	}
}

// ---------- catalog drift + args validation ----------

func TestHarnessCatalogDrift(t *testing.T) {
	p := training.Principal{UserID: "u1", HouseholdID: "h1"}
	catalog := harnessCatalog()
	byName := map[string]HarnessTool{}
	for _, tool := range catalog {
		if _, dup := byName[tool.Name]; dup {
			t.Fatalf("duplicate catalog entry %q", tool.Name)
		}
		if tool.Domain != HarnessDomainTraining && tool.Domain != HarnessDomainHealth &&
			tool.Domain != HarnessDomainMemory && tool.Domain != HarnessDomainEvidence &&
			tool.Domain != HarnessDomainConversation {
			t.Errorf("catalog tool %q has domain %q", tool.Name, tool.Domain)
		}
		byName[tool.Name] = tool
	}

	// M6 (ADR 0027 D4): MCP tools NEVER ride harnessCatalog() — they
	// join a run's tool set per-run from the owner's allowlist (the
	// reading: "27 core + allowlisted MCP tools" (publish_plan joined
	// the core as a proposal-gated write — ADR 0021 D3's addendum);
	// the count test pins it). An MCP domain inside the catalog function would
	// mean the merge moved into the code — say so loudly.
	for _, tool := range catalog {
		if tool.Domain == HarnessDomainMCP {
			t.Errorf("catalog tool %q has the MCP domain — MCP tools join per-run, never via harnessCatalog()", tool.Name)
		}
	}

	// The zero registries build their positive allowlists without a
	// backing service (the Run closures are the only users of it): the
	// drift test compares the catalog against exactly what the
	// registries expose — reads AND the M1c proposal-gated writes.
	matched := map[string]bool{}
	for _, tool := range (&training.ToolRegistry{}).Tools(p) {
		c, ok := byName[tool.Name]
		if !ok {
			t.Errorf("training tool %q missing from the harness catalog (registry allowlist changed)", tool.Name)
			continue
		}
		if c.Domain != HarnessDomainTraining {
			t.Errorf("catalog tool %q domain = %q, want training", tool.Name, c.Domain)
		}
		if c.Description != tool.Description {
			t.Errorf("catalog description drift for %q:\n catalog: %q\n registry:  %q", tool.Name, c.Description, tool.Description)
		}
		matched[tool.Name] = true
	}
	for _, tool := range (&training.ToolRegistry{}).WriteTools(p) {
		c, ok := byName[tool.Name]
		if !ok {
			t.Errorf("training write tool %q missing from the harness catalog (M1c catalog changed)", tool.Name)
			continue
		}
		if c.Domain != HarnessDomainTraining {
			t.Errorf("catalog write tool %q domain = %q, want training", tool.Name, c.Domain)
		}
		if c.Description != tool.Description {
			t.Errorf("catalog description drift for %q:\n catalog: %q\n registry:  %q", tool.Name, c.Description, tool.Description)
		}
		matched[tool.Name] = true
	}
	for _, tool := range (&health.ToolRegistry{}).Tools(health.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}) {
		c, ok := byName[tool.Name]
		if !ok {
			t.Errorf("health tool %q missing from the harness catalog (registry allowlist changed)", tool.Name)
			continue
		}
		if c.Domain != HarnessDomainHealth {
			t.Errorf("catalog tool %q domain = %q, want health", tool.Name, c.Domain)
		}
		if c.Description != tool.Description {
			t.Errorf("catalog description drift for %q:\n catalog: %q\n registry:  %q", tool.Name, c.Description, tool.Description)
		}
		matched[tool.Name] = true
	}
	// The memory plane (ADR 0028 M3) is harness-native: its tools
	// match the harness's own allowlists, never a registry. Both the
	// catalog's memory tools and the allowlists must agree — neither
	// side drifts.
	memoryAllowlist := map[string]bool{}
	for _, name := range append(append([]string(nil), harnessMemoryReads...), harnessMemoryWrites...) {
		memoryAllowlist[name] = true
	}
	for name := range byName {
		if byName[name].Domain == HarnessDomainMemory {
			if !memoryAllowlist[name] {
				t.Errorf("catalog memory tool %q is not in the harness memory allowlist", name)
			} else {
				matched[name] = true
			}
		}
	}
	for name := range memoryAllowlist {
		if _, ok := byName[name]; !ok {
			t.Errorf("harness memory tool %q missing from the catalog (memory allowlist changed)", name)
		}
	}
	// The evidence plane (ADR 0029 D5 M4) is harness-native like the
	// memory plane: its tools match the harness's own allowlist — the
	// catalog has no evidence writes, so the read allowlist is the
	// whole set.
	evidenceAllowlist := map[string]bool{}
	for _, name := range harnessEvidenceReads {
		evidenceAllowlist[name] = true
	}
	for name := range byName {
		if byName[name].Domain == HarnessDomainEvidence {
			if !evidenceAllowlist[name] {
				t.Errorf("catalog evidence tool %q is not in the harness evidence allowlist", name)
			} else {
				matched[name] = true
			}
		}
	}
	for name := range evidenceAllowlist {
		if _, ok := byName[name]; !ok {
			t.Errorf("harness evidence tool %q missing from the catalog (evidence allowlist changed)", name)
		}
	}
	// The transcript corpus (ADR 0027 D6 M5) is harness-native like the
	// memory/evidence planes: its tool matches the harness's own
	// allowlist — there are no conversation writes from the model.
	conversationAllowlist := map[string]bool{}
	for _, name := range harnessConversationReads {
		conversationAllowlist[name] = true
	}
	for name := range byName {
		if byName[name].Domain == HarnessDomainConversation {
			if !conversationAllowlist[name] {
				t.Errorf("catalog conversation tool %q is not in the harness conversation allowlist", name)
			} else {
				matched[name] = true
			}
		}
	}
	for name := range conversationAllowlist {
		if _, ok := byName[name]; !ok {
			t.Errorf("harness conversation tool %q missing from the catalog (conversation allowlist changed)", name)
		}
	}
	for name := range byName {
		if !matched[name] {
			t.Errorf("catalog tool %q is not in any registry allowlist (registry renamed/removed it)", name)
		}
	}

	// The write tools JOIN the catalog in M1c — proposal-gated, never
	// executed in-run (the M1a "no write tools" assertion is historical:
	// owner decision 2026-12-30 #4 predates the M1c proposal seam).
	for _, write := range harnessWriteTools {
		if _, ok := byName[write]; !ok {
			t.Errorf("write tool %q missing from the M1c catalog", write)
		}
		if !isHarnessWrite(write) {
			t.Errorf("write tool %q is cataloged but not proposal-gated", write)
		}
	}
	// The registry's write allowlist and the harness's TRAINING write
	// gate are the same six names (neither side drifts). capture_memory
	// is harness-native (the memory allowlist check above pinned it) —
	// the training registry does not and must not expose it.
	registryWrites := map[string]bool{}
	for _, tool := range (&training.ToolRegistry{}).WriteTools(p) {
		registryWrites[tool.Name] = true
	}
	if len(registryWrites) != len(harnessTrainingWrites) {
		t.Fatalf("registry write allowlist = %v, harness training gate = %v", registryWrites, harnessTrainingWrites)
	}
	for _, write := range harnessTrainingWrites {
		if !registryWrites[write] {
			t.Errorf("harness training write gate names %q but the registry does not expose it", write)
		}
	}
	for _, write := range harnessMemoryWrites {
		if registryWrites[write] {
			t.Errorf("memory write %q leaked into the training registry's write allowlist", write)
		}
	}

	// The exact expected set, pinned: 20 reads + 7 proposal-gated writes
	// (the M3 memory plane's memory.search read + capture_memory write;
	// the M4 evidence plane's evidence.search/evidence.get reads; the
	// M5 transcript corpus's conversation.search read; publish_plan
	// joined the training writes per ADR 0021 D3's addendum).
	got := make([]string, 0, len(byName))
	for name := range byName {
		got = append(got, name)
	}
	sort.Strings(got)
	want := []string{
		"annotate_session", "capture_memory", "compare_health_periods",
		"compare_periods", "conversation.search", "create_plan",
		"evidence.get", "evidence.search",
		"exercise_progression", "find_similar_exercises", "get_health_measurement",
		"get_workout", "health_period_summary", "health_trend", "list_exercises",
		"list_health_measurements", "list_plan_versions", "list_plans",
		"list_preferences", "list_workouts", "memory.search",
		"preview_plan_publish", "publish_plan", "replace_exercise",
		"set_preference", "update_plan", "weekly_summary",
	}
	sort.Strings(want)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("catalog = %v, want %v", got, want)
	}
}

func TestHarnessArgsValidation(t *testing.T) {
	catalog := harnessCatalogByName()
	cases := []struct {
		tool   string
		args   string
		wantOK bool
	}{
		{"weekly_summary", `{}`, true},
		{"weekly_summary", ``, true}, // empty args = {} (the registry posture)
		{"list_workouts", `{"limit":20}`, true},
		{"list_workouts", `{"limit":"20"}`, false},
		{"list_workouts", `{"limit":0}`, false},
		{"list_workouts", `{"limit":300}`, false},
		{"list_workouts", `{"unexpected":"x"}`, true}, // unknown properties tolerated
		{"get_workout", `{}`, false},
		{"get_workout", `{"session_id":""}`, false},
		{"get_workout", `{"session_id":"s-1"}`, true},
		{"compare_periods", `{"from_a":"2026-01-01","to_a":"2026-01-02","from_b":"2025-12-01","to_b":"2025-12-02"}`, true},
		{"compare_periods", `{"from_a":"01-01-2026","to_a":"2026-01-02","from_b":"2025-12-01","to_b":"2025-12-02"}`, false},
		{"compare_periods", `{"from_a":"2026-01-01","to_a":"2026-01-02","from_b":"2025-12-01"}`, false},
		{"exercise_progression", `{"exercise":"bench press"}`, true},
		{"exercise_progression", `{}`, false},
		{"list_plan_versions", `{"plan_id":"p-1"}`, true},
		{"preview_plan_publish", `{"plan_id":"p-1","date":"2026-12-30"}`, true},
		{"preview_plan_publish", `{"plan_id":"p-1","date":"tomorrow"}`, false},
		{"list_health_measurements", `{"limit":10,"cursor":"c"}`, true},
		{"list_health_measurements", `{"limit":0}`, false},
		{"get_health_measurement", `{"event_id":"e-1"}`, true},
		{"get_health_measurement", `{"event_id":"  "}`, false},
		{"health_trend", `{"kind":"weight","limit":50}`, true},
		{"health_trend", `{"limit":500}`, false},
		{"compare_health_periods", `{"from":"2026-01-01","to":"2026-02-01"}`, true},
		{"compare_health_periods", `{"from":"2026-01-01"}`, false},
		{"weekly_summary", `[1,2]`, false}, // not an object
		{"weekly_summary", `"str"`, false},
		{"weekly_summary", `{"a":1} {"b":2}`, false}, // trailing document
		// M3 — the memory plane's wire boundary (ADR 0028).
		{"memory.search", `{"query":"olive oil"}`, true},
		{"memory.search", `{"query":"x","limit":5}`, true},
		{"memory.search", `{}`, false},
		{"memory.search", `{"query":""}`, false},
		{"memory.search", `{"query":"x","limit":0}`, false},
		{"memory.search", `{"query":"x","limit":21}`, false},
		{"capture_memory", `{"topic":"diet","kind":"preference","statement":"prefers olive oil"}`, true},
		{"capture_memory", `{"topic":"diet","kind":"preference","statement":"x","confidence":"low","domain_scope":"health","details":{"a":1},"entity_refs":["r"],"valid_from":"2026-01-01"}`, true},
		{"capture_memory", `{"topic":"diet","statement":"x"}`, false},               // kind missing
		{"capture_memory", `{"topic":"diet","kind":"mood","statement":"x"}`, false}, // the enum IS enforced
		{"capture_memory", `{"kind":"fact","statement":"x"}`, false},                // topic missing
		{"capture_memory", `{"topic":"diet","kind":"fact","statement":""}`, false},
		{"capture_memory", `{"topic":"diet","kind":"fact","statement":"x","valid_from":"tomorrow"}`, false},
	}
	for _, c := range cases {
		tool, ok := catalog[c.tool]
		if !ok {
			t.Fatalf("catalog missing %q", c.tool)
		}
		err := validateHarnessArgs(tool, json.RawMessage(c.args))
		if c.wantOK && err != nil {
			t.Errorf("%s(%s): unexpected error %v", c.tool, c.args, err)
		}
		if !c.wantOK && err == nil {
			t.Errorf("%s(%s): expected an error, got none", c.tool, c.args)
		}
		if !c.wantOK && err != nil && !errors.Is(err, ErrValidation) {
			t.Errorf("%s(%s): err = %v, want the ErrValidation taxonomy", c.tool, c.args, err)
		}
	}
}

// ---------- configuration ----------

func TestHarnessConfigFromEnv(t *testing.T) {
	env := map[string]string{
		"AI_HARNESS_CONCURRENCY":   "4",
		"AI_HARNESS_QUEUE_TIMEOUT": "5s",
		"AI_HARNESS_MAX_ROUNDS":    "3",
	}
	cfg, err := ConfigFromEnv(func(k string) (string, bool) {
		v, ok := env[k]
		return v, ok
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HarnessConcurrency != 4 || cfg.HarnessQueueTimeout != 5*time.Second || cfg.HarnessMaxRounds != 3 {
		t.Fatalf("cfg = %+v", cfg)
	}

	// Defaults (ADR 0027 D3 owner decision 2026-12-30).
	cfg, err = ConfigFromEnv(func(string) (string, bool) { return "", false })
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HarnessConcurrency != 2 || cfg.HarnessQueueTimeout != 30*time.Second || cfg.HarnessMaxRounds != 8 {
		t.Fatalf("defaults = %+v", cfg)
	}

	// Malformed and non-positive values fail closed.
	for _, bad := range []map[string]string{
		{"AI_HARNESS_CONCURRENCY": "abc"},
		{"AI_HARNESS_CONCURRENCY": "0"},
		{"AI_HARNESS_QUEUE_TIMEOUT": "soon"},
		{"AI_HARNESS_QUEUE_TIMEOUT": "-1s"},
		{"AI_HARNESS_MAX_ROUNDS": "0"},
	} {
		if _, err := ConfigFromEnv(func(k string) (string, bool) {
			v, ok := bad[k]
			return v, ok
		}); err == nil {
			t.Errorf("config %v accepted, want an error", bad)
		}
	}
}

// ---------- unconfigured seams ----------

func TestHarnessUnconfigured(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// No provider: runs refuse honestly; the runtime still constructs
	// (the AI-disabled core app keeps working).
	rt, err := NewRuntime(w.store, nil, nil, nil, DefaultConfig(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if rt.Enabled() {
		t.Error("enabled without a provider")
	}
	conv, _ := rt.CreateConversation(ctx, w.alice, "Unconfigured")
	if _, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}); !errors.Is(err, ErrProviderUnconfigured) {
		t.Fatalf("err = %v, want ErrProviderUnconfigured", err)
	}

	// No store: construction fails.
	if _, err := NewRuntime(nil, &fakeToolLoop{}, nil, nil, DefaultConfig(), nil); !errors.Is(err, ErrHarnessUnavailable) {
		t.Fatalf("nil store err = %v, want ErrHarnessUnavailable", err)
	}
}
