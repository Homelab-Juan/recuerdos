package coach

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"recuerdos/internal/identity"
)

// coachWorld wires the handler over a real service and identity seam.
type coachWorld struct {
	mux  *http.ServeMux
	s    *Service
	ids  *identity.Service
	p    Principal
	auth identity.Authenticated
}

func newCoachHTTPWorld(t *testing.T, provider Provider) *coachWorld {
	t.Helper()
	db, doc, ids, p := newCoachWorld(t)
	s := newCoachService(t, db, doc, provider)
	mux := http.NewServeMux()
	(&Handler{Service: s, Identity: ids}).Register(mux)
	auth, err := ids.Login(context.Background(), identity.LoginRequest{
		LoginName: "coach-owner", Password: "VerySecurePass123!",
	})
	if err != nil {
		t.Fatal(err)
	}
	return &coachWorld{mux: mux, s: s, ids: ids, p: p, auth: auth}
}

func (cw *coachWorld) serve(req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	cw.mux.ServeHTTP(rec, req)
	return rec
}

func (cw *coachWorld) withSession(req *http.Request, csrf bool) *http.Request {
	req.AddCookie(&http.Cookie{Name: cw.ids.Config().CookieName(), Value: cw.auth.SessionRaw})
	if csrf {
		req.Header.Set("X-CSRF-Token", cw.auth.CSRFraw)
	}
	return req
}

func decodeMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("body %q: %v", rec.Body.String(), err)
	}
	return out
}

// ---------- auth posture ----------

func TestCoachRoutesRequireSession(t *testing.T) {
	cw := newCoachHTTPWorld(t, &scriptProvider{answers: []string{`{}`}})

	// GETs without a session: 401.
	for _, path := range []string{"/api/v1/coach/status", "/api/v1/coach/proposal", "/api/v1/coach/account"} {
		rec := cw.serve(httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s: expected 401 without session, got %d (%s)", path, rec.Code, rec.Body.String())
		}
	}
	// POSTs without a session: 401.
	rec := cw.serve(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without session, got %d", rec.Code)
	}
	// Session without CSRF on a mutation: 403.
	req := cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)), false)
	rec = cw.serve(req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without csrf, got %d (%s)", rec.Code, rec.Body.String())
	}
	// A mismatched Origin on a mutation: 403.
	req = cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)), true)
	req.Header.Set("Origin", "http://elsewhere.example")
	rec = cw.serve(req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for a foreign origin, got %d (%s)", rec.Code, rec.Body.String())
	}
	// GETs pass origin and CSRF untouched (session only).
	req = httptest.NewRequest(http.MethodGet, "/api/v1/coach/status", nil)
	req.Header.Set("Origin", "http://elsewhere.example")
	rec = cw.serve(cw.withSession(req, false))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on the session-only GET, got %d", rec.Code)
	}
}

func TestCoachHandlerNilIsNoRoutes(t *testing.T) {
	// Fail closed: without the service or the identity seam there is no
	// route at all, never a mock proposal.
	mux := http.NewServeMux()
	(&Handler{}).Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/coach/status", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected no routes, got %d", rec.Code)
	}
}

// ---------- the enqueue routes ----------

func TestCoachEnqueueRoutes(t *testing.T) {
	cw := newCoachHTTPWorld(t, &scriptProvider{answers: []string{`{"nochange":true,"reading":"Fine."}`}})

	post := func(path, body string) *httptest.ResponseRecorder {
		req := cw.withSession(httptest.NewRequest(http.MethodPost, path, bytes.NewReader([]byte(body))), true)
		req.Header.Set("Content-Type", "application/json")
		return cw.serve(req)
	}

	rec := post("/api/v1/coach/review", `{"note":"how is it going?"}`)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("review: expected 202, got %d (%s)", rec.Code, rec.Body.String())
	}
	body := decodeMap(t, rec)
	job, _ := body["job"].(map[string]any)
	if id, _ := job["id"].(string); id == "" {
		t.Fatalf("expected a job id: %s", rec.Body.String())
	}
	cw.s.Wait()

	// The other enqueues answer the same shape.
	for _, tc := range []struct{ path, body string }{
		{"/api/v1/coach/plan", `{"intake":{"daysPerWeek":3}}`},
		{"/api/v1/coach/debrief", `{"workoutId":"w1"}`},
		{"/api/v1/coach/ask", `{"text":"what next?"}`},
	} {
		rec := post(tc.path, tc.body)
		if rec.Code != http.StatusAccepted {
			t.Fatalf("%s: expected 202, got %d (%s)", tc.path, rec.Code, rec.Body.String())
		}
		cw.s.Wait()
	}

	// An ask without text is refused at the door.
	rec = post("/api/v1/coach/ask", `{"text":"  "}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("ask without text: expected 400, got %d", rec.Code)
	}
	// An adapt without a running session is refused at the door.
	rec = post("/api/v1/coach/adapt", `{"text":"x","reason":"shoulder"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("adapt without a session: expected 400, got %d", rec.Code)
	}
	// An adapt with a running session queues.
	rec = post("/api/v1/coach/adapt", `{"text":"x","entry":0,"today":{"entries":[{"id":"0001","sets":[{"done":false,"w":20,"r":8}]}]}}`)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("adapt: expected 202, got %d (%s)", rec.Code, rec.Body.String())
	}
	cw.s.Wait()
}

