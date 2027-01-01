package health

// ADR 0036 §1: first-party session-authenticated ingest on the two
// ingestion routes. The Authorization header SHAPE selects the path
// (hdev_ prefix → the unchanged device resolver; any other bearer →
// the identity service's session seam), there is no fall-through
// between modes, and cookie sessions are never consulted on ingest.
// These tests run over the real integration worlds (real SQLite, real
// identity sessions, real pairing seam) with the same two-principal
// posture as integration_test.go / v2_integration_test.go. The
// device-credential tests in this package are untouched and must all
// keep passing: the device path is byte-identical.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

const (
	siBobSlot      = "11111111-2222-4333-8444-555555555555"
	siAliceEventV1 = "00000000-0000-4000-8000-0000000000a1"
	siBobEventV1   = "00000000-0000-4000-8000-0000000000b9"
	siMissingID    = "99999999-9999-4999-8999-999999999999"
)

// bearerLogin establishes a first-party bearer session through the
// real identity transport (transport:"bearer") and returns the raw
// session token — the credential the embedded native client holds
// (ADR 0033).
func bearerLogin(t *testing.T, srv *httptest.Server, login, pw string) string {
	t.Helper()
	res, err := http.Post(srv.URL+"/api/v1/auth/login", "application/json",
		strings.NewReader(`{"loginName":"`+login+`","password":"`+pw+`","transport":"bearer"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(res.Body)
		t.Fatalf("bearer login %s: %d %s", login, res.StatusCode, b)
	}
	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	token, _ := body["sessionToken"].(string)
	if token == "" {
		t.Fatalf("bearer login missing sessionToken")
	}
	return token
}

// doFunc matches the integration worlds' request helper, so both
// worlds can share the assertions below.
type doFunc func(t *testing.T, method, path, body, cookie, csrf string, headers map[string]string) (int, http.Header, string)

// ingestWithAuth POSTs a payload to an ingest route with a raw
// Authorization header value ("" = header absent).
func ingestWithAuth(t *testing.T, do doFunc, route, auth, payload string) (int, http.Header, string) {
	t.Helper()
	headers := map[string]string{}
	if auth != "" {
		headers["Authorization"] = auth
	}
	return do(t, "POST", route, payload, "", "", headers)
}

// ackEventID decodes the frozen ingest ack and returns its eventId.
func ackEventID(t *testing.T, body string) string {
	t.Helper()
	var ack map[string]any
	if err := json.Unmarshal([]byte(body), &ack); err != nil {
		t.Fatalf("ack body %q: %v", body, err)
	}
	id, _ := ack["eventId"].(string)
	return id
}

// --- 1. two-principal matrix, both routes ----------------------------

func TestSessionIngestV1TwoPrincipalMatrix(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, bCSRF := w.login(t, itBobLogin, itBobPW)
	// Attribution still requires the owner's active device binding
	// (validation unchanged): each owner pairs once, after which any
	// of the owner's sessions may ingest.
	w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	w.pairDevice(t, bCookie, bCSRF, siBobSlot)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	bTok := bearerLogin(t, w.srv, itBobLogin, itBobPW)
	do := doFunc(w.do)
	const route = "/api/v1/health/measurement-events"

	// A's session ingests into A's scope.
	code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, gv1Map())))
	if code != http.StatusCreated || !strings.Contains(body, `"replayed":false`) {
		t.Fatalf("alice session ingest = %d %s", code, body)
	}
	// The stored row is scoped to A's principal — server-derived from
	// the session, never from the body.
	var owner, hh string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT owner_user_id, household_id FROM health_measurement_events WHERE id = ?`, siAliceEventV1,
	).Scan(&owner, &hh); err != nil {
		t.Fatal(err)
	}
	if owner != w.alice.UserID || hh != w.alice.HouseholdID {
		t.Fatalf("stored scope = %q/%q, want alice %q/%q", owner, hh, w.alice.UserID, w.alice.HouseholdID)
	}

	// B's reads never see it: hidden ≡ missing, byte-identical.
	codeHidden, _, hiddenBody := w.do(t, "GET", route+"/"+siAliceEventV1, "", bCookie, "", nil)
	codeMissing, _, missingBody := w.do(t, "GET", route+"/"+siMissingID, "", bCookie, "", nil)
	if codeHidden != http.StatusNotFound || codeMissing != http.StatusNotFound || hiddenBody != missingBody {
		t.Fatalf("bob hidden=%d %q missing=%d %q", codeHidden, hiddenBody, codeMissing, missingBody)
	}
	if code, _, list := w.do(t, "GET", route, "", bCookie, "", nil); code != http.StatusOK || strings.Contains(list, siAliceEventV1) {
		t.Fatalf("bob list = %d %s", code, list)
	}
	if code, _, list := w.do(t, "GET", route, "", aCookie, "", nil); code != http.StatusOK || !strings.Contains(list, siAliceEventV1) {
		t.Fatalf("alice list = %d %s", code, list)
	}

	// B's session cannot write into A's scope: the same eventId with
	// the same payload and with a different payload both give the same
	// generic id_conflict (no existence/fingerprint oracle, GV-6j).
	codeSame, _, sameBody := ingestWithAuth(t, do, route, "Bearer "+bTok, string(mustJSON(t, gv1Map())))
	m := gv1Map()
	valueOf(m, "weight")["value"] = "55.5"
	m["deviceSlot"] = siBobSlot
	codeDiff, _, diffBody := ingestWithAuth(t, do, route, "Bearer "+bTok, string(mustJSON(t, m)))
	if codeSame != http.StatusConflict || codeDiff != http.StatusConflict ||
		sameBody != diffBody || !strings.Contains(sameBody, `"code":"id_conflict"`) {
		t.Fatalf("bob cross-principal = %d %q / %d %q", codeSame, sameBody, codeDiff, diffBody)
	}

	// B's session ingests B's own event; A never sees it.
	bobMap := gv1Map()
	bobMap["eventId"] = siBobEventV1
	bobMap["deviceSlot"] = siBobSlot
	if code, _, body := ingestWithAuth(t, do, route, "Bearer "+bTok, string(mustJSON(t, bobMap))); code != http.StatusCreated {
		t.Fatalf("bob session ingest = %d %s", code, body)
	}
	if code, _, list := w.do(t, "GET", route, "", aCookie, "", nil); strings.Contains(list, siBobEventV1) {
		t.Fatalf("alice list leaks bob event: %d %s", code, list)
	}
}

func TestSessionIngestV2TwoPrincipalMatrix(t *testing.T) {
	w := newV2World(t) // both owners already paired by the world
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	bTok := bearerLogin(t, w.srv, itBobLogin, itBobPW)
	do := doFunc(w.do)
	const route = "/api/v1/health/events"
	aliceEvent := v2EventID(t, "0000000000c1")
	bobEvent := v2EventID(t, "0000000000c2")

	// A's session ingests into A's scope.
	m := v2BodyMassMap()
	m["eventId"] = aliceEvent
	code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, m)))
	if code != http.StatusCreated || !strings.Contains(body, `"replayed":false`) {
		t.Fatalf("alice session ingest = %d %s", code, body)
	}
	var owner, hh string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT owner_user_id, household_id FROM health_events WHERE id = ?`, aliceEvent,
	).Scan(&owner, &hh); err != nil {
		t.Fatal(err)
	}
	if owner != w.alice.UserID || hh != w.alice.HouseholdID {
		t.Fatalf("stored scope = %q/%q, want alice %q/%q", owner, hh, w.alice.UserID, w.alice.HouseholdID)
	}

	// B's reads never see it: hidden ≡ missing, byte-identical.
	codeHidden, _, hiddenBody := w.do(t, "GET", route+"/"+aliceEvent, "", w.bCookie, "", nil)
	codeMissing, _, missingBody := w.do(t, "GET", route+"/"+siMissingID, "", w.bCookie, "", nil)
	if codeHidden != http.StatusNotFound || codeMissing != http.StatusNotFound || hiddenBody != missingBody {
		t.Fatalf("bob hidden=%d %q missing=%d %q", codeHidden, hiddenBody, codeMissing, missingBody)
	}
	if code, _, list := w.do(t, "GET", route, "", w.bCookie, "", nil); code != http.StatusOK || strings.Contains(list, aliceEvent) {
		t.Fatalf("bob list = %d %s", code, list)
	}
	if code, _, list := w.do(t, "GET", route, "", w.aCookie, "", nil); code != http.StatusOK || !strings.Contains(list, aliceEvent) {
		t.Fatalf("alice list = %d %s", code, list)
	}

	// B's session cannot write into A's scope: the global event id
	// collides and B gets the same generic id_conflict v1 reports.
	bm := v2BodyMassMap()
	bm["eventId"] = aliceEvent
	if code, _, body := ingestWithAuth(t, do, route, "Bearer "+bTok, string(mustJSON(t, bm))); code != http.StatusConflict ||
		!strings.Contains(body, `"code":"id_conflict"`) {
		t.Fatalf("bob cross-principal = %d %s", code, body)
	}

	// B's own event lands under B's scope; A never sees it.
	bm2 := v2BodyMassMap()
	bm2["eventId"] = bobEvent
	if code, _, body := ingestWithAuth(t, do, route, "Bearer "+bTok, string(mustJSON(t, bm2))); code != http.StatusCreated {
		t.Fatalf("bob session ingest = %d %s", code, body)
	}
	var bOwner string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT owner_user_id FROM health_events WHERE id = ?`, bobEvent).Scan(&bOwner); err != nil {
		t.Fatal(err)
	}
	if bOwner != w.bob.UserID {
		t.Fatalf("bob event owner = %q, want %q", bOwner, w.bob.UserID)
	}
	if code, _, list := w.do(t, "GET", route, "", w.aCookie, "", nil); strings.Contains(list, bobEvent) {
		t.Fatalf("alice list leaks bob event: %d %s", code, list)
	}
}

