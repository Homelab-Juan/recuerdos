// harness_proposal_test.go — the M1c write-proposal seam tests
// (ADR 0027 D6; ADR 0026 S5b; TESTING_STRATEGY §2.1): write-tool calls
// inside a run are captured into ONE proposal with N changes instead of
// executing in-run; the resolve surface settles decisions with
// idempotency, stale-revision conflicts ride the write's own honest
// text, retraction marks the proposal stale, and the audit row is
// payload-free. Two-principal isolation, hidden≡missing 404s and the
// store lifecycle complete the surface. Same package as harness_test.go
// (the world/fake helpers are reused).
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/training"
)

// ---------- the resolve-path registry stub ----------

// proposalWriteStub stands in for training.ToolRegistry on the resolve
// path: it records every Execute (principal, tool, args) and answers
// with the registry's {data, completeness} envelope. errs scripts a
// per-tool error (the conflict/stop paths) without a domain service.
type proposalWriteStub struct {
	mu    sync.Mutex
	calls []proposalWriteCall
	errs  map[string]error
}

type proposalWriteCall struct {
	UserID string
	Tool   string
	Args   json.RawMessage
}

func (s *proposalWriteStub) Tools(training.Principal) []training.Tool { return nil }

func (s *proposalWriteStub) Execute(_ context.Context, p training.Principal, name string, args json.RawMessage) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, proposalWriteCall{UserID: p.UserID, Tool: name, Args: args})
	if err, ok := s.errs[name]; ok {
		return nil, err
	}
	return map[string]any{
		"data":         map[string]any{"saved": true},
		"completeness": map[string]any{"contract_version": "test/1"},
	}, nil
}

func (s *proposalWriteStub) callList() []proposalWriteCall {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]proposalWriteCall(nil), s.calls...)
}

// proposalArgs are valid create_plan arguments for both the catalog's
// args schema and (with the real registry) validatePlan.
var proposalArgs = json.RawMessage(
	`{"name":"E2E plan","exercises":[{"id":"1","title":"Squat","sets":[{"reps":10,"weight":20}]}]}`,
)

// ---------- capture: writes are proposals, never in-run mutations ----------

