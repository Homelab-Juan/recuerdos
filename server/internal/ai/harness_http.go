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
	// The reload/bootstrap read (ADR 0032 D6): ONE consistent snapshot
	// (conversation + transcript + proposals + resume cursor) — no
	// second request determines the resume point.
	mux.Handle("GET /api/v1/ai/conversations/{id}/snapshot", auth(http.HandlerFunc(h.getConversationSnapshot)))
	mux.Handle("GET /api/v1/ai/conversations/{id}/messages", auth(http.HandlerFunc(h.listMessages)))
	// M1c proposals: the conversation's write proposals (session-only
	// read) and the decision (mutation: Origin + CSRF + the required
	// Idempotency-Key — API_CONTRACT §3.7).
	mux.Handle("GET /api/v1/ai/conversations/{id}/proposals", auth(http.HandlerFunc(h.listProposals)))
	mux.Handle("POST /api/v1/ai/proposals/{id}/resolve", origin(auth(csrf(http.HandlerFunc(h.resolveProposal)))))
	// Mutations carry CSRF + Origin; the run start also requires an
	// Idempotency-Key (API_CONTRACT §1.5/§3.7).
	mux.Handle("POST /api/v1/ai/conversations", origin(auth(csrf(http.HandlerFunc(h.createConversation)))))
	// The conversation's rename/archive (ADR 0032 D1): a mutation —
	// Origin + CSRF, no idempotency key (the body IS the change; a
	// replayed archive/rename is idempotent by state).
	mux.Handle("PATCH /api/v1/ai/conversations/{id}", origin(auth(csrf(http.HandlerFunc(h.updateConversation)))))
	mux.Handle("POST /api/v1/ai/conversations/{id}/runs", origin(auth(csrf(http.HandlerFunc(h.startRun)))))
	mux.Handle("GET /api/v1/ai/runs/{id}", auth(http.HandlerFunc(h.getRun)))
	mux.Handle("POST /api/v1/ai/runs/{id}/cancel", origin(auth(csrf(http.HandlerFunc(h.cancelRun)))))
	// The M7 explicit answer-review trigger (ADR 0027 D6): payload-free,
	// no Idempotency-Key — the target IS the key (an ok record replays,
	// a failed/absent one re-enqueues; recorded).
	mux.Handle("POST /api/v1/ai/runs/{id}/review", origin(auth(csrf(http.HandlerFunc(h.requestRunReview)))))
	// The M4 acknowledgment gate (ADR 0029 D3): payload-free, no
	// idempotency key — idempotent BY STATE (a repeat stamps nothing).
	mux.Handle("POST /api/v1/ai/runs/{id}/acknowledge-warnings", origin(auth(csrf(http.HandlerFunc(h.acknowledgeWarnings)))))
	// The app run-event SSE (API_CONTRACT §4.2): session-authenticated,
	// CSRF n/a (GET), resumable via Last-Event-ID.
	mux.Handle("GET /api/v1/ai/runs/{id}/events", auth(http.HandlerFunc(h.runEvents)))
	// M3 memory (ADR 0028; API_CONTRACT §3.7): the review queue + the
	// asserted items (session-only reads); the direct declaration
	// (mutation: Origin + CSRF — no idempotency key, the
	// createConversation precedent); the decisions (approve/reject/
	// revise: Origin + CSRF + the required Idempotency-Key); the
	// deletions (memory + conversation: Origin + CSRF; the memory
	// deletion also carries the key — it is a decision-shaped mutation,
	// the conversation deletion is not).
	mux.Handle("GET /api/v1/ai/memory", auth(http.HandlerFunc(h.listMemory)))
	mux.Handle("POST /api/v1/ai/memory", origin(auth(csrf(http.HandlerFunc(h.createMemory)))))
	mux.Handle("GET /api/v1/ai/memory/{id}", auth(http.HandlerFunc(h.getMemory)))
	mux.Handle("POST /api/v1/ai/memory/{id}/approve", origin(auth(csrf(http.HandlerFunc(h.approveMemory)))))
	mux.Handle("POST /api/v1/ai/memory/{id}/reject", origin(auth(csrf(http.HandlerFunc(h.rejectMemory)))))
	mux.Handle("POST /api/v1/ai/memory/{id}/revise", origin(auth(csrf(http.HandlerFunc(h.reviseMemory)))))
	mux.Handle("DELETE /api/v1/ai/memory/{id}", origin(auth(csrf(http.HandlerFunc(h.deleteMemory)))))
	mux.Handle("DELETE /api/v1/ai/conversations/{id}", origin(auth(csrf(http.HandlerFunc(h.deleteConversation)))))
	// M4 skills (ADR 0027 D5, ADR 0029 D2): the installed advisory
	// skills' metadata — session-only read. No upload/execution
	// endpoint exists (the skills ship with the binary; a managed
	// install would ride a later slice).
	mux.Handle("GET /api/v1/ai/skills", auth(http.HandlerFunc(h.listSkills)))
	// M6 MCP admin (ADR 0027 D4; the owner's decision 2026-12-30):
	// OWNER-ONLY routes — the operator is the instance's owner, the
	// partner's view is hidden ≡ missing (the household invitation
	// precedent's owner middleware). The allowlist is runtime config
	// (migration 00026, no restart); PUT upserts by name, DELETE
	// removes. The credential is write-only: never returned, never
	// logged (has_credential is the honest metadata).
	owner := h.Identity.RequirePrincipal(true)
	mux.Handle("GET /api/v1/ai/admin/mcp-servers", owner(http.HandlerFunc(h.listMCPServers)))
	mux.Handle("PUT /api/v1/ai/admin/mcp-servers/{name}", origin(owner(csrf(http.HandlerFunc(h.upsertMCPServer)))))
	mux.Handle("DELETE /api/v1/ai/admin/mcp-servers/{name}", origin(owner(csrf(http.HandlerFunc(h.deleteMCPServer)))))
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

