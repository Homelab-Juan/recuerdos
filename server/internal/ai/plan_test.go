package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"recuerdos/internal/training"
)

// --- draft stub (Slice 4) ---

// draftStubProvider stands in for training.ToolRegistry with the
// list_workouts/get_workout envelope shapes DraftPlan composes from.
type draftStubProvider struct {
	mu       sync.Mutex
	calls    []stubCall
	sessions []training.Session
	byID     map[string]training.Session
	err      error
}

func (s *draftStubProvider) Tools(training.Principal) []training.Tool { return nil }

func (s *draftStubProvider) Execute(_ context.Context, p training.Principal, name string, args json.RawMessage) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, stubCall{UserID: p.UserID, Name: name})
	if s.err != nil {
		return nil, s.err
	}
	switch name {
	case "list_workouts":
		return withMeta(s.sessions, map[string]any{"contract_version": "training-test/1"}), nil
	case "get_workout":
		var a struct {
			SessionID string `json:"session_id"`
		}
		_ = json.Unmarshal(args, &a)
		sess, ok := s.byID[a.SessionID]
		if !ok {
			return nil, fmt.Errorf("session %q not found", a.SessionID)
		}
		return withMeta(sess, map[string]any{"contract_version": "training-test/1"}), nil
	}
	return nil, fmt.Errorf("unexpected tool %q", name)
}

func mkSet(weight float64, reps int) training.Set {
	w, r := weight, reps
	return training.Set{Weight: &w, Reps: &r}
}

// draftFixture: cardio is the NEWEST session (must be skipped, not
// dropped), push day carries the exercised sets.
func draftFixture() *draftStubProvider {
	push := training.Session{ID: "s-new", StartTS: 200, Title: "Push Day", Exercises: []training.Exercise{
		{ID: "ex-1", Name: "Bench Press", Sets: []training.Set{mkSet(70, 8), mkSet(80, 5), mkSet(60, 10)}},
		{ID: "ex-2", Name: "Incline Press", Sets: []training.Set{mkSet(30, 10)}},
	}}
	old := training.Session{ID: "s-old", StartTS: 100, Title: "Old Day"}
	cardio := training.Session{ID: "s-cardio", StartTS: 300, Title: "Cardio"}
	return &draftStubProvider{
		sessions: []training.Session{cardio, push, old},
		byID:     map[string]training.Session{"s-new": push, "s-old": old, "s-cardio": cardio},
	}
}

func TestDraftPlanComposesFromBestSets(t *testing.T) {
	stub := draftFixture()
	svc := newTestService(t, DefaultConfig(), stub, nil)
	draft, err := svc.DraftPlan(context.Background(), testOwner)
	if err != nil {
		t.Fatal(err)
	}
	if draft.Source != "ai" || draft.ProviderClass != "deterministic" {
		t.Errorf("draft provenance = %+v", draft)
	}
	if draft.SourceSessionID != "s-new" || draft.Name != "Draft of Push Day" {
		t.Fatalf("session selection = %q / %q (cardio must be skipped, not dropped)", draft.SourceSessionID, draft.Name)
	}
	if len(draft.Exercises) != 2 {
		t.Fatalf("exercises = %+v", draft.Exercises)
	}
	// Bench seeded with the BEST set (80 kg × 5), not the first.
	bench := draft.Exercises[0]
	if bench.Title != "Bench Press" || bench.ID != "ex-1" || len(bench.Sets) != 1 ||
		bench.Sets[0].Weight != 80 || bench.Sets[0].Reps != 5 {
		t.Errorf("bench draft = %+v", bench)
	}
	if draft.Exercises[1].Sets[0].Weight != 30 || draft.Exercises[1].Sets[0].Reps != 10 {
		t.Errorf("incline draft = %+v", draft.Exercises[1])
	}
	if len(draft.CatalogueLabels) != 2 {
		t.Errorf("labels = %v", draft.CatalogueLabels)
	}
	if len(draft.RationaleRefs) != 2 || draft.RationaleRefs[0].Tool != "list_workouts" ||
		draft.RationaleRefs[1].Tool != "get_workout" {
		t.Errorf("rationale = %+v", draft.RationaleRefs)
	}
	// The cardio session was walked through get_workout before s-new.
	if len(stub.calls) != 3 || stub.calls[0].Name != "list_workouts" {
		t.Errorf("calls = %v", stub.calls)
	}
}