func TestCoachEnqueueOffIsHonest(t *testing.T) {
	// No provider: the coach is not set up, and says so (503, never a mock).
	cw := newCoachHTTPWorld(t, nil)
	req := cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)), true)
	rec := cw.serve(req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503, got %d (%s)", rec.Code, rec.Body.String())
	}
	var body struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(rec.Body).Decode(&body)
	if body.Code != "off" {
		t.Fatalf("expected the off code, got %q", body.Code)
	}
}

func TestCoachEnqueueBusyIsConflict(t *testing.T) {
	cw := newCoachHTTPWorld(t, newGateProvider())
	gate := cw.s.Provider.(*gateProvider)

	req := cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)), true)
	rec := cw.serve(req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d", rec.Code)
	}
	gate.waitStarted(t)

	req = cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/review", bytes.NewReader(nil)), true)
	rec = cw.serve(req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 while busy, got %d (%s)", rec.Code, rec.Body.String())
	}
	gate.releaseAll()
	cw.s.Wait()
}

// ---------- the read and decision routes ----------

func TestCoachStatusProposalAccountRoutes(t *testing.T) {
	cw := newCoachHTTPWorld(t, &scriptProvider{answers: []string{`{"nochange":true,"reading":"Fine."}`}})

	// Status: session only, honest shape.
	req := cw.withSession(httptest.NewRequest(http.MethodGet, "/api/v1/coach/status", nil), false)
	rec := cw.serve(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var st StatusResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatal(err)
	}
	if st.MaxMessageLen != cw.s.Cfg.MaxMessageLen {
		t.Fatalf("expected the message bound: %+v", st)
	}

	// Proposal: nothing pending yet.
	req = cw.withSession(httptest.NewRequest(http.MethodGet, "/api/v1/coach/proposal", nil), false)
	rec = cw.serve(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	body := decodeMap(t, rec)
	if v, ok := body["proposal"]; !ok || v != nil {
		t.Fatalf("expected a null proposal: %s", rec.Body.String())
	}

	// Account: the disclosure screen's data.
	req = cw.withSession(httptest.NewRequest(http.MethodGet, "/api/v1/coach/account", nil), false)
	rec = cw.serve(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var acct AccountInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &acct); err != nil {
		t.Fatal(err)
	}
	if acct.Provider != "homelab-llm" || acct.Version != 1 || len(acct.Categories) == 0 {
		t.Fatalf("unexpected account: %+v", acct)
	}
}

func TestCoachResolveAndUndoRoutes(t *testing.T) {
	cw := newCoachHTTPWorld(t, &scriptProvider{answers: []string{`{}`}})
	seedPendingReview(t, cw.s, cw.p)

	resolve := func(body string) *httptest.ResponseRecorder {
		req := cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/pending/resolve",
			bytes.NewReader([]byte(body))), true)
		req.Header.Set("Content-Type", "application/json")
		return cw.serve(req)
	}
	rec := resolve(`{"id":"job1","accepted":["c0"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var res ResolveResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !res.OK || res.Applied != 1 {
		t.Fatalf("unexpected resolve result: %+v", res)
	}

	// Undo: the route answers the honest reverted flag.
	req := cw.withSession(httptest.NewRequest(http.MethodPost, "/api/v1/coach/undo", bytes.NewReader(nil)), true)
	rec = cw.serve(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("undo: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if reverted, _ := out["reverted"].(bool); !reverted {
		t.Fatalf("expected a reverted undo: %s", rec.Body.String())
	}
}