// harnessConversationStatus validates the ?status= filter (ADR 0032
// D1): active (the default), archived or all. An absent/empty value is
// the active default; anything else is an honest validation error, never
// a silently different list.
func harnessConversationStatus(r *http.Request) (string, bool) {
	v := strings.TrimSpace(r.URL.Query().Get("status"))
	if v == "" {
		return ConversationStatusActive, true
	}
	switch v {
	case ConversationStatusActive, ConversationStatusArchived, ConversationStatusAll:
		return v, true
	}
	return "", false
}

func (h *HarnessHandler) listConversations(w http.ResponseWriter, r *http.Request) {
	status, ok := harnessConversationStatus(r)
	if !ok {
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed",
			"status must be one of active/archived/all")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	limit := harnessListLimit(r)
	convs, err := h.Runtime.ListConversations(r.Context(), tp, limit, status)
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

// updateConversationRequest is the PATCH wire shape (ADR 0032 D1): the
// pointers make "absent" and "present" distinct — at least one field is
// required, and an explicit archived:false restores. DisallowUnknownFields
// closes the body like every other harness mutation.
type updateConversationRequest struct {
	Title    *string `json:"title"`
	Archived *bool   `json:"archived"`
}

func (h *HarnessHandler) updateConversation(w http.ResponseWriter, r *http.Request) {
	var req updateConversationRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	if req.Title == nil && req.Archived == nil {
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed",
			"at least one of title/archived is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	conv, err := h.Runtime.UpdateConversation(r.Context(), tp, r.PathValue("id"), req.Title, req.Archived)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, conv)
}

// getConversationSnapshot serves the reload/bootstrap read (ADR 0032
// D6): one consistent SQLite read snapshot — conversation, messages,
// proposals, the run to resume (latest active, else latest; nullable),
// its latest durable SSE id (the resume cursor, empty when the run has
// no events) and the transcript high-water mark.
func (h *HarnessHandler) getConversationSnapshot(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	snap, err := h.Runtime.ConversationSnapshot(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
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

// requestRunReview is the M7 explicit answer-review trigger's route
// (ADR 0027 D6): payload-free (no body — the target is the path), no
// Idempotency-Key (the target IS the key — recorded). A completed
// run's review is delegated to the queue: 202 {queued: true} while the
// review is absent/failed (the honest retry), 200 {queued: false}
// when an ok record replays. The review arrives as a background
// result on the run DTO (GET /ai/runs/{id}) — the run never blocks
// on it.
func (h *HarnessHandler) requestRunReview(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	rec, queued, err := h.Runtime.RequestRunReview(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if queued {
		writeJSON(w, http.StatusAccepted, map[string]any{"review": nil, "queued": true})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"review": rec, "queued": false})
}

// acknowledgeWarnings is the M4 acknowledgment gate's route
// (ADR 0029 D3): payload-free (no body — the acknowledgment carries
// no data), no Idempotency-Key (idempotent BY STATE: a run without
// warnings, or one already acknowledged, returns unchanged), and the
// response is the updated run (the client reads the stamped
// warnings_acknowledged_at from it). The write-proposal gate reads the
// same state, so an ack made while the run is active unblocks its
// subsequent write calls.
func (h *HarnessHandler) acknowledgeWarnings(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	run, err := h.Runtime.AcknowledgeWarnings(r.Context(), tp, r.PathValue("id"))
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
	// The M7 review record rides the decision response too (the record
	// stands across the decision; absent ≡ not yet reviewed).
	h.Runtime.attachProposalReview(r.Context(), tp, &out.Proposal)
	writeJSON(w, http.StatusOK, out)
}

// ---------- memory (ADR 0028 M3) ----------

// MemoryLitestreamDisclosure is the EXACT deletion disclosure (§6/
// Litestream): asserted wherever deletion is offered (the openapi
// descriptions, the UI confirmations, the docs) — live deletion is
// immediate; a restore within retention may resurrect the deleted data.
// The physical-purge policy stays open (the ADR's open decision).
const MemoryLitestreamDisclosure = "removed from live state immediately; remains in backup history until retention expires and may reappear after restore within that window."

// memoryWriteRequest is the wire shape of the direct declaration and
// the owner's edit (snake_case, the harness resources' convention).
// Dates are YYYY-MM-DD; visibility/confidence are the direct path's
// declarations (the revise path keeps the old row's visibility —
// server-stamped).
type memoryWriteRequest struct {
	TopicKey    string         `json:"topic_key"`
	Kind        string         `json:"kind"`
	Statement   string         `json:"statement"`
	Details     map[string]any `json:"details,omitempty"`
	DomainScope string         `json:"domain_scope,omitempty"`
	EntityRefs  []string       `json:"entity_refs,omitempty"`
	ValidFrom   *string        `json:"valid_from,omitempty"`
	ValidUntil  *string        `json:"valid_until,omitempty"`
	Visibility  string         `json:"visibility,omitempty"`
	Confidence  *string        `json:"confidence,omitempty"`
}

// memoryInput converts the wire shape into the store's creation input
// (the date parsing + the store's validation boundary do the rest).
func (req memoryWriteRequest) memoryInput() (MemoryItemInput, error) {
	in := MemoryItemInput{
		TopicKey: req.TopicKey, Kind: req.Kind, Statement: req.Statement,
		Details: req.Details, DomainScope: req.DomainScope, EntityRefs: req.EntityRefs,
		Visibility: req.Visibility, Confidence: req.Confidence,
	}
	var perr error
	in.ValidFrom, perr = parseMemoryDate("valid_from", req.ValidFrom)
	if perr != nil {
		return MemoryItemInput{}, perr
	}
	in.ValidUntil, perr = parseMemoryDate("valid_until", req.ValidUntil)
	if perr != nil {
		return MemoryItemInput{}, perr
	}
	return in, nil
}

// decodeMemoryRequest decodes one bounded JSON body (DisallowUnknownFields
// — the wire shape is the contract).
func decodeMemoryRequest(w http.ResponseWriter, r *http.Request) (memoryWriteRequest, bool) {
	var req memoryWriteRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return req, false
	}
	return req, true
}

func (h *HarnessHandler) listMemory(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	items, err := h.Runtime.ListMemory(r.Context(), tp, harnessListLimit(r))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if items == nil {
		items = []AiMemoryItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"memory": items})
}

func (h *HarnessHandler) createMemory(w http.ResponseWriter, r *http.Request) {
	req, ok := decodeMemoryRequest(w, r)
	if !ok {
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	in, err := req.memoryInput()
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	item, err := h.Runtime.CreateMemoryItem(r.Context(), tp, in)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (h *HarnessHandler) getMemory(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	item, err := h.Runtime.GetMemory(r.Context(), tp, r.PathValue("id"))
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *HarnessHandler) approveMemory(w http.ResponseWriter, r *http.Request) {
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	item, err := h.Runtime.ApproveMemory(r.Context(), tp, r.PathValue("id"), idemKey)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *HarnessHandler) rejectMemory(w http.ResponseWriter, r *http.Request) {
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	item, err := h.Runtime.RejectMemory(r.Context(), tp, r.PathValue("id"), idemKey)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *HarnessHandler) reviseMemory(w http.ResponseWriter, r *http.Request) {
	req, ok := decodeMemoryRequest(w, r)
	if !ok {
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
	in, err := req.memoryInput()
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	item, err := h.Runtime.ReviseMemory(r.Context(), tp, r.PathValue("id"), in, idemKey)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *HarnessHandler) deleteMemory(w http.ResponseWriter, r *http.Request) {
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	item, err := h.Runtime.DeleteMemory(r.Context(), tp, r.PathValue("id"), idemKey)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *HarnessHandler) deleteConversation(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	if err := h.Runtime.DeleteConversation(r.Context(), tp, r.PathValue("id")); err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// ---------- skills (ADR 0027 D5, ADR 0029 D2 — M4) ----------

// listSkills serves the installed agentskills.io-format skills'
// METADATA (name/description/argument-hint + provenance/version/
// license). The advisory instruction body is not served: it rides the
// runs' injected block, and the route is the catalog, not an execution
// surface (no upload/execution endpoint — API_CONTRACT §3.7).
func (h *HarnessHandler) listSkills(w http.ResponseWriter, r *http.Request) {
	if _, ok := harnessPrincipal(w, r); !ok {
		return
	}
	skills := h.Runtime.skills.List()
	if skills == nil {
		skills = []AiSkill{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"skills": skills})
}

// ---------- MCP admin (ADR 0027 D4 M6) ----------

// listMCPServers serves the owner's allowlist (owner-only by the
// route's middleware). The credential never rides: has_credential is
// the honest metadata.
func (h *HarnessHandler) listMCPServers(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	servers, err := h.Runtime.ListMCPServers(r.Context(), tp)
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	if servers == nil {
		servers = []MCPServerDTO{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"servers": servers})
}

// upsertMCPServer upserts one allowlist entry BY NAME (the PUT
// semantic — no idempotency key: PUT is idempotent by definition; the
// audit records each call). The body carries url (required) +
// credential (optional — omitted keeps the stored one, write-only) +
// enabled (optional — absent keeps/creates enabled). Name validation
// (non-empty, bounded, no "__") and URL validation (http(s) — stdio is
// rejected at the door) live in the store (one validation path).
func (h *HarnessHandler) upsertMCPServer(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	var body struct {
		URL        string `json:"url"`
		Credential string `json:"credential"`
		Enabled    *bool  `json:"enabled"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, harnessBodyLimit))
	if err := dec.Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	dto, err := h.Runtime.UpsertMCPServer(r.Context(), tp, MCPServerInput{
		Name:       r.PathValue("name"),
		URL:        body.URL,
		Credential: body.Credential,
		Enabled:    body.Enabled,
	}, h.Runtime.now())
	if err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dto)
}

// deleteMCPServer removes one allowlist entry (hidden ≡ missing: an
// unknown name is 404, never a silent success). The run's tool set
// picks the removal up at the next run start — the plane re-lists from
// the allowlist; nothing is replayed.
func (h *HarnessHandler) deleteMCPServer(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	if err := h.Runtime.DeleteMCPServer(r.Context(), tp, r.PathValue("name"), h.Runtime.now()); err != nil {
		mapHarnessErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// ---------- run-event SSE (API_CONTRACT §4.2) ----------

// runEvents streams one run's durable, ordered events. On connect the
// server replays everything after the resume cursor, then tails live
// events until a terminal event or the client leaves. The cursor is the
// Last-Event-ID header when present; otherwise the ?after= query
// parameter (an event id or a bare numeric seq — ADR 0032 D6: browsers
// cannot set Last-Event-ID on a fresh EventSource, so the initial
// connection passes the snapshot's cursor). Both normalize into the same
// durable strict-after replay path — no duplicates, no gaps. Event ids
// are "<runID>:<seq>" (AiRunEvent.SSEID); the payload is the event's
// authorized JSON. A dropped live frame is honest — the client resyncs
// via Last-Event-ID replay; the database is the durability contract, the
// stream the optimization (the §4.1 rule). A disconnect only detaches
// the observer: the server run survives it (only cancel cancels).
func (h *HarnessHandler) runEvents(w http.ResponseWriter, r *http.Request) {
	tp, ok := harnessPrincipal(w, r)
	if !ok {
		return
	}
	runID := r.PathValue("id")
	cursor := r.Header.Get("Last-Event-ID")
	if strings.TrimSpace(cursor) == "" {
		cursor = r.URL.Query().Get("after")
	}
	events, unsub, err := h.Runtime.Subscribe(r.Context(), tp, runID, cursor)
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
	// Flush the response header immediately: a resume whose cursor is
	// already at (or past) the run's terminal event carries ZERO frames —
	// without the flush the client would never learn the stream is open
	// and empty (the honest "nothing after your watermark" state).
	if ferr := rc.Flush(); ferr != nil {
		return
	}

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
		errors.Is(err, ErrProposalNotFound),
		errors.Is(err, ErrMemoryNotFound),
		errors.Is(err, ErrMCPServerNotFound),
		errors.Is(err, ErrReviewNotFound):
		writeErr(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, ErrConversationBusy):
		writeErr(w, http.StatusConflict, "conversation_busy", "this conversation already has an active run")
	case errors.Is(err, ErrConversationArchived):
		writeErr(w, http.StatusConflict, "conversation_archived", "this conversation is archived — restore it to start a new run")
	case errors.Is(err, ErrRunNotReviewable):
		writeErr(w, http.StatusConflict, "run_not_reviewable", "only a completed run's answer carries a review")
	case errors.Is(err, ErrMemoryNotDecidable):
		writeErr(w, http.StatusConflict, "memory_not_decidable", "the memory item is not decidable in its current state")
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
