package health

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/platform"
)

type sqlWorld struct {
	db   *sql.DB
	repo *SQLiteRepository
	svc  *IngestService
	path string
}

func seedPrincipal(t *testing.T, db *sql.DB, userID, householdID string) {
	t.Helper()
	ctx := context.Background()
	ts := "2026-01-01T00:00:00Z"
	if _, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO users (id, login_name, password_hash, created_at, updated_at) VALUES (?, ?, 'x', ?, ?)`, userID, userID+"-login", ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO households (id, name, created_at, updated_at) VALUES (?, 'Home', ?, ?)`, householdID, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES (?, ?, ?, 'owner', 'active', ?, ?)`, "m-"+userID, userID, householdID, ts, ts); err != nil {
		t.Fatal(err)
	}
}

func seedBindingRow(t *testing.T, db *sql.DB, id string, p Principal, slotLabel string) {
	t.Helper()
	var slot any
	if slotLabel != "" {
		d := slotDigestBytes(slotLabel)
		slot = d[:]
	}
	_, err := db.ExecContext(context.Background(), `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok', ?, 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		id, p.HouseholdID, p.UserID, slot)
	if err != nil {
		t.Fatal(err)
	}
}

func newSQLWorld(t *testing.T) *sqlWorld {
	t.Helper()
	path := filepath.Join(t.TempDir(), "health-test.sqlite")
	db, err := platform.OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	seedPrincipal(t, db, aliceP.UserID, aliceP.HouseholdID)
	seedPrincipal(t, db, bobP.UserID, bobP.HouseholdID)
	seedBindingRow(t, db, "11111111-1111-4111-8111-111111111111", aliceP, gv1Slot)
	seedBindingRow(t, db, "22222222-2222-4222-8222-222222222222", bobP, "11111111-2222-4333-8444-555555555555")
	repo := NewSQLiteRepository(db)
	repo.Now = func() time.Time { return testNow }
	svc := &IngestService{Repo: repo, Now: repo.Now}
	return &sqlWorld{db: db, repo: repo, svc: svc, path: path}
}

func (w *sqlWorld) count(t *testing.T, table string) int {
	t.Helper()
	var n int
	if err := w.db.QueryRowContext(context.Background(), "SELECT COUNT(*) FROM "+table).Scan(&n); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

func (w *sqlWorld) healthCounts(t *testing.T) (events, values, snaps, idem int) {
	t.Helper()
	return w.count(t, "health_measurement_events"), w.count(t, "health_metric_values"),
		w.count(t, "health_profile_snapshots"), w.count(t, "health_idempotency")
}

func sqlIngestMap(t *testing.T, w *sqlWorld, p Principal, m map[string]any) (IngestResult, error) {
	t.Helper()
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		return IngestResult{}, err
	}
	return w.svc.Ingest(context.Background(), p, req)
}