// TestHarnessProposalCapture proves the M1c contract end to end at the
// runtime boundary: two write-tool calls in one run become ONE proposal
// with two changes; NEITHER executes in-run; the honest tool result
// ("proposed — waiting for the person's decision") rides back to the
// model; the run completes normally; and the decision executes the
// changes in order with their idempotency keys injected.
func TestHarnessProposalCapture(t *testing.T) {
	w := newHarnessWorld(t)
	stub := &proposalWriteStub{}
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{
			{ID: "call_p1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}},
			{ID: "call_p2", Type: "function",
				Function: ToolLoopFunctionCall{Name: "set_preference",
					Arguments: `{"kind":"equipment","subject":"bench","value":"none available"}`}},
		}, finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		// The M7 automatic trigger's review round (ADR 0027 D6): the
		// committed run's pending proposal gets a background second
		// opinion — the reviewer answers in the strict schema; the
		// record informs, the card still asks.
		{content: `{"verdict": "supports", "flags": [], "note": "the proposal follows the answer"}`, finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()

	conv, err := rt.CreateConversation(ctx, w.alice, "Proposals")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "make me a plan", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	// The run completed normally — a captured write never fails the run.
	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	// NOTHING executed in-run: the registry saw zero calls.
	if calls := stub.callList(); len(calls) != 0 {
		t.Fatalf("in-run registry calls = %+v, want none (writes are proposals)", calls)
	}

	// ONE proposal with N changes, both pending, in call order.
	props, err := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if err != nil || len(props) != 1 {
		t.Fatalf("proposals = %+v (%v), want exactly one", props, err)
	}
	prop := props[0]
	if prop.Status != ProposalStatusPending || len(prop.Changes) != 2 {
		t.Fatalf("proposal = %+v, want pending with two changes", prop)
	}
	if prop.Changes[0].Tool != "create_plan" || prop.Changes[1].Tool != "set_preference" {
		t.Fatalf("change order = %q/%q, want the model's call order",
			prop.Changes[0].Tool, prop.Changes[1].Tool)
	}
	for _, c := range prop.Changes {
		if c.ID == "" || c.IdempotencyKey == "" || c.Description == "" {
			t.Errorf("change %+v missing id/idempotency key/card line", c)
		}
		// The fingerprint is stable: recomputing it over the stored
		// (canonicalised) args yields the same key.
		if want := toolFingerprint(c.Tool, c.Args); c.IdempotencyKey != want {
			t.Errorf("change %s key = %q, want fingerprint %q", c.Tool, c.IdempotencyKey, want)
		}
	}
	if len(prop.Outcomes) != 0 {
		t.Errorf("outcomes = %+v, want none before a decision", prop.Outcomes)
	}

	// The M7 second opinion (ADR 0027 D6): the committed run's pending
	// proposal carries a background review record — stamped with the
	// provider's class + model like every eval artifact — and the
	// proposal is STILL pending (the review records; the door remains:
	// no autonomous mutation).
	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetProposal, prop.ID)
	if err != nil {
		t.Fatalf("proposal review: %v", err)
	}
	if rev.State != ReviewStateOK || rev.Verdict != ReviewVerdictSupports {
		t.Fatalf("review = %+v, want an ok supports record", rev)
	}
	if rev.ProviderClass != "fake-tool-loop" || rev.ModelID != "fake-model" {
		t.Errorf("review stamp = %q/%q, want the provider's class + model",
			rev.ProviderClass, rev.ModelID)
	}

	// The honest tool result rode back to the model in BOTH calls: the
	// round-2 messages carry "proposed — waiting for the person's
	// decision" and the proposal's identity — never a fabricated result.
	calls := fake.callList()
	if len(calls) != 3 { // two run rounds + the review round (M7 trigger)
		t.Fatalf("provider calls = %d, want 3", len(calls))
	}
	proposed := 0
	for _, m := range calls[1].Messages {
		if m.Role == ToolLoopRoleTool && strings.Contains(m.Content, "proposed") &&
			strings.Contains(m.Content, prop.ID) {
			proposed++
		}
	}
	if proposed != 2 {
		t.Fatalf("proposed tool results fed back = %d, want 2", proposed)
	}

	// The tool call records stand as ok (the capture succeeded).
	rows, _ := rt.ListToolCalls(ctx, w.alice, run.ID)
	if len(rows) != 2 || rows[0].Status != "ok" || rows[1].Status != "ok" {
		t.Fatalf("tool call rows = %+v, want two ok rows", rows)
	}

	// The decision executes both changes in order, with the idempotency
	// keys injected into the args (the coach's applyToolPlan rule).
	res, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID:     prop.ID,
		Accepted:       []string{prop.Changes[0].ID, prop.Changes[1].ID},
		IdempotencyKey: "decide-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Proposal.Status != ProposalStatusResolved || res.Proposal.DecidedAt == nil {
		t.Fatalf("proposal after decision = %+v, want resolved with decided_at", res.Proposal)
	}
	for _, c := range prop.Changes {
		if o := res.Proposal.Outcomes[c.ID]; o.Outcome != ProposalOutcomeApplied {
			t.Errorf("change %s outcome = %+v, want applied", c.Tool, o)
		}
	}
	execCalls := stub.callList()
	if len(execCalls) != 2 ||
		execCalls[0].Tool != "create_plan" || execCalls[1].Tool != "set_preference" {
		t.Fatalf("resolve executed %+v, want create_plan then set_preference", execCalls)
	}
	for _, c := range execCalls {
		if c.UserID != w.alice.UserID {
			t.Errorf("resolve executed under %q, want the principal", c.UserID)
		}
		if !strings.Contains(string(c.Args), "idempotency_key") {
			t.Errorf("resolve args %s missing the injected idempotency_key", c.Args)
		}
	}

	// Payload-free audit: the decision's row carries no payloads.
	if auditCount(t, w, "ai.proposal.resolve") != 1 {
		t.Fatalf("ai.proposal.resolve audit rows = %d, want 1", auditCount(t, w, "ai.proposal.resolve"))
	}
	var details string
	if err := w.db.QueryRowContext(ctx,
		`SELECT details FROM audit_events WHERE event_type='ai.proposal.resolve'`).Scan(&details); err != nil {
		t.Fatal(err)
	}
	if details != "{}" {
		t.Errorf("resolve audit details = %q, want '{}'", details)
	}
}

// ---------- resolve idempotency ----------

