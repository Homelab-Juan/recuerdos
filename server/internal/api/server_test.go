package api

import (
	"bytes"
	"io"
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

// TestOpenAPIMemoryDisclosure pins the SERVED document against the M3
// deletion disclosure: the exact Litestream text appears wherever
// deletion is offered (both DELETE descriptions — the ai package pins
// the const against the same literal, so the served document, the const
// and the UI copy are pinned against one another).
func TestOpenAPIMemoryDisclosure(t *testing.T) {
	rec := get(t, testServer(), "/api/v1/openapi.yaml")
	if rec.Code != http.StatusOK {
		t.Fatalf("openapi: %d", rec.Code)
	}
	body := rec.Body.String()
	if n := strings.Count(body, ai.MemoryLitestreamDisclosure); n < 2 {
		t.Errorf("served openapi carries the deletion disclosure %d times, want ≥2 (memory + conversation deletes)", n)
	}
	for _, want := range []string{
		"/api/v1/ai/memory:",
		"/api/v1/ai/memory/{id}:",
		"/api/v1/ai/memory/{id}/approve:",
		"/api/v1/ai/memory/{id}/reject:",
		"/api/v1/ai/memory/{id}/revise:",
		"AiMemory:",
		"AiMemoryWriteRequest:",
		"AiMemoryListResponse:",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("served openapi missing %q", want)
		}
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

// flushWriter is a minimal ResponseWriter that implements http.Flusher. It
// records the body as it is written and the body length at each Flush, so
// tests can prove bytes arrived before subsequent writes.
type flushWriter struct {
	header  http.Header
	body    bytes.Buffer
	flushAt []int
}

func (w *flushWriter) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}

func (w *flushWriter) Write(p []byte) (int, error) { return w.body.Write(p) }

func (w *flushWriter) WriteHeader(int) {}

func (w *flushWriter) Flush() { w.flushAt = append(w.flushAt, w.body.Len()) }

// plainWriter implements only http.ResponseWriter — no optional interfaces.
type plainWriter struct {
	header http.Header
	body   bytes.Buffer
}

func (w *plainWriter) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}

func (w *plainWriter) Write(p []byte) (int, error) { return w.body.Write(p) }

func (w *plainWriter) WriteHeader(int) {}

// ADR 0027 M1a: statusRecorder must transparently expose http.Flusher and
// Unwrap so handlers behind securityHeaders can flush through the middleware.
func TestStatusRecorderFlushAndUnwrap(t *testing.T) {
	var _ http.Flusher = (*statusRecorder)(nil)

	fw := &flushWriter{}
	rec := &statusRecorder{ResponseWriter: fw}
	if got := rec.Unwrap(); got != http.ResponseWriter(fw) {
		t.Fatalf("Unwrap returned %v, want the underlying writer", got)
	}
	rec.Flush()
	if len(fw.flushAt) != 1 {
		t.Fatalf("Flush did not forward: %d flushes reached the underlying writer", len(fw.flushAt))
	}

	// A non-Flushing underlying writer still satisfies http.Flusher through
	// the recorder, and Flush is a safe no-op there.
	pw := &plainWriter{}
	rec = &statusRecorder{ResponseWriter: pw}
	if _, ok := interface{}(rec).(http.Flusher); !ok {
		t.Fatal("statusRecorder over a non-flusher lost http.Flusher")
	}
	rec.Flush() // must not panic

	// Write/WriteHeader behavior and status tracking are unchanged.
	rec = &statusRecorder{ResponseWriter: fw}
	rec.WriteHeader(http.StatusTeapot)
	if rec.status != http.StatusTeapot {
		t.Fatalf("WriteHeader status not tracked: %d", rec.status)
	}
	if n, err := rec.Write([]byte("x")); err != nil || n != 1 {
		t.Fatalf("Write: %d %v", n, err)
	}
	if fw.body.String() != "x" {
		t.Fatalf("Write did not forward: %q", fw.body.String())
	}
}

// ADR 0027 M1a: through the securityHeaders middleware (the same wrapper
// Handler() installs), a handler must observe http.Flusher both directly
// and via http.NewResponseController, and bytes must reach the writer as
// they are flushed, not only at completion.
func TestFlushThroughSecurityHeaders(t *testing.T) {
	fw := &flushWriter{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/ai/runs/{id}/events", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		if _, err := io.WriteString(w, "event: opened\n\n"); err != nil {
			t.Errorf("write: %v", err)
		}
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Errorf("ResponseController Flush: %v", err)
		}
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		} else {
			t.Error("handler lost http.Flusher through the middleware")
		}
		if _, err := io.WriteString(w, "event: done\n\n"); err != nil {
			t.Errorf("write: %v", err)
		}
	})
	handler := testServer().securityHeaders(mux)
	handler.ServeHTTP(fw, httptest.NewRequest(http.MethodGet, "/api/v1/ai/runs/{id}/events", nil))

	if got, want := fw.body.String(), "event: opened\n\nevent: done\n\n"; got != want {
		t.Fatalf("body: %q, want %q", got, want)
	}
	// One flush via ResponseController, one via the direct Flusher: both
	// reached the underlying writer.
	if len(fw.flushAt) != 2 {
		t.Fatalf("expected 2 forwarded flushes, got %d", len(fw.flushAt))
	}
	// The first flush saw exactly the first event: bytes arrive as they are
	// written, which is what the SSE endpoint depends on.
	if fw.flushAt[0] != len("event: opened\n\n") {
		t.Fatalf("first flush saw %d bytes, want %d", fw.flushAt[0], len("event: opened\n\n"))
	}
}