func TestSQLiteGV1PersistenceAndScaledValues(t *testing.T) {
	w := newSQLWorld(t)
	res, err := sqlIngestMap(t, w, aliceP, gv1Map())
	if err != nil || res.Replayed {
		t.Fatalf("GV1 ingest = %+v err=%v", res, err)
	}
	e, v, s, i := w.healthCounts(t)
	if e != 1 || v != 11 || s != 1 || i != 1 {
		t.Fatalf("counts events=%d values=%d snaps=%d idem=%d, want 1/11/1/1", e, v, s, i)
	}
	want := map[string]int64{
		"weight": 82340, "impedance": 5125, "body_fat_percent": 21375,
		"water_percent": 48126, "muscle_percent": 33333, "protein_percent": 18050,
		"bone_mass": 2751, "lean_body_mass": 64802, "basal_metabolic_rate": 1712500,
		"visceral_fat_index": 7250, "metabolic_age": 31,
	}
	for kind, scaled := range want {
		var got sql.NullInt64
		var txt sql.NullString
		err := w.db.QueryRowContext(context.Background(),
			`SELECT normalized_value_scaled, original_value_text FROM health_metric_values WHERE event_id=? AND canonical_metric_id=?`,
			"00000000-0000-4000-8000-0000000000a1", kind).Scan(&got, &txt)
		if err != nil || !got.Valid || got.Int64 != scaled {
			t.Fatalf("%s scaled=%v/%v err=%v, want %d", kind, got, txt, err, scaled)
		}
	}
	var heightMM sql.NullInt64
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT height_normalized_mm FROM health_profile_snapshots WHERE event_id='00000000-0000-4000-8000-0000000000a1'`).Scan(&heightMM); err != nil || !heightMM.Valid || heightMM.Int64 != 1670 {
		t.Fatalf("height mm = %v err=%v, want 1670", heightMM, err)
	}
	// Audit row present and payload-free (no measurement values).
	var details string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT details FROM audit_events WHERE event_type='health.measurement_event.create'`).Scan(&details); err != nil {
		t.Fatalf("audit row: %v", err)
	}
	for _, leak := range []string{"82.340", "167", "female"} {
		if contains(details, leak) {
			t.Fatalf("audit details leak %q: %s", leak, details)
		}
	}
	// Exact replay acks without new rows.
	res, err = sqlIngestMap(t, w, aliceP, gv1Map())
	if err != nil || !res.Replayed {
		t.Fatalf("replay = %+v err=%v", res, err)
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("replay created second event")
	}
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (s == sub || indexOf(s, sub) >= 0)
}
func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func legacyizeGV1(m map[string]any, weight string, impedancePresence string, compPresence map[string]string) {
	m["deviceSlot"] = nil
	m["profileSnapshot"] = nil
	for _, v := range m["values"].([]map[string]any) {
		kind := v["kind"].(string)
		isDirect := kind == "weight" || kind == "impedance"
		if isDirect && kind == "weight" {
			v["value"] = weight
			v["presenceStatus"] = "reported"
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "unknown_legacy"
			continue
		}
		if kind == "impedance" {
			v["presenceStatus"] = impedancePresence
			if impedancePresence == "reported" {
				v["value"] = "450"
				v["unit"] = "Ohm"
			} else {
				v["value"] = nil
				v["unit"] = nil
			}
			if impedancePresence == "reported" {
				v["calculationLocation"] = "none"
				v["calculatorId"] = "none"
				v["decoderId"] = "unknown_legacy"
			} else {
				v["calculationLocation"] = "unknown_legacy"
				v["calculatorId"] = "unknown_legacy"
				v["decoderId"] = "unknown_legacy"
			}
			continue
		}
		pres := compPresence[kind]
		if pres == "" {
			pres = "unsupported"
		}
		v["presenceStatus"] = pres
		if pres != "reported" {
			v["value"] = nil
			v["unit"] = nil
		}
		v["calculationLocation"] = "unknown_legacy"
		v["calculatorId"] = "unknown_legacy"
		v["decoderId"] = "unknown_legacy"
	}
}

func TestSQLiteGV2LegacyAndGV4PartialPersistence(t *testing.T) {
	w := newSQLWorld(t)
	// GV-2: weight-only V11 legacy.
	m := gv1Map()
	m["eventId"] = "00000000-0000-4000-8000-0000000000b2"
	m["deviceClassReported"] = "OKOK V11"
	legacyizeGV1(m, "75", "unsupported", nil)
	if _, err := sqlIngestMap(t, w, aliceP, m); err != nil {
		t.Fatalf("GV2 ingest: %v", err)
	}
	var disp, epoch string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT s.disposition, e.provenance_epoch FROM health_profile_snapshots s JOIN health_measurement_events e ON e.id=s.event_id WHERE e.id=?`,
		"00000000-0000-4000-8000-0000000000b2").Scan(&disp, &epoch); err != nil || disp != "missing" || epoch != "legacy" {
		t.Fatalf("GV2 snapshot disp=%q epoch=%q err=%v", disp, epoch, err)
	}
	var wScaled int64
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT normalized_value_scaled FROM health_metric_values WHERE event_id=? AND canonical_metric_id='weight'`,
		"00000000-0000-4000-8000-0000000000b2").Scan(&wScaled); err != nil || wScaled != 75000 {
		t.Fatalf("GV2 weight scaled=%d err=%v", wScaled, err)
	}
	// GV-4: partial legacy composition (body fat only reported).
	m4 := gv1Map()
	m4["eventId"] = "00000000-0000-4000-8000-0000000000b4"
	m4["deviceClassReported"] = "OKOK C0"
	legacyizeGV1(m4, "70.5", "reported", map[string]string{
		"body_fat_percent": "reported", "water_percent": "missing", "muscle_percent": "missing",
		"protein_percent": "missing", "bone_mass": "missing", "lean_body_mass": "missing",
		"basal_metabolic_rate": "missing", "visceral_fat_index": "missing", "metabolic_age": "missing",
	})
	valueOf(m4, "body_fat_percent")["value"] = "17.5"
	valueOf(m4, "body_fat_percent")["unit"] = "%"
	if _, err := sqlIngestMap(t, w, aliceP, m4); err != nil {
		t.Fatalf("GV4 ingest: %v", err)
	}
	var pres string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT presence_status FROM health_metric_values WHERE event_id=? AND canonical_metric_id='water_percent'`,
		"00000000-0000-4000-8000-0000000000b4").Scan(&pres); err != nil || pres != "missing" {
		t.Fatalf("GV4 water presence=%q err=%v, want missing", pres, err)
	}
}

func TestSQLiteGV3FabricatedProfileStoredFlagged(t *testing.T) {
	w := newSQLWorld(t)
	m := gv1Map()
	m["eventId"] = "00000000-0000-4000-8000-0000000000b3"
	snap := m["profileSnapshot"].(map[string]any)
	snap["ageYears"] = 30
	snap["sexCategory"] = "male"
	snap["heightValue"] = "175"
	snap["profileConfigStatus"] = "app_default_fabricated"
	if _, err := sqlIngestMap(t, w, aliceP, m); err != nil {
		t.Fatalf("GV3 ingest: %v", err)
	}
	var cfg string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT profile_config_status FROM health_profile_snapshots WHERE event_id=?`,
		"00000000-0000-4000-8000-0000000000b3").Scan(&cfg); err != nil || cfg != "app_default_fabricated" {
		t.Fatalf("GV3 cfg=%q err=%v", cfg, err)
	}
}

