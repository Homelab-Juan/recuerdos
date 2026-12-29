package opengym

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"recuerdos/internal/identity"
)

// The doc world: the engine over the house test world (real SQLite +
// migrations + the real identity seam), routes registered like main wires
// them.
func newDocRouteWorld(t *testing.T) (*http.ServeMux, *identity.Service, Principal) {
	t.Helper()
	db, ids, owner := newWorld(t)
	mux := http.NewServeMux()
	(&Handler{Doc: &DocEngine{DB: db}, Identity: ids}).Register(mux)
	return mux, ids, owner
}

func docRequest(method, body string, auth *identity.Authenticated, ids *identity.Service, withCSRF bool) *http.Request {
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, "/api/v1/trainingdoc/state", nil)
	} else {
		req = httptest.NewRequest(method, "/api/v1/trainingdoc/state", bytes.NewReader([]byte(body)))
		req.Header.Set("Content-Type", "application/json")
	}
	if auth != nil {
		req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	}
	if withCSRF && auth != nil {
		req.Header.Set("X-CSRF-Token", auth.CSRFraw)
	}
	return req
}

func TestDocRoutesBehindIdentityAndCSRF(t *testing.T) {
	mux, ids, _ := newDocRouteWorld(t)
	auth, err := ids.Login(t.Context(), identity.LoginRequest{
		LoginName: "og-owner", Password: "VerySecurePass123!",
	})
	if err != nil {
		t.Fatal(err)
	}
	serve := func(req *http.Request) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// No session: 401 on both routes.
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		rec := serve(docRequest(method, "", nil, ids, false))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s without session: expected 401, got %d", method, rec.Code)
		}
	}

	// Session without CSRF: the write is refused (403), the read is not.
	rec := serve(docRequest(http.MethodPut, `{"state":{"workouts":[]},"baseRev":0}`, &auth, ids, false))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("PUT without csrf: expected 403, got %d", rec.Code)
	}

	// An empty document reads as { state: null, rev: 0 }.
	rec = serve(docRequest(http.MethodGet, "", &auth, ids, false))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET empty: expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var empty docStateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &empty); err != nil {
		t.Fatal(err)
	}
	if empty.Rev != 0 || (len(empty.State) != 0 && string(empty.State) != "null") {
		t.Fatalf("empty document must read as {state:null, rev:0}: %+v", empty)
	}

	// The write: 200 { rev, unchanged }, and the document reads back.
	rec = serve(docRequest(http.MethodPut,
		`{"state":{"workouts":[{"id":"w1","d":"2026-12-28"}]},"baseRev":0}`, &auth, ids, true))
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT: expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var res WriteResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.Rev != 1 || res.Unchanged {
		t.Fatalf("expected {rev:1, unchanged:false}: %+v", res)
	}
	rec = serve(docRequest(http.MethodGet, "", &auth, ids, false))
	var after docStateResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &after)
	if after.Rev != 1 || !bytes.Contains(after.State, []byte(`"w1"`)) {
		t.Fatalf("document did not read back: %+v", after)
	}

	// A stale baseRev: 409 carrying the current rev and document (the
	// token route's conflict shape).
	rec = serve(docRequest(http.MethodPut, `{"state":{"workouts":[]},"baseRev":0}`, &auth, ids, true))
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale baseRev: expected 409, got %d: %s", rec.Code, rec.Body.String())
	}
	var conf struct {
		Code  string          `json:"code"`
		Rev   int             `json:"rev"`
		State json.RawMessage `json:"state"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &conf); err != nil {
		t.Fatal(err)
	}
	if conf.Code != "conflict" || conf.Rev != 1 || !bytes.Contains(conf.State, []byte(`"w1"`)) {
		t.Fatalf("conflict answer wrong: %+v", conf)
	}

	// The bad requests: a missing baseRev, a non-object state, a
	// non-list routines.
	for body, code := range map[string]string{
		`{"state":{"workouts":[]}}`:            "base_rev_required",
		`{"state":[1,2],"baseRev":1}`:          "invalid_state",
		`{"state":{"routines":7},"baseRev":1}`: "invalid_state",
	} {
		rec = serve(docRequest(http.MethodPut, body, &auth, ids, true))
		var errBody struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &errBody)
		if rec.Code != http.StatusBadRequest || errBody.Code != code {
			t.Fatalf("PUT %s: expected 400 %s, got %d %+v", body, code, rec.Code, rec.Body.String())
		}
	}
}

// TestDocRoutesFailClosedWithoutEngine is the negative guard: with no
// engine (or no identity) no trainingdoc route exists — a 404, never a
// mock document.
func TestDocRoutesFailClosedWithoutEngine(t *testing.T) {
	db, ids, _ := newWorld(t)

	mux := http.NewServeMux()
	(&Handler{Doc: &DocEngine{DB: db}}).Register(mux) // no Identity
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/trainingdoc/state", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 without the identity seam, got %d", rec.Code)
	}

	mux2 := http.NewServeMux()
	(&Handler{Identity: ids}).Register(mux2) // no Doc
	rec = httptest.NewRecorder()
	mux2.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/trainingdoc/state", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 without the engine, got %d", rec.Code)
	}
}
