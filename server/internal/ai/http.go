package ai

import (
	"encoding/json"
	"errors"
	"net/http"

	"recuerdos/internal/identity"
	"recuerdos/internal/training"
)

// Handler exposes the AI foundation over the session seam. Every route
// sits behind the identity principal middleware; ask is a POST and
// carries CSRF like every other state-changing request, even though its
// semantics are read-only (M6/M8 convention).
type Handler struct {
	Service  *Service
	Identity *identity.Service
}

func (h *Handler) Register(mux *http.ServeMux) {
	if h.Service == nil || h.Identity == nil {
		return
	}
	origin := h.Identity.RequireOrigin
	auth := h.Identity.RequirePrincipal(false)
	csrf := h.Identity.RequireCSRF
	mux.Handle("GET /api/v1/ai/status", auth(http.HandlerFunc(h.status)))
	mux.Handle("POST /api/v1/ai/ask", origin(auth(csrf(http.HandlerFunc(h.ask)))))
}

type askRequest struct {
	Question string `json:"question"`
	Intent   string `json:"intent,omitempty"`
}

func (h *Handler) ask(w http.ResponseWriter, r *http.Request) {
	var req askRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	resp, err := h.Service.Ask(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID},
		req.Question, req.Intent)
	if err != nil {
		if errors.Is(err, ErrValidation) {
			writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "question must be 1..2000 characters")
			return
		}
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) status(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, h.Service.Status())
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{"code": code, "message": message})
}
