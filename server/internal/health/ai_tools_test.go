package health

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

type healthToolWorld struct {
	reg   *ToolRegistry
	alice Principal
	bob   Principal
	// seed ingests one more weekly weigh-in for alice; deviceClass
	// varies the event's reported device class (the bucket-change test
	// seeds a second comparability bucket through it).
	seed func(day, value, deviceClass string)
}

// newHealthToolWorld builds a real owner-scoped world: two principals
// over migrated SQLite, a paired scale binding, and three weeks of
// weekly weight events for alice ingested through the real IngestService
// (new-contract stamps; only weight reported — the audited presence
// matrix, ADR 0014 D2.2).
func newHealthToolWorld(t *testing.T) *healthToolWorld {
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
	_, raw, err := idSvc.CreateInvitation(ctx, alice, "test", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := idSvc.AcceptInvitation(ctx, identity.AcceptInvitationInput{
		Token: raw, LoginName: itBobLogin, Password: itBobPW,
	}); err != nil {
		t.Fatal(err)
	}
	bobAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: itBobLogin, Password: itBobPW})
	if err != nil {
		t.Fatal(err)
	}
	bob := authPrincipal(bobAuth)

	repo := NewSQLiteRepository(db)
	repo.Now = func() time.Time { return testNow }
	devices := NewDeviceService(db)
	devices.Now = repo.Now
	ingest := &IngestService{Repo: repo, Now: repo.Now}
	reg := &ToolRegistry{Reads: NewReadService(db)}

	aliceHH := Principal{UserID: alice.UserID, HouseholdID: alice.HouseholdID}
	bobHH := Principal{UserID: bob.UserID, HouseholdID: bob.HouseholdID}

	// Bind alice's scale first: ingestion attributes through the
	// subject-confirmed binding (ADR 0013 D3).
	pairing, err := devices.CreatePairingToken(ctx, aliceHH)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := devices.ExchangePairingToken(ctx, pairing.Token,
		"3f9a1c2e-8b7d-4e6f-a1c2-3d4e5f607182", "127.0.0.1"); err != nil {
		t.Fatalf("pair: %v", err)
	}

	seedN := 0
	seed := func(day, value, deviceClass string) {
		seedN++
		mi := day + "T07:00:00Z"
		off := int64(3600) // Europe/Madrid, December (CET)
		reported := PresenceReported
		// Client-minted event UUID (ADR 0013 D4 idempotency identity).
		eventID := fmt.Sprintf("a1b2c3d%d-0000-4000-8000-000000000000", seedN)
		age := int64(35)
		// Stamped-epoch stamp rules (validate.go detectEpoch): direct
		// kinds carry (none, none, okok_parser_ios); client-calculated
		// composition carries (native_client, okok_v2lib_ios_port, …).
		// The adult presence matrix (age > 17) reports every registry
		// metric; the bucket-change test varies the event's device
		// class instead — same epoch, different bucket.
		compositionValues := map[string]string{
			KindBodyFatPercent:     "20.0",
			KindWaterPercent:       "55.0",
			KindMusclePercent:      "40.0",
			KindProteinPercent:     "18.0",
			KindBoneMass:           "3.2",
			KindLeanBodyMass:       "60.5",
			KindBasalMetabolicRate: "1700",
			KindVisceralFatIndex:   "8.0",
			KindMetabolicAge:       "35",
		}
		var dcPtr *string
		if deviceClass != "" {
			dcPtr = &deviceClass
		}
		values := []MetricValueInput{}
		for _, def := range registry {
			v := MetricValueInput{Kind: sp(def.Kind), PresenceStatus: &reported}
			switch {
			case def.Kind == KindWeight:
				v.ValueRaw = json.RawMessage(`"` + value + `"`)
				v.Unit = sp("kg")
				v.CalculationLocation = sp(CalcNone)
				v.CalculatorID = sp(CalculatorNone)
			case def.Kind == KindImpedance:
				v.ValueRaw = json.RawMessage(`"500"`)
				v.Unit = sp("Ohm")
				v.CalculationLocation = sp(CalcNone)
				v.CalculatorID = sp(CalculatorNone)
			default:
				cv, ok := compositionValues[def.Kind]
				if !ok {
					t.Fatalf("unseeded registry kind %q", def.Kind)
				}
				v.ValueRaw = json.RawMessage(`"` + cv + `"`)
				if def.Unit != "" {
					v.Unit = sp(def.Unit)
				}
				v.CalculationLocation = sp(CalcNativeClient)
				v.CalculatorID = sp(CalculatorOkOkV2LibIOSPort)
			}
			v.DecoderID = sp(DecoderOkOkParserIOS)
			values = append(values, v)
		}
		req := &MeasureEventRequest{
			ContractVersion:       sp("1.0"),
			EventID:               &eventID,
			MeasuredInstant:       &mi,
			MeasuredLocal:         sp(day + "T08:00:00"),
			MeasuredTimezone:      sp("Europe/Madrid"),
			MeasuredOffsetSeconds: &off,
			DeviceClassReported:   dcPtr,
			ProfileSnapshot: &ProfileSnapshotInput{
				AgeYears:            &age,
				SexCategory:         sp(SexMale),
				SexEncoding:         sp(SexEncodingBoolMale),
				HeightValueRaw:      json.RawMessage(`"175"`),
				HeightUnit:          sp("cm"),
				ProfileConfigStatus: sp(ProfileUserConfigured),
			},
			Values: values,
		}
		// Go through the real wire decode (decoded value views,
		// unknown-field rejection) exactly like the HTTP ingest path.
		raw, err := json.Marshal(req)
		if err != nil {
			t.Fatalf("seed %s: %v", day, err)
		}
		decoded, err := DecodeRequest(raw)
		if err != nil {
			t.Fatalf("seed %s decode: %v", day, err)
		}
		if _, err := ingest.Ingest(ctx, aliceHH, decoded); err != nil {
			t.Fatalf("seed %s: %v", day, err)
		}
	}
	seed("2026-12-07", "76.5", "")
	seed("2026-12-14", "76.0", "")
	seed("2026-12-21", "75.5", "")

	return &healthToolWorld{reg: reg, alice: aliceHH, bob: bobHH, seed: seed}
}

