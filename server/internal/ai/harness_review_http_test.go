// harness_review_http_test.go — the M7 review plane's HTTP-boundary
// tests (ADR 0027 D6; the slice-2 triggers + surfacing):
//
//   - the EXPLICIT answer-review trigger: POST /ai/runs/{id}/review
//     (202 queued / 200 replay, the target IS the key), the run DTO
//     carries the record, the audit is payload-free;
//   - the AUTOMATIC proposal trigger's surfacing: the review record
//     rides GET proposals and the resolve response;
//   - the door's negatives: a non-completed run is not reviewable
//     (409), a hidden run is missing (404), and the partner's view of
//     alice's review is missing (404 — hidden ≡ missing).
package ai

import (
	"context"
	"net/http"
	"testing"
	"time"

	"recuerdos/internal/training"
)

func alicePrincipalOf(w *harnessHTTPWorld) training.Principal {
	return training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}
}

func TestHarnessHTTPReviewRoute(t *testing.T) {
	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: "Your plan is ready.", finish: "stop"},
		{content: `{"verdict": "supports", "flags": [], "note": "the answer holds"}`, finish: "stop"},
	}}
	w := newHarnessHTTPWorld(t, fake, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, aiBobLogin, aiBobPW)
	ctx := context.Background()
	alice := alicePrincipalOf(w)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs",
		`{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-r1")
	runID, _ := decodeMap(t, rec)["id"].(string)
	w.rt.Wait()

	// The explicit trigger on a completed run: the record is absent, so
	// the request delegates (202 queued — the honest async shape).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/review", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("review request: %d %s", rec.Code, rec.Body)
	}
	if queued, _ := decodeMap(t, rec)["queued"].(bool); !queued {
		t.Fatal("absent record must queue (queued=true)")
	}

	// The review lands in the background: poll the record.
	var rev AiReview
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		var err error
		rev, err = w.store.GetReview(ctx, alice, ReviewTargetRun, runID)
		if err == nil {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	if rev.State != ReviewStateOK || rev.Verdict != ReviewVerdictSupports {
		t.Fatalf("review = %+v, want an ok supports record", rev)
	}

	// The run DTO carries the record (the surfacing seam).
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/runs/"+runID, "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("get run: %d %s", rec.Code, rec.Body)
	}
	runBody := decodeMap(t, rec)
	revWire, _ := runBody["review"].(map[string]any)
	if revWire == nil {
		t.Fatal("run DTO carries no review")
	}
	if v, _ := revWire["verdict"].(string); v != ReviewVerdictSupports {
		t.Errorf("wire verdict = %v, want supports", v)
	}

	// Replay: the ok record answers 200 with the SAME record (the
	// target IS the key — no idempotency row).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/review", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("replay review: %d %s", rec.Code, rec.Body)
	}
	replay := decodeMap(t, rec)
	if queued, _ := replay["queued"].(bool); queued {
		t.Error("a replayed ok record must not re-queue")
	}
	if rid, _ := replay["review"].(map[string]any)["id"].(string); rid != rev.ID {
		t.Errorf("replay record id = %q, want %q", rid, rev.ID)
	}

	// The partner's view: alice's run is hidden, so the review request
	// is missing (404 — hidden ≡ missing, the two-principal belt).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/review", ``, bobCookie, bobCSRF)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("bob review alice's run: %d %s", rec.Code, rec.Body)
	}

	// The audit: two requests (the enqueue + the replay), one settle —
	// both payload-free.
	for op, want := range map[string]int{
		harnessReviewRequestOperation:  2,
		harnessReviewCompleteOperation: 1,
	} {
		var n int
		if err := w.store.DB.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM audit_events WHERE event_type=?`, op).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != want {
			t.Errorf("audit %s count = %d, want %d", op, n, want)
		}
		var details string
		if err := w.store.DB.QueryRowContext(ctx,
			`SELECT details FROM audit_events WHERE event_type=? LIMIT 1`, op).Scan(&details); err != nil {
			t.Fatal(err)
		}
		if details != "{}" {
			t.Errorf("audit %s details = %q, want '{}'", op, details)
		}
	}
}