func TestSQLiteGV6ZeroRowRejections(t *testing.T) {
	w := newSQLWorld(t)
	assertZero := func(name string) {
		t.Helper()
		e, v, s, i := w.healthCounts(t)
		if e != 0 || v != 0 || s != 0 || i != 0 {
			t.Fatalf("%s stored rows e=%d v=%d s=%d i=%d, want all zero", name, e, v, s, i)
		}
	}
	// 6a foreign slot.
	m := gv1Map()
	m["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	if _, err := sqlIngestMap(t, w, aliceP, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6a err=%v", err)
	}
	assertZero("6a")
	// 6e JSON number decimal.
	m = gv1Map()
	valueOf(m, "weight")["value"] = 70.5
	if _, err := sqlIngestMap(t, w, aliceP, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6e err=%v", err)
	}
	assertZero("6e")
	// 6b forbidden key at decode.
	m = gv1Map()
	m["userId"] = bobP.UserID
	_, err := DecodeRequest(mustJSON(t, m))
	var malformedErr error
	_ = malformedErr
	if err == nil {
		t.Fatal("6b decode unexpectedly succeeded")
	}
	assertZero("6b")
	// 6c presence matrix (age 12 + water reported 0) -> service path.
	m = gv1Map()
	m["profileSnapshot"].(map[string]any)["ageYears"] = 12
	valueOf(m, "water_percent")["value"] = "0"
	if _, err := sqlIngestMap(t, w, aliceP, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6c err=%v", err)
	}
	assertZero("6c")
}

func TestSQLiteCrossPrincipalAndReuseConflicts(t *testing.T) {
	w := newSQLWorld(t)
	if _, err := sqlIngestMap(t, w, aliceP, gv1Map()); err != nil {
		t.Fatal(err)
	}
	// 6g bob same payload.
	if _, err := sqlIngestMap(t, w, bobP, gv1Map()); !errors.Is(err, ErrIDConflict) {
		t.Fatalf("6g err=%v", err)
	}
	// 6h alice spelling change -> reuse.
	m := gv1Map()
	valueOf(m, "weight")["value"] = "82.34"
	if _, err := sqlIngestMap(t, w, aliceP, m); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("6h err=%v", err)
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("conflicts stored extra events: %d", e)
	}
}

func TestSQLiteTransactionsRollBackAtFailurePoints(t *testing.T) {
	w := newSQLWorld(t)
	ctx := context.Background()
	req := mustDecode(t, gv1Map())
	norm, err := NormalizeAndValidate(req, testNow)
	if err != nil {
		t.Fatal(err)
	}
	fp := Fingerprint(req)

	assertZero := func(name string) {
		t.Helper()
		e, v, s, i := w.healthCounts(t)
		if e != 0 || v != 0 || s != 0 || i != 0 {
			t.Fatalf("%s left partial rows e=%d v=%d s=%d i=%d", name, e, v, s, i)
		}
	}

	// Failure at values insert: duplicate metric row (PK violation mid-tx).
	bad := *norm
	bad.Values = append([]NormalizedValue{}, norm.Values...)
	bad.Values[1].Kind = bad.Values[0].Kind
	if err := w.repo.StoreAccepted(ctx, AcceptedEvent{Principal: aliceP, EventID: norm.EventID, Fingerprint: fp, Normalized: &bad, Request: req}); err == nil {
		t.Fatal("duplicate-kind store unexpectedly succeeded")
	}
	assertZero("values")

	// Failure at snapshot insert: complete disposition with NULL age (CHECK).
	bad2 := *norm
	snap2 := norm.Snapshot
	snap2.AgeYears = nil
	bad2.Snapshot = snap2
	if err := w.repo.StoreAccepted(ctx, AcceptedEvent{Principal: aliceP, EventID: norm.EventID, Fingerprint: fp, Normalized: &bad2, Request: req}); err == nil {
		t.Fatal("snapshot-check store unexpectedly succeeded")
	}
	assertZero("snapshot")

	// Failure at idempotency insert: pre-seeded conflicting record.
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO health_idempotency (principal_user_id, household_id, operation, event_id, fingerprint, state, created_at)
		VALUES (?, ?, ?, ?, ?, 'accepted', ?)`,
		aliceP.UserID, aliceP.HouseholdID, Operation, norm.EventID, mustFPBytes(t, fp), "2026-01-01T00:00:00Z"); err != nil {
		t.Fatal(err)
	}
	if err := w.repo.StoreAccepted(ctx, AcceptedEvent{Principal: aliceP, EventID: norm.EventID, Fingerprint: fp, Normalized: norm, Request: req}); !errors.Is(err, ErrEventExists) {
		t.Fatalf("idem-conflict err=%v, want ErrEventExists", err)
	}
	var e int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM health_measurement_events`).Scan(&e); err != nil || e != 0 {
		t.Fatalf("idem failure left event rows: %d err=%v", e, err)
	}
}

