// toolplan_test.go — ADR 0026 S5b: the coach's half of the tool-plan
// loop — the pending slot, the displaced pending's ride on Prev, the
// resolve's apply/reject/key-injection rules, the stop-on-first-error
// rule AND the saved:false payload stop (the write tools' "nothing was
// saved" signal), the resolve-ID no-op, and one integration over the
// REAL openGym registry: a planned create_routine lands in the document.
package coach

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/ai"
	"recuerdos/internal/identity"
	"recuerdos/internal/opengym"
	"recuerdos/internal/training"
)

// ---------- the test world ----------

// toolPlanWorld is the coach world plus the two S5b seams: a principal
// context (the registry's write handlers read the principal from there,
// the way the identity middleware sets it in production) and the service
// whose ToolWriter the tests replace.
type toolPlanWorld struct {
	doc *opengym.DocEngine
	p   Principal
	s   *Service
	ctx context.Context
}

func newToolPlanWorld(t *testing.T) *toolPlanWorld {
	t.Helper()
	_, doc, ids, p := newCoachWorld(t)
	s := newCoachService(t, doc.DB, doc, nil)
	auth, err := ids.Login(t.Context(), identity.LoginRequest{LoginName: "coach-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/trainingdoc/state", nil)
	req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	var ctx context.Context
	ids.RequirePrincipal(false)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { ctx = r.Context() })).
		ServeHTTP(httptest.NewRecorder(), req)
	if ctx == nil {
		t.Fatal("the principal middleware did not run")
	}
	return &toolPlanWorld{doc: doc, p: p, s: s, ctx: ctx}
}

func (w *toolPlanWorld) tp() training.Principal {
	return training.Principal{UserID: w.p.UserID, HouseholdID: w.p.HouseholdID}
}

// recordingWriter records every applied tool call (the S5b seam) and can
// fail a named tool to prove the stop-on-first-error rule.
type recordingWriter struct {
	mu     sync.Mutex
	calls  []recordedCall
	failOn map[string]bool
}

type recordedCall struct {
	UserID string
	Tool   string
	Args   string
}

func (w *recordingWriter) Tools(opengym.Principal) []opengym.Tool { return nil }

func (w *recordingWriter) Execute(_ context.Context, p opengym.Principal, name string, args json.RawMessage) (any, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.failOn[name] {
		return nil, errors.New("the writer failed on " + name)
	}
	w.calls = append(w.calls, recordedCall{UserID: p.UserID, Tool: name, Args: string(args)})
	return map[string]any{"data": map[string]any{}, "completeness": map[string]any{}}, nil
}

func (w *recordingWriter) recorded() []recordedCall {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]recordedCall(nil), w.calls...)
}

// testToolPlan is the foundation's shape for one two-call plan: the same
// IDs, keys and args the ai package's newToolProposal produces.
func testToolPlan() ai.ToolProposal {
	return ai.ToolProposal{
		ID:        "plan-1",
		Intent:    "log_workout",
		Question:  "log my curls",
		CreatedAt: time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC),
		Changes: []ai.ProposedTool{
			{ID: "call-1", Tool: "log_workout", Args: json.RawMessage(`{"dry_run":false}`), IdempotencyKey: "key-1", Description: "Log a workout"},
			{ID: "call-2", Tool: "log_bodyweight", Args: json.RawMessage(`{"weight":78.4}`), IdempotencyKey: "key-2", Description: "Log a weigh-in"},
		},
	}
}

func savePlan(t *testing.T, w *toolPlanWorld, plan ai.ToolProposal) {
	t.Helper()
	if err := NewToolPlanSink(w.s).SaveToolPlan(w.ctx, w.tp(), plan); err != nil {
		t.Fatalf("save tool plan: %v", err)
	}
}

// ---------- the pending slot ----------

// TestSaveToolPlanPendingSlot: the plan rides the record's pending slot —
// kind "toolplan", the question as summary, the calls as toolCalls, no
// expiry (a write the person was asked about waits for them).
func TestSaveToolPlanPendingSlot(t *testing.T) {
	w := newToolPlanWorld(t)
	savePlan(t, w, testToolPlan())
	rec := readRec(t, w.s, w.p)
	if rec.Pending == nil {
		t.Fatal("no pending proposal")
	}
	pend := rec.Pending
	if pend.Kind != "toolplan" || pend.ID != "plan-1" || pend.Summary != "log my curls" {
		t.Fatalf("pending = %+v", pend)
	}
	if pend.ExpiresAt != 0 {
		t.Errorf("expiresAt = %d, want 0 (no expiry)", pend.ExpiresAt)
	}
	if len(pend.ToolCalls) != 2 || pend.ToolCalls[0].ID != "call-1" || pend.ToolCalls[1].IdempotencyKey != "key-2" {
		t.Fatalf("toolCalls = %+v", pend.ToolCalls)
	}
	if len(pend.Changes) != 0 {
		t.Errorf("a toolplan carries no change set: %+v", pend.Changes)
	}
}

