package ai

import (
	"encoding/json"
	"errors"
	"fmt"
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
	mux.Handle("GET /api/v1/ai/insights", auth(http.HandlerFunc(h.listInsights)))
	mux.Handle("DELETE /api/v1/ai/insights/{id}", origin(auth(csrf(http.HandlerFunc(h.deleteInsight)))))
}

type askRequest struct {
	Question string    `json:"question"`
	Intent   string    `json:"intent,omitempty"`
	Params   AskParams `json:"params,omitempty"`
	Save     bool      `json:"save,omitempty"`
}

func (h *Handler) ask(w http.ResponseWriter, r *http.Request) {
	var req askRequest
	// 32 KiB bounds the body while admitting the full question contract:
	// 2000 runes at the worst-case JSON escape (~12 B/rune for astral
	// surrogate pairs) plus overhead (Slice 2a review L4).
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32_768))
	// Fail closed on smuggled fields, matching the sibling decoders and
	// the OpenAPI additionalProperties:false contract (Slice 2a review).
	dec.DisallowUnknownFields()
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
		AskInput{Question: req.Question, Hint: req.Intent, Params: req.Params, Save: req.Save})
	if err != nil {
		if errors.Is(err, ErrValidation) {
			writeErr(w, http.StatusUnprocessableEntity, "validation_failed",
				fmt.Sprintf("question must be 1..%d characters", maxQuestionRunes))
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

func (h *Handler) listInsights(w http.ResponseWriter, r *http.Request) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	insights, err := h.Service.ListInsights(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"insights": insights})
}

func (h *Handler) deleteInsight(w http.ResponseWriter, r *http.Request) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	found, err := h.Service.DeleteInsight(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	if !found {
		// Hidden ≡ missing (the M8 invariant, applied to insights).
		writeErr(w, http.StatusNotFound, "not_found", "resource not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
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
