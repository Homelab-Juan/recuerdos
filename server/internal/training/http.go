package training

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"recuerdos/internal/identity"
)

// Handler exposes owner-scoped training routes behind the identity principal
// and CSRF seams. All handlers are thin over Service.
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

	mux.Handle("GET /api/v1/training/status", auth(http.HandlerFunc(h.status)))
	mux.Handle("POST /api/v1/training/connect", origin(auth(csrf(http.HandlerFunc(h.connect)))))
	mux.Handle("POST /api/v1/training/reconnect", origin(auth(csrf(http.HandlerFunc(h.connect)))))
	mux.Handle("DELETE /api/v1/training/connection", origin(auth(csrf(http.HandlerFunc(h.disconnect)))))
	mux.Handle("POST /api/v1/training/sync", origin(auth(csrf(http.HandlerFunc(h.sync)))))
	mux.Handle("GET /api/v1/training/library", auth(http.HandlerFunc(h.library)))
	mux.Handle("GET /api/v1/training/workouts", auth(http.HandlerFunc(h.listWorkouts)))
	mux.Handle("GET /api/v1/training/current", auth(http.HandlerFunc(h.current)))
	mux.Handle("GET /api/v1/training/workouts/{id}", auth(http.HandlerFunc(h.getWorkout)))
	mux.Handle("POST /api/v1/training/workouts/{id}/annotations", origin(auth(csrf(http.HandlerFunc(h.annotate)))))
	mux.Handle("GET /api/v1/training/plans", auth(http.HandlerFunc(h.listPlans)))
	mux.Handle("POST /api/v1/training/plans", origin(auth(csrf(http.HandlerFunc(h.createPlan)))))
	mux.Handle("GET /api/v1/training/plans/{id}/versions", auth(http.HandlerFunc(h.planVersions)))
	mux.Handle("PUT /api/v1/training/plans/{id}", origin(auth(csrf(http.HandlerFunc(h.updatePlan)))))
	mux.Handle("DELETE /api/v1/training/plans/{id}", origin(auth(csrf(http.HandlerFunc(h.deletePlan)))))
	mux.Handle("POST /api/v1/training/plans/{id}/preview", origin(auth(csrf(http.HandlerFunc(h.previewPlan)))))
	mux.Handle("POST /api/v1/training/plans/{id}/publish", origin(auth(csrf(http.HandlerFunc(h.publishPlan)))))
	mux.Handle("GET /api/v1/training/preferences", auth(http.HandlerFunc(h.listPreferences)))
	mux.Handle("POST /api/v1/training/preferences", origin(auth(csrf(http.HandlerFunc(h.setPreference)))))
}

func principal(r *http.Request) (Principal, bool) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		return Principal{}, false
	}
	return Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, true
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code, "message": message})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func mapErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrAuthExpired):
		writeErr(w, http.StatusUnauthorized, "reconnect_required", "Speediance session expired; reconnect required")
	case errors.Is(err, ErrNotConnected):
		writeErr(w, http.StatusConflict, "not_connected", "no active Speediance connection")
	case errors.Is(err, ErrSyncBusy):
		writeErr(w, http.StatusConflict, "sync_busy", "training sync is already running or recently completed")
	case errors.Is(err, ErrPublishRequired):
		writeErr(w, http.StatusBadRequest, "authorization_required", "explicit publish authorization required")
	case errors.Is(err, ErrPublishUnknown):
		writeErr(w, http.StatusConflict, "publish_outcome_unknown", "a prior remote publish may have completed; verify the Speediance account before retrying")
	case errors.Is(err, ErrProvisionLimited):
		w.Header().Set("Retry-After", "900")
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "too many Speediance provisioning attempts")
	case errors.Is(err, ErrNotFound):
		writeErr(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, ErrConflict):
		writeErr(w, http.StatusConflict, "conflict", "conflicting operation")
	case errors.Is(err, ErrCredentialStorage):
		writeErr(w, http.StatusUnprocessableEntity, "credential_storage_unavailable", "encrypted credential storage is unavailable; connect without remembering credentials")
	case errors.Is(err, ErrValidation):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "validation failed")
	case errors.Is(err, ErrAPI):
		writeErr(w, http.StatusBadGateway, "upstream_failed", "upstream API failed; coverage incomplete")
	default:
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
	}
}

