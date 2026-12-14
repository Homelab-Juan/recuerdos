package health

import (
	"strings"
	"testing"
	"time"
)

func okokSample() OkokRawMeasurement {
	return OkokRawMeasurement{
		ID: 4242, RoleID: 7, WeightKg: 82.34, WeightTime: "2026-01-15 07:30:00",
		FatPct: 21.5, BoneKg: 2.9, MuscleKg: 34.1, WaterPct: 48.2,
		Metabolism: 1712, BodyAge: 31, VisceralFat: 7, Score: 85,
		BMI: 25.1, HeightCm: 178, AgeYears: 34, SexMale: true, SexKnown: true,
	}
}

func TestMapOkokMeasurementFull(t *testing.T) {
	req, skip := MapOkokMeasurement(okokSample(), 7, "")
	if skip != "" || req == nil {
		t.Fatalf("skip=%q req=%v", skip, req)
	}
	if Str(req.EventID) == "" || !isUUID(Str(req.EventID)) {
		t.Fatalf("eventId not UUID: %q", Str(req.EventID))
	}
	// Deterministic: same input -> same id.
	req2, _ := MapOkokMeasurement(okokSample(), 7, "")
	if Str(req2.EventID) != Str(req.EventID) {
		t.Fatal("event id not deterministic")
	}
	if len(req.Values) != 11 {
		t.Fatalf("values=%d want 11", len(req.Values))
	}
	byKind := map[string]MetricValueInput{}
	for _, v := range req.Values {
		byKind[Str(v.Kind)] = v
	}
	w := byKind[KindWeight]
	if Str(w.PresenceStatus) != PresenceReported || Str(w.ValueText) != "82.34" || Str(w.Unit) != "kg" {
		t.Fatalf("weight=%+v text=%q unit=%q", Str(w.PresenceStatus), Str(w.ValueText), Str(w.Unit))
	}
	if Str(w.DecoderID) != DecoderOkokCloudAPI || Str(w.CalculationLocation) != CalcNone {
		t.Fatalf("weight stamps loc=%q dec=%q", Str(w.CalculationLocation), Str(w.DecoderID))
	}
	bf := byKind[KindBodyFatPercent]
	if Str(bf.CalculationLocation) != CalcVendorCloud || Str(bf.CalculatorID) != CalculatorOkokCloud {
		t.Fatalf("body_fat stamps loc=%q calc=%q", Str(bf.CalculationLocation), Str(bf.CalculatorID))
	}
	for _, k := range []string{KindImpedance, KindMusclePercent, KindProteinPercent, KindLeanBodyMass} {
		if Str(byKind[k].PresenceStatus) != PresenceMissing {
			t.Fatalf("%s presence=%q want missing", k, Str(byKind[k].PresenceStatus))
		}
	}
	if Str(req.MeasuredLocal) != "2026-01-15T07:30:00" {
		t.Fatalf("local=%q", Str(req.MeasuredLocal))
	}
	if req.MeasuredTimezone != nil || req.MeasuredOffsetSeconds != nil || req.MeasuredInstant != nil {
		t.Fatal("naive time must assert no zone/instant")
	}
	if req.ProfileSnapshot == nil || Str(req.ProfileSnapshot.SexCategory) != SexMale ||
		Str(req.ProfileSnapshot.HeightText) != "178" {
		t.Fatalf("snapshot=%+v", req.ProfileSnapshot)
	}
	ext := string(req.Extensions)
	for _, want := range []string{"muscleKg", "34.1", "bmi", "score"} {
		if !strings.Contains(ext, want) {
			t.Fatalf("extensions %q missing %q", ext, want)
		}
	}
}

