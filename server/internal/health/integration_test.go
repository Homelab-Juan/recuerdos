package health

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

type integWorld struct {
	db      *sql.DB
	idSvc   *identity.Service
	srv     *httptest.Server
	alice   *identity.Principal
	bob     *identity.Principal
	aliceHH Principal
	bobHH   Principal
}

const (
	itAliceLogin = "alice-h"
	itBobLogin   = "bob-h"
	itAlicePW    = "alice-password-123"
	itBobPW      = "bob-password-1234"
)

func integConfig() identity.Config {
	cfg := identity.DefaultConfig()
	cfg.Environment = identity.EnvTest
	cfg.CookieSecure = false
	cfg.PasswordParams = identity.PasswordParams{MemoryKiB: 64, Iterations: 1, Parallelism: 1, KeyLen: 32, SaltLen: 16}
	cfg.SessionRotationEvery = 0
	return cfg
}

func authPrincipal(a identity.Authenticated) *identity.Principal {
	return &identity.Principal{UserID: a.UserID, LoginName: a.LoginName, HouseholdID: a.HouseholdID,
		HouseholdName: a.HouseholdName, MembershipID: a.MembershipID, Role: a.Role, SessionID: a.SessionID}
}

func newIntegWorld(t *testing.T) *integWorld {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	idSvc := identity.NewService(db, integConfig())
	if _, _, err := idSvc.Bootstrap(ctx, itAliceLogin, "Home", itAlicePW); err != nil {
		t.Fatal(err)
	}
	aliceAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: itAliceLogin, Password: itAlicePW})
	if err != nil {
		t.Fatal(err)
	}
	alice := authPrincipal(aliceAuth)
	inv, raw, err := idSvc.CreateInvitation(ctx, alice, "test", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	_ = inv
	if _, err := idSvc.AcceptInvitation(ctx, identity.AcceptInvitationInput{Token: raw, LoginName: itBobLogin, Password: itBobPW}); err != nil {
		t.Fatal(err)
	}
	bobAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: itBobLogin, Password: itBobPW})
	if err != nil {
		t.Fatal(err)
	}
	bob := authPrincipal(bobAuth)
	repo := NewSQLiteRepository(db)
	devices := NewDeviceService(db)
	now := testNow
	repo.Now = func() time.Time { return now }
	devices.Now = repo.Now
	handler := &Handler{
		Service:      &IngestService{Repo: repo, Now: repo.Now},
		Authenticate: devices.Authenticate,
		Devices:      devices,
		Reads:        NewReadService(db),
		Identity:     idSvc,
	}
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	handler.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &integWorld{db: db, idSvc: idSvc, srv: srv, alice: alice, bob: bob,
		aliceHH: Principal{UserID: alice.UserID, HouseholdID: alice.HouseholdID},
		bobHH:   Principal{UserID: bob.UserID, HouseholdID: bob.HouseholdID}}
}

