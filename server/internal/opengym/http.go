package opengym

import (
	"encoding/json"
	"errors"
	"net/http"

	"recuerdos/internal/identity"
)

// Handler exposes the inbound feed behind the identity principal and
// CSRF seams, like every other mutating domain route. One route, manual
// trigger (the M13 pattern): cron comes later, on measured need.
type Handler struct {
	Feed     *Feed
	Webhook  *WebhookReceiver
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

func (h *Handler) mapErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotConfigured):
		writeErr(w, http.StatusServiceUnavailable, "opengym_unconfigured",
			"no openGym token configured; the feed is inert until the operator sets one")
	case errors.Is(err, ErrNotSynced):
		writeErr(w, http.StatusConflict, "opengym_not_synced",
			"the openGym profile has not synced from a device yet")
	case errors.Is(err, ErrConflictExhausted):
		writeErr(w, http.StatusConflict, "opengym_conflict",
			"the state document moved under the feed twice; run it again")
	default:
		writeErr(w, http.StatusBadGateway, "opengym_unavailable", "openGym did not answer")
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
