// toolplan_seam_test.go — the cross-seam pin (xhigh review of
// 6cb016ed, finding 3): the ai foundation and the coach service wired
// the way main.go wires them — ONE opengym.ToolRegistry on both sides,
// the sink on the foundation, the writer on the coach. The halves' own
// tests pass a nil sink or save directly to it; this test is the seam:
// ask → the pending toolplan in the coach record → resolve → the
// document lands.
package coach

import (
	"encoding/json"
	"testing"

	"recuerdos/internal/ai"
	"recuerdos/internal/opengym"
)

// newSeamWorld builds both services exactly like main.go: one registry
// over the engine document, handed to ai.NewService AND to the coach
// service's ToolWriter; the foundation's ToolPlans points at the
// coach's pending slot through the S5b adapter.
func newSeamWorld(t *testing.T) (*toolPlanWorld, *ai.Service) {
	t.Helper()
	w := newToolPlanWorld(t)
	ogTools := &opengym.ToolRegistry{Engine: w.doc}
	aiSvc, err := ai.NewService(ai.DefaultConfig(), nil, nil, ogTools,
		&ai.InsightStore{DB: w.doc.DB}, &ai.PlanStore{DB: w.doc.DB}, nil)
	if err != nil {
		t.Fatalf("ai.NewService: %v", err)
	}
	aiSvc.ToolPlans = NewToolPlanSink(w.s)
	w.s.ToolWriter = ogTools
	return w, aiSvc
}

// TestToolPlanCrossSeamAskResolveLandsDocument: a write intent asked of
// the foundation plans the tool (the router's deterministic path — no
// provider), the plan rides the sink into the coach's pending slot, and
// resolving the decision executes the accepted call over the REAL
// registry into the document. The saved:false stop of
// TestResolveToolPlanSavedFalseStopsRun is pinned one seam over in the
// same wiring.
func TestToolPlanCrossSeamAskResolveLandsDocument(t *testing.T) {
	w, aiSvc := newSeamWorld(t)
	resp, err := aiSvc.Ask(w.ctx, w.tp(), ai.AskInput{
		Question: "add a routine called Pull Day",
		Hint:     "create_routine",
		Params: ai.AskParams{OpenGym: json.RawMessage(
			`{"name":"Pull Day","exercises":[{"exercise":"0032","sets":3,"reps":5}]}`)},
	})
	if err != nil {
		t.Fatalf("ask: %v", err)
	}
	if resp.Proposal == nil || len(resp.Proposal.Changes) != 1 ||
		resp.Proposal.Changes[0].Tool != "create_routine" {
		t.Fatalf("the write intent must carry the proposal: %+v", resp.Proposal)
	}
	// The plan reached the decision door: the coach record's pending
	// slot carries it, keyed to the proposal the answer named.
	rec := readRec(t, w.s, w.p)
	if rec.Pending == nil || rec.Pending.Kind != "toolplan" || rec.Pending.ID != resp.Proposal.ID {
		t.Fatalf("the pending slot must carry the plan: %+v", rec.Pending)
	}
	if len(rec.Pending.ToolCalls) != 1 || rec.Pending.ToolCalls[0].ID != resp.Proposal.Changes[0].ID {
		t.Fatalf("the pending must carry the planned call: %+v", rec.Pending.ToolCalls)
	}

	// Resolve through the coach: the accepted call executes over the
	// real registry and lands in the engine document.
	res, err := w.s.Resolve(w.ctx, w.p, ResolveRequest{
		ID:       resp.Proposal.ID,
		Accepted: []string{resp.Proposal.Changes[0].ID},
	})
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

	// The slot settled: no pending, and the history says applied.
	rec2 := readRec(t, w.s, w.p)
	if rec2.Pending != nil {
		t.Fatalf("the decision must settle the slot: %+v", rec2.Pending)
	}
	if hist := lastHistory(t, w.s, w.p); hist.Kind != "toolplan" || hist.Outcome != "applied" {
		t.Errorf("history = %+v, want a settled toolplan", hist)
	}
}
