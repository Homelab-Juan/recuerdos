// harness_http.go — the M1a Personal AI Harness HTTP surface
// (API_CONTRACT §3.7 conversations/runs, §4.2 run-event SSE; ADR 0027).
// Thin handlers over Runtime: the principal derives from the session in
// every route, idempotency keys ride the header, and the run-event SSE
// replays durable events from Last-Event-ID with dedup. Every route is
// owner-scoped (hidden ≡ missing); payloads stay out of logs and audit.
package ai

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"recuerdos/internal/identity"
	"recuerdos/internal/training"
)

// HarnessHandler exposes the harness runtime over the session seam.
// Registered only when both the runtime and the identity seam exist —
// fail closed, never a mock conversation.
type HarnessHandler struct {
	Runtime  *Runtime
	Identity *identity.Service
}

func (h *HarnessHandler) Register(mux *http.ServeMux) {
	if h.Runtime == nil || h.Identity == nil {
		return
	}
	origin := h.Identity.RequireOrigin
	auth := h.Identity.RequirePrincipal(false)
	csrf := h.Identity.RequireCSRF
	// Reads are session-only like every other GET.
	mux.Handle("GET /api/v1/ai/conversations", auth(http.HandlerFunc(h.listConversations)))
	mux.Handle("GET /api/v1/ai/conversations/{id}", auth(http.HandlerFunc(h.getConversation)))
	mux.Handle("GET /api/v1/ai/conversations/{id}/messages", auth(http.HandlerFunc(h.listMessages)))
	// M1c proposals: the conversation's write proposals (session-only
	// read) and the decision (mutation: Origin + CSRF + the required
	// Idempotency-Key — API_CONTRACT §3.7).
	mux.Handle("GET /api/v1/ai/conversations/{id}/proposals", auth(http.HandlerFunc(h.listProposals)))
	mux.Handle("POST /api/v1/ai/proposals/{id}/resolve", origin(auth(csrf(http.HandlerFunc(h.resolveProposal)))))
	// Mutations carry CSRF + Origin; the run start also requires an
	// Idempotency-Key (API_CONTRACT §1.5/§3.7).
	mux.Handle("POST /api/v1/ai/conversations", origin(auth(csrf(http.HandlerFunc(h.createConversation)))))
	mux.Handle("POST /api/v1/ai/conversations/{id}/runs", origin(auth(csrf(http.HandlerFunc(h.startRun)))))
	mux.Handle("GET /api/v1/ai/runs/{id}", auth(http.HandlerFunc(h.getRun)))
	mux.Handle("POST /api/v1/ai/runs/{id}/cancel", origin(auth(csrf(http.HandlerFunc(h.cancelRun)))))
	// The app run-event SSE (API_CONTRACT §4.2): session-authenticated,
	// CSRF n/a (GET), resumable via Last-Event-ID.
	mux.Handle("GET /api/v1/ai/runs/{id}/events", auth(http.HandlerFunc(h.runEvents)))
}

const harnessBodyLimit = 32_768 // bounded like ask: 2000 runes worst-case JSON

// harnessPrincipal extracts the session principal as the training-domain
// principal every harness store/runtime call takes.
func harnessPrincipal(w http.ResponseWriter, r *http.Request) (training.Principal, bool) {
	p := principalOr401(w, r)
	if p == nil {
		return training.Principal{}, false
	}
	return training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, true
}

// ---------- conversations ----------

type createConversationRequest struct {
	Title string `json:"title,omitempty"`
}

func (h *HarnessHandler) createConversation(w http.ResponseWriter, r *http.Request) {
	var req createConversationRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	conv, err := h.Runtime.CreateConversation(r.Context(), tp, strings.TrimSpace(req.Title))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, conv)
}

func (h *HarnessHandler) listConversations(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	limit := harnessListLimit(r)
	convs, err := h.Runtime.ListConversations(r.Context(), tp, limit)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if convs == nil {
		convs = []AiConversation{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"conversations": convs})
}

func (h *HarnessHandler) getConversation(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	conv, err := h.Runtime.GetConversation(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, conv)
}