// --- 2. session-vs-device equivalence ---------------------------------

func TestSessionIngestV1DeviceSessionEquivalence(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	do := doFunc(w.do)
	const route = "/api/v1/health/measurement-events"

	// Device credential first; the SAME body over the session bearer
	// is a replay in the same idempotency scope (both resolve to the
	// same principal — replay survives the credential-class change,
	// ADR 0036 §1 / store.go invariant).
	code1, _, body1 := ingestWithAuth(t, do, route, "Bearer "+aCred, string(mustJSON(t, gv1Map())))
	if code1 != http.StatusCreated {
		t.Fatalf("device ingest = %d %s", code1, body1)
	}
	code2, hdr2, body2 := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, gv1Map())))
	if code2 != http.StatusOK || !strings.Contains(body2, `"replayed":true`) || hdr2.Get("Idempotent-Replay") != "true" {
		t.Fatalf("session replay = %d hdr=%v %s", code2, hdr2, body2)
	}
	if id1, id2 := ackEventID(t, body1), ackEventID(t, body2); id1 == "" || id1 != id2 {
		t.Fatalf("ack eventIds differ: %q vs %q", id1, id2)
	}

	// The other direction: a session-accepted event replays over the
	// device credential with identical semantics.
	m2 := gv1Map()
	m2["eventId"] = "00000000-0000-4000-8000-0000000000a2"
	code3, _, body3 := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, m2)))
	if code3 != http.StatusCreated {
		t.Fatalf("session ingest = %d %s", code3, body3)
	}
	code4, hdr4, body4 := ingestWithAuth(t, do, route, "Bearer "+aCred, string(mustJSON(t, m2)))
	if code4 != http.StatusOK || !strings.Contains(body4, `"replayed":true`) || hdr4.Get("Idempotent-Replay") != "true" {
		t.Fatalf("device replay = %d hdr=%v %s", code4, hdr4, body4)
	}
	if id3, id4 := ackEventID(t, body3), ackEventID(t, body4); id3 == "" || id3 != id4 {
		t.Fatalf("ack eventIds differ: %q vs %q", id3, id4)
	}
}