// TestHarnessProposalResolveIdempotency: the same Idempotency-Key with
// the same decision replays the original outcome once (the write never
// re-executes); the same key with a different payload is a conflict.
func TestHarnessProposalResolveIdempotency(t *testing.T) {
	w := newHarnessWorld(t)
	stub := &proposalWriteStub{}
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "call_p1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "set_preference",
				Arguments: `{"kind":"equipment","subject":"bench","value":"none available"}`},
		}}, finish: "tool_calls"},
		{content: "Proposed.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()
	conv, _ := rt.CreateConversation(ctx, w.alice, "Idem")
	if _, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "note my bench", IdempotencyKey: "k-1",
	}); err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	props, _ := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if len(props) != 1 {
		t.Fatalf("proposals = %d, want 1", len(props))
	}
	prop := props[0]
	in := ResolveProposalInput{
		ProposalID:     prop.ID,
		Accepted:       []string{prop.Changes[0].ID},
		IdempotencyKey: "decide-1",
	}

	res1, err := rt.ResolveProposal(ctx, w.alice, in)
	if err != nil {
		t.Fatal(err)
	}
	if res1.Proposal.Status != ProposalStatusResolved {
		t.Fatalf("first decision = %+v, want resolved", res1.Proposal)
	}

	// Replay: same key + same payload → the original outcome, once.
	res2, err := rt.ResolveProposal(ctx, w.alice, in)
	if err != nil {
		t.Fatal(err)
	}
	if res2.Proposal.ID != res1.Proposal.ID ||
		res2.Proposal.Outcomes[prop.Changes[0].ID].Outcome != ProposalOutcomeApplied {
		t.Fatalf("replay = %+v, want the original applied outcome", res2.Proposal)
	}
	if len(stub.callList()) != 1 {
		t.Fatalf("registry calls after replay = %d, want 1 (the write never re-executes)", len(stub.callList()))
	}
	if auditCount(t, w, "ai.proposal.resolve") != 1 {
		t.Errorf("audit rows after replay = %d, want 1", auditCount(t, w, "ai.proposal.resolve"))
	}

	// Same key + a different payload is a conflict.
	_, err = rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID:     prop.ID,
		Rejected:       []string{prop.Changes[0].ID},
		IdempotencyKey: "decide-1",
	})
	if !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("different payload err = %v, want ErrIdempotencyReuse", err)
	}

	// A missing key is refused before anything else.
	if _, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID: prop.ID, Accepted: []string{prop.Changes[0].ID},
	}); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("missing key err = %v, want ErrIdempotencyKeyReq", err)
	}
}

// ---------- stale-revision conflict through the REAL registry ----------

