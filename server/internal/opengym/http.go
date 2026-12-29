package opengym

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"recuerdos/internal/identity"
)

// Handler exposes the inbound feed behind the identity principal and
// CSRF seams, like every other mutating domain route. One route, manual
// trigger (the M13 pattern): cron comes later, on measured need.
//
// The Doc field is the ADR 0026 S2 engine: the owner-scoped trainingdoc
// routes over the state document the engine owns. Registered only when
// both the engine and the identity seam exist — fail closed, never a
// mock document.
type Handler struct {
	Feed     *Feed
	Webhook  *WebhookReceiver
	Doc      *DocEngine
	Identity *identity.Service
}

func (h *Handler) Register(mux *http.ServeMux) {
	// The feed is owner-scoped: session + CSRF + origin like every
	// mutating domain route.
	if h.Feed != nil && h.Identity != nil {
		origin := h.Identity.RequireOrigin
		auth := h.Identity.RequirePrincipal(false)
		csrf := h.Identity.RequireCSRF
		mux.Handle("POST /api/v1/integrations/opengym/feed",
			origin(auth(csrf(http.HandlerFunc(h.feed)))))
	}
	// The webhook is machine-to-machine: the signature IS the auth, so no
	// session, no CSRF, no origin check — and no dependency on the feed.
	if h.Webhook != nil {
		mux.Handle("POST /api/v1/integrations/opengym/webhook",
			http.HandlerFunc(h.deliver))
	}
	// The engine's document routes (ADR 0026 D2): reads are session-only
	// like every other GET; writes carry origin + CSRF like every other
	// mutation.
	if h.Doc != nil && h.Identity != nil {
		origin := h.Identity.RequireOrigin
		auth := h.Identity.RequirePrincipal(false)
		csrf := h.Identity.RequireCSRF
		mux.Handle("GET /api/v1/trainingdoc/state", auth(http.HandlerFunc(h.docState)))
		mux.Handle("PUT /api/v1/trainingdoc/state",
			origin(auth(csrf(http.HandlerFunc(h.docWrite)))))
	}
}

func (h *Handler) deliver(w http.ResponseWriter, r *http.Request) {
	raw, err := readWebhookBody(r.Body)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "webhook body unreadable")
		return
	}
	report, err := h.Webhook.Handle(r.Context(), r.Header.Get("X-OpenGym-Signature"), raw)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotConfigured):
			writeErr(w, http.StatusServiceUnavailable, "opengym_unconfigured",
				"no openGym webhook secret configured")
		case errors.Is(err, ErrBadSignature):
			writeErr(w, http.StatusUnauthorized, "bad_signature", "signature did not verify")
		case errors.Is(err, ErrUnknownEvent):
			writeErr(w, http.StatusUnprocessableEntity, "unknown_event",
				"event type outside the version-1 vocabulary")
		default:
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		}
		return
	}
	writeJSON(w, http.StatusOK, report)
}

func (h *Handler) feed(w http.ResponseWriter, r *http.Request) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	report, err := h.Feed.Run(r.Context(), Principal{UserID: p.UserID, HouseholdID: p.HouseholdID})
	if err != nil {
		h.mapErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// docMaxBody bounds a document write: the state document carries the
// whole history (the CLI's own read limit is of the same order).
const docMaxBody = 16 << 20

type docStateResponse struct {
	State json.RawMessage `json:"state"`
	Rev   int             `json:"rev"`
}

type docWriteRequest struct {
	State   json.RawMessage `json:"state"`
	BaseRev *int            `json:"baseRev"`
}

// docState answers the principal's document and the revision to write
// over: { state, rev }, state null while the document is empty.
func (h *Handler) docState(w http.ResponseWriter, r *http.Request) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	snap, err := h.Doc.Load(r.Context(), Principal{UserID: p.UserID, HouseholdID: p.HouseholdID})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	state := snap.Doc
	if !snap.Exists || len(state) == 0 {
		state = nil // an empty document reads as null, like the pod's
	}
	writeJSON(w, http.StatusOK, docStateResponse{State: state, Rev: snap.Rev})
}

// docWrite applies one owner write over the revision it read:
// 200 { rev, unchanged } or 409 carrying the current revision and
// document (the token route's conflict shape).
func (h *Handler) docWrite(w http.ResponseWriter, r *http.Request) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, docMaxBody+1))
	if err != nil || len(raw) > docMaxBody {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	var req docWriteRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return
	}
	res, conf, err := h.Doc.Write(r.Context(),
		Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, req.State, req.BaseRev)
	if err != nil {
		switch {
		case errors.Is(err, ErrBaseRevRequired):
			writeErr(w, http.StatusBadRequest, "base_rev_required",
				"baseRev required: write over the revision you read")
		case errors.Is(err, ErrStateNotObject), errors.Is(err, ErrInvalidList):
			writeErr(w, http.StatusBadRequest, "invalid_state",
				"state must be an object whose workouts and routines are lists or null")
		default:
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		}
		return
	}
	if conf != nil {
		writeJSON(w, http.StatusConflict, map[string]any{
			"code":    "conflict",
			"message": "the document moved; write over the current revision",
			"rev":     conf.Rev,
			"state":   conf.State, // nil marshals as null: an empty document
		})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *Handler) mapErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotConfigured):
		writeErr(w, http.StatusServiceUnavailable, "opengym_unconfigured",
			"the feed has no source wired (engine or weight)")
	case errors.Is(err, ErrNotSynced):
		writeErr(w, http.StatusConflict, "opengym_not_synced",
			"the training document has no owner or content yet")
	case errors.Is(err, ErrConflictExhausted):
		writeErr(w, http.StatusConflict, "opengym_conflict",
			"the state document moved under the feed twice; run it again")
	default:
		writeErr(w, http.StatusBadGateway, "opengym_unavailable",
			"the training document could not be read or written")
	}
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
