// Package api owns the HTTP surface: thin handlers over services.
// Bootstrap slice 1: health/readiness/session placeholder + embedded SPA.
package api

import (
	_ "embed"
	"encoding/json"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"recuerdos/internal/pocnotes"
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
}

// Handler builds the routed, middleware-wrapped HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/healthz", s.handleHealthz)
	mux.HandleFunc("GET /api/v1/readyz", s.handleReadyz)
	mux.HandleFunc("GET /api/v1/openapi.yaml", s.handleOpenAPI)
	mux.HandleFunc("GET /api/v1/session", s.handleGetSession)
	mux.HandleFunc("POST /api/v1/session", s.handleCreateSession)
	if s.PocEnabled && s.PocStore != nil {
		(&pocnotes.Handler{Store: s.PocStore}).Register(mux)
	}
	mux.HandleFunc("/", s.handleStatic)
	return securityHeaders(s.Logger, mux)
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

// handleGetSession is a bootstrap placeholder: it reports unauthenticated and
// grants nothing. Real sessions land with the authentication milestone.
func (s *Server) handleGetSession(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"authenticated": false})
}

func (s *Server) handleCreateSession(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusNotImplemented, map[string]string{
		"code":    "not_implemented",
		"message": "authentication is not implemented in the bootstrap skeleton",
	})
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

// securityHeaders adds baseline headers and logs one line per request.
func securityHeaders(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		// 'wasm-unsafe-eval' is required: the slice-2 browser SQLite
		// persistence (wa-sqlite) compiles its .wasm module, which
		// 'script-src self' alone blocks. No 'unsafe-eval' is allowed.
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'")
		start := time.Now()
		next.ServeHTTP(w, r)
		if logger != nil {
			logger.Debug("http request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(start).String())
		}
	})
}
