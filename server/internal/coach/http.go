// http.go — the coach's routes (ADR 0026 S4): owner-scoped, session +
// CSRF like every mutating domain route (the training routes' posture),
// registered from a handler of its own rather than the openGym one — the
// coach is its own seam, and the openGym handler keeps the feed, the
// webhook and the document.
package coach

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"recuerdos/internal/identity"
)

// Handler wires the coach routes. Registered only when both the service
// and the identity seam exist — fail closed, never a mock proposal.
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
	// Reads are session-only like every other GET.
	mux.Handle("GET /api/v1/coach/status", auth(http.HandlerFunc(h.status)))
	mux.Handle("GET /api/v1/coach/proposal", auth(http.HandlerFunc(h.proposal)))
	mux.Handle("GET /api/v1/coach/account", auth(http.HandlerFunc(h.account)))
	// Enqueues are mutations: origin + CSRF + session.
	mux.Handle("POST /api/v1/coach/plan", origin(auth(csrf(http.HandlerFunc(h.plan)))))
	mux.Handle("POST /api/v1/coach/review", origin(auth(csrf(http.HandlerFunc(h.review)))))
	mux.Handle("POST /api/v1/coach/debrief", origin(auth(csrf(http.HandlerFunc(h.debrief)))))
	mux.Handle("POST /api/v1/coach/ask", origin(auth(csrf(http.HandlerFunc(h.ask)))))
	mux.Handle("POST /api/v1/coach/adapt", origin(auth(csrf(http.HandlerFunc(h.adapt)))))
	mux.Handle("POST /api/v1/coach/pending/resolve", origin(auth(csrf(http.HandlerFunc(h.resolve)))))
	mux.Handle("POST /api/v1/coach/undo", origin(auth(csrf(http.HandlerFunc(h.undo)))))
}

const coachMaxBody = 1 << 20 // a running session + intake answers ride in bodies

func principalOr401(w http.ResponseWriter, r *http.Request) *identity.Principal {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return nil
	}
	return p
}

func coachPrincipal(p *identity.Principal) Principal {
	return Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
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

// decodeBody reads a bounded JSON object body.
func decodeBody(w http.ResponseWriter, r *http.Request) (map[string]any, bool) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, coachMaxBody+1))
	if err != nil || len(raw) > coachMaxBody {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return nil, false
	}
	if len(raw) == 0 {
		return map[string]any{}, true
	}
	dec := json.NewDecoder(io.LimitReader(strings.NewReader(string(raw)), coachMaxBody))
	dec.UseNumber()
	var out map[string]any
	if err := dec.Decode(&out); err != nil || out == nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return nil, false
	}
	return out, true
}

// mapEnqueueErr maps the refusal classes to their honest statuses (their
// routes.js HTTP_FOR).
func mapEnqueueErr(w http.ResponseWriter, err error) {
	var ce *CoachError
	if errors.As(err, &ce) {
		status := http.StatusBadRequest
		switch ce.Code {
		case "off":
			status = http.StatusServiceUnavailable
		case "busy":
			status = http.StatusConflict
		case "cap":
			status = http.StatusTooManyRequests
		case "consent":
			status = http.StatusForbidden
		}
		writeErr(w, status, ce.Code, ce.Message)
		return
	}
	writeErr(w, http.StatusInternalServerError, "internal_error", "the coach could not queue the job")
}

func strField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}

func mapField(m map[string]any, key string) map[string]any {
	v, _ := m[key].(map[string]any)
	return v
}

// ---------- enqueue routes ----------

func (h *Handler) plan(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	id, err := h.Service.Enqueue(r.Context(), coachPrincipal(p), EnqueueOptions{
		Kind:   "create",
		Intake: mapField(body, "intake"),
		Lang:   strField(body, "lang"),
		Refine: cutRunes(strField(body, "refine"), h.Service.Cfg.MaxMessageLen),
	})
	enqueueAnswer(w, id, err)
}

func (h *Handler) review(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	id, err := h.Service.Enqueue(r.Context(), coachPrincipal(p), EnqueueOptions{
		Kind: "review",
		Note: cutRunes(strField(body, "note"), h.Service.Cfg.MaxMessageLen),
		Lang: strField(body, "lang"),
	})
	enqueueAnswer(w, id, err)
}

// debrief: one workout, read closely. Nothing to apply — the card is kept
// in the decision log.
func (h *Handler) debrief(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	id, err := h.Service.Enqueue(r.Context(), coachPrincipal(p), EnqueueOptions{
		Kind:      "debrief",
		WorkoutID: cutRunes(strField(body, "workoutId"), 40),
		Lang:      strField(body, "lang"),
	})
	enqueueAnswer(w, id, err)
}

