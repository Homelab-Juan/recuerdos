package health

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
)

// Handler serves the single Health ingestion POST over an
// IngestService, behind an Authenticator seam that resolves the
// already-authenticated owner Principal (in production: per-device
// credential -> binding -> owner user, ADR 0014 D4; in M10.5 tests:
// a deterministic mock resolver).
//
// M10.5 boundary (deliberate): api.Server does NOT call Register.
// Mounting this route in the running server waits for the frozen
// physical schema (layer 4) with an atomic SQLite repository and
// real credential resolution. Until then the handler exists only
// behind tests, so no externally usable endpoint accepts Health
// data without durable, transactionally correct storage. Register
// fails closed (401) when Authenticate is nil.
type Handler struct {
	Service      *IngestService
	Authenticate Authenticator
}

// Authenticator resolves the ingestion principal from the request.
// Any error is reported as the byte-identical generic 401 — there is
// no unknown-vs-revoked-vs-rotated oracle (GV-6j).
type Authenticator func(r *http.Request) (Principal, error)

func (h *Handler) Register(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/health/measurement-events", http.HandlerFunc(h.create))
}

type ackBody struct {
	EventID  string `json:"eventId"`
	Replayed bool   `json:"replayed"`
}

type errBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// writeErr is the single health error writer: generic codes and
// fixed messages only — never payload values, profile fields, refs,
// or another principal's data (§1.3). Bodies deliberately keep the
// implemented {code,message} shape without requestId: GV-6j requires
// byte-identical generic 401s, which a per-request ID would break.
func writeErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errBody{Code: code, Message: message})
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// mapErr translates domain errors to the frozen outcome taxonomy
// (API_CONTRACT §3.6). Messages are fixed strings; internal error
// detail (which may name fields) is never surfaced.
func (h *Handler) mapErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrPayloadTooLarge):
		writeErr(w, http.StatusRequestEntityTooLarge, "payload_too_large", "payload too large")
	case errors.Is(err, ErrMalformed):
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields")
	case errors.Is(err, ErrUnsupportedContractVersion):
		writeErr(w, http.StatusUnprocessableEntity, "unsupported_contract_version", "unsupported contract version")
	case errors.Is(err, ErrUnsupportedUnit):
		writeErr(w, http.StatusUnprocessableEntity, "unsupported_unit", "unsupported unit")
	case errors.Is(err, ErrValidation):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "validation failed")
	case errors.Is(err, ErrIdempotencyReuse):
		writeErr(w, http.StatusConflict, "idempotency_key_reuse", "idempotency key was already used with a different payload")
	case errors.Is(err, ErrIDConflict):
		writeErr(w, http.StatusConflict, "id_conflict", "identifier already exists")
	default:
		writeErr(w, http.StatusInternalServerError, "internal_error", "internal error")
	}
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	// 1. Authentication (generic 401, byte-identical for every
	// failure mode; fail closed with no resolver configured).
	if h.Authenticate == nil || h.Service == nil {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	p, err := h.Authenticate(r)
	if err != nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}

	// 2. Strict decode and size checks. A present Content-Type must
	// be application/json (§1.8); an absent one is tolerated for
	// non-browser mock clients.
	if ct := strings.TrimSpace(r.Header.Get("Content-Type")); ct != "" {
		mt, _, err := mime.ParseMediaType(ct)
		if err != nil || mt != "application/json" {
			h.mapErr(w, ErrMalformed)
			return
		}
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, MaxBodyBytes+1))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	if len(body) > MaxBodyBytes {
		h.mapErr(w, ErrPayloadTooLarge)
		return
	}
	req, err := DecodeRequest(body)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	// Body is authoritative for idempotency: a differing
	// Idempotency-Key header is malformed (ADR 0014 D4).
	if hdr := r.Header.Get("Idempotency-Key"); hdr != "" && hdr != Str(req.EventID) {
		h.mapErr(w, ErrMalformed)
		return
	}

	// 3+. Fingerprint, conflicts, contract gate, attribution,
	// tiered validation, atomic acceptance (service-owned order).
	res, err := h.Service.Ingest(r.Context(), p, req)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	status := http.StatusCreated
	if res.Replayed {
		status = http.StatusOK
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, status, ackBody{EventID: res.EventID, Replayed: res.Replayed})
}