func TestMapOkokMeasurementSkips(t *testing.T) {
	base := okokSample()
	cases := []struct {
		name string
		mut  func(*OkokRawMeasurement)
		want OkokSkipReason
	}{
		{"missing id", func(r *OkokRawMeasurement) { r.ID = 0 }, OkokSkipMissingID},
		{"role mismatch", func(r *OkokRawMeasurement) { r.RoleID = 99 }, OkokSkipRoleMismatch},
		{"zero weight", func(r *OkokRawMeasurement) { r.WeightKg = 0 }, OkokSkipZeroWeight},
		{"bad time", func(r *OkokRawMeasurement) { r.WeightTime = "not-a-time" }, OkokSkipBadTimestamp},
		{"date only", func(r *OkokRawMeasurement) { r.WeightTime = "2026-01-15" }, OkokSkipDateOnlyTime},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := base
			tc.mut(&r)
			req, skip := MapOkokMeasurement(r, 7, "")
			if req != nil || skip != tc.want {
				t.Fatalf("req=%v skip=%q want %q", req != nil, skip, tc.want)
			}
		})
	}
}

func TestMapOkokMeasurementZonedAndSentinels(t *testing.T) {
	r := okokSample()
	r.WeightTime = "2026-01-15T07:30:00+01:00"
	r.FatPct = 0
	r.BodyAge = 31.5
	r.SexKnown = false
	req, skip := MapOkokMeasurement(r, 7, "")
	if skip != "" {
		t.Fatalf("skip=%q", skip)
	}
	if req.MeasuredInstant == nil || req.MeasuredOffsetSeconds == nil || *req.MeasuredOffsetSeconds != 3600 {
		t.Fatalf("instant=%v offset=%v", req.MeasuredInstant, req.MeasuredOffsetSeconds)
	}
	got, err := time.Parse(time.RFC3339Nano, *req.MeasuredInstant)
	if err != nil || got.Hour() != 6 {
		t.Fatalf("instant parsed=%v err=%v", got, err)
	}
	byKind := map[string]MetricValueInput{}
	for _, v := range req.Values {
		byKind[Str(v.Kind)] = v
	}
	if Str(byKind[KindBodyFatPercent].PresenceStatus) != PresenceSentinelMissing {
		t.Fatalf("fat presence=%q", Str(byKind[KindBodyFatPercent].PresenceStatus))
	}
	if Str(byKind[KindMetabolicAge].PresenceStatus) != PresenceSentinelMissing {
		t.Fatalf("metabolic age presence=%q", Str(byKind[KindMetabolicAge].PresenceStatus))
	}
	if req.ProfileSnapshot != nil {
		t.Fatal("unknown sex must yield missing snapshot (nil), not a guess")
	}
}

func TestParseOkokSex(t *testing.T) {
	cases := []struct {
		in       any
		male, ok bool
	}{
		{float64(0), true, true},
		{float64(1), false, true},
		{"男", true, true},
		{"女", false, true},
		{"1", false, true},
		{"?", false, false},
		{nil, false, false},
	}
	for _, tc := range cases {
		m, k := parseOkokSex(tc.in)
		if m != tc.male || k != tc.ok {
			t.Errorf("parseOkokSex(%v)=(%v,%v) want (%v,%v)", tc.in, m, k, tc.male, tc.ok)
		}
	}
}

func TestMapOkokMeasurementNaiveWithHouseholdZone(t *testing.T) {
	req, skip := MapOkokMeasurement(okokSample(), 7, "Europe/Madrid")
	if skip != "" {
		t.Fatalf("skip=%q", skip)
	}
	if req.MeasuredTimezone == nil || *req.MeasuredTimezone != "Europe/Madrid" {
		t.Fatalf("tz=%v", req.MeasuredTimezone)
	}
	// 2026-01-15 07:30 wall in Europe/Madrid (CET, UTC+1) => 06:30Z.
	n, err := NormalizeAndValidate(req, testNow)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if n.MeasuredUTC == nil || n.MeasuredUTC.Format(time.RFC3339) != "2026-01-15T06:30:00Z" {
		t.Fatalf("utc=%v", n.MeasuredUTC)
	}
	if n.TimeBasis != TimeBasisDerivedFromLocal || n.Epoch != EpochCloud {
		t.Fatalf("basis=%q epoch=%q", n.TimeBasis, n.Epoch)
	}
}