// ask: a question in the chat. Answered in words; the running session
// rides along when there is one, since the server never holds it.
func (h *Handler) ask(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	text := strings.TrimSpace(strField(body, "text"))
	if text == "" {
		writeErr(w, http.StatusBadRequest, "invalid", "a question is required")
		return
	}
	id, err := h.Service.Enqueue(r.Context(), coachPrincipal(p), EnqueueOptions{
		Kind:  "ask",
		Note:  cutRunes(text, h.Service.Cfg.MaxMessageLen),
		Today: mapField(body, "today"),
		Lang:  strField(body, "lang"),
	})
	enqueueAnswer(w, id, err)
}

// adapt: "Ask the coach" on an exercise mid-workout — up to six changes to
// the unfinished part of the session. The running session rides along; the
// server never holds it.
func (h *Handler) adapt(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	today := mapField(body, "today")
	entryF, hasEntry := body["entry"]
	entry := -1
	if hasEntry {
		if n, ok := dfint(entryF); ok {
			entry = n
		}
	}
	entries := dlist(orNil(today)["entries"])
	if today == nil || len(entries) == 0 || entry < 0 || entry >= len(entries) {
		writeErr(w, http.StatusBadRequest, "invalid", "a running workout and one of its exercises are required")
		return
	}
	reason := strField(body, "reason")
	if len(reason) > 16 {
		reason = cutRunes(reason, 16)
	}
	id, err := h.Service.Enqueue(r.Context(), coachPrincipal(p), EnqueueOptions{
		Kind:     "adapt",
		Note:     cutRunes(strings.TrimSpace(strField(body, "text")), h.Service.Cfg.MaxMessageLen),
		Today:    today,
		Focus:    &AdaptFocusIn{Entry: entry, Reason: orDefault(reason, "other")},
		ActiveID: cutRunes(strField(body, "activeId"), 64),
		Lang:     strField(body, "lang"),
	})
	enqueueAnswer(w, id, err)
}

func enqueueAnswer(w http.ResponseWriter, id string, err error) {
	if err != nil {
		mapEnqueueErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"job": map[string]string{"id": id}})
}

// ---------- status / proposal / account ----------

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	out, err := h.Service.Status(r.Context(), coachPrincipal(p))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *Handler) proposal(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	out, err := h.Service.Proposal(r.Context(), coachPrincipal(p))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"proposal": out})
}

func (h *Handler) account(w http.ResponseWriter, r *http.Request) {
	if principalOr401(w, r) == nil {
		return
	}
	writeJSON(w, http.StatusOK, h.Service.Account())
}

// ---------- decisions ----------

type resolveBody struct {
	ID        string
	Accepted  []string
	Rejected  []string
	Dismissed bool
	Schedule  bool
}

func (h *Handler) resolve(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	body, ok := decodeBody(w, r)
	if !ok {
		return
	}
	rb := resolveBody{ID: strField(body, "id")}
	for _, key := range []string{"accepted", "rejected"} {
		var out []string
		for _, v := range dlist(body[key]) {
			if s, ok := v.(string); ok {
				out = append(out, s)
			}
		}
		if key == "accepted" {
			rb.Accepted = out
		} else {
			rb.Rejected = out
		}
	}
	if d, ok := body["dismissed"].(bool); ok {
		rb.Dismissed = d
	}
	if sc, ok := body["schedule"].(bool); ok {
		rb.Schedule = sc
	}
	result, err := h.Service.Resolve(r.Context(), coachPrincipal(p), ResolveRequest{
		ID: rb.ID, Accepted: rb.Accepted, Rejected: rb.Rejected,
		Dismissed: rb.Dismissed, Schedule: rb.Schedule,
	})
	if err != nil {
		var stop *ToolStopError
		if errors.As(err, &stop) {
			// The accepted call ran but the write tool's payload said
			// nothing was saved (saved:false): surface the payload's own
			// honest text, and the pending stands for a retry with
			// settled arguments (xhigh review of 6cb016ed, finding 1).
			writeErr(w, http.StatusConflict, "tool_not_saved", stop.Message)
			return
		}
		writeErr(w, http.StatusInternalServerError, "internal_error", "the coach could not apply the decision")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *Handler) undo(w http.ResponseWriter, r *http.Request) {
	p := principalOr401(w, r)
	if p == nil {
		return
	}
	reverted, err := h.Service.Undo(r.Context(), coachPrincipal(p))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "the coach could not revert")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "reverted": reverted})
}
