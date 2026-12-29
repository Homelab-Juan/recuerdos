package api

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"recuerdos/internal/ai"
	"recuerdos/internal/health"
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

func TestLegacySessionPlaceholderRemoved(t *testing.T) {
	// M6: the bootstrap placeholder (always unauthenticated / 501) is
	// gone. Without an identity service the legacy path is a plain 404;
	// real session behaviour is covered in internal/identity tests.
	rec := get(t, testServer(), "/api/v1/session")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("legacy session GET: %d %s", rec.Code, rec.Body)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/session", nil)
	rec = httptest.NewRecorder()
	testServer().Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("legacy session POST: %d %s", rec.Code, rec.Body)
	}
	// X-Poc-Principal grants nothing on a minimal (production-shaped)
	// server without PoC registration.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/poc/notes", nil)
	req.Header.Set("X-Poc-Principal", "alice")
	rec = httptest.NewRecorder()
	testServer().Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("poc header on production-shaped server: %d %s", rec.Code, rec.Body)
	}
}

// M10.6: the Health route is mounted only with production
// dependencies. A minimal server (no Health handler) 404s; a handler
// wired without a real credential resolver fails closed with the
// byte-identical generic 401 — never a mock-authenticated accept.
// The fully-wired happy path is covered by health integration tests.
func TestHealthIngestMountingFailsClosed(t *testing.T) {
	body := `{"contractVersion":"1.0","eventId":"00000000-0000-4000-8000-0000000000a1","values":[]}`
	mkReq := func() *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/health/measurement-events", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer anything")
		return req
	}
	// No Health handler at all: route absent (404).
	rec := httptest.NewRecorder()
	testServer().Handler().ServeHTTP(rec, mkReq())
	if rec.Code != http.StatusNotFound {
		t.Fatalf("health ingest without handler: %d %s, want 404", rec.Code, rec.Body)
	}
	// Handler present but no resolver/service: mounted, fails closed 401.
	s := testServer()
	s.Health = &health.Handler{}
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, mkReq())
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"code":"unauthenticated"`) {
		t.Fatalf("health ingest without resolver: %d %s, want generic 401", rec.Code, rec.Body)
	}
}

func TestAIMountingFailsClosed(t *testing.T) {
	mkReq := func() *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/ai/ask", strings.NewReader(`{"question":"weekly summary"}`))
		req.Header.Set("Content-Type", "application/json")
		return req
	}
	// No AI handler at all: route absent (404).
	rec := httptest.NewRecorder()
	testServer().Handler().ServeHTTP(rec, mkReq())
	if rec.Code != http.StatusNotFound {
		t.Fatalf("ai ask without handler: %d %s, want 404", rec.Code, rec.Body)
	}
	// Handler present but incomplete (no Service/Identity): Register
	// mounts nothing — the endpoint fails closed, never half-open.
	s := testServer()
	s.AI = &ai.Handler{}
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, mkReq())
	if rec.Code != http.StatusNotFound {
		t.Fatalf("ai ask without service/identity: %d %s, want 404", rec.Code, rec.Body)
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

// M8: request logs carry the matched route pattern, never raw path
// values (resource IDs must not enter logs).
func TestRequestLogUsesRoutePatternNotRawPath(t *testing.T) {
	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/finance/transactions/{id}", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := (&Server{Logger: logger}).securityHeaders(mux)

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/finance/transactions/SECRET-PRIVATE-ID?accountId=SECRET2", nil))
	out := buf.String()
	if strings.Contains(out, "SECRET") {
		t.Fatalf("log leaked raw path values: %s", out)
	}
	if !strings.Contains(out, "GET /api/v1/finance/transactions/{id}") || !strings.Contains(out, "status=200") {
		t.Fatalf("log missing route pattern/status: %s", out)
	}

	buf.Reset()
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/finance/accounts/SECRET-PRIVATE-ID/archive", nil))
	out = buf.String()
	if strings.Contains(out, "SECRET") {
		t.Fatalf("unmatched log leaked raw path: %s", out)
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

// ADR 0025 D2: the embedded openGym plane is a cross-origin frame, so the
// response CSP needs an explicit frame-src naming it — the default-src
// fallback would block the frame the first time it was tried live.
func TestCSPFrameSrcNamesTheEmbeddedPlane(t *testing.T) {
	srv := testServer()
	srv.OpenGymFrameOrigin = "https://opengym.example.test"
	rec := get(t, srv, "/api/v1/healthz")
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src 'self' https://opengym.example.test;") {
		t.Fatalf("frame-src missing the embedded origin: %s", csp)
	}
	// Unconfigured: frame-src stays 'self', nothing else loosens.
	plain := get(t, testServer(), "/api/v1/healthz")
	if csp := plain.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src 'self';") {
		t.Fatalf("unconfigured CSP lost the strict frame-src: %s", csp)
	}
}
