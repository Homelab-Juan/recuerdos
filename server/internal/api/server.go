// Package api owns the HTTP surface: thin handlers over services.
// Health/readiness + embedded SPA here; auth/household routes are
// registered by the identity package (single principal seam).
package api

import (
	_ "embed"
	"encoding/json"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"recuerdos/internal/ai"
	"recuerdos/internal/coach"
	"recuerdos/internal/finance"
	"recuerdos/internal/health"
	"recuerdos/internal/identity"
	"recuerdos/internal/opengym"
	"recuerdos/internal/pocnotes"
	"recuerdos/internal/training"
)

//go:embed openapi.yaml
var openAPISpec []byte

// ReadyFunc reports whether the process can serve traffic (DB ping in slice 3).
type ReadyFunc func(r *http.Request) bool

type Server struct {
	Logger *slog.Logger
	Ready  ReadyFunc // nil means always ready
	Static fs.FS     // embedded web build (server/internal/static/dist)

	// PoC demonstrator (slice 2): when PocEnabled, pocnotes routes are
	// registered. Requires POC_DEV_MODE=1 at the process level; the
	// X-Poc-Principal header is a harness, not authentication.
	PocEnabled bool
	PocStore   pocnotes.Store

	// Identity is the M6 authentication/household service. When nil the
	// auth routes are not registered (unit-test minimal servers).
	Identity *identity.Service

	// Finance is the M7 finance-core service. Registered only when
	// non-nil; finance handlers always sit behind the identity
	// principal seam (real sessions only).
	Finance *finance.Service

	// Health is the M10.6 health handler (ingestion behind the
	// device-credential resolver, pairing management/read behind
	// sessions). Registered only when non-nil and constructed by
	// main with the production SQLite repository + real credential
	// resolver; a minimal server without it mounts no health route
	// (fail closed, never a mock authenticator).
	Health *health.Handler

	// Training is the owner-private Speediance account integration.
	Training *training.Handler

	// AI is the Slice 2a AI foundation handler (ADR 0019). Registered
	// only when non-nil; with AI disabled or the homelab endpoint down
	// the deterministic baseline keeps the app fully usable.
	AI *ai.Handler

	// OpenGym is the E2 inbound feed (ADR 0025 D3): the owner's weight
	// pushed into the embedded training plane's chart. Registered only
	// when non-nil; without a token the route answers honestly 503.
	OpenGym *opengym.Handler

	// Coach is the ADR 0026 S4 coach pipeline: the job queue, the pending
	// proposal feed and the decision routes over the engine document.
	// Registered only when non-nil; without a configured AI provider the
	// routes answer honestly 503 — an operator step, never a mock.
	Coach *coach.Handler

	// Harness is the M1a personal AI harness (ADR 0027): owner-scoped
	// conversations, idempotent runs over the bounded-FIFO runtime and
	// the resumable run-event SSE. Registered only when non-nil; with no
	// provider configured the runtime refuses runs honestly (503) while
	// the rest of the app keeps working.
	Harness *ai.HarnessHandler

	// OpenGymFrameOrigin is the origin the PWA frames (ADR 0025 D2). It
	// names the response CSP's frame-src: without an explicit frame-src
	// the cross-origin iframe falls back to default-src 'self' and the
	// browser blocks the embedded plane. Empty keeps frame-src 'self'.
	OpenGymFrameOrigin string
}

// Handler builds the routed, middleware-wrapped HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/healthz", s.handleHealthz)
	mux.HandleFunc("GET /api/v1/readyz", s.handleReadyz)
	mux.HandleFunc("GET /api/v1/openapi.yaml", s.handleOpenAPI)
	if s.Identity != nil {
		(&identity.Handler{Service: s.Identity, PocDevMode: s.PocEnabled}).Register(mux)
	}
	if s.Finance != nil && s.Identity != nil {
		(&finance.Handler{Service: s.Finance, Identity: s.Identity}).Register(mux)
	}
	if s.Health != nil {
		s.Health.Register(mux)
	}
	if s.Training != nil {
		s.Training.Register(mux)
	}
	if s.AI != nil {
		s.AI.Register(mux)
	}
	if s.OpenGym != nil {
		s.OpenGym.Register(mux)
	}
	if s.Coach != nil {
		s.Coach.Register(mux)
	}
	if s.Harness != nil {
		s.Harness.Register(mux)
	}
	if s.PocEnabled && s.PocStore != nil {
		(&pocnotes.Handler{Store: s.PocStore}).Register(mux)
	}
	mux.HandleFunc("/", s.handleStatic)
	return s.securityHeaders(mux)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	ready := s.Ready == nil || s.Ready(r)
	if !ready {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (s *Server) handleOpenAPI(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/yaml")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(openAPISpec)
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"code":    "not_found",
			"message": "unknown API route",
		})
		return
	}
	if s.Static == nil {
		http.NotFound(w, r)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	}
	if info, err := fs.Stat(s.Static, path); err != nil || info.IsDir() {
		// SPA fallback: client routes are served the app shell.
		path = "index.html"
		if _, err := fs.Stat(s.Static, path); err != nil {
			http.NotFound(w, r)
			return
		}
	}
	http.ServeFileFS(w, r, s.Static, path)
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(b)
}

// Unwrap exposes the embedded writer to http.ResponseController, which
// walks the Unwrap chain to find optional interfaces the wrapper does not
// forward on its own.
func (r *statusRecorder) Unwrap() http.ResponseWriter {
	return r.ResponseWriter
}

// Flush forwards to the underlying writer when it implements http.Flusher
// (a safe no-op otherwise). SSE handlers behind this middleware (ADR 0027
// M1a: GET /api/v1/ai/runs/{id}/events) must push events as they happen;
// without this they would only see the buffering writer.
func (r *statusRecorder) Flush() {
	if f, ok := r.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// csp is the response Content-Security-Policy. 'wasm-unsafe-eval' is
// required: the slice-2 browser SQLite persistence (wa-sqlite) compiles
// its .wasm module, which 'script-src self' alone blocks. No 'unsafe-eval'
// is allowed. frame-src names the embedded openGym plane (ADR 0025 D2):
// the fallback to default-src 'self' would block the cross-origin frame.
func (s *Server) csp() string {
	frameSrc := "frame-src 'self';"
	if origin := strings.TrimSpace(s.OpenGymFrameOrigin); origin != "" {
		frameSrc = "frame-src 'self' " + origin + ";"
	}
	return "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; " + frameSrc
}

// securityHeaders adds baseline headers and logs one line per request.
// The log line carries the matched route pattern (r.Pattern), never
// the raw URL path: finance/identity paths contain resource IDs that
// must not enter logs (SECURITY_AND_PRIVACY §8, ADR 0010 D4).
func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", s.csp())
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		if s.Logger != nil {
			route := r.Pattern
			if route == "" {
				route = "unmatched"
			}
			status := rec.status
			if status == 0 {
				status = http.StatusOK
			}
			s.Logger.Debug("http request", "method", r.Method, "route", route, "status", status, "duration", time.Since(start).String())
		}
	})
}