// TestHarnessProposalStaleConflict: the decision executes against the
// real training registry. The plan moved to revision 2 while the run
// proposed a revision-1 edit: the change's outcome is a conflict
// carrying the write's own honest text ("stale plan revision"), the plan
// is NOT silently overwritten, and the proposal stays decidable.
func TestHarnessProposalStaleConflict(t *testing.T) {
	w := newHarnessWorld(t)
	svc, err := training.NewService(w.db, &training.TokenStore{Dir: t.TempDir()},
		training.Binaries{Provision: "/bin/true", Sync: "/bin/true", Publish: "/bin/true"})
	if err != nil {
		t.Fatal(err)
	}
	registry := &training.ToolRegistry{Service: svc}
	ctx := context.Background()

	// The plan exists at revision 1; the world moves it to revision 2.
	created, err := svc.CreatePlan(ctx, w.alice, training.Plan{
		Name: "Base", Exercises: []training.PlanExercise{{
			ID: "1", Title: "Squat", Sets: []training.PlanSet{{Reps: 5, Weight: 60}},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	moved, err := svc.UpdatePlan(ctx, w.alice, created.ID, training.Plan{
		Name: "Moved", Exercises: []training.PlanExercise{{
			ID: "1", Title: "Squat", Sets: []training.PlanSet{{Reps: 5, Weight: 80}},
		}},
	}, created.Revision)
	if err != nil || moved.Revision != 2 {
		t.Fatalf("move to rev 2 = %+v (%v)", moved, err)
	}

	// The model proposes a revision-1 edit (stale by the time it lands).
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "call_u1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "update_plan", Arguments: `{
				"plan_id": "` + created.ID + `",
				"revision": 1,
				"name": "Proposed",
				"exercises": [{"id":"1","title":"Squat","sets":[{"reps":5,"weight":100}]}]
			}`},
		}}, finish: "tool_calls"},
		{content: "Proposed the edit.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, registry, nil, nil)
	conv, _ := rt.CreateConversation(ctx, w.alice, "Conflict")
	if _, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "adjust my plan", IdempotencyKey: "k-1",
	}); err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	props, _ := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if len(props) != 1 || len(props[0].Changes) != 1 {
		t.Fatalf("proposals = %+v, want one proposal with one change", props)
	}
	prop := props[0]

	res, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID:     prop.ID,
		Accepted:       []string{prop.Changes[0].ID},
		IdempotencyKey: "decide-1",
	})
	if err != nil {
		t.Fatal(err)
	}

	// The conflict rides the write's own honest text — never a generic
	// label, never a silent overwrite.
	o := res.Proposal.Outcomes[prop.Changes[0].ID]
	if o.Outcome != ProposalOutcomeConflict {
		t.Fatalf("outcome = %+v, want conflict", o)
	}
	if !strings.Contains(o.Message, "stale plan revision") {
		t.Errorf("outcome message = %q, want the write's stale-revision text", o.Message)
	}
	if res.Stop == nil || res.Stop.Tool != "update_plan" ||
		!strings.Contains(res.Stop.Message, "stale plan revision") {
		t.Errorf("stop = %+v, want the update_plan conflict's own text", res.Stop)
	}
	// The proposal stays decidable: a conflict never resolves it.
	if res.Proposal.Status != ProposalStatusPending {
		t.Errorf("proposal status = %q, want pending (decidable after a conflict)", res.Proposal.Status)
	}
	// The plan stands at revision 2 with the world's content: the stale
	// edit changed nothing.
	after, err := svc.GetPlan(ctx, w.alice, created.ID)
	if err != nil || after.Revision != 2 || after.Name != "Moved" {
		t.Fatalf("plan after conflict = %+v (%v), want rev 2 'Moved'", after, err)
	}
}

// ---------- publish_plan: the sixth proposal-gated write ----------

// TestHarnessProposalPublishPlan: publish_plan (ADR 0021 D3's
// addendum — the harness-era proposal gate amends "Publishing is not
// exposed as an AI tool") is captured like every M1c write: the call
// inside a run becomes a proposal change carrying the card's own verb
// line and the canonicalised args (plan_id/revision — what the card's
// args summary reads to show WHICH plan at WHICH revision — plus the
// schedule date), nothing executes in-run, and the person's decision
// executes the publish through the registry with the idempotency key
// injected under the run's principal.
func TestHarnessProposalPublishPlan(t *testing.T) {
	w := newHarnessWorld(t)
	stub := &proposalWriteStub{}
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "call_pub", Type: "function",
			Function: ToolLoopFunctionCall{Name: "publish_plan", Arguments: `{"plan_id":"p-1","revision":2,"date":"2027-01-05"}`},
		}}, finish: "tool_calls"},
		{content: "Proposed the publish — confirm the card.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, stub, nil, nil)
	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "Publish")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "publish my plan", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	// The run completed normally — a captured publish never fails the run.
	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}
	if calls := stub.callList(); len(calls) != 0 {
		t.Fatalf("in-run registry calls = %+v, want none (publish is a proposal)", calls)
	}

	props, err := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if err != nil || len(props) != 1 || len(props[0].Changes) != 1 {
		t.Fatalf("proposals = %+v (%v), want one proposal with one change", props, err)
	}
	prop := props[0]
	ch := prop.Changes[0]
	if ch.Tool != "publish_plan" || prop.Status != ProposalStatusPending {
		t.Fatalf("change = %+v, want a pending publish_plan change", ch)
	}
	// The card's mechanism: the verb line is the harness write verb and
	// the canonicalised args carry the plan/revision/date triple — the
	// preview payload itself rode the transcript (the model's earlier
	// preview_plan_publish result), never the card.
	if ch.Description != "Publish a plan" {
		t.Errorf("card line = %q, want the publish verb", ch.Description)
	}
	var m map[string]any
	if err := json.Unmarshal(ch.Args, &m); err != nil {
		t.Fatal(err)
	}
	if m["plan_id"] != "p-1" || m["revision"] != float64(2) || m["date"] != "2027-01-05" {
		t.Errorf("change args = %s, want the plan/revision/date triple", ch.Args)
	}
	if ch.IdempotencyKey == "" {
		t.Error("change missing its idempotency key")
	}

	// The decision executes the publish through the registry under the
	// run's principal, with the idempotency key injected.
	res, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID:     prop.ID,
		Accepted:       []string{ch.ID},
		IdempotencyKey: "decide-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if o := res.Proposal.Outcomes[ch.ID]; o.Outcome != ProposalOutcomeApplied {
		t.Fatalf("outcome = %+v, want applied", o)
	}
	execCalls := stub.callList()
	if len(execCalls) != 1 || execCalls[0].Tool != "publish_plan" {
		t.Fatalf("resolve executed %+v, want publish_plan", execCalls)
	}
	if execCalls[0].UserID != w.alice.UserID {
		t.Errorf("resolve executed under %q, want the principal", execCalls[0].UserID)
	}
	if !strings.Contains(string(execCalls[0].Args), "idempotency_key") {
		t.Errorf("resolve args %s missing the injected idempotency_key", execCalls[0].Args)
	}
	for _, key := range []string{`"plan_id":"p-1"`, `"revision":2`, `"date":"2027-01-05"`} {
		if !strings.Contains(string(execCalls[0].Args), key) {
			t.Errorf("resolve args %s missing %s", execCalls[0].Args, key)
		}
	}
}

// ---------- retraction marks the proposal stale ----------

// TestHarnessProposalRetractionStale: a run that captured a write and
// was then retracted (its context changed under it) leaves the proposal
// STALE — never silently discarded, never decidable. Retry starts a new
// run (DESIGN §5.1).
func TestHarnessProposalRetractionStale(t *testing.T) {
	w := newHarnessWorld(t)
	stub := &proposalWriteStub{}
	ctx := context.Background()

	// A prior transcript the new run's context consumes (the
	// TestHarnessSnapshotRetraction shape).
	conv, _ := w.store.CreateConversation(ctx, w.alice, "Retract", w.now)
	oldUser, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "user", "old question", nil, nil, w.now)
	oldAssistant, _ := w.store.CreateMessage(ctx, w.alice, conv.ID, "assistant", "old answer", nil, nil, w.now)

	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{
			ID: "call_p1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)},
		}}, finish: "tool_calls"},
		{content: "final answer", finish: "stop"},
	}}
	// During the second model call the prior assistant message is
	// redacted: the run's context changed under it → retraction.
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

	// The proposal was captured in round 1 — and retraction marked it
	// stale (the fail-closed path), never discarded.
	props, err := rt.ListProposals(ctx, w.alice, conv.ID, 10)
	if err != nil || len(props) != 1 {
		t.Fatalf("proposals = %+v (%v), want the stale one (never discarded)", props, err)
	}
	if props[0].Status != ProposalStatusStale {
		t.Fatalf("proposal status = %q, want stale", props[0].Status)
	}
	// A stale proposal is not decidable.
	if _, err := rt.ResolveProposal(ctx, w.alice, ResolveProposalInput{
		ProposalID:     props[0].ID,
		Accepted:       []string{props[0].Changes[0].ID},
		IdempotencyKey: "decide-1",
	}); !errors.Is(err, ErrProposalStale) {
		t.Fatalf("stale resolve err = %v, want ErrProposalStale", err)
	}
	// The capture never executed in-run.
	if calls := stub.callList(); len(calls) != 0 {
		t.Fatalf("registry calls = %+v, want none", calls)
	}
	_ = oldUser
}

// ---------- HTTP boundary: two-principal isolation + the decision ----------

// TestHarnessProposalHTTP: the proposals surface at the HTTP boundary —
// session-only reads, the two-principal hidden≡missing rule, the
// required Idempotency-Key, decision validation, and the
// stale/resolved/idempotency-reuse conflicts.
func TestHarnessProposalHTTP(t *testing.T) {
	w := newHarnessHTTPWorldWithTools(t, &fakeToolLoop{}, &proposalWriteStub{}, nil, nil)
	ctx := context.Background()
	tp := training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}
	btp := training.Principal{UserID: w.bob.UserID, HouseholdID: w.bob.HouseholdID}

	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	// Seed: alice's conversation + run + a two-change proposal.
	conv, err := w.store.CreateConversation(ctx, tp, "Proposals", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	aliceRun, _, err := w.store.StartRun(ctx, tp, StartRunInput{
		ConversationID: conv.ID, Content: "plan it", IdempotencyKey: "k-a",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	prop, err := w.store.CreateProposal(ctx, tp, aliceRun, ProposedTool{
		ID: "ch-1", Tool: "create_plan", Args: proposalArgs,
		IdempotencyKey: "fp-1", Description: "Create a plan",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := w.store.AppendProposalChange(ctx, tp, prop.ID, ProposedTool{
		ID: "ch-2", Tool: "set_preference",
		Args:           json.RawMessage(`{"kind":"equipment","subject":"bench","value":"none"}`),
		IdempotencyKey: "fp-2", Description: "Set a preference",
	}, time.Now()); err != nil {
		t.Fatal(err)
	}
	// Bob's own empty conversation.
	bobConv, err := w.store.CreateConversation(ctx, btp, "Bob's", time.Now())
	if err != nil {
		t.Fatal(err)
	}

	listPath := "/api/v1/ai/conversations/" + conv.ID + "/proposals"

	// Alice reads her proposals (newest-first; here one).
	rec := httpDo(t, w.handler, "GET", listPath, "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("alice list: %d %s", rec.Code, rec.Body)
	}
	body := decodeMap(t, rec)
	props, _ := body["proposals"].([]any)
	if len(props) != 1 {
		t.Fatalf("alice proposals = %d, want 1", len(props))
	}
	first, _ := props[0].(map[string]any)
	if first["id"] != prop.ID || first["status"] != ProposalStatusPending {
		t.Fatalf("listed proposal = %+v", first)
	}

	// Bob sees none of it — hidden ≡ missing on every path.
	if rec := httpDo(t, w.handler, "GET", listPath, "", bobCookie, bobCSRF); rec.Code != http.StatusNotFound {
		t.Fatalf("bob list on alice's conversation: %d %s, want 404", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+bobConv.ID+"/proposals", "", bobCookie, bobCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("bob own list: %d %s", rec.Code, rec.Body)
	}
	if own, _ := decodeMap(t, rec)["proposals"].([]any); len(own) != 0 {
		t.Fatalf("bob proposals = %d, want 0", len(own))
	}

	resolvePath := "/api/v1/ai/proposals/" + prop.ID + "/resolve"

	// The decision requires an Idempotency-Key.
	if rec := httpDoIdem(t, w.handler, "POST", resolvePath, `{"rejected":["ch-2"]}`, aliceCookie, aliceCSRF, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("resolve without key: %d %s, want 400", rec.Code, rec.Body)
	}
	// An unknown change is a validation failure.
	if rec := httpDoIdem(t, w.handler, "POST", resolvePath, `{"rejected":["ch-9"]}`, aliceCookie, aliceCSRF, "dk-1"); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("resolve unknown change: %d %s, want 422", rec.Code, rec.Body)
	}
	// Bob cannot decide alice's proposal (hidden ≡ missing).
	if rec := httpDoIdem(t, w.handler, "POST", resolvePath, `{"rejected":["ch-1","ch-2"]}`, bobCookie, bobCSRF, "dk-2"); rec.Code != http.StatusNotFound {
		t.Fatalf("bob resolve: %d %s, want 404", rec.Code, rec.Body)
	}

	// Alice rejects both changes: terminal rejected outcomes, resolved.
	decBody := `{"rejected":["ch-1","ch-2"]}`
	rec = httpDoIdem(t, w.handler, "POST", resolvePath, decBody, aliceCookie, aliceCSRF, "dk-3")
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve: %d %s", rec.Code, rec.Body)
	}
	out := decodeMap(t, rec)
	resolvedProp, _ := out["proposal"].(map[string]any)
	if resolvedProp["status"] != ProposalStatusResolved {
		t.Fatalf("proposal after decision = %+v, want resolved", resolvedProp)
	}
	outcomes, _ := resolvedProp["outcomes"].(map[string]any)
	for _, id := range []string{"ch-1", "ch-2"} {
		o, _ := outcomes[id].(map[string]any)
		if o["outcome"] != ProposalOutcomeRejected {
			t.Errorf("change %s outcome = %+v, want rejected", id, o)
		}
	}

	// Replay: the same key + the same payload returns the original
	// outcome once (the proposal is already resolved — the replay probe
	// answers before the status gates).
	rec = httpDoIdem(t, w.handler, "POST", resolvePath, decBody, aliceCookie, aliceCSRF, "dk-3")
	if rec.Code != http.StatusOK {
		t.Fatalf("replay resolve: %d %s", rec.Code, rec.Body)
	}
	replayProp, _ := decodeMap(t, rec)["proposal"].(map[string]any)
	if replayProp["id"] != prop.ID || replayProp["status"] != ProposalStatusResolved {
		t.Fatalf("replay proposal = %+v, want the original resolved one", replayProp)
	}

	// The same key with a different payload is a conflict.
	rec = httpDoIdem(t, w.handler, "POST", resolvePath, `{"accepted":["ch-1"]}`, aliceCookie, aliceCSRF, "dk-3")
	if rec.Code != http.StatusConflict {
		t.Fatalf("key reuse: %d %s, want 409", rec.Code, rec.Body)
	}
	if decodeMap(t, rec)["code"] != "idempotency_key_reuse" {
		t.Errorf("key reuse error = %v, want idempotency_key_reuse", decodeMap(t, rec)["code"])
	}

	// A resolved proposal is no longer decidable with a fresh key.
	rec = httpDoIdem(t, w.handler, "POST", resolvePath, `{"accepted":["ch-1"]}`, aliceCookie, aliceCSRF, "dk-4")
	if rec.Code != http.StatusConflict || decodeMap(t, rec)["code"] != "proposal_resolved" {
		t.Fatalf("resolved resolve: %d %s, want 409 proposal_resolved", rec.Code, rec.Body)
	}

	// A stale proposal is not decidable either (retraction is terminal
	// for the run that retracted it).
	if _, err := w.store.MarkProposalStaleByRun(ctx, tp, aliceRun.ID, time.Now()); err != nil {
		t.Fatal(err)
	}
	// (The resolved row stands: MarkProposalStaleByRun touches pending
	// only — assert it on a second, pending proposal.)
	staleRun, _, err := w.store.StartRun(ctx, tp, StartRunInput{
		ConversationID: conv.ID, Content: "plan it again", IdempotencyKey: "k-b",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	staleProp, err := w.store.CreateProposal(ctx, tp, staleRun, ProposedTool{
		ID: "ch-3", Tool: "create_plan", Args: proposalArgs,
		IdempotencyKey: "fp-3", Description: "Create a plan",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if n, err := w.store.MarkProposalStaleByRun(ctx, tp, staleRun.ID, time.Now()); err != nil || n != 1 {
		t.Fatalf("mark stale = %d (%v), want 1", n, err)
	}
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/proposals/"+staleProp.ID+"/resolve",
		`{"accepted":["ch-3"]}`, aliceCookie, aliceCSRF, "dk-5")
	if rec.Code != http.StatusConflict || decodeMap(t, rec)["code"] != "proposal_stale" {
		t.Fatalf("stale resolve: %d %s, want 409 proposal_stale", rec.Code, rec.Body)
	}
}

// ---------- store lifecycle ----------

// TestHarnessProposalStoreLifecycle: the store plane — creation, append
// ordering, newest-first listing with the conversation check first,
// stale-marks touching pending rows only, resolved→pending on append,
// and owner scoping at every read.
func TestHarnessProposalStoreLifecycle(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	conv, _ := w.store.CreateConversation(ctx, w.alice, "Lifecycle", w.now)
	run, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "k-1",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}

	ch1 := ProposedTool{ID: "ch-1", Tool: "create_plan", Args: proposalArgs, IdempotencyKey: "fp-1"}
	prop, err := w.store.CreateProposal(ctx, w.alice, run, ch1, w.now)
	if err != nil {
		t.Fatal(err)
	}
	if prop.Status != ProposalStatusPending || len(prop.Changes) != 1 ||
		prop.Changes[0].ID != "ch-1" || len(prop.Outcomes) != 0 || prop.CreatedAt.IsZero() {
		t.Fatalf("created proposal = %+v", prop)
	}

	// Append: a second change joins the SAME proposal.
	ch2 := ProposedTool{ID: "ch-2", Tool: "set_preference",
		Args: json.RawMessage(`{"kind":"equipment","subject":"bench","value":"none"}`), IdempotencyKey: "fp-2"}
	if err := w.store.AppendProposalChange(ctx, w.alice, prop.ID, ch2, w.now); err != nil {
		t.Fatal(err)
	}
	prop, _ = w.store.GetProposal(ctx, w.alice, prop.ID)
	if len(prop.Changes) != 2 || prop.Changes[1].ID != "ch-2" {
		t.Fatalf("appended proposal = %+v, want two changes in order", prop)
	}

	// A second conversation's proposal, created LATER: the per-
	// conversation listing stays isolated.
	w.SetNow(w.now.Add(time.Hour))
	conv2, _ := w.store.CreateConversation(ctx, w.alice, "Second", w.now)
	run2, _, _ := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv2.ID, Content: "q2", IdempotencyKey: "k-2",
	}, w.now)
	if _, err := w.store.CreateProposal(ctx, w.alice, run2, ch1, w.now); err != nil {
		t.Fatal(err)
	}
	// A second proposal in the FIRST conversation, created later: the
	// listing is newest-first within the conversation (created_at DESC).
	run3, _, _ := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q3", IdempotencyKey: "k-3",
	}, w.now)
	prop2, err := w.store.CreateProposal(ctx, w.alice, run3, ch1, w.now)
	if err != nil {
		t.Fatal(err)
	}
	listed, err := w.store.ListProposals(ctx, w.alice, conv.ID, 10)
	if err != nil || len(listed) != 2 || listed[0].ID != prop2.ID || listed[1].ID != prop.ID {
		t.Fatalf("list = %+v (%v), want newest-first", listed, err)
	}
	// Cross-conversation isolation of the listing itself.
	listed2, _ := w.store.ListProposals(ctx, w.alice, conv2.ID, 10)
	if len(listed2) != 1 || listed2[0].ID == prop.ID {
		t.Fatalf("second list = %+v", listed2)
	}
	// The conversation check runs first: a foreign conversation is
	// hidden ≡ missing even though proposals exist under it.
	if _, err := w.store.ListProposals(ctx, w.bob, conv.ID, 10); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("bob list err = %v, want ErrConversationNotFound", err)
	}
	// Unknown conversation: the same hidden≡missing rule.
	if _, err := w.store.ListProposals(ctx, w.alice, "nope", 10); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("unknown conversation err = %v, want ErrConversationNotFound", err)
	}
	// Limit clamping: a zero/negative limit falls back to the default,
	// never to an unbounded read.
	if _, err := w.store.ListProposals(ctx, w.alice, conv.ID, 0); err != nil {
		t.Fatalf("clamped list: %v", err)
	}

	// Stale marks touch pending rows only: resolve conv2's proposal
	// first (all changes rejected), then mark both runs' proposals —
	// the resolved row stands, the pending one goes stale.
	if _, err := w.store.ResolveProposalCommit(ctx, w.alice, listed2[0].ID,
		map[string]AiProposalOutcome{"ch-1": {Outcome: ProposalOutcomeRejected}},
		ProposalStatusResolved, ptrTime(w.now), "dk-x",
		fingerprintProposalResolve(listed2[0].ID, nil, []string{"ch-1"}), w.now); err != nil {
		t.Fatal(err)
	}
	if n, err := w.store.MarkProposalStaleByRun(ctx, w.alice, run.ID, w.now); err != nil || n != 1 {
		t.Fatalf("mark stale run = %d (%v), want 1", n, err)
	}
	if n, err := w.store.MarkProposalStaleByRun(ctx, w.alice, run2.ID, w.now); err != nil || n != 0 {
		t.Fatalf("mark stale resolved run = %d (%v), want 0 (resolved stands)", n, err)
	}
	stale, _ := w.store.GetProposal(ctx, w.alice, prop.ID)
	if stale.Status != ProposalStatusStale {
		t.Errorf("proposal status = %q, want stale", stale.Status)
	}
	resolved, _ := w.store.GetProposal(ctx, w.alice, listed2[0].ID)
	if resolved.Status != ProposalStatusResolved || resolved.DecidedAt == nil {
		t.Errorf("resolved proposal = %+v, want resolved with decided_at", resolved)
	}

	// A resolved proposal that gains a change becomes pending again —
	// the card is decidable once more (a new undecided change arrived).
	if err := w.store.AppendProposalChange(ctx, w.alice, listed2[0].ID, ch2, w.now); err != nil {
		t.Fatal(err)
	}
	reopened, _ := w.store.GetProposal(ctx, w.alice, listed2[0].ID)
	if reopened.Status != ProposalStatusPending || len(reopened.Changes) != 2 {
		t.Fatalf("reopened proposal = %+v, want pending with two changes", reopened)
	}
	// A stale proposal stays stale on append (retraction is terminal
	// for the run that retracted it).
	if err := w.store.AppendProposalChange(ctx, w.alice, prop.ID, ch2, w.now); err != nil {
		t.Fatal(err)
	}
	stillStale, _ := w.store.GetProposal(ctx, w.alice, prop.ID)
	if stillStale.Status != ProposalStatusStale {
		t.Errorf("stale proposal after append = %q, want stale", stillStale.Status)
	}

	// Owner scoping at the read level: Bob sees neither proposal.
	if _, err := w.store.GetProposal(ctx, w.bob, prop.ID); !errors.Is(err, ErrProposalNotFound) {
		t.Errorf("bob get err = %v, want ErrProposalNotFound", err)
	}
}

func ptrTime(t time.Time) *time.Time { return &t }
