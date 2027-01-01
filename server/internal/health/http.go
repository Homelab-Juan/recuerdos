package health

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"recuerdos/internal/identity"
)

// Handler serves the Health ingestion POSTs (ADR 0036 §1: device-
// credential seam plus first-party session-bearer auth on the same
// routes), the pairing-token exchange (native app, no session), and —
// only when Identity is wired — the session-authenticated pairing
// management and owner-scoped read routes (M10.6).
//
// Mounting boundary: api.Server registers this handler only with the
// production SQLite repository and the real DeviceService credential
// resolver. Register fails closed (byte-identical generic 401) when
// Authenticate is nil; the ingest session path fails closed when
// Identity is nil; session routes are not registered at all
// without Identity, so no mock/test authenticator path exists in a
// production-shaped server.
type Handler struct {
	Service      *IngestService
	Authenticate Authenticator
	Devices      *DeviceService
	Reads        *ReadService
	Cloud        *CloudService
	// Events is the ADR 0035 v2 health-events service (new additive
	// route POST /api/v1/health/events + owner-scoped reads). Nil
	// fails closed: the ingest POST answers the generic 401 and the
	// session read routes are not registered at all.
	Events   *EventsService
	Identity *identity.Service
}

// Authenticator resolves the ingestion principal from the request.
// Any error is reported as the byte-identical generic 401 — there is
// no unknown-vs-revoked-vs-rotated oracle (GV-6j). Since ADR 0036 §1
// this is the DEVICE-credential half of the ingest auth seam; a
// first-party session bearer is resolved by the identity service
// instead (see resolveIngestPrincipal).
type Authenticator func(r *http.Request) (Principal, error)

// errIngestSessionUnresolved fails closed when the identity service
// returned no principal for a session bearer (defensive: the identity
// contract is to return ErrUnauthenticated on every session failure).
// The ingest handlers render it as the byte-identical generic 401.
var errIngestSessionUnresolved = errors.New("session principal unresolved")

func (h *Handler) Register(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/health/measurement-events", http.HandlerFunc(h.create))
	// ADR 0035 v2 ingest: same auth seam as the v1 route above —
	// ADR 0036 §1 device-credential OR first-party session bearer,
	// shape-selected; fails closed (generic 401) without
	// resolver/service (and the session path without Identity).
	mux.Handle("POST /api/v1/health/events", http.HandlerFunc(h.createEvent))
	if h.Devices != nil {
		mux.Handle("POST /api/v1/health/pairing-tokens/exchange", http.HandlerFunc(h.exchangePairing))
	}
	if h.Identity != nil {
		origin := h.Identity.RequireOrigin
		auth := h.Identity.RequirePrincipal(false)
		csrf := h.Identity.RequireCSRF
		if h.Devices != nil {
			mux.Handle("POST /api/v1/health/pairing-tokens", origin(auth(csrf(http.HandlerFunc(h.createPairingToken)))))
			mux.Handle("GET /api/v1/health/device", auth(http.HandlerFunc(h.deviceStatus)))
			mux.Handle("DELETE /api/v1/health/device", origin(auth(csrf(http.HandlerFunc(h.revokeDevice)))))
		}
		if h.Reads != nil {
			mux.Handle("GET /api/v1/health/measurement-events", auth(http.HandlerFunc(h.listEvents)))
			mux.Handle("GET /api/v1/health/measurement-events/{id}", auth(http.HandlerFunc(h.getEvent)))
			mux.Handle("DELETE /api/v1/health/measurement-events/{id}", origin(auth(csrf(http.HandlerFunc(h.deleteEvent)))))
			mux.Handle("GET /api/v1/health/measurements", auth(http.HandlerFunc(h.listMeasurements)))
		}
		// ADR 0035 v2 owner-scoped reads: session-only, registered only
		// with a real identity service AND the v2 service.
		if h.Events != nil {
			mux.Handle("GET /api/v1/health/events", auth(http.HandlerFunc(h.listV2Events)))
			mux.Handle("GET /api/v1/health/events/{id}", auth(http.HandlerFunc(h.getV2Event)))
		}
		if h.Cloud != nil {
			mux.Handle("POST /api/v1/health/okok/login-preview", origin(auth(csrf(http.HandlerFunc(h.okokPreview)))))
			mux.Handle("POST /api/v1/health/okok/link", origin(auth(csrf(http.HandlerFunc(h.okokLink)))))
			mux.Handle("GET /api/v1/health/okok/link", auth(http.HandlerFunc(h.okokStatus)))
			mux.Handle("DELETE /api/v1/health/okok/link", origin(auth(csrf(http.HandlerFunc(h.okokUnlink)))))
			mux.Handle("POST /api/v1/health/okok/sync", origin(auth(csrf(http.HandlerFunc(h.okokSync)))))
		}
	}
}

