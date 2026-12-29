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
	// Slice 4: the household record of AI-drafted plans. Drafting is a
	// read (GET); confirm/edit/delete/feedback are mutations behind
	// CSRF + Origin, and confirm carries an Idempotency-Key.
	mux.Handle("GET /api/v1/ai/plans", auth(http.HandlerFunc(h.listPlans)))
	mux.Handle("GET /api/v1/ai/plans/draft", auth(http.HandlerFunc(h.draftPlan)))
	mux.Handle("POST /api/v1/ai/plans", origin(auth(csrf(http.HandlerFunc(h.confirmPlan)))))
	mux.Handle("GET /api/v1/ai/plans/{id}", auth(http.HandlerFunc(h.getPlan)))
	mux.Handle("POST /api/v1/ai/plans/{id}/edit", origin(auth(csrf(http.HandlerFunc(h.editPlan)))))
	mux.Handle("DELETE /api/v1/ai/plans/{id}", origin(auth(csrf(http.HandlerFunc(h.deletePlan)))))
	mux.Handle("GET /api/v1/ai/plans/{id}/versions", auth(http.HandlerFunc(h.listVersions)))
	mux.Handle("POST /api/v1/ai/plans/{id}/feedback", origin(auth(csrf(http.HandlerFunc(h.addFeedback)))))
	mux.Handle("GET /api/v1/ai/plans/{id}/feedback", auth(http.HandlerFunc(h.listFeedback)))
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

// writeErrDetails attaches bounded detail fields to an error envelope
// (the finance record_conflict pattern: currentRevision for stale edits).
func writeErrDetails(w http.ResponseWriter, status int, code, message string, details map[string]any) {
	writeJSON(w, status, map[string]any{"code": code, "message": message, "details": details})
}

// principalOr401 extracts the session principal or writes the honest 401.
func principalOr401(w http.ResponseWriter, r *http.Request) *identity.Principal {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return nil
	}
	return p
}

// mapPlanErr maps plan-domain errors to their honest HTTP shapes.
func mapPlanErr(w http.ResponseWriter, err error) {
	var conflict *PlanConflictError
	switch {
	case errors.As(err, &conflict):
		writeErrDetails(w, http.StatusConflict, "record_conflict",
			"this plan changed since you loaded it",
			map[string]any{"currentRevision": conflict.CurrentRevision})
	case errors.Is(err, ErrIdempotencyKeyReq):
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
	case errors.Is(err, ErrIdempotencyReuse):
		writeErr(w, http.StatusConflict, "idempotency_key_reuse", "idempotency key was already used with a different payload")
	case errors.Is(err, ErrPlanNotFound):
		writeErr(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, ErrValidation):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", err.Error())
	case errors.Is(err, ErrNoTrainingHistory):
		writeErr(w, http.StatusUnprocessableEntity, "no_training_history", err.Error())
	case errors.Is(err, ErrTrainingUnavailable), errors.Is(err, ErrPlansUnavailable):
		writeErr(w, http.StatusServiceUnavailable, "tools_unavailable", err.Error())
	default:
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
	}
}

func (h *Handler) listPlans(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	plans, err := h.Service.ListPlans(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID})
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	if plans == nil {
		plans = []AiPlan{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"plans": plans})
}

type confirmPlanRequest struct {
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	RationaleRefs     []Citation              `json:"rationale_refs,omitempty"`
	CatalogueLabels   []string                `json:"catalogue_labels,omitempty"`
	ProviderClass     string                  `json:"provider_class,omitempty"`
	ModelID           string                  `json:"model_id,omitempty"`
	PromptRef         string                  `json:"prompt_ref,omitempty"`
	DerivationVersion int                     `json:"derivation_version,omitempty"`
}

func (h *Handler) confirmPlan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	var req confirmPlanRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64_000))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	in := ConfirmPlanInput{
		Name: req.Name, Exercises: req.Exercises, RationaleRefs: req.RationaleRefs,
		CatalogueLabels: req.CatalogueLabels, ProviderClass: req.ProviderClass,
		ModelID: req.ModelID, PromptRef: req.PromptRef, DerivationVersion: req.DerivationVersion,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
	}
	plan, err := h.Service.ConfirmPlan(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, in)
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, plan)
}

func (h *Handler) draftPlan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	draft, err := h.Service.DraftPlan(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID})
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, draft)
}

func (h *Handler) getPlan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	plan, err := h.Service.GetPlan(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"))
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, plan)
}

type editPlanRequest struct {
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	RationaleRefs     []Citation              `json:"rationale_refs,omitempty"`
	CatalogueLabels   []string                `json:"catalogue_labels,omitempty"`
	DerivationVersion int                     `json:"derivation_version,omitempty"`
	ExpectedRevision  int                     `json:"expected_revision"`
}

func (h *Handler) editPlan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	var req editPlanRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64_000))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	plan, err := h.Service.EditPlan(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"),
		EditPlanInput{
			Name: req.Name, Exercises: req.Exercises, RationaleRefs: req.RationaleRefs,
			CatalogueLabels: req.CatalogueLabels, DerivationVersion: req.DerivationVersion,
			ExpectedRevision: req.ExpectedRevision,
		})
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, plan)
}

func (h *Handler) deletePlan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	var revision int
	if _, err := fmt.Sscanf(r.URL.Query().Get("revision"), "%d", &revision); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "revision query parameter is required")
		return
	}
	err := h.Service.DeletePlan(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"), revision)
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (h *Handler) listVersions(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	versions, err := h.Service.Versions(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"))
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	if versions == nil {
		versions = []AiPlanVersion{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"versions": versions})
}

type feedbackRequest struct {
	Body string `json:"body"`
}

func (h *Handler) addFeedback(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	var req feedbackRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4_096))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	fb, err := h.Service.AddFeedback(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"), req.Body)
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, fb)
}

func (h *Handler) listFeedback(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := fmt.Sscanf(raw, "%d", &limit); err != nil || n != 1 {
			writeErr(w, http.StatusBadRequest, "invalid_body", "limit must be an integer")
			return
		}
	}
	feedback, err := h.Service.ListFeedback(r.Context(),
		training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, r.PathValue("id"), limit)
	if err != nil {
		mapPlanErr(w, err)
		return
	}
	if feedback == nil {
		feedback = []AiPlanFeedback{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"feedback": feedback})
}