func (h *HarnessHandler) listMessages(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	msgs, err := h.Runtime.ListMessages(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if msgs == nil {
		msgs = []AiMessage{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

// harnessListLimit reads an optional ?limit= (clamped 1..200, default
// 50). Malformed or absent values fall back to the default, never a 400:
// the list is a read, and the clamp is the contract.
func harnessListLimit(r *http.Request) int {
	v := strings.TrimSpace(r.URL.Query().Get("limit"))
	if v == "" {
		return 50
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 50
	}
	if n < 1 {
		return 1
	}
	if n > 200 {
		return 200
	}
	return n
}

// ---------- runs ----------

type startRunRequest struct {
	Content string `json:"content"`
}

func (h *HarnessHandler) startRun(w http.ResponseWriter, r *http.Request) {
	var req startRunRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	run, err := h.Runtime.StartRun(r.Context(), tp, StartRunInput{
		ConversationID: r.PathValue("id"),
		Content:        req.Content,
		IdempotencyKey: idemKey,
	})
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, run)
}

func (h *HarnessHandler) getRun(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	run, err := h.Runtime.GetRun(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (h *HarnessHandler) cancelRun(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	run, err := h.Runtime.CancelRun(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

// ---------- proposals (ADR 0027 M1c) ----------

func (h *HarnessHandler) listProposals(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	limit := harnessListLimit(r)
	props, err := h.Runtime.ListProposals(r.Context(), tp, r.PathValue("id"), limit)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if props == nil {
		props = []AiProposal{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"proposals": props})
}

type resolveProposalRequest struct {
	Accepted []string `json:"accepted"`
	Rejected []string `json:"rejected"`
}

func (h *HarnessHandler) resolveProposal(w http.ResponseWriter, r *http.Request) {
	var req resolveProposalRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	out, err := h.Runtime.ResolveProposal(r.Context(), tp, ResolveProposalInput{
		ProposalID:     r.PathValue("id"),
		Accepted:       req.Accepted,
		Rejected:       req.Rejected,
		IdempotencyKey: idemKey,
	})
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// ---------- run-event SSE (API_CONTRACT §4.2) ----------

// runEvents streams one run's durable, ordered events. On connect the
// server replays everything after Last-Event-ID (the client's watermark),
// then tails live events until a terminal event or the client leaves.
// Event ids are "<runID>:<seq>" (AiRunEvent.SSEID); the payload is the
// event's authorized JSON. A dropped live frame is honest — the client
// resyncs via Last-Event-ID replay; the database is the durability
// contract, the stream the optimization (the §4.1 rule).
func (h *HarnessHandler) runEvents(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	runID := r.PathValue("id")
	events, unsub, err := h.Runtime.Subscribe(r.Context(), tp, runID, r.Header.Get("Last-Event-ID"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	defer unsub()

	hh := w.Header()
	hh.Set("Content-Type", "text/event-stream")
	hh.Set("Cache-Control", "no-store")
	hh.Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)
	rc := http.NewResponseController(w)

	for ev := range events {
		payload := ev.Payload
		if len(payload) == 0 {
			payload = json.RawMessage(`{}`)
		}
		fmt.Fprintf(w, "id: %s\nevent: %s\ndata: %s\n\n",
			ev.SSEID(), ev.EventType, string(payload))
		if ferr := rc.Flush(); ferr != nil {
			return // the client is gone; the subscriber context ends too
		}
	}
}

// mapHarnessErr maps harness-domain errors to their honest HTTP shapes:
// hidden ≡ missing (404), busy (409), idempotency (400/409), validation
// (422), unconfigured/unavailable (503 — the AI-disabled app keeps
// working), anything else 500.
func mapHarnessErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrConversationNotFound),
		errors.Is(err, ErrRunNotFound),
		errors.Is(err, ErrMessageNotFound),
		errors.Is(err, ErrSnapshotNotFound),
		errors.Is(err, ErrProposalNotFound):
		writeErr(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, ErrConversationBusy):
		writeErr(w, http.StatusConflict, "conversation_busy", "this conversation already has an active run")
	case errors.Is(err, ErrProposalStale):
		writeErr(w, http.StatusConflict, "proposal_stale", "the proposal's run retracted — retry starts a new run")
	case errors.Is(err, ErrProposalResolved):
		writeErr(w, http.StatusConflict, "proposal_resolved", "every change of this proposal is already decided")
	case errors.Is(err, ErrIdempotencyReuse):
		writeErr(w, http.StatusConflict, "idempotency_key_reuse", "idempotency key was already used with a different payload")
	case errors.Is(err, ErrIdempotencyKeyReq):
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
	case errors.Is(err, ErrValidation):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", err.Error())
	case errors.Is(err, ErrProviderUnconfigured):
		writeErr(w, http.StatusServiceUnavailable, "provider_unconfigured", "the harness provider is not configured on this instance")
	case errors.Is(err, ErrHarnessUnavailable), errors.Is(err, errTrainingUnavailable):
		writeErr(w, http.StatusServiceUnavailable, "harness_unavailable", "the harness store or the training registry is not available")
	default:
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
	}
}