func (w *integWorld) login(t *testing.T, login, pw string) (cookie, csrf string) {
	t.Helper()
	res, err := http.Post(w.srv.URL+"/api/v1/auth/login", "application/json",
		strings.NewReader(`{"loginName":"`+login+`","password":"`+pw+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(res.Body)
		t.Fatalf("login %s: %d %s", login, res.StatusCode, b)
	}
	for _, c := range res.Cookies() {
		cookie = c.Name + "=" + c.Value
	}
	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	csrf, _ = body["csrfToken"].(string)
	if cookie == "" || csrf == "" {
		t.Fatalf("login missing cookie/csrf: cookie=%q csrf=%q", cookie, csrf)
	}
	return cookie, csrf
}

func (w *integWorld) do(t *testing.T, method, path, body, cookie, csrf string, headers map[string]string) (int, http.Header, string) {
	t.Helper()
	req, err := http.NewRequest(method, w.srv.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, resp.Header, string(b)
}

// pairDevice runs the session pairing-token + native exchange flow and
// returns the device credential.
func (w *integWorld) pairDevice(t *testing.T, cookie, csrf, slot string) string {
	t.Helper()
	code, _, body := w.do(t, "POST", "/api/v1/health/pairing-tokens", "{}", cookie, csrf, nil)
	if code != http.StatusCreated {
		t.Fatalf("create pairing token: %d %s", code, body)
	}
	var created map[string]any
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}
	token, _ := created["pairingToken"].(string)
	if token == "" || created["expiresAt"] == nil {
		t.Fatalf("pairing token response missing fields: %s", body)
	}
	exchangeBody := `{"pairingToken":"` + token + `","deviceSlot":"` + slot + `"}`
	code, _, body = w.do(t, "POST", "/api/v1/health/pairing-tokens/exchange", exchangeBody, "", "", nil)
	if code != http.StatusCreated {
		t.Fatalf("exchange: %d %s", code, body)
	}
	var ex map[string]any
	if err := json.Unmarshal([]byte(body), &ex); err != nil {
		t.Fatal(err)
	}
	cred, _ := ex["credential"].(string)
	if cred == "" {
		t.Fatalf("exchange missing credential: %s", body)
	}
	// M10.8: every successful exchange also returns the owner scope.
	if scope, _ := ex["ownerScope"].(string); scope == "" {
		t.Fatalf("exchange missing ownerScope: %s", body)
	}
	return cred
}

func (w *integWorld) ingest(t *testing.T, credential string, payload []byte) (int, string) {
	t.Helper()
	code, _, body := w.do(t, "POST", "/api/v1/health/measurement-events", string(payload), "", "",
		map[string]string{"Authorization": "Bearer " + credential})
	return code, body
}

func TestIntegrationPairIngestReadTwoPrincipals(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, bCSRF := w.login(t, itBobLogin, itBobPW)

	// Pairing-token creation requires session + CSRF.
	if code, _, _ := w.do(t, "POST", "/api/v1/health/pairing-tokens", "{}", "", "", nil); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated create token = %d, want 401", code)
	}
	if code, _, _ := w.do(t, "POST", "/api/v1/health/pairing-tokens", "{}", aCookie, "", nil); code != http.StatusForbidden {
		t.Fatalf("no-CSRF create token = %d, want 403", code)
	}

	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	bCred := w.pairDevice(t, bCookie, bCSRF, "11111111-2222-4333-8444-555555555555")

	// Status shows own pairing only, no digests.
	code, _, body := w.do(t, "GET", "/api/v1/health/device", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(body, `"paired":true`) {
		t.Fatalf("alice device status = %d %s", code, body)
	}
	for _, leak := range []string{SlotDigestHex(gv1Slot), aCred} {
		if strings.Contains(body, leak) {
			t.Fatalf("status leaks %q", leak)
		}
	}

	// Alice ingests GV-1.
	codeA, bodyA := w.ingest(t, aCred, mustJSON(t, gv1Map()))
	if codeA != 201 || !strings.Contains(bodyA, `"replayed":false`) {
		t.Fatalf("alice ingest = %d %s", codeA, bodyA)
	}
	// Exact replay.
	codeR, bodyR := w.ingest(t, aCred, mustJSON(t, gv1Map()))
	if codeR != 200 || !strings.Contains(bodyR, `"replayed":true`) {
		t.Fatalf("alice replay = %d %s", codeR, bodyR)
	}
	// Bob ingests his own event.
	bobMap := gv1Map()
	bobMap["eventId"] = "00000000-0000-4000-8000-0000000000b9"
	bobMap["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	if code, body := w.ingest(t, bCred, mustJSON(t, bobMap)); code != 201 {
		t.Fatalf("bob ingest = %d %s", code, body)
	}

	aliceEvent := "00000000-0000-4000-8000-0000000000a1"
	bobEvent := "00000000-0000-4000-8000-0000000000b9"

	// Alice list/detail/series sees only hers; no digest/slot leaks.
	code, _, listA := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(listA, aliceEvent) || strings.Contains(listA, bobEvent) {
		t.Fatalf("alice list = %d %s", code, listA)
	}
	code, _, listB := w.do(t, "GET", "/api/v1/health/measurement-events", "", bCookie, "", nil)
	if code != 200 || !strings.Contains(listB, bobEvent) || strings.Contains(listB, aliceEvent) {
		t.Fatalf("bob list = %d %s", code, listB)
	}
	code, _, detailA := w.do(t, "GET", "/api/v1/health/measurement-events/"+aliceEvent, "", aCookie, "", nil)
	if code != 200 || !strings.Contains(detailA, `"disposition":"complete_for_source"`) || !strings.Contains(detailA, `"value":"82.340"`) {
		t.Fatalf("alice detail = %d %s", code, detailA)
	}
	for _, leak := range []string{SlotDigestHex(gv1Slot), aCred, gv1Slot} {
		if strings.Contains(detailA, leak) {
			t.Fatalf("detail leaks %q", leak)
		}
	}
	// Hidden ≡ missing: bob on alice's id == bob on a random id, byte-identical.
	codeHidden, _, hiddenBody := w.do(t, "GET", "/api/v1/health/measurement-events/"+aliceEvent, "", bCookie, "", nil)
	codeMissing, _, missingBody := w.do(t, "GET", "/api/v1/health/measurement-events/99999999-9999-4999-8999-999999999999", "", bCookie, "", nil)
	if codeHidden != 404 || codeMissing != 404 || hiddenBody != missingBody {
		t.Fatalf("hidden=%d %q missing=%d %q", codeHidden, hiddenBody, codeMissing, missingBody)
	}
	// Series: alice weight bucket contains her event only.
	code, _, seriesA := w.do(t, "GET", "/api/v1/health/measurements?kind=weight", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(seriesA, aliceEvent) || strings.Contains(seriesA, bobEvent) ||
		!strings.Contains(seriesA, `"valueScaled":82340`) || !strings.Contains(seriesA, `"calculatorId":"none"`) {
		t.Fatalf("alice series = %d %s", code, seriesA)
	}
	code, _, seriesB := w.do(t, "GET", "/api/v1/health/measurements?kind=weight", "", bCookie, "", nil)
	if code != 200 || strings.Contains(seriesB, aliceEvent) || !strings.Contains(seriesB, bobEvent) {
		t.Fatalf("bob series = %d %s", code, seriesB)
	}
	// Unknown kind -> 422.
	if code, _, _ := w.do(t, "GET", "/api/v1/health/measurements?kind=blood_pressure", "", aCookie, "", nil); code != 422 {
		t.Fatalf("unknown kind = %d, want 422", code)
	}
	// Cross-principal ingest conflict is identical for same/different payload.
	_, sameBody := w.ingest(t, bCred, mustJSON(t, gv1Map()))
	m := gv1Map()
	valueOf(m, "weight")["value"] = "55.5"
	m["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	_, diffBody := w.ingest(t, bCred, mustJSON(t, m))
	if sameBody != diffBody || !strings.Contains(sameBody, "id_conflict") {
		t.Fatalf("cross-principal conflict bodies differ: %q vs %q", sameBody, diffBody)
	}
}

func TestIntegrationAuthSeamsBothWays(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	body := string(mustJSON(t, gv1Map()))

	// Device credential on session routes -> 401.
	if code, _, _ := w.do(t, "GET", "/api/v1/health/measurement-events", "", "", "",
		map[string]string{"Authorization": "Bearer " + aCred}); code != 401 {
		t.Fatalf("device credential on read route = %d, want 401", code)
	}
	if code, _, _ := w.do(t, "GET", "/api/v1/health/device", "", "", "",
		map[string]string{"Authorization": "Bearer " + aCred}); code != 401 {
		t.Fatalf("device credential on management route = %d, want 401", code)
	}
	// Session cookie cannot ingest as a device; bodies byte-identical to unknown credential.
	codeCookie, _, cookieBody := w.do(t, "POST", "/api/v1/health/measurement-events", body, aCookie, aCSRF, nil)
	codeUnknown, unknownBody := w.ingest(t, "nope", mustJSON(t, gv1Map()))
	if codeCookie != 401 || codeUnknown != 401 || cookieBody != unknownBody {
		t.Fatalf("session ingest=%d %q unknown=%d %q", codeCookie, cookieBody, codeUnknown, unknownBody)
	}
	// Invalid pairing exchange is the same generic 401 body.
	codeEx, _, exBody := w.do(t, "POST", "/api/v1/health/pairing-tokens/exchange",
		`{"pairingToken":"hpair_invalidtokeninvalidtokeninvalid12","deviceSlot":"`+gv1Slot+`"}`, "", "", nil)
	if codeEx != 401 || exBody != unknownBody {
		t.Fatalf("exchange invalid = %d %q, want byte-identical generic 401", codeEx, exBody)
	}
}

func TestIntegrationRevokeAndReplacementOverHTTP(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	cred1 := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	if code, _ := w.ingest(t, cred1, mustJSON(t, gv1Map())); code != 201 {
		t.Fatalf("first ingest = %d", code)
	}
	// Replacement pairing revokes old credential immediately.
	cred2 := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	if code, _ := w.ingest(t, cred1, mustJSON(t, gv1Map())); code != 401 {
		t.Fatalf("replaced credential ingest = %d, want 401", code)
	}
	// Replay under the new credential (same owner) still acks.
	if code, body := w.ingest(t, cred2, mustJSON(t, gv1Map())); code != 200 || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("replay after replacement = %d %s", code, body)
	}
	// Revoke via session (CSRF required).
	if code, _, _ := w.do(t, "DELETE", "/api/v1/health/device", "", aCookie, "", nil); code != 403 {
		t.Fatalf("revoke without CSRF = %d, want 403", code)
	}
	if code, _, body := w.do(t, "DELETE", "/api/v1/health/device", "", aCookie, aCSRF, nil); code != 200 {
		t.Fatalf("revoke = %d %s", code, body)
	}
	if code, _ := w.ingest(t, cred2, mustJSON(t, gv1Map())); code != 401 {
		t.Fatalf("revoked credential ingest = %d, want 401", code)
	}
	// History survives unmapping (owner reads still work).
	if code, _, body := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil); code != 200 || !strings.Contains(body, "00000000-0000-4000-8000-0000000000a1") {
		t.Fatalf("history after revoke = %d %s", code, body)
	}
}

func TestIntegrationPaginationAndNullUTCOrdering(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	cred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	mk := func(idSuffix, instant string) map[string]any {
		m := gv1Map()
		m["eventId"] = "00000000-0000-4000-8000-0000000000" + idSuffix
		if instant != "" {
			m["measuredInstant"] = instant
		}
		return m
	}
	for _, tc := range []struct{ id, instant string }{
		{"e1", "2026-01-10T07:30:00Z"},
		{"e2", "2026-01-12T07:30:00Z"},
		{"e3", "2026-01-11T07:30:00Z"},
	} {
		if code, body := w.ingest(t, cred, mustJSON(t, mk(tc.id, tc.instant))); code != 201 {
			t.Fatalf("ingest %s = %d %s", tc.id, code, body)
		}
	}
	// NULL-UTC via DST gap (Europe/Madrid springs forward 2026-03-29 02:00->03:00).
	gap := gv1Map()
	gap["eventId"] = "00000000-0000-4000-8000-0000000000e4"
	gap["measuredInstant"] = nil
	gap["measuredLocal"] = "2026-03-29T02:30:00"
	gap["measuredTimezone"] = "Europe/Madrid"
	gap["measuredOffsetSeconds"] = nil
	if code, body := w.ingest(t, cred, mustJSON(t, gap)); code != 201 {
		t.Fatalf("dst-gap ingest = %d %s", code, body)
	}
	// Page 1 (limit 2): newest measured first (e2, e3).
	code, _, page1 := w.do(t, "GET", "/api/v1/health/measurement-events?limit=2", "", aCookie, "", nil)
	if code != 200 {
		t.Fatalf("page1 = %d %s", code, page1)
	}
	var p1 map[string]any
	if err := json.Unmarshal([]byte(page1), &p1); err != nil {
		t.Fatal(err)
	}
	events := p1["measurementEvents"].([]any)
	if len(events) != 2 {
		t.Fatalf("page1 len=%d", len(events))
	}
	if !strings.Contains(page1, "0000000000e2") || !strings.Contains(page1, "0000000000e3") {
		t.Fatalf("page1 order wrong: %s", page1)
	}
	cursor, _ := p1["nextCursor"].(string)
	if cursor == "" {
		t.Fatalf("page1 missing cursor: %s", page1)
	}
	// Page 2: e1 then NULL-UTC e4 last.
	code, _, page2 := w.do(t, "GET", "/api/v1/health/measurement-events?limit=2&cursor="+cursor, "", aCookie, "", nil)
	if code != 200 {
		t.Fatalf("page2 = %d %s", code, page2)
	}
	var p2 map[string]any
	if err := json.Unmarshal([]byte(page2), &p2); err != nil {
		t.Fatal(err)
	}
	if got := len(p2["measurementEvents"].([]any)); got != 2 {
		t.Fatalf("page2 len=%d: %s", got, page2)
	}
	e2idx := strings.Index(page2, "0000000000e1")
	e4idx := strings.Index(page2, "0000000000e4")
	if e2idx < 0 || e4idx < 0 || e4idx < e2idx {
		t.Fatalf("page2 order wrong (NULL-UTC must be last): %s", page2)
	}
	if !strings.Contains(page2, `"measuredAtUtc":null`) || !strings.Contains(page2, "dst_gap") {
		t.Fatalf("page2 missing NULL-UTC/dst_gap labels: %s", page2)
	}
	// Series excludes the NULL-UTC point and counts it.
	code, _, series := w.do(t, "GET", "/api/v1/health/measurements?kind=weight", "", aCookie, "", nil)
	if code != 200 || strings.Contains(series, "0000000000e4") || !strings.Contains(series, `"excludedNullUtcPoints":1`) {
		t.Fatalf("series = %d %s", code, series)
	}
	// Detail of NULL-UTC event is visible to owner with dst_gap flag.
	code, _, detail := w.do(t, "GET", "/api/v1/health/measurement-events/00000000-0000-4000-8000-0000000000e4", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(detail, "dst_gap") || !strings.Contains(detail, `"derived_from_local"`) {
		t.Fatalf("null-utc detail = %d %s", code, detail)
	}
}

func TestIntegrationLegacyDetailMissingSnapshot(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	cred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	// GV-2 legacy weight-only event (snapshot missing, all inputs NULL).
	m := gv1Map()
	m["eventId"] = "00000000-0000-4000-8000-0000000000b2"
	m["deviceClassReported"] = "OKOK V11"
	legacyizeGV1(m, "75", "unsupported", nil)
	if code, body := w.ingest(t, cred, mustJSON(t, m)); code != 201 {
		t.Fatalf("legacy ingest = %d %s", code, body)
	}
	code, _, detail := w.do(t, "GET", "/api/v1/health/measurement-events/00000000-0000-4000-8000-0000000000b2", "", aCookie, "", nil)
	if code != 200 {
		t.Fatalf("legacy detail = %d %s, want 200 (not 500 on NULL snapshot)", code, detail)
	}
	for _, want := range []string{
		`"disposition":"missing"`, `"ageYears":null`, `"snapshot_missing"`,
		`"legacy_unknown_provenance"`, `"provenanceEpoch":"legacy"`, `"normalizedValueScaled":75000`,
	} {
		if !strings.Contains(detail, want) {
			t.Fatalf("legacy detail missing %s: %s", want, detail)
		}
	}
	if strings.Contains(detail, `"valueScaled":82340`) {
		t.Fatalf("legacy detail carries wrong scaled value: %s", detail)
	}
}

type raceRevokeRepo struct{ *fakeRepo }

func (raceRevokeRepo) StoreAccepted(context.Context, AcceptedEvent) error { return ErrNoBinding }

func TestHTTPStoreRaceNoBindingIs422Not500(t *testing.T) {
	svc, repo := newService()
	svc.Repo = raceRevokeRepo{repo}
	mux := http.NewServeMux()
	(&Handler{Service: svc, Authenticate: testAuthenticator}).Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	code, _, text := post(t, srv, "token-alice", "", mustJSON(t, gv1Map()))
	if code != http.StatusUnprocessableEntity || !strings.Contains(text, "validation_failed") {
		t.Fatalf("race revoke = %d %s, want generic 422", code, text)
	}
}

func TestIntegrationTombstoneHiddenAndReplayAcks(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	cred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	if code, _ := w.ingest(t, cred, mustJSON(t, gv1Map())); code != 201 {
		t.Fatalf("ingest = %d", code)
	}
	ctx := context.Background()
	if _, err := w.db.ExecContext(ctx, `
		UPDATE health_measurement_events SET lifecycle_state='owner_deleted',
			deleted_at='2026-02-01T00:00:00Z', deletion_provenance='owner_deleted'
		WHERE id='00000000-0000-4000-8000-0000000000a1'`); err != nil {
		t.Fatal(err)
	}
	if code, _, body := w.do(t, "GET", "/api/v1/health/measurement-events/00000000-0000-4000-8000-0000000000a1", "", aCookie, "", nil); code != 404 {
		t.Fatalf("tombstoned detail = %d %s, want hidden 404", code, body)
	}
	if code, _, body := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil); strings.Contains(body, "0000000000a1") {
		t.Fatalf("tombstoned event in list: %d %s", code, body)
	}
	// Field-identical replay acks 200 and never resurrects.
	if code, body := w.ingest(t, cred, mustJSON(t, gv1Map())); code != 200 || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("tombstone replay = %d %s", code, body)
	}
	var lifecycle string
	if err := w.db.QueryRowContext(ctx, `SELECT lifecycle_state FROM health_measurement_events`).Scan(&lifecycle); err != nil || lifecycle != "owner_deleted" {
		t.Fatalf("lifecycle=%q err=%v", lifecycle, err)
	}
}

