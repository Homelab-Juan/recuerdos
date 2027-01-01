package health

// ADR 0035 v2 end-to-end tests over a real temp SQLite database with
// the full migration series, real identity sessions and the real
// device-pairing credential seam (the integration_test.go posture).
// The v1 integration world is untouched; this file builds its own.

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

type v2World struct {
	db      *sql.DB
	idSvc   *identity.Service
	srv     *httptest.Server
	alice   *identity.Principal
	bob     *identity.Principal
	aCookie string
	aCSRF   string
	bCookie string
	bCSRF   string
	aCred   string
	bCred   string
}

const (
	v2AliceSlot = "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c" // == gv1Slot: the v1 route test pairs on it
	v2BobSlot   = "11111111-2222-4333-8444-555555555555"
)

func newV2World(t *testing.T) *v2World {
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
	w.aCred = w.pairDevice(t, w.aCookie, w.aCSRF, v2AliceSlot)
	w.bCred = w.pairDevice(t, w.bCookie, w.bCSRF, v2BobSlot)
	return w
}

func (w *v2World) login(t *testing.T, login, pw string) (cookie, csrf string) {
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

func (w *v2World) pairDevice(t *testing.T, cookie, csrf, slot string) string {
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
	return cred
}

func (w *v2World) do(t *testing.T, method, path, body, cookie, csrf string, headers map[string]string) (int, http.Header, string) {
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

func (w *v2World) postEvent(t *testing.T, cred string, payload []byte) (int, http.Header, string) {
	t.Helper()
	return w.do(t, "POST", "/api/v1/health/events", string(payload), "", "",
		map[string]string{"Authorization": "Bearer " + cred})
}

func (w *v2World) ingestOK(t *testing.T, cred string, m map[string]any) string {
	t.Helper()
	code, _, body := w.postEvent(t, cred, mustJSON(t, m))
	if code != http.StatusCreated {
		t.Fatalf("ingest = %d %s", code, body)
	}
	var ack map[string]any
	if err := json.Unmarshal([]byte(body), &ack); err != nil {
		t.Fatal(err)
	}
	if id, _ := ack["eventId"].(string); id != "" {
		return id
	}
	t.Fatalf("ack missing eventId: %s", body)
	return ""
}

func v2EventID(t *testing.T, prefix string) string {
	t.Helper()
	return fmt.Sprintf("00000000-0000-4000-8000-%012s", prefix)
}

// --- all five kinds: accept, persist, round-trip ----------------------

func TestV2AllKindsAcceptPersistRoundTrip(t *testing.T) {
	w := newV2World(t)

	bodyMass := v2BodyMassMap()
	bodyMass["eventId"] = v2EventID(t, "0000000000b1")
	sample := v2ActivitySampleMap()
	sample["eventId"] = v2EventID(t, "0000000000b2")
	daily := v2DailyAggregateMap()
	daily["eventId"] = v2EventID(t, "0000000000b3")
	sleep := v2SleepMap()
	sleep["eventId"] = v2EventID(t, "0000000000b4")
	workout := v2WorkoutMap()
	workout["eventId"] = v2EventID(t, "0000000000b5")

	for _, m := range []map[string]any{bodyMass, sample, daily, sleep, workout} {
		w.ingestOK(t, w.aCred, m)
	}

	// Stored rows: header + values + stages + idempotency, all scoped.
	var (
		kind, valueClass, origin, via, decoder, contract, tz string
		offset                                               int64
		lifecycle                                            string
		revision                                             int
		measured, start, end                                 sql.NullString
	)
	err := w.db.QueryRowContext(context.Background(), `
		SELECT kind, value_class, origin_system, acquired_via, decoder_id, contract_version,
			timezone, offset_seconds, measured_at_utc, start_at_utc, end_at_utc,
			lifecycle_state, revision
		FROM health_events WHERE id = ?`, bodyMass["eventId"]).
		Scan(&kind, &valueClass, &origin, &via, &decoder, &contract, &tz, &offset,
			&measured, &start, &end, &lifecycle, &revision)
	if err != nil {
		t.Fatal(err)
	}
	if kind != EventKindBodyMass || valueClass != ClassDirect || origin != "healthkit" ||
		via != "native_ios_app" || decoder != "healthkit_ios" || contract != "2.0" ||
		tz != "Europe/Madrid" || offset != 3600 || lifecycle != "accepted" || revision != 1 {
		t.Fatalf("body_mass header = %q %q %q %q %q %q %q %d %q %d",
			kind, valueClass, origin, via, decoder, contract, tz, offset, lifecycle, revision)
	}
	if !measured.Valid || measured.String != "2026-01-15T07:30:00.000000000Z" || start.Valid || end.Valid {
		t.Fatalf("body_mass timestamps = %v %v %v", measured, start, end)
	}
	var (
		metricID, presence string
		valueDecimal       sql.NullString
		valueScaled        sql.NullInt64
		unit               sql.NullString
		scale              sql.NullInt64
		ordinal            int
	)
	err = w.db.QueryRowContext(context.Background(), `
		SELECT ordinal, metric_id, presence_status, value_decimal, value_scaled, unit, scale
		FROM health_event_values WHERE event_id = ?`, bodyMass["eventId"]).
		Scan(&ordinal, &metricID, &presence, &valueDecimal, &valueScaled, &unit, &scale)
	if err != nil {
		t.Fatal(err)
	}
	if ordinal != 1 || metricID != "weight" || presence != "reported" ||
		!valueDecimal.Valid || valueDecimal.String != "82.340" ||
		!valueScaled.Valid || valueScaled.Int64 != 82340 {
		t.Fatalf("weight row = %d %q %q %q %d", ordinal, metricID, presence, valueDecimal.String, valueScaled.Int64)
	}
	if !unit.Valid || unit.String != "kg" || !scale.Valid || scale.Int64 != 1000 {
		t.Fatalf("unit/scale = %q %d", unit.String, scale.Int64)
	}

	// Sleep stages persisted in ordinal order with fixed-width UTC.
	rows, err := w.db.QueryContext(context.Background(), `
		SELECT ordinal, stage, start_at_utc, end_at_utc FROM health_event_stages
		WHERE event_id = ? ORDER BY ordinal`, sleep["eventId"])
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	stages := []string{}
	for rows.Next() {
		var o int
		var st, s, e string
		if err := rows.Scan(&o, &st, &s, &e); err != nil {
			t.Fatal(err)
		}
		stages = append(stages, fmt.Sprintf("%d|%s|%s|%s", o, st, s, e))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"1|in_bed|2026-01-14T23:00:00.000000000Z|2026-01-14T23:15:00.000000000Z",
		"2|asleep_core|2026-01-14T23:15:00.000000000Z|2026-01-15T02:00:00.000000000Z",
		"3|awake|2026-01-15T02:00:00.000000000Z|2026-01-15T02:10:00.000000000Z",
	}
	if strings.Join(stages, ";") != strings.Join(want, ";") {
		t.Fatalf("stages = %v, want %v", stages, want)
	}

	// Daily aggregate carries its three provider_aggregate values.
	var dvCount int
	if err := w.db.QueryRowContext(context.Background(), `
		SELECT COUNT(*) FROM health_event_values WHERE event_id = ?`, daily["eventId"]).Scan(&dvCount); err != nil {
		t.Fatal(err)
	}
	if dvCount != 3 {
		t.Fatalf("daily values = %d, want 3", dvCount)
	}
	var dcClass string
	if err := w.db.QueryRowContext(context.Background(), `
		SELECT value_class FROM health_events WHERE id = ?`, daily["eventId"]).Scan(&dcClass); err != nil {
		t.Fatal(err)
	}
	if dcClass != ClassProviderAggregate {
		t.Fatalf("daily value_class = %q", dcClass)
	}

	// Idempotency rows: one per accepted event, scoped to the owner.
	var idem int
	if err := w.db.QueryRowContext(context.Background(), `
		SELECT COUNT(*) FROM health_event_idempotency
		WHERE owner_user_id = ? AND operation = ?`, w.alice.UserID, EventsOperation).Scan(&idem); err != nil {
		t.Fatal(err)
	}
	if idem != 5 {
		t.Fatalf("idempotency rows = %d, want 5", idem)
	}

	// List round-trip: exact DTO fields and decimal strings.
	code, _, listBody := w.do(t, "GET", "/api/v1/health/events", "", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("list = %d %s", code, listBody)
	}
	var list struct {
		Events     []map[string]any `json:"events"`
		NextCursor any              `json:"nextCursor"`
	}
	if err := json.Unmarshal([]byte(listBody), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Events) != 5 || list.NextCursor != nil {
		t.Fatalf("list = %d events, nextCursor=%v", len(list.Events), list.NextCursor)
	}
	byID := map[string]map[string]any{}
	for _, e := range list.Events {
		byID[e["id"].(string)] = e
	}
	bm := byID[string(bodyMass["eventId"].(string))]
	if bm == nil {
		t.Fatal("body_mass missing from list")
	}
	if bm["contractVersion"] != "2.0" || bm["kind"] != EventKindBodyMass || bm["valueClass"] != ClassDirect ||
		bm["originSystem"] != "healthkit" || bm["acquiredVia"] != "native_ios_app" ||
		bm["timezone"] != "Europe/Madrid" || bm["offsetSeconds"] != float64(3600) ||
		bm["measuredAtUtc"] != "2026-01-15T07:30:00.000000000Z" ||
		bm["startAtUtc"] != nil || bm["endAtUtc"] != nil || bm["localDate"] != nil || bm["activityType"] != nil {
		t.Fatalf("body_mass DTO = %+v", bm)
	}
	metrics, _ := bm["metrics"].([]any)
	if len(metrics) != 1 {
		t.Fatalf("body_mass metrics = %+v", bm["metrics"])
	}
	mm := metrics[0].(map[string]any)
	if mm["metricId"] != "weight" || mm["presenceStatus"] != "reported" ||
		mm["value"] != "82.340" || mm["unit"] != "kg" {
		t.Fatalf("weight DTO = %+v", mm)
	}
	if st, _ := bm["stages"].([]any); len(st) != 0 {
		t.Fatalf("body_mass stages = %+v", bm["stages"])
	}
	sl := byID[string(sleep["eventId"].(string))]
	if sl == nil {
		t.Fatal("sleep missing from list")
	}
	sMetrics, _ := sl["metrics"].([]any)
	if len(sMetrics) != 0 {
		t.Fatalf("sleep metrics = %+v", sl["metrics"])
	}
	sStages, _ := sl["stages"].([]any)
	if len(sStages) != 3 {
		t.Fatalf("sleep stages = %+v", sl["stages"])
	}
	ss := sStages[0].(map[string]any)
	if ss["stage"] != "in_bed" || ss["startUtc"] != "2026-01-14T23:00:00.000000000Z" ||
		ss["endUtc"] != "2026-01-14T23:15:00.000000000Z" {
		t.Fatalf("sleep stage DTO = %+v", ss)
	}
	wk := byID[string(workout["eventId"].(string))]
	if wk == nil || wk["activityType"] != "running" || wk["valueClass"] != ClassProviderAggregate {
		t.Fatalf("workout DTO = %+v", wk)
	}
	dl := byID[string(daily["eventId"].(string))]
	if dl == nil || dl["localDate"] != "2026-01-15" {
		t.Fatalf("daily DTO = %+v", dl)
	}

	// Detail round-trip for every kind: same DTO shape.
	for _, e := range list.Events {
		id := e["id"].(string)
		code, _, detail := w.do(t, "GET", "/api/v1/health/events/"+id, "", w.aCookie, "", nil)
		if code != http.StatusOK {
			t.Fatalf("detail %s = %d %s", id, code, detail)
		}
		var dd map[string]any
		if err := json.Unmarshal([]byte(detail), &dd); err != nil {
			t.Fatal(err)
		}
		if dd["id"] != id || dd["contractVersion"] != "2.0" {
			t.Fatalf("detail mismatch: %+v", dd)
		}
		if _, ok := dd["metrics"].([]any); !ok {
			t.Fatalf("detail metrics not an array: %+v", dd)
		}
		if _, ok := dd["stages"].([]any); !ok {
			t.Fatalf("detail stages not an array: %+v", dd)
		}
	}
}

func TestV2StoredValuesAndOwnerScope(t *testing.T) {
	w := newV2World(t)
	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000c1")
	w.ingestOK(t, w.aCred, m)

	var owner, household, binding, fp string
	var ext string
	err := w.db.QueryRowContext(context.Background(), `
		SELECT owner_user_id, household_id, binding_id, fingerprint, extensions_json
		FROM health_events WHERE id = ?`, m["eventId"]).
		Scan(&owner, &household, &binding, &fp, &ext)
	if err != nil {
		t.Fatal(err)
	}
	if owner != w.alice.UserID || household != w.alice.HouseholdID || binding == "" {
		t.Fatalf("scope = %q %q %q", owner, household, binding)
	}
	if len(fp) != 64 {
		t.Fatalf("fingerprint = %q", fp)
	}
	if ext != "{}" {
		t.Fatalf("extensions_json = %q", ext)
	}
	// Binding exists and is the owner's active device binding.
	var bOwner string
	if err := w.db.QueryRowContext(context.Background(), `
		SELECT owner_user_id FROM health_bindings WHERE id = ?`, binding).Scan(&bOwner); err != nil {
		t.Fatal(err)
	}
	if bOwner != w.alice.UserID {
		t.Fatalf("binding owner = %q", bOwner)
	}
}

// --- replay / conflict / response loss --------------------------------

func TestV2ReplayConflictResponseLoss(t *testing.T) {
	w := newV2World(t)
	m := v2BodyMassMap()
	m["eventId"] = v2EventID(t, "0000000000d1")

	// First acceptance.
	code, _, body := w.postEvent(t, w.aCred, mustJSON(t, m))
	if code != http.StatusCreated {
		t.Fatalf("first = %d %s", code, body)
	}
	if r := body; !strings.Contains(r, `"replayed":false`) {
		t.Fatalf("first ack = %s", r)
	}

	// Response-loss replay: the server applied the request but the
	// client never saw the ack; a resend of the identical body acks.
	code, hdr, body := w.postEvent(t, w.aCred, mustJSON(t, m))
	if code != http.StatusOK || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("replay = %d %s", code, body)
	}
	if hdr.Get("Idempotent-Replay") != "true" {
		t.Fatalf("replay missing Idempotent-Replay header: %v", hdr)
	}

	// Same eventId with clientCreatedAt changed only: the fingerprint
	// excludes it, so this is still a replay.
	mChanged := v2BodyMassMap()
	mChanged["eventId"] = v2EventID(t, "0000000000d1")
	mChanged["clientCreatedAt"] = "2026-02-01T00:00:00Z"
	code, _, body = w.postEvent(t, w.aCred, mustJSON(t, mChanged))
	if code != http.StatusOK || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("clientCreatedAt-only replay = %d %s", code, body)
	}

	// Same eventId, different payload: idempotency conflict.
	mDiff := v2BodyMassMap()
	mDiff["eventId"] = v2EventID(t, "0000000000d1")
	mDiff["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "90", "unit": "kg",
	}}
	code, _, body = w.postEvent(t, w.aCred, mustJSON(t, mDiff))
	if code != http.StatusConflict || !strings.Contains(body, `"code":"idempotency_key_reuse"`) {
		t.Fatalf("conflict = %d %s", code, body)
	}

	// Exactly one stored row for the event despite all attempts.
	var n int
	if err := w.db.QueryRowContext(context.Background(), `
		SELECT COUNT(*) FROM health_events WHERE id = ?`, v2EventID(t, "0000000000d1")).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("events = %d, want 1", n)
	}

	// Another owner cannot replay or reuse alice's eventId.
	code, _, body = w.postEvent(t, w.bCred, mustJSON(t, m))
	if code != http.StatusConflict {
		t.Fatalf("bob replay of alice event = %d %s", code, body)
	}
	if strings.Contains(body, w.alice.UserID) {
		t.Fatalf("conflict leaks owner: %s", body)
	}
}

