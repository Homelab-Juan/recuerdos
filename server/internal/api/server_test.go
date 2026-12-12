package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func testServer() *Server {
	return &Server{
		Static: fstest.MapFS{
			"index.html":           {Data: []byte("<html>app</html>")},
			"manifest.webmanifest": {Data: []byte("{}")},
		},
	}
}

func get(t *testing.T, s *Server, path string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	return rec
}

func TestHealthz(t *testing.T) {
	rec := get(t, testServer(), "/api/v1/healthz")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ok"`) {
		t.Fatalf("healthz: %d %s", rec.Code, rec.Body)
	}
}

func TestReadyzDefaultAndNotReady(t *testing.T) {
	if rec := get(t, testServer(), "/api/v1/readyz"); rec.Code != http.StatusOK {
		t.Fatalf("readyz default: %d", rec.Code)
	}
	s := testServer()
	s.Ready = func(*http.Request) bool { return false }
	if rec := get(t, s, "/api/v1/readyz"); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("readyz not-ready: %d %s", rec.Code, rec.Body)
	}
}

func TestSessionPlaceholder(t *testing.T) {
	rec := get(t, testServer(), "/api/v1/session")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"authenticated":false`) {
		t.Fatalf("session GET: %d %s", rec.Code, rec.Body)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/session", nil)
	rec = httptest.NewRecorder()
	testServer().Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("session POST: %d %s", rec.Code, rec.Body)
	}
}

func TestOpenAPIServed(t *testing.T) {
	rec := get(t, testServer(), "/api/v1/openapi.yaml")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "openapi: 3.1.0") {
		t.Fatalf("openapi: %d", rec.Code)
	}
}

func TestStaticAndSPAFallback(t *testing.T) {
	s := testServer()
	if rec := get(t, s, "/"); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "app") {
		t.Fatalf("root: %d %s", rec.Code, rec.Body)
	}
	if rec := get(t, s, "/some/client/route"); rec.Code != http.StatusOK {
		t.Fatalf("spa fallback: %d", rec.Code)
	}
	if rec := get(t, s, "/api/v1/unknown"); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown api route: %d", rec.Code)
	}
}

func TestSecurityHeaders(t *testing.T) {
	rec := get(t, testServer(), "/api/v1/healthz")
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff header")
	}
	if rec.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing CSP header")
	}
}