// TestSaveToolPlanDisplacesPendingAndReturnsIt: a plan saved over a
// waiting proposal displaces it — the displaced one rides Prev and comes
// back when the toolplan settles (waitingProposal).
func TestSaveToolPlanDisplacesPendingAndReturnsIt(t *testing.T) {
	w := newToolPlanWorld(t)
	// A review proposal already waiting for a decision.
	rec := readRec(t, w.s, w.p)
	rec.Pending = &Proposal{
		ID: "rev-1", Kind: "review", CreatedAt: fmtMs(w.s.now()), ExpiresAt: 0,
		Summary: "a waiting review",
	}
	if err := w.s.store.write(w.ctx, w.p, rec, w.s.now()); err != nil {
		t.Fatal(err)
	}
	w.s.ToolWriter = &recordingWriter{}
	savePlan(t, w, testToolPlan())

	rec2 := readRec(t, w.s, w.p)
	if rec2.Pending == nil || rec2.Pending.Kind != "toolplan" {
		t.Fatalf("the toolplan must take the pending slot: %+v", rec2.Pending)
	}
	prev := decodeProposal(rec2.Pending.Prev)
	if prev == nil || prev.ID != "rev-1" || prev.Kind != "review" {
		t.Fatalf("the displaced review must ride Prev: %+v", rec2.Pending.Prev)
	}

	// Settling the toolplan gives the displaced review back.
	res, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID: "plan-1", Accepted: []string{"call-1"}, Rejected: []string{"call-2"},
	})
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !res.OK || res.Applied != 1 || res.Rejected != 1 {
		t.Fatalf("resolve result = %+v", res)
	}
	rec3 := readRec(t, w.s, w.p)
	if rec3.Pending == nil || rec3.Pending.ID != "rev-1" || rec3.Pending.Kind != "review" {
		t.Fatalf("the displaced review must come back: %+v", rec3.Pending)
	}
}

// ---------- the resolve's rules ----------

// TestResolveToolPlanAppliesAcceptedCalls: the accepted calls execute
// through the writer in order, each with its idempotency key injected
// into the args; the rejected one does not run; the decision settles the
// slot and joins the history.
func TestResolveToolPlanAppliesAcceptedCalls(t *testing.T) {
	w := newToolPlanWorld(t)
	writer := &recordingWriter{}
	w.s.ToolWriter = writer
	savePlan(t, w, testToolPlan())

	res, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID: "plan-1", Accepted: []string{"call-1"}, Rejected: []string{"call-2"},
	})
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !res.OK || res.Applied != 1 || res.Rejected != 1 {
		t.Fatalf("resolve result = %+v", res)
	}
	calls := writer.recorded()
	if len(calls) != 1 || calls[0].Tool != "log_workout" || calls[0].UserID != w.p.UserID {
		t.Fatalf("calls = %+v", calls)
	}
	var args map[string]any
	if err := json.Unmarshal([]byte(calls[0].Args), &args); err != nil {
		t.Fatal(err)
	}
	if args["idempotency_key"] != "key-1" || args["dry_run"] != false {
		t.Errorf("args = %v, want the key injected and the caller's args kept", args)
	}
	rec := readRec(t, w.s, w.p)
	if rec.Pending != nil {
		t.Fatalf("the decision must settle the slot: %+v", rec.Pending)
	}
	hist := lastHistory(t, w.s, w.p)
	if hist.Kind != "toolplan" || hist.Outcome != "applied" {
		t.Errorf("history = %+v", hist)
	}
}

// TestResolveToolPlanNilWriterHonestError: without the writer wired the
// resolve answers honestly and the pending stands (nothing is lost).
func TestResolveToolPlanNilWriterHonestError(t *testing.T) {
	w := newToolPlanWorld(t) // ToolWriter nil
	savePlan(t, w, testToolPlan())
	_, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{ID: "plan-1", Accepted: []string{"call-1"}})
	if err == nil {
		t.Fatal("a nil writer must answer an honest error")
	}
	rec := readRec(t, w.s, w.p)
	if rec.Pending == nil || rec.Pending.ID != "plan-1" {
		t.Fatalf("the pending must stand: %+v", rec.Pending)
	}
}

// TestResolveToolPlanFirstErrorStopsRun: the first failing call stops the
// run — the earlier call already ran, the pending stands, and the
// decision can be retried (the write path's guards make it safe).
func TestResolveToolPlanFirstErrorStopsRun(t *testing.T) {
	w := newToolPlanWorld(t)
	writer := &recordingWriter{failOn: map[string]bool{"log_bodyweight": true}}
	w.s.ToolWriter = writer
	savePlan(t, w, testToolPlan())

	_, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID: "plan-1", Accepted: []string{"call-1", "call-2"},
	})
	if err == nil {
		t.Fatal("the failing call must surface")
	}
	calls := writer.recorded()
	if len(calls) != 1 || calls[0].Tool != "log_workout" {
		t.Fatalf("the run must stop at the first error: %+v", calls)
	}
	rec := readRec(t, w.s, w.p)
	if rec.Pending == nil || rec.Pending.ID != "plan-1" {
		t.Fatalf("the pending must stand for the retry: %+v", rec.Pending)
	}
}