func TestSessionIngestV2DeviceSessionEquivalence(t *testing.T) {
	w := newV2World(t) // both owners already paired by the world
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	do := doFunc(w.do)
	const route = "/api/v1/health/events"

	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000d1")
	code1, _, body1 := w.postEvent(t, w.aCred, mustJSON(t, m))
	if code1 != http.StatusCreated {
		t.Fatalf("device ingest = %d %s", code1, body1)
	}
	code2, hdr2, body2 := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, m)))
	if code2 != http.StatusOK || !strings.Contains(body2, `"replayed":true`) || hdr2.Get("Idempotent-Replay") != "true" {
		t.Fatalf("session replay = %d hdr=%v %s", code2, hdr2, body2)
	}
	if id1, id2 := ackEventID(t, body1), ackEventID(t, body2); id1 == "" || id1 != id2 {
		t.Fatalf("ack eventIds differ: %q vs %q", id1, id2)
	}

	m2 := v2BodyMassMap()
	m2["eventId"] = v2EventID(t, "0000000000d2")
	code3, _, body3 := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, m2)))
	if code3 != http.StatusCreated {
		t.Fatalf("session ingest = %d %s", code3, body3)
	}
	code4, hdr4, body4 := w.postEvent(t, w.aCred, mustJSON(t, m2))
	if code4 != http.StatusOK || !strings.Contains(body4, `"replayed":true`) || hdr4.Get("Idempotent-Replay") != "true" {
		t.Fatalf("device replay = %d hdr=%v %s", code4, hdr4, body4)
	}
	if id3, id4 := ackEventID(t, body3), ackEventID(t, body4); id3 == "" || id3 != id4 {
		t.Fatalf("ack eventIds differ: %q vs %q", id3, id4)
	}
}