func healthToolEnvelope(t *testing.T, out any) (map[string]any, map[string]any) {
	t.Helper()
	m, ok := out.(map[string]any)
	if !ok {
		t.Fatalf("envelope shape: %T", out)
	}
	meta, ok := m["completeness"].(map[string]any)
	if !ok {
		t.Fatalf("completeness missing: %v", m["completeness"])
	}
	data, _ := m["data"].(map[string]any)
	return data, meta
}

func TestHealthToolsAllowlist(t *testing.T) {
	w := newHealthToolWorld(t)
	tools := w.reg.Tools(w.alice)
	allowed := map[string]bool{
		"list_health_measurements": true, "get_health_measurement": true,
		"health_trend": true, "health_period_summary": true,
		"compare_health_periods": true,
	}
	seen := map[string]bool{}
	for _, tool := range tools {
		if !allowed[tool.Name] {
			t.Fatalf("non-read-only or unreviewed health tool exposed: %s", tool.Name)
		}
		seen[tool.Name] = true
	}
	if len(seen) != len(allowed) {
		t.Fatalf("expected catalog missing entries: have %v want %v", seen, allowed)
	}
}

func TestHealthToolsListAndMeta(t *testing.T) {
	w := newHealthToolWorld(t)
	out, err := w.reg.Execute(context.Background(), w.alice, "list_health_measurements",
		json.RawMessage(`{"limit":10}`))
	if err != nil {
		t.Fatal(err)
	}
	data, meta := healthToolEnvelope(t, out)
	events, _ := data["events"].([]EventSummary)
	if len(events) != 3 {
		t.Fatalf("events = %d, want 3", len(events))
	}
	if meta["contract_version"] != contractVersion {
		t.Errorf("contract_version = %v", meta["contract_version"])
	}
	if meta["distinct_day_count"] != 3 {
		t.Errorf("distinct_day_count = %v, want 3", meta["distinct_day_count"])
	}
	if meta["covered_range"] == nil {
		t.Error("covered_range should label the page span")
	}
	if meta["timezone_basis"] == nil || meta["ingestion_snapshot_at"] == nil {
		t.Error("§5.2 envelope fields missing")
	}
}