func sessionPrincipal(r *http.Request) (Principal, bool) {
	p := identity.PrincipalFromContext(r.Context())
	if p == nil || p.UserID == "" || p.HouseholdID == "" {
		return Principal{}, false
	}
	return Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, true
}

// resolveIngestPrincipal resolves the ingestion principal for the two
// ingest routes (ADR 0036 §1). The Authorization header SHAPE selects
// the path and there is no fall-through between modes:
//
//   - A well-formed `Bearer hdev_…` credential — and, unchanged, an
//     absent or malformed header — goes to the existing device-
//     credential resolver; every failure there is the byte-identical
//     generic 401 the caller writes (GV-6j invariant).
//   - Any other well-formed bearer token is a first-party session
//     credential and is resolved by the identity service's own session
//     seam — the same PrincipalFromRequest the RequirePrincipal
//     middleware uses; no session logic is duplicated here. A session
//     bearer is never retried on the device resolver and an hdev_
//     credential is never retried on the session seam.
//
// An invalid session bearer fails closed with the identity service's
// own semantics: unknown, revoked, expired and malformed sessions are
// all ErrUnauthenticated, which RequirePrincipal renders as a generic
// 401 whose body is byte-identical to the health generic 401 the
// caller writes — no unknown-vs-revoked oracle is introduced. w is
// threaded through because PrincipalFromRequest may emit the session
// rotation header (X-Recuerdos-Session-Token), exactly as on every
// other bearer-authenticated route.
//
// The session path exists only with the identity service wired: with
// Identity nil it is unavailable and the request stays on the unchanged
// device path, which fails closed on any non-hdev_ token with the same
// byte-identical generic 401 (as today). Cookie sessions are never
// consulted on ingest routes (ADR 0036 §1: native-client path only):
// PrincipalFromRequest is reached solely when an Authorization bearer
// header is present, so its cookie fallback is unreachable here.
//
// The bool reports which mode resolved the principal. Only the
// session mode triggers binding provisioning (the callers'
// provisionSessionBinding step); the device path never provisions —
// the exchange already created the binding.
func (h *Handler) resolveIngestPrincipal(w http.ResponseWriter, r *http.Request) (Principal, bool, error) {
	if h.Identity != nil {
		if token, ok := parseBearerHeader(r.Header.Get("Authorization")); ok &&
			!strings.HasPrefix(token, DeviceCredentialPrefix) {
			ip, err := h.Identity.PrincipalFromRequest(w, r)
			if err != nil {
				return Principal{}, false, err
			}
			if ip == nil {
				return Principal{}, false, errIngestSessionUnresolved
			}
			return Principal{UserID: ip.UserID, HouseholdID: ip.HouseholdID}, true, nil
		}
	}
	// Device-credential path (hdev_ bearer, absent header, malformed
	// header — or any bearer while Identity is unwired): the unchanged
	// resolver; every failure is the generic error the caller renders
	// as the byte-identical 401.
	p, err := h.Authenticate(r)
	return p, false, err
}

// provisionSessionBinding prepares the session path for ingestion
// (ADR 0036 §1): the server provisions the owner's active 'okok'
// binding on their behalf, so a never-paired owner can log in and
// ingest with no pairing ceremony. Devices unwired: the session path
// fails closed with the same generic 401 seam (production always
// wires Devices together with the resolver). A provisioning failure
// fails closed through the standard error mapping — it never falls
// through to the device resolver or to ingest. The device path never
// calls this.
func (h *Handler) provisionSessionBinding(w http.ResponseWriter, r *http.Request, p Principal) bool {
	if h.Devices == nil {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return false
	}
	if err := h.Devices.EnsureSessionBinding(r.Context(), p); err != nil {
		h.mapErr(w, err)
		return false
	}
	return true
}

func (h *Handler) clientIP(r *http.Request) string {
	if h.Identity != nil {
		return h.Identity.ClientIP(r)
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.String()
	}
	return "unknown"
}