// --- 3. fail closed: invalid/revoked bearer, absent auth, hdev_ shape --

func TestSessionIngestFailClosedGeneric401(t *testing.T) {
	w := newIntegWorld(t)
	const route = "/api/v1/health/measurement-events"
	body := string(mustJSON(t, gv1Map()))

	// Baseline: absent auth and an unknown device credential are the
	// byte-identical generic 401 (invariant unchanged).
	codeNone, _, bodyNone := w.do(t, "POST", route, body, "", "", nil)
	_, bodyUnknown := w.ingest(t, "nope", mustJSON(t, gv1Map()))
	if codeNone != http.StatusUnauthorized || bodyNone != bodyUnknown {
		t.Fatalf("baseline = %d %q vs unknown %q", codeNone, bodyNone, bodyUnknown)
	}

	// Invalid session bearers and malformed shapes all fail closed with
	// the same byte-identical generic 401 — no unknown-vs-revoked
	// oracle, and no new acceptance surface for malformed headers.
	for _, auth := range []string{
		"Bearer " + strings.Repeat("z", 64),      // well-formed, unknown session token
		"Basic abc",                              // not a bearer → unchanged device path
		"Bearer",                                 // malformed → unchanged device path
		"Bearer a b",                             // malformed → unchanged device path
		"Bearer hdev_not-a-canonical-credential", // hdev_ shape, malformed → device resolver rejects
	} {
		code, _, b := w.do(t, "POST", route, body, "", "", map[string]string{"Authorization": auth})
		if code != http.StatusUnauthorized || b != bodyNone {
			t.Fatalf("auth %q = %d %q, want byte-identical generic 401", auth, code, b)
		}
	}

	// Revoked session bearer: logging out the bearer session revokes
	// it; the same token then fails closed identically.
	revokedTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	if code, _, _ := w.do(t, "POST", "/api/v1/auth/logout", "{}", "", "",
		map[string]string{"Authorization": "Bearer " + revokedTok}); code != http.StatusOK {
		t.Fatalf("bearer logout = %d", code)
	}
	code, _, b := w.do(t, "POST", route, body, "", "", map[string]string{"Authorization": "Bearer " + revokedTok})
	if code != http.StatusUnauthorized || b != bodyNone {
		t.Fatalf("revoked session bearer = %d %q", code, b)
	}

	// The rest of the owner's sessions are unaffected: a fresh bearer
	// session still ingests (attribution uses the pairing binding).
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	freshTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	if code, _, b := ingestWithAuth(t, doFunc(w.do), route, "Bearer "+freshTok, body); code != http.StatusCreated {
		t.Fatalf("fresh session ingest = %d %s", code, b)
	}
}

func TestSessionIngestV2CookieNotConsulted(t *testing.T) {
	w := newV2World(t)
	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000c9")
	// A cookie session on the v2 ingest route is NOT added (ADR 0036
	// §1: native-client path only) — byte-identical generic 401.
	code, _, body := w.do(t, "POST", "/api/v1/health/events", string(mustJSON(t, m)), w.aCookie, w.aCSRF, nil)
	_, _, generic := w.postEvent(t, "nope", mustJSON(t, m))
	if code != http.StatusUnauthorized || body != generic {
		t.Fatalf("cookie ingest = %d %q vs generic %q", code, body, generic)
	}
}

// --- 4. fail closed: Identity nil --------------------------------------

func TestSessionIngestIdentityNilFailsClosed(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)

	// Same database, but a handler wired WITHOUT the identity service:
	// the session path is unavailable, so the request stays on the
	// unchanged device path — which fails closed on the non-hdev_
	// session token with the same byte-identical generic 401. The
	// device path itself is unchanged.
	repo := NewSQLiteRepository(w.db)
	now := testNow
	repo.Now = func() time.Time { return now }
	devices := NewDeviceService(w.db)
	mux := http.NewServeMux()
	(&Handler{
		Service:      &IngestService{Repo: repo, Now: repo.Now},
		Authenticate: devices.Authenticate,
	}).Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	// Absent auth: the unchanged generic 401 baseline.
	codeNone, _, bodyNone := post(t, srv, "", "", mustJSON(t, gv1Map()))
	if codeNone != http.StatusUnauthorized {
		t.Fatalf("absent auth = %d", codeNone)
	}
	// Session bearer: unavailable → byte-identical generic 401.
	code, _, b := post(t, srv, aTok, "", mustJSON(t, gv1Map()))
	if code != http.StatusUnauthorized || b != bodyNone {
		t.Fatalf("session bearer without identity = %d %q, want generic 401", code, b)
	}
	// Device credential: unchanged acceptance.
	if code, _, _ := post(t, srv, aCred, "", mustJSON(t, gv1Map())); code != http.StatusCreated {
		t.Fatalf("device ingest without identity = %d", code)
	}
	// The v2 route without its service keeps the unchanged fail-closed
	// mounting: even a valid device credential gets the generic 401.
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/health/events",
		strings.NewReader(string(mustJSON(t, v2BodyMassMap()))))
	req.Header.Set("Authorization", "Bearer "+aCred)
	req.Header.Set("Content-Type", "application/json")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("v2 without events service = %d, want fail-closed 401", resp.StatusCode)
	}
}