func TestHealthToolsDetailLabelsProvenance(t *testing.T) {
	w := newHealthToolWorld(t)
	listOut, err := w.reg.Execute(context.Background(), w.alice, "list_health_measurements", nil)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := healthToolEnvelope(t, listOut)
	events, _ := data["events"].([]EventSummary)
	if len(events) == 0 {
		t.Fatal("no events")
	}
	out, err := w.reg.Execute(context.Background(), w.alice, "get_health_measurement",
		json.RawMessage(`{"event_id":"`+events[0].EventID+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	_, meta := healthToolEnvelope(t, out)
	values, _ := meta["values"].([]map[string]any)
	if len(values) != len(registry) {
		t.Fatalf("meta values = %d, want one per registry metric", len(values))
	}
	var weight map[string]any
	for _, v := range values {
		if v["kind"] == KindWeight {
			weight = v
		}
	}
	if weight == nil {
		t.Fatal("weight value missing from meta")
	}
	if weight["value_class"] != ClassDirect {
		t.Errorf("value_class = %v, want %q", weight["value_class"], ClassDirect)
	}
	if weight["presence_status"] != PresenceReported {
		t.Errorf("presence = %v", weight["presence_status"])
	}
	if weight["calculation_location"] != CalcNone {
		t.Errorf("calculation_location = %v, want %q", weight["calculation_location"], CalcNone)
	}
	if meta["derivation_version"] == nil || meta["contract_version"] == nil {
		t.Error("detail meta missing versions")
	}
	// The seeded snapshot is frozen, not missing: the missing-snapshot
	// reason must NOT appear, and every value carries the bucket's
	// snapshot disposition.
	reasons, _ := meta["incomplete_reasons"].([]string)
	for _, r := range reasons {
		if r == "profile_snapshot_missing" {
			t.Errorf("snapshot was seeded; reason list = %v", reasons)
		}
	}
	if weight["snapshot_disposition"] == nil || weight["snapshot_disposition"] == "" ||
		weight["snapshot_disposition"] == "missing" {
		t.Errorf("snapshot_disposition = %v", weight["snapshot_disposition"])
	}
}

func TestHealthToolsTrendBuckets(t *testing.T) {
	w := newHealthToolWorld(t)
	out, err := w.reg.Execute(context.Background(), w.alice, "health_trend",
		json.RawMessage(`{"kind":"`+KindWeight+`","limit":50}`))
	if err != nil {
		t.Fatal(err)
	}
	_, meta := healthToolEnvelope(t, out)
	if meta["point_count"] != 3 {
		t.Errorf("point_count = %v", meta["point_count"])
	}
	if meta["distinct_day_count"] != 3 {
		t.Errorf("distinct_day_count = %v", meta["distinct_day_count"])
	}
	if meta["canonical_unit"] != "kg" {
		t.Errorf("canonical_unit = %v", meta["canonical_unit"])
	}
	buckets, _ := meta["buckets"].([]map[string]any)
	if len(buckets) != 1 {
		t.Fatalf("buckets = %v, want exactly one (single bucket, never combined)", buckets)
	}
	if buckets[0]["point_count"] != 3 {
		t.Errorf("bucket point_count = %v", buckets[0]["point_count"])
	}
	// Unknown kinds refuse with the registry vocabulary.
	if _, err := w.reg.Execute(context.Background(), w.alice, "health_trend",
		json.RawMessage(`{"kind":"hair_color"}`)); err == nil {
		t.Fatal("unknown kind should refuse")
	}
}

func TestHealthToolsPeriodSummary(t *testing.T) {
	w := newHealthToolWorld(t)
	out, err := w.reg.Execute(context.Background(), w.alice, "health_period_summary",
		json.RawMessage(`{"limit":50}`))
	if err != nil {
		t.Fatal(err)
	}
	data, meta := healthToolEnvelope(t, out)
	if data["event_count"] != 3 {
		t.Errorf("event_count = %v", data["event_count"])
	}
	byKind, _ := data["by_kind"].(map[string]map[string]int)
	if byKind[KindWeight][PresenceReported] != 3 {
		t.Errorf("by_kind = %v", byKind)
	}
	if meta["max_gap_days"] != 7 {
		t.Errorf("max_gap_days = %v, want 7", meta["max_gap_days"])
	}
}

func TestHealthToolsCompareRanges(t *testing.T) {
	w := newHealthToolWorld(t)
	// Range A covers only 2026-12-21; the default range B (from-30d)
	// covers all three events — same bucket, so no refusal.
	out, err := w.reg.Execute(context.Background(), w.alice, "compare_health_periods",
		json.RawMessage(`{"kind":"`+KindWeight+`","from":"2026-12-15","to":"2026-12-22"}`))
	if err != nil {
		t.Fatal(err)
	}
	data, meta := healthToolEnvelope(t, out)
	if data["refused"] != false {
		t.Errorf("refused = %v (%v)", data["refused"], data["reason"])
	}
	rangeA, _ := data["range_a"].(periodStats)
	if rangeA.Points != 1 || rangeA.InsufficientData {
		t.Errorf("range_a = %+v", rangeA)
	}
	rangeB, _ := data["range_b"].(periodStats)
	if rangeB.Points != 3 {
		t.Errorf("range_b = %+v", rangeB)
	}
	if meta["requested_range"] == nil {
		t.Error("requested_range label missing")
	}
	// An empty range is insufficient_data, never narratively filled.
	out, err = w.reg.Execute(context.Background(), w.alice, "compare_health_periods",
		json.RawMessage(`{"kind":"`+KindWeight+`","from":"2026-01-01","to":"2026-01-31","range_b_from":"2025-12-01"}`))
	if err != nil {
		t.Fatal(err)
	}
	data, meta = healthToolEnvelope(t, out)
	rangeA, _ = data["range_a"].(periodStats)
	if !rangeA.InsufficientData || rangeA.Points != 0 {
		t.Errorf("empty range = %+v", rangeA)
	}
	reasons, _ := meta["incomplete_reasons"].([]string)
	if len(reasons) == 0 || reasons[0] != "insufficient_data" {
		t.Errorf("incomplete_reasons = %v", reasons)
	}
}

func TestHealthToolsBucketChangeRefuses(t *testing.T) {
	w := newHealthToolWorld(t)
	// A second comparability bucket inside the range (a different
	// reported device class): single bucket per range refuses with a
	// labelled reason (§5.1), never merges.
	w.seed("2026-12-19", "75.8", "OKOK C0")
	out, err := w.reg.Execute(context.Background(), w.alice, "compare_health_periods",
		json.RawMessage(`{"kind":"`+KindWeight+`","from":"2026-12-15","to":"2026-12-22"}`))
	if err != nil {
		t.Fatal(err)
	}
	data, _ := healthToolEnvelope(t, out)
	if data["refused"] != true {
		t.Fatalf("bucket change should refuse: %+v", data)
	}
	reason, _ := data["reason"].(string)
	if reason == "" || !containsStr(reason, "bucket_change_in_range") {
		t.Errorf("reason = %q", reason)
	}
}

func containsStr(s, sub string) bool {
	return len(s) >= len(sub) && (s == sub || len(sub) == 0 ||
		func() bool {
			for i := 0; i+len(sub) <= len(s); i++ {
				if s[i:i+len(sub)] == sub {
					return true
				}
			}
			return false
		}())
}

func TestHealthToolsTwoPrincipals(t *testing.T) {
	w := newHealthToolWorld(t)
	// Bob (the invited member) has no events: everything comes back
	// empty/insufficient — alice's data never leaks into his tools.
	out, err := w.reg.Execute(context.Background(), w.bob, "list_health_measurements", nil)
	if err != nil {
		t.Fatal(err)
	}
	data, meta := healthToolEnvelope(t, out)
	events, _ := data["events"].([]EventSummary)
	if len(events) != 0 {
		t.Fatalf("bob sees %d events, want 0", len(events))
	}
	if meta["covered_range"] != nil {
		t.Errorf("bob covered_range = %v", meta["covered_range"])
	}
	out, err = w.reg.Execute(context.Background(), w.bob, "health_trend", nil)
	if err != nil {
		t.Fatal(err)
	}
	_, meta = healthToolEnvelope(t, out)
	if meta["point_count"] != 0 {
		t.Errorf("bob point_count = %v", meta["point_count"])
	}
	reasons, _ := meta["incomplete_reasons"].([]string)
	if len(reasons) == 0 || reasons[0] != "insufficient_data" {
		t.Errorf("bob insufficient_data labelling = %v", reasons)
	}
	// Incomplete principals refuse.
	if _, err := w.reg.Execute(context.Background(), Principal{}, "health_trend", nil); err == nil {
		t.Fatal("incomplete principal should refuse")
	}
	if _, err := w.reg.Execute(context.Background(), w.bob, "no_such_tool", nil); err == nil {
		t.Fatal("unknown tool should refuse")
	}
}