func parseHealthLimit(raw string) (int, error) {
	if raw == "" {
		return 50, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return 0, validationf("limit must be a positive integer")
	}
	if n > 200 {
		n = 200
	}
	return n, nil
}

func rfc3339Opt(t *time.Time) any {
	if t == nil {
		return nil
	}
	return t.Format(time.RFC3339Nano)
}

func (h *Handler) mapSessionErr(w http.ResponseWriter, err error) {
	var rl *RateLimitError
	switch {
	case errors.As(err, &rl):
		if rl.RetryAfter > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(int(rl.RetryAfter.Seconds())+1))
		}
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "too many requests; try again later")
	case errors.Is(err, ErrInvalidPairing):
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
	case errors.Is(err, ErrEventNotFound):
		writeErr(w, http.StatusNotFound, "not_found", "not found")
	case errors.Is(err, ErrOkokAuth):
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
	case errors.Is(err, ErrOkokUpstream):
		writeErr(w, http.StatusBadGateway, "upstream_unavailable", "upstream unavailable")
	case errors.Is(err, ErrSyncBusy):
		writeErr(w, http.StatusConflict, "sync_in_progress", "sync already in progress")
	case errors.Is(err, ErrValidation):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "validation failed")
	case errors.Is(err, ErrNoBinding):
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "validation failed")
	default:
		h.mapErr(w, err)
	}
}

// --- pairing management / exchange ---

func (h *Handler) createPairingToken(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	created, err := h.Devices.CreatePairingToken(r.Context(), p)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, map[string]any{
		"id":           created.ID,
		"pairingToken": created.Token,
		"expiresAt":    created.ExpiresAt.Format(time.RFC3339),
	})
}

type exchangeRequest struct {
	PairingToken string `json:"pairingToken"`
	DeviceSlot   string `json:"deviceSlot"`
}

func (h *Handler) exchangePairing(w http.ResponseWriter, r *http.Request) {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	dec.DisallowUnknownFields()
	var req exchangeRequest
	if err := dec.Decode(&req); err != nil || req.PairingToken == "" || req.DeviceSlot == "" {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields")
		return
	}
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields")
		return
	}
	res, err := h.Devices.ExchangePairingToken(r.Context(), req.PairingToken, req.DeviceSlot, h.clientIP(r))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	// ownerScope is returned ONLY here (successful exchange, M10.8):
	// never in device status or measurement reads, and it is not a
	// credential (see ExchangeResult for the privacy semantics).
	h.writeJSON(w, http.StatusCreated, map[string]any{
		"credential": res.Credential,
		"ownerScope": res.OwnerScope,
	})
}

func (h *Handler) deviceStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	st, err := h.Devices.Status(r.Context(), p)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	body := map[string]any{
		"paired":           st.Paired,
		"originSystem":     st.OriginSystem,
		"slotEnrolled":     st.SlotEnrolled,
		"credentialActive": st.CredentialActive,
	}
	if st.PairedAt != nil {
		body["pairedAt"] = st.PairedAt.Format(time.RFC3339)
	}
	if st.LastUsedAt != nil {
		body["lastUsedAt"] = st.LastUsedAt.Format(time.RFC3339)
	}
	h.writeJSON(w, http.StatusOK, body)
}

func (h *Handler) revokeDevice(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	if err := h.Devices.RevokeDevice(r.Context(), p); err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"paired": false})
}

// --- OkOK cloud link/sync (ADR 0016) ---

type okokCredsRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	RoleID   int64  `json:"roleId,omitempty"`
}

func decodeOkokCreds(w http.ResponseWriter, r *http.Request) (okokCredsRequest, bool) {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	dec.DisallowUnknownFields()
	var req okokCredsRequest
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields")
		return req, false
	}
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields")
		return req, false
	}
	return req, true
}

func cloudStatusDTO(st CloudStatus) map[string]any {
	body := map[string]any{"linked": st.Linked}
	if st.Linked {
		body["roleId"] = st.RoleID
		if st.RoleNickname != "" {
			body["roleNickname"] = st.RoleNickname
		}
		if st.LinkedAt != nil {
			body["linkedAt"] = st.LinkedAt.Format(time.RFC3339)
		}
		if st.LastSyncAt != nil {
			body["lastSyncAt"] = st.LastSyncAt.Format(time.RFC3339)
		}
		if st.LastSync != nil {
			body["lastSync"] = map[string]any{
				"fetched":  st.LastSync.Fetched,
				"inserted": st.LastSync.Inserted,
				"replayed": st.LastSync.Replayed,
				"skipped":  st.LastSync.Skipped,
				"failed":   st.LastSync.Failed,
			}
		}
	}
	return body
}