// TestSessionIngestShapeSelectsPathNoFallThrough proves the shape rule
// directly with a spy device resolver: a well-formed non-hdev bearer is
// resolved by the identity seam WITHOUT the device resolver ever being
// consulted, while the hdev_ shape, an absent header and a malformed
// header each go to the (unchanged) device resolver exactly once.
func TestSessionIngestShapeSelectsPathNoFallThrough(t *testing.T) {
	w := newV2World(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)

	var calls int32
	spy := func(r *http.Request) (Principal, error) {
		atomic.AddInt32(&calls, 1)
		return Principal{}, errors.New("device resolver must not run on the session path")
	}
	repo := NewSQLiteRepository(w.db)
	repo.Now = func() time.Time { return testNow }
	devices := NewDeviceService(w.db)
	devices.Now = func() time.Time { return testNow }
	mux := http.NewServeMux()
	(&Handler{
		Service:      &IngestService{Repo: repo, Now: repo.Now},
		Authenticate: spy,
		Devices:      devices,
		Identity:     w.idSvc,
	}).Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	const route = "/api/v1/health/measurement-events"
	postAuth := func(auth string, payload []byte) int {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, srv.URL+route, strings.NewReader(string(payload)))
		if err != nil {
			t.Fatal(err)
		}
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}

	// Well-formed non-hdev bearer: resolved by the identity seam —
	// accepted without the device resolver ever running.
	if code := postAuth("Bearer "+aTok, mustJSON(t, gv1Map())); code != http.StatusCreated {
		t.Fatalf("session ingest = %d, want 201", code)
	}
	if n := atomic.LoadInt32(&calls); n != 0 {
		t.Fatalf("device resolver ran %d times on the session path, want 0", n)
	}
	// Absent header → device resolver exactly once (generic 401).
	if code := postAuth("", mustJSON(t, gv1Map())); code != http.StatusUnauthorized {
		t.Fatalf("absent auth = %d, want 401", code)
	}
	if n := atomic.LoadInt32(&calls); n != 1 {
		t.Fatalf("device resolver ran %d times after absent auth, want 1", n)
	}
	// hdev_ shape → device resolver exactly once (the spy rejects it).
	if code := postAuth("Bearer "+w.aCred, mustJSON(t, gv1Map())); code != http.StatusUnauthorized {
		t.Fatalf("hdev bearer = %d, want 401 (spy rejects)", code)
	}
	// Malformed header → device resolver exactly once (generic 401).
	if code := postAuth("Basic abc", mustJSON(t, gv1Map())); code != http.StatusUnauthorized {
		t.Fatalf("malformed auth = %d, want 401", code)
	}
	if n := atomic.LoadInt32(&calls); n != 3 {
		t.Fatalf("device resolver ran %d times total, want 3", n)
	}
}

// --- ADR 0036 §1 follow-up: session-path binding provisioning ---------
//
// The session path provisions the owner's active 'okok' binding on
// their behalf (server-side, NULL slot → bound_profile_asserted), so
// a never-paired owner can log in and ingest with no pairing
// ceremony. The device path never provisions.

// activeOKOKBindings returns the ids of the owner's active 'okok'
// bindings (the partial unique index allows at most one).
func activeOKOKBindings(t *testing.T, db *sql.DB, owner, household string) []string {
	t.Helper()
	rows, err := db.Query(`
		SELECT id FROM health_bindings
		WHERE owner_user_id = ? AND household_id = ? AND origin_system = 'okok' AND state = 'active'`,
		owner, household)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return ids
}

// gv1NoSlot returns the GV-1 fixture without a deviceSlot — the
// bound-profile-assertion shape a session-provisioned (NULL-slot)
// binding requires.
func gv1NoSlot(eventID string) map[string]any {
	m := gv1Map()
	m["eventId"] = eventID
	m["deviceSlot"] = nil
	return m
}