func decodeBody(r *http.Request, v any) error {
	defer func() { _ = r.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(r.Body, (128<<10)+1))
	if err != nil || len(body) > 128<<10 {
		return ErrValidation
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return ErrValidation
	}
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return ErrValidation
	}
	return nil
}

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	st, err := h.Service.Status(r.Context(), p)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (h *Handler) connect(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Email      string `json:"email"`
		Password   string `json:"password"`
		Region     string `json:"region"`
		DeviceType int    `json:"device_type"`
		Remember   bool   `json:"remember"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	defer func() { req.Password = "" }()
	if req.DeviceType == 0 {
		req.DeviceType = 1
	}
	c, err := h.Service.Connect(r.Context(), p, req.Email, req.Password, req.Region, req.DeviceType, req.Remember)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (h *Handler) disconnect(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	if err := h.Service.Disconnect(r.Context(), p); err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"disconnected": true})
}

func (h *Handler) sync(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	days := defaultTrainingSyncDays
	if r.Body != nil {
		var req struct {
			Days int `json:"days"`
		}
		if err := decodeBody(r, &req); err == nil && req.Days > 0 {
			days = req.Days
		}
	}
	res, err := h.Service.Sync(r.Context(), p, days)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *Handler) listWorkouts(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			limit = n
		}
	}
	rows, err := h.Service.ListSessions(r.Context(), p, limit)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (h *Handler) library(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	rows, err := h.Service.Library(r.Context(), p)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

// current serves the owner's live "current" view: a bounded recent digest
// plus the calendar reservations this account published. Read-only.
func (h *Handler) current(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	days := defaultTrainingSyncDays
	if raw := r.URL.Query().Get("days"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			days = n
		}
	}
	feed, err := h.Service.Current(r.Context(), p, days)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, feed)
}

func (h *Handler) getWorkout(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	id := r.PathValue("id")
	sess, err := h.Service.GetSession(r.Context(), p, id)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sess)
}

func (h *Handler) annotate(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Body string `json:"body"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	a, err := h.Service.AnnotateSession(r.Context(), p, r.PathValue("id"), req.Body)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, a)
}

func (h *Handler) listPlans(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	rows, err := h.Service.ListPlans(r.Context(), p)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (h *Handler) createPlan(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Name      string         `json:"name"`
		Exercises []PlanExercise `json:"exercises"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	pl, err := h.Service.CreatePlan(r.Context(), p, Plan{Name: req.Name, Exercises: req.Exercises})
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, pl)
}

func (h *Handler) updatePlan(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Name      string         `json:"name"`
		Exercises []PlanExercise `json:"exercises"`
		Revision  int            `json:"revision"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	if req.Revision < 1 {
		mapErr(w, ErrValidation)
		return
	}
	pl, err := h.Service.UpdatePlan(r.Context(), p, r.PathValue("id"),
		Plan{Name: req.Name, Exercises: req.Exercises}, req.Revision)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pl)
}

func (h *Handler) deletePlan(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Revision int `json:"revision"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	if err := h.Service.DeletePlan(r.Context(), p, r.PathValue("id"), req.Revision); err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (h *Handler) planVersions(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	rows, err := h.Service.ListPlanVersions(r.Context(), p, r.PathValue("id"))
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (h *Handler) previewPlan(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Date string `json:"date"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	prev, err := h.Service.PublishPreview(r.Context(), p, r.PathValue("id"), strings.TrimSpace(req.Date))
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prev)
}

func (h *Handler) publishPlan(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Date             string `json:"date"`
		ExpectedRevision int    `json:"expected_revision"`
		Authorize        bool   `json:"authorize"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	res, err := h.Service.Publish(r.Context(), p, r.PathValue("id"), strings.TrimSpace(req.Date), req.ExpectedRevision, req.Authorize)
	if err != nil {
		if errors.Is(err, ErrReservationFailed) {
			writeJSON(w, http.StatusBadGateway, map[string]any{
				"code": "reservation_failed", "message": "template was created but calendar reservation failed",
				"result": res,
			})
			return
		}
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *Handler) listPreferences(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	rows, err := h.Service.ListPreferences(r.Context(), p)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (h *Handler) setPreference(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	var req struct {
		Kind    string `json:"kind"`
		Subject string `json:"subject"`
		Value   string `json:"value"`
	}
	if err := decodeBody(r, &req); err != nil {
		mapErr(w, err)
		return
	}
	pref, err := h.Service.SetPreference(r.Context(), p, req.Kind, req.Subject, req.Value)
	if err != nil {
		mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pref)
}