func TestHarnessHTTPReviewDoorNegatives(t *testing.T) {
	gate := make(chan struct{})
	w := newHarnessHTTPWorld(t, blockingToolLoop{ch: gate}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	t.Cleanup(func() { close(gate); w.rt.Wait() })

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs",
		`{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-r2")
	runID, _ := decodeMap(t, rec)["id"].(string)

	// Wait until the run is running (the blocking provider holds it).
	alice := alicePrincipalOf(w)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, err := w.store.GetRun(context.Background(), alice, runID)
		if err == nil && run.Status == RunStatusRunning {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}

	// A run with no committed answer yet is not reviewable (409).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/review", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusConflict {
		t.Fatalf("running run review: %d %s", rec.Code, rec.Body)
	}
	if code, _ := decodeMap(t, rec)["code"].(string); code != "run_not_reviewable" {
		t.Errorf("error code = %v, want run_not_reviewable", code)
	}

	// An unknown run is missing (404 — hidden ≡ missing).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/missing/review", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("missing run review: %d %s", rec.Code, rec.Body)
	}
}

func TestHarnessHTTPProposalReviewSurfacing(t *testing.T) {
	fake := &fakeToolLoop{rounds: []fakeRound{
		{toolCalls: []ToolLoopToolCall{{ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}}},
			finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		{content: `{"verdict": "concerns", "flags": [{"kind": "scope", "note": "exceeds the question"}], "note": "one concern"}`, finish: "stop"},
	}}
	w := newHarnessHTTPWorldWithTools(t, fake, &proposalWriteStub{}, nil, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs",
		`{"content":"make me a plan"}`, aliceCookie, aliceCSRF, "run-key-r3")
	w.rt.Wait() // the run AND its automatic review settle together

	// The AUTOMATIC trigger's record rides the proposals list (the
	// chat's surfacing seam): verdict + the flag, on the pending
	// proposal — the card still asks.
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+convID+"/proposals", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list proposals: %d %s", rec.Code, rec.Body)
	}
	propsBody := decodeMap(t, rec)
	props, _ := propsBody["proposals"].([]any)
	if len(props) != 1 {
		t.Fatalf("proposals = %v, want one", props)
	}
	prop := props[0].(map[string]any)
	revWire, ok := prop["review"].(map[string]any)
	if !ok {
		t.Fatal("proposal carries no review")
	}
	if v, _ := revWire["verdict"].(string); v != ReviewVerdictConcerns {
		t.Errorf("wire verdict = %v, want concerns", v)
	}
	flags, _ := revWire["flags"].([]any)
	if len(flags) != 1 {
		t.Fatalf("flags = %v, want one", flags)
	}
	if k, _ := flags[0].(map[string]any)["kind"].(string); k != "scope" {
		t.Errorf("flag kind = %v, want scope", k)
	}
	if st, _ := prop["status"].(string); st != ProposalStatusPending {
		t.Errorf("proposal status = %v, want pending (a review never decides)", st)
	}

	// The resolve response carries the record too (the record stands
	// across the decision).
	changeID, _ := prop["changes"].([]any)[0].(map[string]any)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/proposals/"+prop["id"].(string)+"/resolve",
		`{"accepted":["`+changeID+`"],"rejected":[]}`, aliceCookie, aliceCSRF, "decide-r1")
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve: %d %s", rec.Code, rec.Body)
	}
	resolved := decodeMap(t, rec)
	resProp, _ := resolved["proposal"].(map[string]any)
	revWire2, ok := resProp["review"].(map[string]any)
	if !ok {
		t.Fatal("resolve response carries no review")
	}
	if v, _ := revWire2["verdict"].(string); v != ReviewVerdictConcerns {
		t.Errorf("resolve wire verdict = %v, want concerns", v)
	}
	if st, _ := resProp["status"].(string); st != ProposalStatusResolved {
		t.Errorf("resolved status = %v, want resolved", st)
	}
}