// newUnpairedV2World mirrors newV2World but WITHOUT the pairing step:
// both owners hold sessions but NO device binding — the never-paired
// first-party case ADR 0036 §1 targets.
func newUnpairedV2World(t *testing.T) *v2World {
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

	v1Repo := NewSQLiteRepository(db)
	v1Repo.Now = func() time.Time { return testNow }
	events := NewEventsService(db)
	events.Store.Now = func() time.Time { return testNow }
	devices := NewDeviceService(db)
	handler := &Handler{
		Service:      &IngestService{Repo: v1Repo, Now: v1Repo.Now},
		Authenticate: devices.Authenticate,
		Devices:      devices,
		Reads:        NewReadService(db),
		Events:       events,
		Identity:     idSvc,
	}
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	handler.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	w := &v2World{db: db, idSvc: idSvc, srv: srv, alice: alice, bob: bob}
	w.aCookie, w.aCSRF = w.login(t, itAliceLogin, itAlicePW)
	w.bCookie, w.bCSRF = w.login(t, itBobLogin, itBobPW)
	return w
}

// 1. Never-paired owner, session bearer, BOTH routes → 201 (the
// regression that motivated the fix); exactly one active binding,
// NULL slot; further ingests never create a second binding.

func TestSessionIngestProvisionsBindingNeverPairedV1(t *testing.T) {
	w := newIntegWorld(t) // no pairing in this world
	aCookie, _ := w.login(t, itAliceLogin, itAlicePW)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	do := doFunc(w.do)
	const route = "/api/v1/health/measurement-events"

	code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, gv1NoSlot("00000000-0000-4000-8000-0000000000a5"))))
	if code != http.StatusCreated {
		t.Fatalf("never-paired session ingest = %d %s", code, body)
	}
	ids := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID)
	if len(ids) != 1 {
		t.Fatalf("active bindings = %d %v, want exactly 1", len(ids), ids)
	}
	var slotNull int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM health_bindings WHERE id = ? AND slot_digest IS NULL`, ids[0]).Scan(&slotNull); err != nil {
		t.Fatal(err)
	}
	if slotNull != 1 {
		t.Fatalf("provisioned binding slot_digest is not NULL")
	}
	// The owner reads the event back (session reads unchanged).
	if code, _, list := w.do(t, "GET", route, "", aCookie, "", nil); code != http.StatusOK ||
		!strings.Contains(list, "0000000000a5") {
		t.Fatalf("owner list = %d %s", code, list)
	}
	// A second, different event: still exactly the same one binding.
	if code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok, string(mustJSON(t, gv1NoSlot("00000000-0000-4000-8000-0000000000a6")))); code != http.StatusCreated {
		t.Fatalf("second session ingest = %d %s", code, body)
	}
	if ids2 := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID); len(ids2) != 1 || ids2[0] != ids[0] {
		t.Fatalf("second ingest changed the binding set: %v -> %v", ids, ids2)
	}
}

func TestSessionIngestProvisionsBindingNeverPairedV2(t *testing.T) {
	w := newUnpairedV2World(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	const route = "/api/v1/health/events"

	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000e5")
	code, _, body := ingestWithAuth(t, doFunc(w.do), route, "Bearer "+aTok, string(mustJSON(t, m)))
	if code != http.StatusCreated {
		t.Fatalf("never-paired v2 session ingest = %d %s", code, body)
	}
	ids := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID)
	if len(ids) != 1 {
		t.Fatalf("active bindings = %d %v, want exactly 1", len(ids), ids)
	}
	var slotNull int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM health_bindings WHERE id = ? AND slot_digest IS NULL`, ids[0]).Scan(&slotNull); err != nil {
		t.Fatal(err)
	}
	if slotNull != 1 {
		t.Fatalf("provisioned binding slot_digest is not NULL")
	}
	if code, _, list := w.do(t, "GET", route, "", w.aCookie, "", nil); code != http.StatusOK ||
		!strings.Contains(list, "0000000000e5") {
		t.Fatalf("owner list = %d %s", code, list)
	}
}

// 2. Owner who ALREADY has an active binding: session ingest uses the
// EXISTING binding (id unchanged, no duplicate, no clobber) — both
// routes.