func TestDraftPlanNoHistory(t *testing.T) {
	stub := &draftStubProvider{sessions: nil, byID: map[string]training.Session{}}
	svc := newTestService(t, DefaultConfig(), stub, nil)
	if _, err := svc.DraftPlan(context.Background(), testOwner); !errors.Is(err, ErrNoTrainingHistory) {
		t.Fatalf("err = %v, want ErrNoTrainingHistory", err)
	}
	// Only cardio/totals-only rows: honest refusal, never invented sets.
	stub2 := draftFixture()
	cardio := stub2.byID["s-cardio"]
	stub2.sessions = []training.Session{cardio}
	stub2.byID = map[string]training.Session{"s-cardio": cardio}
	svc2 := newTestService(t, DefaultConfig(), stub2, nil)
	if _, err := svc2.DraftPlan(context.Background(), testOwner); !errors.Is(err, ErrNoTrainingHistory) {
		t.Fatalf("cardio-only err = %v", err)
	}
}

func TestDraftPlanUnavailable(t *testing.T) {
	svc := newTestService(t, DefaultConfig(), nil, nil)
	if _, err := svc.DraftPlan(context.Background(), testOwner); !errors.Is(err, ErrTrainingUnavailable) {
		t.Fatalf("err = %v, want ErrTrainingUnavailable", err)
	}
}

func TestDraftPlanConfirmRoundTrip(t *testing.T) {
	stub := draftFixture()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	draft, err := w.svc.DraftPlan(context.Background(), tp(w.alice))
	if err != nil {
		t.Fatal(err)
	}
	plan, err := w.svc.ConfirmPlan(context.Background(), tp(w.alice), ConfirmPlanInput{
		Name: draft.Name, Exercises: draft.Exercises,
		RationaleRefs: draft.RationaleRefs, CatalogueLabels: draft.CatalogueLabels,
		ProviderClass: draft.ProviderClass, IdempotencyKey: "draft-confirm-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if plan.Source != "ai" || plan.Status != "accepted" || plan.Revision != 1 {
		t.Fatalf("plan = %+v", plan)
	}
	got, err := w.svc.GetPlan(context.Background(), tp(w.alice), plan.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Exercises) != len(draft.Exercises) ||
		got.Exercises[0].Sets[0].Weight != draft.Exercises[0].Sets[0].Weight {
		t.Fatalf("round trip diverged: %+v vs %+v", got.Exercises, draft.Exercises)
	}
}

// --- HTTP boundary helpers ---

func httpDoIdem(t *testing.T, h http.Handler, method, path, body, cookie, csrf, idem string) *httptest.ResponseRecorder {
	t.Helper()
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rdr)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	if idem != "" {
		req.Header.Set("Idempotency-Key", idem)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func planBody(name string, weight float64) string {
	return `{"name":"` + name + `","exercises":[{"id":"ex-1","title":"Bench Press","sets":[{"reps":5,"weight":` +
		fmt.Sprintf("%g", weight) + `}]}]}`
}

func TestPlanHTTPConfirmBoundary(t *testing.T) {
	w := newAIWorld(t, newStubProvider(), nil, DefaultConfig())
	cookie, csrf := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	body := planBody("Push Plan", 80)

	// Missing Idempotency-Key → honest 400.
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/plans", body, cookie, csrf); rec.Code != http.StatusBadRequest ||
		decodeMap(t, rec)["code"] != "missing_idempotency_key" {
		t.Fatalf("no-key = %d %s", rec.Code, rec.Body)
	}
	// Missing CSRF → 403 (every mutation behind CSRF, even AI routes).
	if rec := httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans", body, cookie, "", "k1"); rec.Code != http.StatusForbidden {
		t.Fatalf("no-csrf = %d", rec.Code)
	}
	// Happy path → 201 with the plan.
	rec := httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans", body, cookie, csrf, "k1")
	if rec.Code != http.StatusCreated {
		t.Fatalf("confirm = %d %s", rec.Code, rec.Body)
	}
	planID, _ := decodeMap(t, rec)["id"].(string)
	if planID == "" {
		t.Fatal("missing plan id")
	}
	// Replay: same key + same payload → the original plan, one row.
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans", body, cookie, csrf, "k1")
	if rec.Code != http.StatusCreated {
		t.Fatalf("replay = %d", rec.Code)
	}
	if id2, _ := decodeMap(t, rec)["id"].(string); id2 != planID {
		t.Fatalf("replay created %q, want %q", id2, planID)
	}
	// Reuse with a different payload → 409 idempotency_key_reuse.
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans", planBody("Other", 60), cookie, csrf, "k1")
	if rec.Code != http.StatusConflict || decodeMap(t, rec)["code"] != "idempotency_key_reuse" {
		t.Fatalf("reuse = %d %s", rec.Code, rec.Body)
	}
	// List → exactly one; get → 200.
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/plans", "", cookie, csrf)
	if rec.Code != http.StatusOK || len(decodeMap(t, rec)["plans"].([]any)) != 1 {
		t.Fatalf("list = %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/plans/"+planID, "", cookie, csrf); rec.Code != http.StatusOK {
		t.Fatalf("get = %d", rec.Code)
	}
	// Two principals: Bob sees neither the plan nor its feedback.
	bobCookie, bobCsrf := loginCookies(t, w.handler, aiBobLogin, aiBobPW)
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/plans/"+planID, "", bobCookie, bobCsrf); rec.Code != http.StatusNotFound {
		t.Fatalf("bob get = %d, want hidden≡missing 404", rec.Code)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/plans", "", bobCookie, bobCsrf)
	if len(decodeMap(t, rec)["plans"].([]any)) != 0 {
		t.Fatalf("bob list = %s", rec.Body)
	}
	if rec := httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans/"+planID+"/feedback", `{"body":"harder"}`, bobCookie, bobCsrf, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob feedback = %d", rec.Code)
	}
}

