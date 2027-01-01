package health

// ADR 0035 v2 HTTP surface: the v2 ingestion POST (same authentication
// seam as v1, amended by ADR 0036 §1: h.Authenticate device credential
// OR first-party session bearer via the identity service, shape-
// selected, fail closed 401) and the owner-scoped session reads. Error
// responses reuse the frozen v1 mapping shape {code,message} via
// writeErr/mapErr/mapSessionErr — no new error vocabulary, no payload
// values, no cross-principal data.

import (
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
)

// createEvent handles POST /api/v1/health/events (contractVersion
// "2.0" only). The authentication seam is byte-identical to the v1
// ingest: any resolution failure is the generic 401; a missing
// resolver or service fails closed the same way. ADR 0036 §1: a
// first-party session bearer is resolved by the identity service's
// session seam (resolveIngestPrincipal), shape-selected against the
// hdev_ device credential with no fall-through.
func (h *Handler) createEvent(w http.ResponseWriter, r *http.Request) {
	// 1. Authentication (generic 401, byte-identical for every failure
	// mode; fail closed with no resolver/service configured).
	if h.Authenticate == nil || h.Events == nil {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	p, sessionAuthed, err := h.resolveIngestPrincipal(w, r)
	if err != nil || p.UserID == "" || p.HouseholdID == "" {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	// ADR 0036 §1: the session path provisions the owner's active
	// binding on their behalf (login-and-go — no pairing ceremony);
	// a provisioning failure fails closed before any ingest. The
	// device path never provisions.
	if sessionAuthed && !h.provisionSessionBinding(w, r, p) {
		return
	}

	// 2. Strict decode and size checks (v1 create precedent: a present
	// Content-Type must be application/json; an absent one is tolerated
	// for non-browser mock clients).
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
	req, err := DecodeEventRequest(body)
	if err != nil {
		h.mapErr(w, err)
		return
	}

	// 3+. Fingerprint/replay classification, contract gate, validation,
	// atomic acceptance (service-owned order).
	res, err := h.Events.Create(r.Context(), p, req)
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

// v2EventDTO renders the stored event exactly as ADR 0035 §4: no
// binding ids, fingerprints, owner ids or audit fields. Arrays are
// always [] (never null); absent timestamps/nullables render as null.
func v2EventDTO(e V2StoredEvent) map[string]any {
	metrics := make([]map[string]any, 0, len(e.Values))
	for _, v := range e.Values {
		metrics = append(metrics, map[string]any{
			"metricId":       v.MetricID,
			"presenceStatus": v.PresenceStatus,
			"value":          v.ValueDecimal,
			"unit":           v.Unit,
		})
	}
	stages := make([]map[string]any, 0, len(e.Stages))
	for _, s := range e.Stages {
		stages = append(stages, map[string]any{
			"stage":    s.Stage,
			"startUtc": s.StartUTC,
			"endUtc":   s.EndUTC,
		})
	}
	return map[string]any{
		"id":              e.ID,
		"contractVersion": e.ContractVersion,
		"kind":            e.Kind,
		"valueClass":      e.ValueClass,
		"originSystem":    e.OriginSystem,
		"acquiredVia":     e.AcquiredVia,
		"timezone":        e.Timezone,
		"offsetSeconds":   e.OffsetSeconds,
		"measuredAtUtc":   e.MeasuredAtUTC,
		"startAtUtc":      e.StartUTC,
		"endAtUtc":        e.EndUTC,
		"localDate":       e.LocalDate,
		"activityType":    e.ActivityType,
		"metrics":         metrics,
		"stages":          stages,
		"receivedAt":      e.ReceivedAt,
	}
}

// parseV2EventFilter parses the optional list query parameters. Invalid
// kind/from/to are 422-class (validation_failed), like every other v1
// health read parameter.
func parseV2EventFilter(q url.Values) (V2EventFilter, error) {
	filter := V2EventFilter{}
	if kind := q.Get("kind"); kind != "" {
		if !v2KindAllowed(kind) {
			return filter, validationf("kind is not a v2 event kind")
		}
		filter.Kind = kind
	}
	if raw := q.Get("from"); raw != "" {
		t, err := parseStrictUTCV2(raw)
		if err != nil {
			return filter, err
		}
		filter.From = &t
	}
	if raw := q.Get("to"); raw != "" {
		t, err := parseStrictUTCV2(raw)
		if err != nil {
			return filter, err
		}
		filter.To = &t
	}
	return filter, nil
}

func (h *Handler) listV2Events(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	filter, err := parseV2EventFilter(r.URL.Query())
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	limit, err := parseHealthLimit(r.URL.Query().Get("limit"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	if limit > v2ListMaxLimit {
		limit = v2ListMaxLimit
	}
	page, next, err := h.Events.List(r.Context(), p, filter, limit, r.URL.Query().Get("cursor"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	events := make([]map[string]any, 0, len(page))
	for _, e := range page {
		events = append(events, v2EventDTO(e))
	}
	var nextCursor any
	if next != "" {
		nextCursor = next
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"events": events, "nextCursor": nextCursor})
}

func (h *Handler) getV2Event(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	e, err := h.Events.EventDetail(r.Context(), p, r.PathValue("id"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, v2EventDTO(e))
}