func mustFPBytes(t *testing.T, fp string) []byte {
	t.Helper()
	b, err := fingerprintBytes(fp)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestSQLiteConcurrentDuplicateStoresOnce(t *testing.T) {
	w := newSQLWorld(t)
	req := mustDecode(t, gv1Map())
	const n = 16
	var wg sync.WaitGroup
	results := make([]IngestResult, n)
	errs := make([]error, n)
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], errs[i] = w.svc.Ingest(context.Background(), aliceP, req)
		}(i)
	}
	wg.Wait()
	fresh := 0
	for i := range n {
		if errs[i] != nil {
			t.Fatalf("goroutine %d: %v", i, errs[i])
		}
		if !results[i].Replayed {
			fresh++
		}
	}
	if fresh != 1 {
		t.Fatalf("fresh=%d, want exactly 1", fresh)
	}
	e, v, s, i := w.healthCounts(t)
	if e != 1 || v != 11 || s != 1 || i != 1 {
		t.Fatalf("counts %d/%d/%d/%d, want 1/11/1/1", e, v, s, i)
	}
}

func TestSQLiteReplayAfterReopenAndTombstoneRetention(t *testing.T) {
	w := newSQLWorld(t)
	if _, err := sqlIngestMap(t, w, aliceP, gv1Map()); err != nil {
		t.Fatal(err)
	}
	// Tombstone directly (no lifecycle route in v1 backend milestone):
	// event lifecycle + idempotency state, retained rows.
	ctx := context.Background()
	if _, err := w.db.ExecContext(ctx, `
		UPDATE health_measurement_events SET lifecycle_state='owner_deleted',
			deleted_at='2026-02-01T00:00:00Z', deletion_provenance='owner_deleted', updated_at='2026-02-01T00:00:00Z', revision=2
		WHERE id=?`, "00000000-0000-4000-8000-0000000000a1"); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `UPDATE health_idempotency SET state='tombstoned' WHERE event_id=?`,
		"00000000-0000-4000-8000-0000000000a1"); err != nil {
		t.Fatal(err)
	}
	// Close and reopen the same file: exact replay still acks, no resurrection.
	if err := w.db.Close(); err != nil {
		t.Fatal(err)
	}
	db2, err := platform.OpenSQLite(w.path)
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()
	repo2 := NewSQLiteRepository(db2)
	repo2.Now = func() time.Time { return testNow }
	svc2 := &IngestService{Repo: repo2, Now: repo2.Now}
	req := mustDecode(t, gv1Map())
	res, err := svc2.Ingest(ctx, aliceP, req)
	if err != nil || !res.Replayed {
		t.Fatalf("post-reopen tombstone replay = %+v err=%v", res, err)
	}
	var lifecycle string
	var nEvents int
	if err := db2.QueryRowContext(ctx, `SELECT lifecycle_state FROM health_measurement_events WHERE id=?`,
		"00000000-0000-4000-8000-0000000000a1").Scan(&lifecycle); err != nil {
		t.Fatal(err)
	}
	if err := db2.QueryRowContext(ctx, `SELECT COUNT(*) FROM health_measurement_events`).Scan(&nEvents); err != nil {
		t.Fatal(err)
	}
	if lifecycle != "owner_deleted" || nEvents != 1 {
		t.Fatalf("tombstone resurrected/changed: lifecycle=%q events=%d", lifecycle, nEvents)
	}
	rec, found, err := repo2.Lookup(ctx, "00000000-0000-4000-8000-0000000000a1")
	if err != nil || !found || !rec.Tombstoned {
		t.Fatalf("lookup after reopen = %+v found=%v err=%v, want tombstoned retained record", rec, found, err)
	}
}