func (h *Handler) okokPreview(w http.ResponseWriter, r *http.Request) {
	if _, ok := sessionPrincipal(r); !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	req, ok := decodeOkokCreds(w, r)
	if !ok {
		return
	}
	roles, err := h.Cloud.PreviewRoles(r.Context(), req.Email, req.Password)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	out := make([]map[string]any, 0, len(roles))
	for _, role := range roles {
		out = append(out, map[string]any{
			"roleId": role.ID, "nickname": role.Nickname, "heightCm": role.HeightCm,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"roles": out})
}

func (h *Handler) okokLink(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	req, ok := decodeOkokCreds(w, r)
	if !ok {
		return
	}
	st, err := h.Cloud.Link(r.Context(), p, req.Email, req.Password, req.RoleID)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, cloudStatusDTO(st))
}

func (h *Handler) okokStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	st, err := h.Cloud.Status(r.Context(), p)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, cloudStatusDTO(st))
}

func (h *Handler) okokUnlink(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	if err := h.Cloud.Unlink(r.Context(), p); err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"linked": false})
}

func (h *Handler) okokSync(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	counts, err := h.Cloud.Sync(r.Context(), p)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"fetched": counts.Fetched, "inserted": counts.Inserted,
		"replayed": counts.Replayed, "skipped": counts.Skipped, "failed": counts.Failed,
	})
}

// --- owner-scoped reads ---

func summaryDTO(s EventSummary) map[string]any {
	values := make([]map[string]any, 0, len(s.Values))
	for _, v := range s.Values {
		values = append(values, map[string]any{
			"kind":                  v.Kind,
			"valueClass":            v.ValueClass,
			"presenceStatus":        v.PresenceStatus,
			"value":                 v.Value,
			"unit":                  v.Unit,
			"normalizedValueScaled": v.NormalizedValueScaled,
			"normalizedUnit":        v.NormalizedUnit,
		})
	}
	return map[string]any{
		"eventId":               s.EventID,
		"measuredAtUtc":         rfc3339Opt(s.MeasuredAtUTC),
		"measuredLocal":         s.MeasuredLocal,
		"measuredTimezone":      s.MeasuredTimezone,
		"measuredOffsetSeconds": s.MeasuredOffsetSeconds,
		"timeBasis":             s.TimeBasis,
		"derivationStatus":      s.DerivationStatus,
		"contractVersion":       s.ContractVersion,
		"provenanceEpoch":       s.ProvenanceEpoch,
		"deviceClassReported":   s.DeviceClassReported,
		"ingestedAt":            s.IngestedAt.Format(time.RFC3339Nano),
		"values":                values,
	}
}