func TestPlanHTTPEditDeleteVersionsFeedback(t *testing.T) {
	w := newAIWorld(t, newStubProvider(), nil, DefaultConfig())
	cookie, csrf := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans", planBody("P1", 80), cookie, csrf, "k1")
	planID, _ := decodeMap(t, rec)["id"].(string)

	// Edit at the current revision → revision 2.
	editBody := `{"name":"P1 v2","exercises":[{"id":"ex-1","title":"Bench Press","sets":[{"reps":3,"weight":90}]}],"expected_revision":1}`
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans/"+planID+"/edit", editBody, cookie, csrf, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("edit = %d %s", rec.Code, rec.Body)
	}
	if rev, _ := decodeMap(t, rec)["revision"].(float64); rev != 2 {
		t.Fatalf("revision = %v", rev)
	}
	// Stale edit → 409 record_conflict with currentRevision detail.
	staleBody := `{"name":"P1 v3","exercises":[{"id":"ex-1","title":"Bench Press","sets":[{"reps":1,"weight":100}]}],"expected_revision":1}`
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans/"+planID+"/edit", staleBody, cookie, csrf, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale edit = %d", rec.Code)
	}
	m := decodeMap(t, rec)
	if m["code"] != "record_conflict" {
		t.Fatalf("stale code = %v", m["code"])
	}
	if details, ok := m["details"].(map[string]any); !ok || details["currentRevision"] != float64(2) {
		t.Fatalf("details = %v", m["details"])
	}
	// Versions: two immutable rows, newest first, contents differ.
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/plans/"+planID+"/versions", "", cookie, csrf)
	if rec.Code != http.StatusOK {
		t.Fatalf("versions = %d", rec.Code)
	}
	versions := decodeMap(t, rec)["versions"].([]any)
	if len(versions) != 2 {
		t.Fatalf("versions = %d", len(versions))
	}
	v0 := versions[0].(map[string]any)
	if v0["revision"] != float64(2) || v0["name"] != "P1 v2" {
		t.Fatalf("newest version = %v", v0)
	}
	// Feedback: add, list, empty-body refusal.
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans/"+planID+"/feedback", `{"body":"felt heavy"}`, cookie, csrf, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("feedback = %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/plans/"+planID+"/feedback", "", cookie, csrf)
	if len(decodeMap(t, rec)["feedback"].([]any)) != 1 {
		t.Fatalf("feedback list = %s", rec.Body)
	}
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/plans/"+planID+"/feedback", `{"body":"  "}`, cookie, csrf, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("empty feedback = %d", rec.Code)
	}
	// Delete at the current revision → hidden ≡ missing afterwards.
	rec = httpDoIdem(t, w.handler, "DELETE", "/api/v1/ai/plans/"+planID+"?revision=2", "", cookie, csrf, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete = %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/plans/"+planID, "", cookie, csrf); rec.Code != http.StatusNotFound {
		t.Fatalf("post-delete get = %d", rec.Code)
	}
	// Delete without the revision parameter → 400.
	rec = httpDoIdem(t, w.handler, "DELETE", "/api/v1/ai/plans/"+planID, "", cookie, csrf, "")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("delete no-revision = %d", rec.Code)
	}
}