// M10.9: the list read carries each event's metric values (batched,
// owner-scoped) so history UIs render weight/composition per row
// without N+1 detail calls. Values must never cross owners, and the
// lean summary rows must not carry calculation stamps or digests.
func TestIntegrationListCarriesOwnerScopedValues(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, bCSRF := w.login(t, itBobLogin, itBobPW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	bCred := w.pairDevice(t, bCookie, bCSRF, "11111111-2222-4333-8444-555555555555")

	if code, body := w.ingest(t, aCred, mustJSON(t, gv1Map())); code != 201 {
		t.Fatalf("alice ingest = %d %s", code, body)
	}
	bobMap := gv1Map()
	bobMap["eventId"] = "00000000-0000-4000-8000-0000000000b9"
	bobMap["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	valueOf(bobMap, "weight")["value"] = "55.500"
	if code, body := w.ingest(t, bCred, mustJSON(t, bobMap)); code != 201 {
		t.Fatalf("bob ingest = %d %s", code, body)
	}

	// Alice ingests a second event with a different weight: the batch
	// mapping must attach each event its OWN values.
	alice2 := gv1Map()
	alice2["eventId"] = "00000000-0000-4000-8000-0000000000a2"
	valueOf(alice2, "weight")["value"] = "70.250"
	if code, body := w.ingest(t, aCred, mustJSON(t, alice2)); code != 201 {
		t.Fatalf("alice second ingest = %d %s", code, body)
	}

	// Alice's page: her events with all 11 registry values in order,
	// weight reported with delivered text + scaled + unit.
	code, _, listA := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil)
	if code != 200 {
		t.Fatalf("alice list = %d %s", code, listA)
	}
	var pageA map[string]any
	if err := json.Unmarshal([]byte(listA), &pageA); err != nil {
		t.Fatal(err)
	}
	eventsA := pageA["measurementEvents"].([]any)
	if len(eventsA) != 2 {
		t.Fatalf("alice events = %d: %s", len(eventsA), listA)
	}
	var evA, evA2 map[string]any
	for _, raw := range eventsA {
		switch raw.(map[string]any)["eventId"] {
		case "00000000-0000-4000-8000-0000000000a1":
			evA = raw.(map[string]any)
		case "00000000-0000-4000-8000-0000000000a2":
			evA2 = raw.(map[string]any)
		}
	}
	if evA == nil || evA2 == nil {
		t.Fatalf("alice events missing a1/a2: %s", listA)
	}
	valsA2, _ := evA2["values"].([]any)
	if len(valsA2) != 11 || valsA2[0].(map[string]any)["value"] != "70.250" ||
		valsA2[0].(map[string]any)["normalizedValueScaled"] != float64(70250) {
		t.Fatalf("alice second event values mis-mapped: %v", valsA2[0])
	}
	valsA, _ := evA["values"].([]any)
	if len(valsA) != 11 {
		t.Fatalf("alice values = %d, want 11: %s", len(valsA), listA)
	}
	weightA := valsA[0].(map[string]any)
	if weightA["kind"] != "weight" || weightA["value"] != "82.340" ||
		weightA["unit"] != "kg" || weightA["normalizedValueScaled"] != float64(82340) ||
		weightA["normalizedUnit"] != "kg" || weightA["presenceStatus"] != "reported" ||
		weightA["valueClass"] != "direct" {
		t.Fatalf("alice weight summary = %v", weightA)
	}
	// Lean list rows: no per-value stamps, no digests/slots/credentials.
	for _, leak := range []string{"calculationLocation", "calculatorId", "decoderId",
		SlotDigestHex(gv1Slot), aCred, gv1Slot, "ownerScope"} {
		if strings.Contains(listA, leak) {
			t.Fatalf("alice list leaks %q: %s", leak, listA)
		}
	}
	if strings.Contains(listA, "55.500") || strings.Contains(listA, "0000000000b9") {
		t.Fatalf("alice list contains bob data: %s", listA)
	}

	// Bob's page: only his weight value; Alice's never appears.
	code, _, listB := w.do(t, "GET", "/api/v1/health/measurement-events", "", bCookie, "", nil)
	if code != 200 || !strings.Contains(listB, `"value":"55.500"`) ||
		strings.Contains(listB, "82.340") || strings.Contains(listB, "0000000000a1") {
		t.Fatalf("bob list = %d %s", code, listB)
	}
}