func (h *Handler) listEvents(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	limit, err := parseHealthLimit(r.URL.Query().Get("limit"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	page, next, err := h.Reads.ListEvents(r.Context(), p, limit, r.URL.Query().Get("cursor"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	out := []map[string]any{}
	for _, s := range page {
		out = append(out, summaryDTO(s))
	}
	var nextCursor any
	if next != "" {
		nextCursor = next
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"measurementEvents": out, "nextCursor": nextCursor})
}

func (h *Handler) getEvent(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	d, err := h.Reads.EventDetail(r.Context(), p, r.PathValue("id"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	values := make([]map[string]any, 0, len(d.Values))
	for _, v := range d.Values {
		values = append(values, map[string]any{
			"kind":                  v.Kind,
			"valueClass":            v.ValueClass,
			"presenceStatus":        v.PresenceStatus,
			"value":                 v.Value,
			"unit":                  v.Unit,
			"normalizedValueScaled": v.NormalizedValueScaled,
			"normalizedUnit":        v.NormalizedUnit,
			"normalizationVersion":  v.NormalizationVersion,
			"calculationLocation":   v.CalculationLocation,
			"calculatorId":          v.CalculatorID,
			"decoderId":             v.DecoderID,
		})
	}
	var extensions any
	if d.Extensions != nil {
		extensions = d.Extensions
	}
	body := summaryDTO(d.EventSummary)
	body["originSystem"] = d.OriginSystem
	body["acquiredVia"] = d.AcquiredVia
	body["attributionStatus"] = d.AttributionStatus
	body["normalizationVersion"] = d.NormalizationVersion
	body["derivationVersion"] = d.DerivationVersion
	body["timestampDisagreement"] = d.TimestampDisagreement
	body["futureAtIngest"] = d.FutureAtIngest
	body["epochSuspect"] = d.EpochSuspect
	body["clientCreatedAt"] = d.ClientCreatedAt
	body["extensions"] = extensions
	body["extensionsDisposition"] = d.ExtensionsDisposition
	body["values"] = values
	body["snapshot"] = map[string]any{
		"disposition":             d.Snapshot.Disposition,
		"ageYears":                d.Snapshot.AgeYears,
		"sexCategory":             d.Snapshot.SexCategory,
		"sexEncoding":             d.Snapshot.SexEncoding,
		"heightValue":             d.Snapshot.HeightValue,
		"heightUnit":              d.Snapshot.HeightUnit,
		"heightNormalizedMm":      d.Snapshot.HeightNormalizedMM,
		"profileConfigStatus":     d.Snapshot.ProfileConfigStatus,
		"unitPreferencesReported": d.Snapshot.UnitPreferencesReported,
		"activityLevelReported":   d.Snapshot.ActivityLevelReported,
		"athleteModeReported":     d.Snapshot.AthleteModeReported,
	}
	body["dataQualityFlags"] = d.DataQualityFlags
	h.writeJSON(w, http.StatusOK, body)
}

func (h *Handler) deleteEvent(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	id := r.PathValue("id")
	if err := h.Reads.DeleteEvent(r.Context(), p, id); err != nil {
		h.mapSessionErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "eventId": id})
}

func (h *Handler) listMeasurements(w http.ResponseWriter, r *http.Request) {
	p, ok := sessionPrincipal(r)
	if !ok {
		writeErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind == "" {
		h.mapSessionErr(w, validationf("kind is required"))
		return
	}
	limit, err := parseHealthLimit(r.URL.Query().Get("limit"))
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	res, err := h.Reads.Series(r.Context(), p, kind, limit)
	if err != nil {
		h.mapSessionErr(w, err)
		return
	}
	buckets := []map[string]any{}
	for _, bs := range res.Buckets {
		points := []map[string]any{}
		for _, pt := range bs.Points {
			points = append(points, map[string]any{
				"eventId":       pt.EventID,
				"measuredAtUtc": pt.MeasuredAtUTC.Format(time.RFC3339Nano),
				"valueScaled":   pt.ValueScaled,
				"originalValue": pt.OriginalValue,
				"originalUnit":  pt.OriginalUnit,
			})
		}
		buckets = append(buckets, map[string]any{
			"bucket": map[string]any{
				"valueClass":           bs.Bucket.ValueClass,
				"calculationLocation":  bs.Bucket.CalculationLocation,
				"calculatorId":         bs.Bucket.CalculatorID,
				"decoderId":            bs.Bucket.DecoderID,
				"originSystem":         bs.Bucket.OriginSystem,
				"deviceClassReported":  bs.Bucket.DeviceClassReported,
				"normalizedUnit":       bs.Bucket.NormalizedUnit,
				"normalizationVersion": bs.Bucket.NormalizationVersion,
				"provenanceEpoch":      bs.Bucket.ProvenanceEpoch,
				"snapshotDisposition":  bs.Bucket.SnapshotDisposition,
			},
			"points": points,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"kind":                  res.Kind,
		"canonicalUnit":         res.CanonicalUnit,
		"buckets":               buckets,
		"truncated":             res.Truncated,
		"excludedNullUtcPoints": res.ExcludedNullUtcPoints,
	})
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
	case errors.Is(err, ErrValidation), errors.Is(err, ErrNoBinding):
		// ErrNoBinding here is the revoke/replace race inside
		// StoreAccepted: same generic 422 as attribution ambiguity,
		// never a 500 oracle (zero rows were written).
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
	// failure mode; fail closed with no resolver configured). ADR
	// 0036 §1: the Authorization header shape selects the path —
	// hdev_ device credential (unchanged resolver) or first-party
	// session bearer (identity seam) — with no fall-through.
	if h.Authenticate == nil || h.Service == nil {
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