func TestSessionIngestReusesExistingBinding(t *testing.T) {
	// v1: pair first (slot enrolled), then session ingest.
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	before := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID)
	if len(before) != 1 {
		t.Fatalf("paired bindings = %d %v, want 1", len(before), before)
	}
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	// gv1Map presents gv1Slot, matching the enrolled binding slot.
	if code, _, body := ingestWithAuth(t, doFunc(w.do), "/api/v1/health/measurement-events",
		"Bearer "+aTok, string(mustJSON(t, gv1Map()))); code != http.StatusCreated {
		t.Fatalf("session ingest on paired owner = %d %s", code, body)
	}
	if after := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID); len(after) != 1 || after[0] != before[0] {
		t.Fatalf("v1 binding changed: %v -> %v", before, after)
	}

	// v2: the world pairs both owners; same assertion.
	w2 := newV2World(t)
	aTok2 := bearerLogin(t, w2.srv, itAliceLogin, itAlicePW)
	before2 := activeOKOKBindings(t, w2.db, w2.alice.UserID, w2.alice.HouseholdID)
	if len(before2) != 1 {
		t.Fatalf("paired bindings = %d %v, want 1", len(before2), before2)
	}
	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000e6")
	if code, _, body := ingestWithAuth(t, doFunc(w2.do), "/api/v1/health/events",
		"Bearer "+aTok2, string(mustJSON(t, m))); code != http.StatusCreated {
		t.Fatalf("v2 session ingest on paired owner = %d %s", code, body)
	}
	if after2 := activeOKOKBindings(t, w2.db, w2.alice.UserID, w2.alice.HouseholdID); len(after2) != 1 || after2[0] != before2[0] {
		t.Fatalf("v2 binding changed: %v -> %v", before2, after2)
	}
}

// 3. Device-path regression: device-credential ingest leaves the
// binding set untouched — provisioning is structurally unreachable on
// that path (the ensure call is gated on sessionAuthed; device
// credentials always come with the exchange-created binding), and the
// full pre-existing device test suite stays green unmodified.

func TestSessionIngestDevicePathNeverProvisions(t *testing.T) {
	// v1 route.
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	before := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID)
	if len(before) != 1 {
		t.Fatalf("paired bindings = %d %v, want 1", len(before), before)
	}
	if code, _ := w.ingest(t, aCred, mustJSON(t, gv1Map())); code != http.StatusCreated {
		t.Fatalf("device ingest = %d", code)
	}
	// v2 route.
	w2 := newV2World(t)
	before2 := activeOKOKBindings(t, w2.db, w2.alice.UserID, w2.alice.HouseholdID)
	if len(before2) != 1 {
		t.Fatalf("paired bindings = %d %v, want 1", len(before2), before2)
	}
	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000e7")
	if code, _, body := w2.postEvent(t, w2.aCred, mustJSON(t, m)); code != http.StatusCreated {
		t.Fatalf("v2 device ingest = %d %s", code, body)
	}
	if after := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID); len(after) != 1 || after[0] != before[0] {
		t.Fatalf("v1 binding changed after device ingest: %v -> %v", before, after)
	}
	if after2 := activeOKOKBindings(t, w2.db, w2.alice.UserID, w2.alice.HouseholdID); len(after2) != 1 || after2[0] != before2[0] {
		t.Fatalf("v2 binding changed after device ingest: %v -> %v", before2, after2)
	}
}

// 4. Concurrent first-ingest race (same owner, two sessions' worth of
// first ingests at once): exactly one binding row, both requests
// succeed — the unique index must never surface as a 500.

func TestSessionIngestConcurrentFirstBindingRace(t *testing.T) {
	w := newIntegWorld(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	const route = "/api/v1/health/measurement-events"

	bodies := []string{
		string(mustJSON(t, gv1NoSlot("00000000-0000-4000-8000-0000000000e8"))),
		string(mustJSON(t, gv1NoSlot("00000000-0000-4000-8000-0000000000e9"))),
	}
	var wg sync.WaitGroup
	codes := make([]int, len(bodies))
	for i, body := range bodies {
		wg.Add(1)
		go func(i int, body string) {
			defer wg.Done()
			req, err := http.NewRequest(http.MethodPost, w.srv.URL+route, strings.NewReader(body))
			if err != nil {
				t.Errorf("request: %v", err)
				return
			}
			req.Header.Set("Authorization", "Bearer "+aTok)
			req.Header.Set("Content-Type", "application/json")
			resp, err := w.srv.Client().Do(req)
			if err != nil {
				t.Errorf("do: %v", err)
				return
			}
			resp.Body.Close()
			codes[i] = resp.StatusCode
		}(i, body)
	}
	wg.Wait()
	for i, code := range codes {
		if code != http.StatusCreated {
			t.Fatalf("goroutine %d ingest = %d, want 201 (unique index must not 500)", i, code)
		}
	}
	if ids := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID); len(ids) != 1 {
		t.Fatalf("active bindings after race = %d %v, want exactly 1", len(ids), ids)
	}
}