// TestResolveToolPlanSavedFalseStopsRun: the openGym write tools signal
// "nothing was saved" as a PAYLOAD (saved:false + problems), never as an
// error — a delete planned over a missing expected_revision. The run
// must stop there with the payload's own text (ToolStopError), the
// pending must stand for the retry, and the call must NOT count applied:
// the card would otherwise settle with "applied" while the document
// never moved (xhigh review of 6cb016ed, finding 1).
func TestResolveToolPlanSavedFalseStopsRun(t *testing.T) {
	w := newToolPlanWorld(t)
	w.s.ToolWriter = &opengym.ToolRegistry{Engine: w.doc}
	plan := ai.ToolProposal{
		ID: "plan-del", Intent: "delete_routine", Question: "delete the old routine",
		CreatedAt: time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC),
		Changes: []ai.ProposedTool{{
			ID: "call-del", Tool: "delete_routine",
			Args:           json.RawMessage(`{"routine_id":"0001","confirm":true}`),
			IdempotencyKey: "key-del",
		}},
	}
	savePlan(t, w, plan)
	_, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{ID: "plan-del", Accepted: []string{"call-del"}})
	var stop *ToolStopError
	if !errors.As(err, &stop) {
		t.Fatalf("resolve err = %v, want the typed saved:false stop", err)
	}
	if stop.Tool != "delete_routine" {
		t.Errorf("stop.Tool = %q, want delete_routine", stop.Tool)
	}
	if !strings.Contains(stop.Message, "revision") {
		t.Errorf("the stop must carry the payload's honest text: %q", stop.Message)
	}
	rec := readRec(t, w.s, w.p)
	if rec.Pending == nil || rec.Pending.ID != "plan-del" {
		t.Fatalf("the pending must stand for the retry: %+v", rec.Pending)
	}
}

// TestResolveToolPlanDoubleResolveIsNoOp: the resolve names the proposal
// it is about — a late or resent decision must not settle the next (the
// proposal-level idempotency, AGENTS §7).
func TestResolveToolPlanDoubleResolveIsNoOp(t *testing.T) {
	w := newToolPlanWorld(t)
	writer := &recordingWriter{}
	w.s.ToolWriter = writer
	savePlan(t, w, testToolPlan())

	res, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID: "plan-1", Accepted: []string{"call-1", "call-2"},
	})
	if err != nil || !res.OK || res.Applied != 2 {
		t.Fatalf("first resolve = %+v (%v)", res, err)
	}
	res, err = w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID: "plan-1", Accepted: []string{"call-1", "call-2"},
	})
	if err != nil || !res.OK || res.Applied != 0 || res.Rejected != 0 {
		t.Fatalf("second resolve = %+v (%v), want the no-op", res, err)
	}
	if calls := writer.recorded(); len(calls) != 2 {
		t.Fatalf("the writer ran %d times, want 2 (no re-run)", len(calls))
	}
}

// TestResolveToolPlanIntegrationRealRegistry is the slice's end-to-end
// proof over the REAL openGym registry: a planned create_routine, saved
// as the pending slot, resolved with the call accepted, lands in the
// engine document — with the idempotency key injected into the args the
// registry's own guards read.
func TestResolveToolPlanIntegrationRealRegistry(t *testing.T) {
	w := newToolPlanWorld(t)
	w.s.ToolWriter = &opengym.ToolRegistry{Engine: w.doc}
	plan := ai.ToolProposal{
		ID: "plan-og", Intent: "create_routine", Question: "add a pull day",
		CreatedAt: time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC),
		Changes: []ai.ProposedTool{{
			ID: "call-og", Tool: "create_routine",
			Args:           json.RawMessage(`{"name":"Pull Day","exercises":[{"exercise":"0032","sets":3,"reps":5}]}`),
			IdempotencyKey: "key-og",
		}},
	}
	savePlan(t, w, plan)
	res, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{ID: "plan-og", Accepted: []string{"call-og"}})
	if err != nil || !res.OK || res.Applied != 1 {
		t.Fatalf("resolve = %+v (%v)", res, err)
	}
	S := docState(t, w.doc, w.p)
	routines, _ := S["routines"].([]any)
	found := false
	for _, item := range routines {
		m, _ := item.(map[string]any)
		if m != nil && m["name"] == "Pull Day" {
			found = true
		}
	}
	if !found {
		t.Fatalf("the planned routine never landed in the document: %v", routines)
	}
}