func TestPlanStoreValidationAndPrivacy(t *testing.T) {
	w := newAIWorld(t, newStubProvider(), nil, DefaultConfig())
	ctx := context.Background()
	pa := tp(w.alice)

	// Validation: empty name / no exercises / setless exercise.
	if _, err := w.plans.Confirm(ctx, pa, ConfirmPlanInput{Name: " ", Exercises: []training.PlanExercise{{ID: "x", Title: "t", Sets: []training.PlanSet{{}}}}, IdempotencyKey: "v1"}, fixedNow()()); !errors.Is(err, ErrValidation) {
		t.Fatalf("blank name = %v", err)
	}
	if _, err := w.plans.Confirm(ctx, pa, ConfirmPlanInput{Name: "n", Exercises: nil, IdempotencyKey: "v2"}, fixedNow()()); !errors.Is(err, ErrValidation) {
		t.Fatalf("no exercises = %v", err)
	}
	if _, err := w.plans.Confirm(ctx, pa, ConfirmPlanInput{Name: "n", Exercises: []training.PlanExercise{{ID: "x", Title: "t"}}, IdempotencyKey: "v3"}, fixedNow()()); !errors.Is(err, ErrValidation) {
		t.Fatalf("setless exercise = %v", err)
	}
	// Missing key refused before any row lands.
	if _, err := w.plans.Confirm(ctx, pa, ConfirmPlanInput{Name: "n", Exercises: []training.PlanExercise{{ID: "x", Title: "t", Sets: []training.PlanSet{{}}}}}, fixedNow()()); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("missing key = %v", err)
	}
	list, err := w.plans.List(ctx, pa)
	if err != nil || len(list) != 0 {
		t.Fatalf("list = %d %v", len(list), err)
	}
	// Plan-less services answer honestly (503 path).
	svc := newTestService(t, DefaultConfig(), newStubProvider(), nil)
	if _, err := svc.ConfirmPlan(ctx, pa, ConfirmPlanInput{IdempotencyKey: "z"}); !errors.Is(err, ErrPlansUnavailable) {
		t.Fatalf("unavailable = %v", err)
	}
}

func TestPlanHTTPDraftEndpoint(t *testing.T) {
	stub := draftFixture()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	cookie, csrf := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDo(t, w.handler, "GET", "/api/v1/ai/plans/draft", "", cookie, csrf)
	if rec.Code != http.StatusOK {
		t.Fatalf("draft = %d %s", rec.Code, rec.Body)
	}
	m := decodeMap(t, rec)
	if m["source"] != "ai" || m["source_session_id"] != "s-new" {
		t.Fatalf("draft = %v", m)
	}
	// Unauthenticated → 401.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/plans/draft", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anon draft = %d", rec.Code)
	}
}