// 5. A presented deviceSlot against the NULL-slot session-provisioned
// binding still fails attribution closed (slot checks untouched).

func TestSessionIngestPresentedSlotOnNullBindingIs422(t *testing.T) {
	w := newIntegWorld(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	do := doFunc(w.do)
	const route = "/api/v1/health/measurement-events"

	// Provision the NULL-slot binding via a slotless first ingest.
	if code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok,
		string(mustJSON(t, gv1NoSlot("00000000-0000-4000-8000-0000000000c5")))); code != http.StatusCreated {
		t.Fatalf("slotless first ingest = %d %s", code, body)
	}
	// gv1Map presents a deviceSlot (gv1Slot) — against a NULL-slot
	// binding that is attribution ambiguity, exactly as before.
	code, _, body := ingestWithAuth(t, do, route, "Bearer "+aTok,
		string(mustJSON(t, gv1Map())))
	if code != http.StatusUnprocessableEntity || !strings.Contains(body, "validation_failed") {
		t.Fatalf("presented slot on NULL-slot binding = %d %s, want generic 422", code, body)
	}
	var n int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM health_measurement_events WHERE id = ?`,
		"00000000-0000-4000-8000-0000000000a1").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("rejected ingest stored %d rows", n)
	}
}

// 6. Devices nil + session bearer → generic 401 (fail closed, same
// seam as Identity-nil); nothing is provisioned.

func TestSessionIngestDevicesNilFailsClosed(t *testing.T) {
	w := newIntegWorld(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)

	repo := NewSQLiteRepository(w.db)
	repo.Now = func() time.Time { return testNow }
	devices := NewDeviceService(w.db)
	mux := http.NewServeMux()
	(&Handler{
		Service:      &IngestService{Repo: repo, Now: repo.Now},
		Authenticate: devices.Authenticate,
		Identity:     w.idSvc,
		// Devices deliberately nil (miswired): the session path must
		// fail closed instead of ingesting unprovisioned.
	}).Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	codeNone, _, bodyNone := post(t, srv, "", "", mustJSON(t, gv1Map()))
	if codeNone != http.StatusUnauthorized {
		t.Fatalf("absent auth = %d", codeNone)
	}
	code, _, b := post(t, srv, aTok, "", mustJSON(t, gv1Map()))
	if code != http.StatusUnauthorized || b != bodyNone {
		t.Fatalf("session bearer without devices = %d %q, want byte-identical generic 401", code, b)
	}
	if ids := activeOKOKBindings(t, w.db, w.alice.UserID, w.alice.HouseholdID); len(ids) != 0 {
		t.Fatalf("provisioned %d bindings on the fail-closed path: %v", len(ids), ids)
	}
}

// 7. The session-provisioned event attributes as
// bound_profile_asserted under the provisioned NULL-slot binding
// (DB-level check; the accepted T-21 residual path).

func TestSessionIngestAttributionBoundProfileAsserted(t *testing.T) {
	w := newIntegWorld(t)
	aTok := bearerLogin(t, w.srv, itAliceLogin, itAlicePW)
	const route = "/api/v1/health/measurement-events"

	eventID := "00000000-0000-4000-8000-0000000000c7"
	if code, _, body := ingestWithAuth(t, doFunc(w.do), route, "Bearer "+aTok,
		string(mustJSON(t, gv1NoSlot(eventID)))); code != http.StatusCreated {
		t.Fatalf("session ingest = %d %s", code, body)
	}
	var attribution, origin, via, bindingID string
	if err := w.db.QueryRow(`
		SELECT attribution_status, origin_system, acquired_via, source_binding_id
		FROM health_measurement_events WHERE id = ?`, eventID).
		Scan(&attribution, &origin, &via, &bindingID); err != nil {
		t.Fatal(err)
	}
	if attribution != "bound_profile_asserted" || origin != "okok" || via != "native_ios_app" {
		t.Fatalf("attribution = %q %q %q", attribution, origin, via)
	}
	// The event attributes to the session-provisioned NULL-slot
	// binding — the same binding EnsureSessionBinding created.
	var slotIsNULL int
	if err := w.db.QueryRow(`
		SELECT COUNT(*) FROM health_bindings
		WHERE id = ? AND owner_user_id = ? AND household_id = ? AND slot_digest IS NULL AND state = 'active'`,
		bindingID, w.alice.UserID, w.alice.HouseholdID).Scan(&slotIsNULL); err != nil {
		t.Fatal(err)
	}
	if slotIsNULL != 1 {
		t.Fatalf("event binding %q is not the owner's provisioned NULL-slot binding", bindingID)
	}
}