// --- HTTP validation matrix --------------------------------------------

func TestV2ValidationMatrix(t *testing.T) {
	w := newV2World(t)
	cases := []struct {
		name   string
		body   string
		status int
		code   string
	}{
		{"unknown field", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000f1","bogus":1}`, 400, "invalid_body"},
		{"float value", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"82.340"`, `82.34`, 1), 400, "invalid_body"},
		{"uppercase uuid", strings.Replace(mustJSONString(t, v2BodyMassMap()), "00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000E1", 1), 400, "invalid_body"},
		{"contract 1.0", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"2.0"`, `"1.0"`, 1), 422, "unsupported_contract_version"},
		{"contract 2.1", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"2.0"`, `"2.1"`, 1), 422, "unsupported_contract_version"},
		{"missing timezone", stripField(t, v2BodyMassMap(), "timezone"), 422, "validation_failed"},
		{"bad IANA timezone", strings.Replace(mustJSONString(t, v2BodyMassMap()), "Europe/Madrid", "Mars/Olympus", 1), 422, "validation_failed"},
		{"offset too high", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"offsetSeconds":3600`, `"offsetSeconds":50401`, 1), 422, "validation_failed"},
		{"offset too low", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"offsetSeconds":3600`, `"offsetSeconds":-50401`, 1), 422, "validation_failed"},
		{"bad unit", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"kg"`, `"g"`, 1), 422, "validation_failed"},
		{"steps with decimals", strings.Replace(mustJSONString(t, v2ActivitySampleMap()), `"1234"`, `"1234.5"`, 1), 422, "validation_failed"},
		{"weight not positive", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"82.340"`, `"0"`, 1), 422, "validation_failed"},
		{"duplicate metric ids", dupStepsBody(t), 422, "validation_failed"},
		{"sleep overlap", sleepOverlapBody(t), 422, "validation_failed"},
		{"sleep unsorted", sleepUnsortedBody(t), 422, "validation_failed"},
		{"sleep outside span", sleepOutsideBody(t), 422, "validation_failed"},
		{"workout bad activityType", strings.Replace(mustJSONString(t, v2WorkoutMap()), `"running"`, `"sprinting"`, 1), 422, "validation_failed"},
		{"source wrong origin", strings.Replace(mustJSONString(t, v2BodyMassMap()), `"healthkit"`, `"garmin"`, 1), 422, "validation_failed"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, _, body := w.postEvent(t, w.aCred, []byte(tc.body))
			if code != tc.status {
				t.Fatalf("status = %d %s, want %d", code, body, tc.status)
			}
			if !strings.Contains(body, `"code":"`+tc.code+`"`) {
				t.Fatalf("body = %s, want code %q", body, tc.code)
			}
		})
	}
}

func TestV2ValidationMatrixSleepStages(t *testing.T) {
	w := newV2World(t)
	// 257 stages: build one minute apart inside a wide session.
	stages := make([]string, 0, 257)
	for i := 0; i < 257; i++ {
		start := testNow.Add(time.Duration(i) * time.Minute).Format(time.RFC3339)
		end := testNow.Add(time.Duration(i+1) * time.Minute).Format(time.RFC3339)
		stages = append(stages, fmt.Sprintf(`{"stage":"asleep_core","startUtc":%q,"endUtc":%q}`, start, end))
	}
	body := strings.Replace(mustJSONString(t, v2SleepMap()),
		`"startUtc":"2026-01-14T23:00:00Z","endUtc":"2026-01-15T07:00:00Z"`,
		fmt.Sprintf(`"startUtc":%q,"endUtc":%q`,
			testNow.Format(time.RFC3339), testNow.Add(300*time.Minute).Format(time.RFC3339)), 1)
	body = replaceStages(t, body, "["+strings.Join(stages, ",")+"]")
	code, _, resp := w.postEvent(t, w.aCred, []byte(body))
	if code != 422 || !strings.Contains(resp, `"code":"validation_failed"`) {
		t.Fatalf("257 stages = %d %s", code, resp)
	}
}

func dupStepsBody(t *testing.T) string {
	t.Helper()
	m := v2DailyAggregateMap()
	m["metrics"] = append(m["metrics"].([]any), map[string]any{
		"metricId": "steps", "presenceStatus": "reported", "value": "10", "unit": "{count}",
	})
	return mustJSONString(t, m)
}

func sleepOverlapBody(t *testing.T) string {
	t.Helper()
	m := v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
		map[string]any{"stage": "asleep_core", "startUtc": "2026-01-15T01:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
	}
	return mustJSONString(t, m)
}

func sleepUnsortedBody(t *testing.T) string {
	t.Helper()
	m := v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "awake", "startUtc": "2026-01-15T02:00:00Z", "endUtc": "2026-01-15T02:10:00Z"},
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
	}
	return mustJSONString(t, m)
}

func sleepOutsideBody(t *testing.T) string {
	t.Helper()
	m := v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T22:00:00Z", "endUtc": "2026-01-14T23:00:00Z"},
	}
	return mustJSONString(t, m)
}

func stripField(t *testing.T, m map[string]any, field string) string {
	t.Helper()
	delete(m, field)
	return mustJSONString(t, m)
}

func replaceStages(t *testing.T, body, newStages string) string {
	t.Helper()
	start := strings.Index(body, `"stages":[`)
	if start < 0 {
		t.Fatal("fixture has no stages array")
	}
	// Find the matching closing bracket of the stages array.
	depth := 0
	for i := start + len(`"stages":`); i < len(body); i++ {
		switch body[i] {
		case '[':
			depth++
		case ']':
			depth--
			if depth == 0 {
				return body[:start+len(`"stages":`)] + newStages + body[i+1:]
			}
		}
	}
	t.Fatal("unbalanced stages array")
	return ""
}

func TestV2OversizeBody(t *testing.T) {
	w := newV2World(t)
	base := strings.TrimSuffix(mustJSONString(t, v2BodyMassMap()), "}")
	// Pad with a large (but well-formed) extensions value beyond 64KB.
	pad := strings.Repeat("x", MaxBodyBytes)
	body := base[:len(base)-1] + `,"extensions":{"pad":"` + pad + `"}}`
	code, _, resp := w.postEvent(t, w.aCred, []byte(body))
	if code != http.StatusRequestEntityTooLarge || !strings.Contains(resp, `"code":"payload_too_large"`) {
		t.Fatalf("oversize = %d %s", code, resp)
	}
}

// --- reads: pagination, filters, scope ----------------------------------

func TestV2ReadsPaginationFiltersScope(t *testing.T) {
	w := newV2World(t)
	ids := []string{}
	for i := 0; i < 5; i++ {
		m := v2BodyMassMap()
		id := v2EventID(t, fmt.Sprintf("0000000000%02x", i))
		m["eventId"] = id
		m["measuredAtUtc"] = fmt.Sprintf("2026-01-15T07:%02d:00Z", i*10)
		w.ingestOK(t, w.aCred, m)
		ids = append(ids, id)
	}
	// One workout for the kind filter.
	wk := v2WorkoutMap()
	wk["eventId"] = v2EventID(t, "0000000000a0")
	w.ingestOK(t, w.aCred, wk)

	// Full list: 6 events, newest first by sort instant.
	code, _, body := w.do(t, "GET", "/api/v1/health/events?limit=200", "", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("list = %d %s", code, body)
	}
	var full struct {
		Events []map[string]any `json:"events"`
	}
	if err := json.Unmarshal([]byte(body), &full); err != nil {
		t.Fatal(err)
	}
	if len(full.Events) != 6 {
		t.Fatalf("list = %d events", len(full.Events))
	}
	// Descending measuredAt: 07:40, 07:30, ..., 07:00, then the workout (06:00).
	order := []string{}
	for _, e := range full.Events {
		order = append(order, e["id"].(string))
	}
	wantOrder := []string{
		v2EventID(t, "000000000004"),
		v2EventID(t, "000000000003"),
		v2EventID(t, "000000000002"),
		v2EventID(t, "000000000001"),
		v2EventID(t, "000000000000"),
		v2EventID(t, "0000000000a0"),
	}
	if strings.Join(order, ",") != strings.Join(wantOrder, ",") {
		t.Fatalf("order = %v, want %v", order, wantOrder)
	}

	// Cursor pagination with limit=2: three pages, no gaps/dupes.
	seen := []string{}
	cursor := ""
	pages := 0
	for {
		path := "/api/v1/health/events?limit=2"
		if cursor != "" {
			path += "&cursor=" + cursor
		}
		code, _, body := w.do(t, "GET", path, "", w.aCookie, "", nil)
		if code != http.StatusOK {
			t.Fatalf("page = %d %s", code, body)
		}
		var page struct {
			Events     []map[string]any `json:"events"`
			NextCursor *string          `json:"nextCursor"`
		}
		if err := json.Unmarshal([]byte(body), &page); err != nil {
			t.Fatal(err)
		}
		pages++
		for _, e := range page.Events {
			seen = append(seen, e["id"].(string))
		}
		if page.NextCursor == nil {
			break
		}
		cursor = *page.NextCursor
		if pages > 10 {
			t.Fatal("pagination did not terminate")
		}
	}
	if pages != 3 || len(seen) != 6 {
		t.Fatalf("pages = %d seen = %d", pages, len(seen))
	}
	if strings.Join(seen, ",") != strings.Join(wantOrder, ",") {
		t.Fatalf("paged order = %v", seen)
	}

	// Kind filter.
	code, _, body = w.do(t, "GET", "/api/v1/health/events?kind=workout", "", w.aCookie, "", nil)
	if code != http.StatusOK || !strings.Contains(body, v2EventID(t, "0000000000a0")) ||
		strings.Contains(body, v2EventID(t, "000000000000")) {
		t.Fatalf("kind filter = %d %s", code, body)
	}
	code, _, body = w.do(t, "GET", "/api/v1/health/events?kind=weigh_in", "", w.aCookie, "", nil)
	if code != 422 {
		t.Fatalf("invalid kind = %d %s", code, body)
	}

	// From/to inclusive over the sort instant.
	code, _, body = w.do(t, "GET",
		"/api/v1/health/events?from=2026-01-15T07:10:00Z&to=2026-01-15T07:30:00Z", "", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("from/to = %d %s", code, body)
	}
	var filtered struct {
		Events []map[string]any `json:"events"`
	}
	if err := json.Unmarshal([]byte(body), &filtered); err != nil {
		t.Fatal(err)
	}
	if len(filtered.Events) != 3 {
		t.Fatalf("from/to events = %d, want 3 (inclusive)", len(filtered.Events))
	}

	// Malformed cursor and bad params: 422.
	for _, q := range []string{
		"cursor=not-base64!!",
		"cursor=" + rawB64(`{"s":"nope","id":"x"}`),
		"cursor=" + rawB64(`{"s":"","id":""}`),
		"limit=abc",
		"limit=0",
		"from=2026-01-15T07:10:00+00:00",
		"to=nonsense",
	} {
		code, _, body := w.do(t, "GET", "/api/v1/health/events?"+q, "", w.aCookie, "", nil)
		if code != 422 {
			t.Fatalf("%s = %d %s", q, code, body)
		}
	}

	// Owner scope: bob sees none of alice's events; empty list is [].
	code, _, body = w.do(t, "GET", "/api/v1/health/events", "", w.bCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("bob list = %d %s", code, body)
	}
	for _, id := range ids {
		if strings.Contains(body, id) {
			t.Fatalf("bob list leaks alice event %s", id)
		}
	}
	if !strings.Contains(body, `"events":[]`) {
		t.Fatalf("bob empty list not []: %s", body)
	}

	// Hidden ≡ missing for bob: other-owner id and unknown id byte-identical.
	codeHidden, _, hiddenBody := w.do(t, "GET", "/api/v1/health/events/"+ids[0], "", w.bCookie, "", nil)
	codeMissing, _, missingBody := w.do(t, "GET", "/api/v1/health/events/99999999-9999-4999-8999-999999999999", "", w.bCookie, "", nil)
	if codeHidden != 404 || codeMissing != 404 || hiddenBody != missingBody {
		t.Fatalf("hidden=%d/%q missing=%d/%q", codeHidden, hiddenBody, codeMissing, missingBody)
	}
	if !strings.Contains(hiddenBody, `"code":"not_found"`) {
		t.Fatalf("404 body = %s", hiddenBody)
	}

	// Unauthenticated reads and writes: generic 401.
	if code, _, _ := w.do(t, "GET", "/api/v1/health/events", "", "", "", nil); code != 401 {
		t.Fatalf("unauth list = %d", code)
	}
	if code, _, _ := w.do(t, "GET", "/api/v1/health/events/"+ids[0], "", "", "", nil); code != 401 {
		t.Fatalf("unauth detail = %d", code)
	}
	if code, _, _ := w.do(t, "POST", "/api/v1/health/events", mustJSONString(t, v2BodyMassMap()), "", "", nil); code != 401 {
		t.Fatalf("unauth post = %d", code)
	}
	if code, _, _ := w.do(t, "POST", "/api/v1/health/events", mustJSONString(t, v2BodyMassMap()), "", "",
		map[string]string{"Authorization": "Bearer hdev_garbage"}); code != 401 {
		t.Fatalf("bad-credential post = %d", code)
	}
}

func rawB64(s string) string {
	// base64url without padding, matching the cursor wire format.
	return strings.TrimRight(base64.RawURLEncoding.EncodeToString([]byte(s)), "=")
}

// --- contract isolation: v1 untouched, v2 rejects 1.x -------------------

func TestV2ContractIsolation(t *testing.T) {
	w := newV2World(t)

	// v1 route still rejects a 2.0 version (frozen gate) and still
	// accepts the GV-1 fixture unchanged.
	v1Map := gv1Map()
	v1Map["contractVersion"] = "2.0"
	code, _, body := w.do(t, "POST", "/api/v1/health/measurement-events", mustJSONString(t, v1Map), "", "",
		map[string]string{"Authorization": "Bearer " + w.aCred})
	if code != 422 || !strings.Contains(body, `"code":"unsupported_contract_version"`) {
		t.Fatalf("v1 route with 2.0 = %d %s", code, body)
	}
	code, _, body = w.do(t, "POST", "/api/v1/health/measurement-events", mustJSONString(t, gv1Map()), "", "",
		map[string]string{"Authorization": "Bearer " + w.aCred})
	if code != http.StatusCreated {
		t.Fatalf("v1 route GV-1 = %d %s", code, body)
	}

	// v2 route rejects 1.0 (and the v1 body shape itself).
	v2Map := v2BodyMassMap()
	v2Map["contractVersion"] = "1.0"
	code, _, body = w.postEvent(t, w.aCred, mustJSON(t, v2Map))
	if code != 422 || !strings.Contains(body, `"code":"unsupported_contract_version"`) {
		t.Fatalf("v2 route with 1.0 = %d %s", code, body)
	}
	code, _, body = w.postEvent(t, w.aCred, mustJSON(t, gv1Map()))
	if code != 400 {
		t.Fatalf("v2 route with v1 body = %d %s", code, body)
	}
}

// --- fail-closed mounting ------------------------------------------------

func TestV2FailsClosed(t *testing.T) {
	// Handler without the v2 service or resolver: the v2 POST route is
	// mounted but fails closed with the generic 401 (v1 mounting rule).
	mux := http.NewServeMux()
	(&Handler{}).Register(mux)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/health/events",
		strings.NewReader(mustJSONString(t, v2BodyMassMap())))
	req.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"code":"unauthenticated"`) {
		t.Fatalf("v2 without resolver = %d %s", rec.Code, rec.Body.String())
	}

	// Session reads register only with Identity AND the v2 service:
	// without Events the GET route is absent. The path still matches
	// the unconditionally-mounted POST pattern, so the mux answers
	// 405 — proving GET is not served.
	w := newV2World(t)
	mux2 := http.NewServeMux()
	(&identity.Handler{Service: w.idSvc}).Register(mux2)
	(&Handler{Events: nil, Identity: w.idSvc}).Register(mux2)
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/health/events", nil)
	req.Header.Set("Cookie", w.aCookie)
	mux2.ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("v2 reads without Events = %d, want 405 (GET not registered)", rec.Code)
	}
}

// --- no leaks in read DTOs ------------------------------------------------

func TestV2ReadsLeakNothing(t *testing.T) {
	w := newV2World(t)
	m := v2BodyMassMap()
	id := v2EventID(t, "0000000000e1")
	m["eventId"] = id
	m["extensions"] = map[string]string{"note": "secret-marker"}
	w.ingestOK(t, w.aCred, m)

	var fp, binding string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT fingerprint, binding_id FROM health_events WHERE id = ?`, id).Scan(&fp, &binding); err != nil {
		t.Fatal(err)
	}

	code, _, body := w.do(t, "GET", "/api/v1/health/events/"+id, "", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("detail = %d %s", code, body)
	}
	for _, leak := range []string{w.alice.UserID, w.alice.HouseholdID, binding, fp, "secret-marker"} {
		if strings.Contains(body, leak) {
			t.Fatalf("detail leaks %q", leak)
		}
	}
	code, _, body = w.do(t, "GET", "/api/v1/health/events", "", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("list = %d %s", code, body)
	}
	for _, leak := range []string{w.alice.UserID, w.alice.HouseholdID, binding, fp} {
		if strings.Contains(body, leak) {
			t.Fatalf("list leaks %q", leak)
		}
	}
}
