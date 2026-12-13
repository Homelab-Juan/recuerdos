package health

import (
	"errors"
	"testing"
	"time"
)

var testNow = time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC)

func validateMap(t *testing.T, m map[string]any) (*NormalizedEvent, error) {
	t.Helper()
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		// Structural decode failures surface as-is for callers testing them.
		return nil, err
	}
	return NormalizeAndValidate(req, testNow)
}

func scaledOf(n *NormalizedEvent, kind string) int64 {
	for _, v := range n.Values {
		if v.Kind == kind {
			if v.Scaled == nil {
				return -999999
			}
			return *v.Scaled
		}
	}
	return -999999
}

// GV-1: normal stamped measurement, exact scaled values.
func TestGV1NormalMeasurement(t *testing.T) {
	n, err := validateMap(t, gv1Map())
	if err != nil {
		t.Fatalf("GV-1 rejected: %v", err)
	}
	want := map[string]int64{
		"weight": 82340, "impedance": 5125, "body_fat_percent": 21375,
		"water_percent":  48126, // 48.1255×1000 = 48125.5 -> half-up 48126
		"muscle_percent": 33333, "protein_percent": 18050,
		"bone_mass":      2751, // 2750.5 -> 2751
		"lean_body_mass": 64802, "basal_metabolic_rate": 1712500,
		"visceral_fat_index": 7250, "metabolic_age": 31,
	}
	if len(n.Values) != 11 {
		t.Fatalf("values = %d", len(n.Values))
	}
	for kind, w := range want {
		if got := scaledOf(n, kind); got != w {
			t.Fatalf("%s scaled = %d, want %d", kind, got, w)
		}
	}
	if n.Snapshot.Disposition != SnapshotCompleteForSource {
		t.Fatalf("disposition = %q", n.Snapshot.Disposition)
	}
	if n.Snapshot.HeightNormalizedMM == nil || *n.Snapshot.HeightNormalizedMM != 1670 {
		t.Fatalf("height normalized = %v, want 1670", n.Snapshot.HeightNormalizedMM)
	}
	if n.TimeBasis != TimeBasisInstantReported {
		t.Fatalf("basis = %q", n.TimeBasis)
	}
	// Originals retained verbatim.
	for _, v := range n.Values {
		if v.Kind == "weight" && *v.OriginalText != "82.340" {
			t.Fatalf("weight original = %q", *v.OriginalText)
		}
	}
}

// GV-2: legacy weight-only V11, unknown_legacy provenance, missing snapshot.
func TestGV2LegacyWeightOnly(t *testing.T) {
	mk := func(kind, presence string, value any, unit any, loc, calc, dec string) map[string]any {
		return map[string]any{"kind": kind, "presenceStatus": presence, "value": value, "unit": unit,
			"calculationLocation": loc, "calculatorId": calc, "decoderId": dec}
	}
	values := []map[string]any{
		mk("weight", "reported", "75", "kg", "none", "none", "unknown_legacy"),
		mk("impedance", "unsupported", nil, nil, "unknown_legacy", "unknown_legacy", "unknown_legacy"),
	}
	for _, k := range []string{"body_fat_percent", "water_percent", "muscle_percent", "protein_percent",
		"bone_mass", "lean_body_mass", "basal_metabolic_rate", "visceral_fat_index", "metabolic_age"} {
		values = append(values, mk(k, "unsupported", nil, nil, "unknown_legacy", "unknown_legacy", "unknown_legacy"))
	}
	m := gv1Map()
	m["measuredInstant"] = "2024-01-15T07:30:00Z"
	m["deviceSlot"] = nil
	m["deviceClassReported"] = "OKOK V11"
	m["profileSnapshot"] = map[string]any{
		"ageYears": nil, "sexCategory": nil, "sexEncoding": nil, "heightValue": nil,
		"heightUnit": nil, "profileConfigStatus": nil,
	}
	m["values"] = values
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("GV-2 rejected: %v", err)
	}
	if got := scaledOf(n, "weight"); got != 75000 {
		t.Fatalf("weight scaled = %d, want 75000", got)
	}
	if n.Snapshot.Disposition != SnapshotMissing || n.Snapshot.AgeYears != nil {
		t.Fatalf("legacy snapshot = %+v", n.Snapshot)
	}
	if n.Epoch != EpochLegacy {
		t.Fatalf("epoch = %q", n.Epoch)
	}
}

// GV-3: fabricated-default profile is stored flagged, never rejected.
func TestGV3FabricatedDefaultAccepted(t *testing.T) {
	m := gv1Map()
	s := m["profileSnapshot"].(map[string]any)
	s["ageYears"] = 30
	s["sexCategory"] = "male"
	s["heightValue"] = "175"
	s["profileConfigStatus"] = "app_default_fabricated"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("GV-3 rejected: %v", err)
	}
	if n.Snapshot.Disposition != SnapshotCompleteForSource {
		t.Fatalf("disposition = %q (completeness != trust)", n.Snapshot.Disposition)
	}
	if Str(n.Snapshot.ProfileConfigStatus) != "app_default_fabricated" {
		t.Fatalf("status = %q", Str(n.Snapshot.ProfileConfigStatus))
	}
}

// GV-4: partial legacy composition; zeros retained as flagged reported.
func TestGV4PartialLegacyAndZeroRetention(t *testing.T) {
	m := gv1Map()
	// Turn composition into legacy-epoch rows: body_fat reported,
	// the rest of composition missing; water reported "0" sub-case.
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] == "weight" {
			v["decoderId"] = "unknown_legacy"
			continue
		}
		if v["kind"] == "impedance" {
			v["decoderId"] = "unknown_legacy"
			continue
		}
		v["calculationLocation"] = "unknown_legacy"
		v["calculatorId"] = "unknown_legacy"
		v["decoderId"] = "unknown_legacy"
		switch v["kind"] {
		case "body_fat_percent":
			v["value"] = "17.5"
			v["unit"] = "%"
		case "water_percent":
			v["value"] = "0" // unevidenced legacy zero: retained verbatim
			v["unit"] = "%"
		default:
			v["presenceStatus"] = "missing"
			v["value"] = nil
			v["unit"] = nil
		}
	}
	m["profileSnapshot"] = map[string]any{}
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("GV-4 rejected: %v", err)
	}
	if got := scaledOf(n, "body_fat_percent"); got != 17500 {
		t.Fatalf("body_fat scaled = %d", got)
	}
	if got := scaledOf(n, "water_percent"); got != 0 {
		t.Fatalf("water zero scaled = %d, want retained 0 (not sentinel)", got)
	}
	for _, v := range n.Values {
		if v.Kind == "muscle_percent" && v.Presence != PresenceMissing {
			t.Fatalf("absent legacy field presence = %q, want missing (never unsupported/inferred)", v.Presence)
		}
	}
}

// GV-5 arithmetic table at the normalization layer.
func TestGV5NormalizationArithmetic(t *testing.T) {
	cases := []struct {
		text  string
		scale int64
		want  int64
	}{
		{"70.0005", 1000, 70001},
		{"0.25", 1000, 250},
		{"17.7536", 1000, 17754},
		{"512.5", 10, 5125},
		{"72.0", 1000, 72000},
		{"72.00", 1000, 72000},
		{"48.1255", 1000, 48126},
		{"2750.5", 1, 2751},
		{"0", 1000, 0},
		{"-0", 1000, 0},
	}
	for _, c := range cases {
		got, err := NormalizeScaled(c.text, c.scale, false)
		if err != nil || got != c.want {
			t.Fatalf("NormalizeScaled(%q,%d) = %d,%v want %d", c.text, c.scale, got, err, c.want)
		}
	}
	for _, bad := range []string{"", "-", ".5", "5.", "+5", "1e3", "7 2", "72,0"} {
		if _, err := NormalizeScaled(bad, 1000, false); err == nil {
			t.Fatalf("NormalizeScaled(%q) accepted, want grammar error", bad)
		}
	}
	if _, err := NormalizeScaled("30.0", 1, true); err == nil {
		t.Fatalf("metabolic_age integer grammar accepted 30.0")
	}
	if _, err := NormalizeScaled("99999999999999999999999", 1000, false); err == nil {
		t.Fatalf("overflow accepted")
	}
}

func TestGV5ValidationRejects(t *testing.T) {
	// BMR unit kcal/d => unsupported unit, whole event.
	m := gv1Map()
	valueOf(m, "basal_metabolic_rate")["unit"] = "kcal/d"
	if _, err := validateMap(t, m); !errors.Is(err, ErrUnsupportedUnit) {
		t.Fatalf("kcal/d err = %v, want ErrUnsupportedUnit", err)
	}
	// Percent fraction unit => mismatch.
	m = gv1Map()
	valueOf(m, "body_fat_percent")["unit"] = "1"
	if _, err := validateMap(t, m); !errors.Is(err, ErrUnsupportedUnit) {
		t.Fatalf("fraction unit err = %v", err)
	}
	// Index with a unit string => reject (never "unitless").
	m = gv1Map()
	valueOf(m, "visceral_fat_index")["unit"] = "unitless"
	if _, err := validateMap(t, m); !errors.Is(err, ErrUnsupportedUnit) {
		t.Fatalf("index unit err = %v", err)
	}
	// Percent >100, negatives, fractional metabolic age => 422-class.
	m = gv1Map()
	valueOf(m, "body_fat_percent")["value"] = "100.1"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("percent>100 err = %v", err)
	}
	m = gv1Map()
	valueOf(m, "weight")["value"] = "-1"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("negative err = %v", err)
	}
	m = gv1Map()
	valueOf(m, "metabolic_age")["value"] = "30.0"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("fractional metabolic_age err = %v", err)
	}
}

func TestGV6ValidationRejects(t *testing.T) {
	// 6c: age 12, water reported "0" => evidenced sentinel cell mismatch.
	m := gv1Map()
	m["profileSnapshot"].(map[string]any)["ageYears"] = 12
	valueOf(m, "water_percent")["value"] = "0"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6c err = %v, want ErrValidation", err)
	}
	// 6d: weight not reported.
	m = gv1Map()
	w := valueOf(m, "weight")
	w["presenceStatus"] = "missing"
	w["value"] = nil
	w["unit"] = nil
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6d err = %v, want ErrValidation", err)
	}
	// 6e: JSON number value.
	m = gv1Map()
	valueOf(m, "weight")["value"] = 70.5
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("6e err = %v, want ErrValidation", err)
	}
}

func TestPresenceMatrixCells(t *testing.T) {
	// Age ≤5: composition must be missing (impedance reported >0).
	m := gv1Map()
	m["profileSnapshot"].(map[string]any)["ageYears"] = 4
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("age<=5 with reported composition err = %v", err)
	}
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" && v["kind"] != "impedance" {
			v["presenceStatus"] = "missing"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); err != nil {
		t.Fatalf("age<=5 correct cell rejected: %v", err)
	}

	// V11 stamped: impedance + composition unsupported.
	m = gv1Map()
	m["deviceClassReported"] = "OKOK V11"
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" {
			v["presenceStatus"] = "unsupported"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); err != nil {
		t.Fatalf("V11 unsupported cell rejected: %v", err)
	}

	// C0 impedance reported "0" => sentinel cell mismatch.
	m = gv1Map()
	valueOf(m, "impedance")["value"] = "0"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("C0 zero impedance err = %v", err)
	}

	// Sentinel cell correct shape: impedance sentinel_missing, comp missing.
	m = gv1Map()
	imp := valueOf(m, "impedance")
	imp["presenceStatus"] = "sentinel_missing"
	imp["value"] = nil
	imp["unit"] = nil
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" && v["kind"] != "impedance" {
			v["presenceStatus"] = "missing"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); err != nil {
		t.Fatalf("sentinel cell rejected: %v", err)
	}
}

// S3 (independent review): evidenced cells contradicted by the
// payload must reject — unsupported/sentinel claims require their
// variant evidence, not merely internal consistency.
func TestPresenceMatrixRequiresVariantEvidence(t *testing.T) {
	// V20/C0 scale claiming impedance unsupported contradicts the
	// evidenced impedance channel.
	m := gv1Map()
	imp := valueOf(m, "impedance")
	imp["presenceStatus"] = "unsupported"
	imp["value"] = nil
	imp["unit"] = nil
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" && v["kind"] != "impedance" {
			v["presenceStatus"] = "unsupported"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("C0+unsupported err = %v, want ErrValidation", err)
	}
	// Absent variant claiming unsupported: mechanism unevidenced.
	m = gv1Map()
	m["deviceClassReported"] = nil
	imp = valueOf(m, "impedance")
	imp["presenceStatus"] = "unsupported"
	imp["value"] = nil
	imp["unit"] = nil
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" && v["kind"] != "impedance" {
			v["presenceStatus"] = "unsupported"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("absent-variant+unsupported err = %v, want ErrValidation", err)
	}
	// Absent variant claiming sentinel_missing: unevidenced.
	m = gv1Map()
	m["deviceClassReported"] = nil
	imp = valueOf(m, "impedance")
	imp["presenceStatus"] = "sentinel_missing"
	imp["value"] = nil
	imp["unit"] = nil
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] != "weight" && v["kind"] != "impedance" {
			v["presenceStatus"] = "missing"
			v["value"] = nil
			v["unit"] = nil
			v["calculationLocation"] = "none"
			v["calculatorId"] = "none"
			v["decoderId"] = "okok_parser_ios"
		}
	}
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("absent-variant+sentinel err = %v, want ErrValidation", err)
	}
}

func TestProvenanceEpochsAndStamps(t *testing.T) {
	// Mixed epoch rejects.
	m := gv1Map()
	valueOf(m, "weight")["decoderId"] = "unknown_legacy"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("mixed epoch err = %v", err)
	}
	// Composition claiming scale-reported provenance rejects
	// (server never recalculates; client-calculated stamps only).
	m = gv1Map()
	valueOf(m, "body_fat_percent")["calculationLocation"] = "none"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("composition none-location err = %v", err)
	}
	// Direct value claiming a calculator rejects.
	m = gv1Map()
	valueOf(m, "weight")["calculatorId"] = "okok_v2lib_ios_port"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("direct calculator err = %v", err)
	}
	// Missing stamp rejects.
	m = gv1Map()
	delete(valueOf(m, "weight"), "decoderId")
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing stamp err = %v", err)
	}
}

func TestSnapshotValidation(t *testing.T) {
	cases := map[string]func(s map[string]any){
		"sex pair half null":   func(s map[string]any) { s["sexCategory"] = nil },
		"sex encoding wrong":   func(s map[string]any) { s["sexEncoding"] = "vendor_int_v9" },
		"sex category unknown": func(s map[string]any) { s["sexCategory"] = "unknown" },
		"age missing":          func(s map[string]any) { s["ageYears"] = nil },
		"age negative":         func(s map[string]any) { s["ageYears"] = -1 },
		"height missing":       func(s map[string]any) { s["heightValue"] = nil },
		"config missing":       func(s map[string]any) { s["profileConfigStatus"] = nil },
		"config legacy token":  func(s map[string]any) { s["profileConfigStatus"] = "unknown_legacy" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			m := gv1Map()
			mutate(m["profileSnapshot"].(map[string]any))
			if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
				t.Fatalf("err = %v, want ErrValidation", err)
			}
		})
	}
	// Unknown height unit: verbatim accepted, normalized NULL, still complete.
	m := gv1Map()
	m["profileSnapshot"].(map[string]any)["heightUnit"] = "furlong"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("unknown height unit rejected: %v", err)
	}
	if n.Snapshot.HeightNormalizedMM != nil {
		t.Fatalf("unknown-unit height normalized = %v, want nil", *n.Snapshot.HeightNormalizedMM)
	}
}

func TestStructuralValuesErrorsAreMalformed(t *testing.T) {
	m := gv1Map()
	m["values"] = m["values"].([]map[string]any)[:10] // omission
	if _, err := validateMap(t, m); !errors.Is(err, ErrMalformed) {
		t.Fatalf("omission err = %v, want ErrMalformed (400)", err)
	}
	m = gv1Map()
	valueOf(m, "weight")["kind"] = "blood_pressure" // deferred kind
	if _, err := validateMap(t, m); !errors.Is(err, ErrMalformed) {
		t.Fatalf("unknown kind err = %v", err)
	}
}

func TestTimestampValidation(t *testing.T) {
	// Offset form in the instant field rejects.
	m := gv1Map()
	m["measuredInstant"] = "2026-01-15T09:30:00+02:00"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("offset instant err = %v", err)
	}
	// Pre-1970 rejects.
	m = gv1Map()
	m["measuredInstant"] = "1960-01-15T07:30:00Z"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("pre-1970 err = %v", err)
	}
	// Neither basis rejects.
	m = gv1Map()
	m["measuredInstant"] = nil
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("no-basis err = %v", err)
	}
	// Local without tz/offset is not a usable basis.
	m = gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-01-15T07:30:00"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("local-only err = %v", err)
	}
	// Abbreviated timezone rejects; IANA derives.
	m = gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-01-15T07:30:00"
	m["measuredTimezone"] = "EST"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("EST tz err = %v", err)
	}
	m["measuredTimezone"] = "Europe/Madrid"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("IANA derivation rejected: %v", err)
	}
	if n.TimeBasis != TimeBasisDerivedFromLocal || n.MeasuredUTC == nil ||
		!n.MeasuredUTC.Equal(time.Date(2026, 1, 15, 6, 30, 0, 0, time.UTC)) {
		t.Fatalf("derived = %+v", n.MeasuredUTC)
	}
	// Offset out of range rejects.
	m = gv1Map()
	m["measuredOffsetSeconds"] = 99999
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("offset range err = %v", err)
	}
	// Instant wins on disagreement; disagreement flagged, local verbatim.
	m = gv1Map()
	m["measuredLocal"] = "2026-01-15T09:30:00" // Madrid+1 => 08:30Z != instant 07:30Z
	m["measuredTimezone"] = "Europe/Madrid"
	m["measuredOffsetSeconds"] = 3600
	n, err = validateMap(t, m)
	if err != nil {
		t.Fatalf("disagreement case rejected: %v", err)
	}
	if !n.TimestampDisagreement {
		t.Fatalf("disagreement not flagged; instant must win (07:30Z)")
	}
	if n.MeasuredUTC == nil || !n.MeasuredUTC.Equal(time.Date(2026, 1, 15, 7, 30, 0, 0, time.UTC)) {
		t.Fatalf("instant did not win: %v", n.MeasuredUTC)
	}
}

func TestTimestampDSTAndOffsetWins(t *testing.T) {
	// DST gap: 2026-03-08 02:30 America/New_York does not exist.
	m := gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-03-08T02:30:00"
	m["measuredTimezone"] = "America/New_York"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("DST gap rejected outright: %v", err)
	}
	if n.MeasuredUTC != nil || n.DerivationStatus != DerivationDSTGap {
		t.Fatalf("gap outcome utc=%v status=%q", n.MeasuredUTC, n.DerivationStatus)
	}
	// DST ambiguity without offset: NULL + flag, never a guess.
	m = gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-11-01T01:30:00"
	m["measuredTimezone"] = "America/New_York"
	n, err = validateMap(t, m)
	if err != nil {
		t.Fatalf("DST ambiguous rejected outright: %v", err)
	}
	if n.MeasuredUTC != nil || n.DerivationStatus != DerivationDSTAmbiguous {
		t.Fatalf("ambiguous outcome utc=%v status=%q", n.MeasuredUTC, n.DerivationStatus)
	}
	// Explicit offset wins over tz on disagreement, flagged.
	m = gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-01-15T07:30:00"
	m["measuredTimezone"] = "America/New_York" // would be -18000; offset says 0
	m["measuredOffsetSeconds"] = 0
	n, err = validateMap(t, m)
	if err != nil {
		t.Fatalf("offset-wins rejected: %v", err)
	}
	if n.MeasuredUTC == nil || !n.MeasuredUTC.Equal(time.Date(2026, 1, 15, 7, 30, 0, 0, time.UTC)) ||
		n.DerivationStatus != DerivationOffsetTZMismatch {
		t.Fatalf("offset-wins utc=%v status=%q", n.MeasuredUTC, n.DerivationStatus)
	}
}

func TestCheckContractVersion(t *testing.T) {
	for _, ok := range []string{"1.0", "1.1", "1.99"} {
		if err := CheckContractVersion(ok); err != nil {
			t.Fatalf("%q rejected: %v", ok, err)
		}
	}
	for _, bad := range []string{"2.0", "0.9", "v1.0", "1", "1.", ".1", "1.x", "1.0.0", "", "111111111111111111111111111111.0", " 1.0"} {
		if err := CheckContractVersion(bad); !errors.Is(err, ErrUnsupportedContractVersion) {
			t.Fatalf("%q err = %v, want ErrUnsupportedContractVersion", bad, err)
		}
	}
	// Present-but-malformed versions pass strict decode (so the
	// fingerprint lookup can precede the gate) and fail at the gate.
	m := gv1Map()
	m["contractVersion"] = "111111111111111111111111111111111111.0"
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		t.Fatalf("overlong version rejected at decode: %v", err)
	}
	if err := CheckContractVersion(Str(req.ContractVersion)); !errors.Is(err, ErrUnsupportedContractVersion) {
		t.Fatalf("overlong version gate err = %v", err)
	}
}

func TestTimestampLordHoweThirtyMinuteFold(t *testing.T) {
	// Australia/Lord_Howe falls back 30 minutes (02:00 -> 01:30) on
	// 2026-04-05: 01:45 occurs twice. A ±1h probe would miss this.
	m := gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-04-05T01:45:00"
	m["measuredTimezone"] = "Australia/Lord_Howe"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("Lord Howe fold rejected outright: %v", err)
	}
	if n.MeasuredUTC != nil || n.DerivationStatus != DerivationDSTAmbiguous {
		t.Fatalf("Lord Howe fold outcome utc=%v status=%q, want nil/dst_ambiguous", n.MeasuredUTC, n.DerivationStatus)
	}
	// Spring forward 30 minutes on 2026-10-04 (02:00 -> 02:30):
	// 02:15 never occurs.
	m["measuredLocal"] = "2026-10-04T02:15:00"
	n, err = validateMap(t, m)
	if err != nil {
		t.Fatalf("Lord Howe gap rejected outright: %v", err)
	}
	if n.MeasuredUTC != nil || n.DerivationStatus != DerivationDSTGap {
		t.Fatalf("Lord Howe gap outcome utc=%v status=%q, want nil/dst_gap", n.MeasuredUTC, n.DerivationStatus)
	}
}

func TestTimestampAmbiguousWithMatchingOffsetDerives(t *testing.T) {
	// NY fall-back 2026-11-01 01:30 occurs at EDT (-14400) and EST
	// (-18000). An explicit offset matching one occurrence derives
	// that occurrence (06:30Z for EST).
	m := gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "2026-11-01T01:30:00"
	m["measuredTimezone"] = "America/New_York"
	m["measuredOffsetSeconds"] = -18000
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("ambiguous+offset rejected: %v", err)
	}
	if n.MeasuredUTC == nil || !n.MeasuredUTC.Equal(time.Date(2026, 11, 1, 6, 30, 0, 0, time.UTC)) {
		t.Fatalf("ambiguous+offset utc=%v, want 06:30Z (EST occurrence)", n.MeasuredUTC)
	}
	if n.DerivationStatus != DerivationDerived {
		t.Fatalf("status = %q, want derived", n.DerivationStatus)
	}
}

func TestTimestampDerivedPre1970Rejects(t *testing.T) {
	// The epoch floor applies to derived instants too (D2.4).
	m := gv1Map()
	m["measuredInstant"] = nil
	m["measuredLocal"] = "1960-01-15T07:30:00"
	m["measuredTimezone"] = "Europe/Madrid"
	if _, err := validateMap(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("derived pre-1970 err = %v, want ErrValidation", err)
	}
}

func TestTimestampInstantWithLocalGapPreservesFlags(t *testing.T) {
	// Instant wins, but the local wall time sits in a DST gap: the
	// dst_gap status and disagreement flag must survive (ingest-time
	// facts), not be silently dropped.
	m := gv1Map() // instant 2026-01-15T07:30:00Z
	m["measuredLocal"] = "2026-03-08T02:30:00"
	m["measuredTimezone"] = "America/New_York"
	n, err := validateMap(t, m)
	if err != nil {
		t.Fatalf("instant+gap rejected: %v", err)
	}
	if n.TimeBasis != TimeBasisInstantReported {
		t.Fatalf("basis = %q, want instant_reported", n.TimeBasis)
	}
	if n.DerivationStatus != DerivationDSTGap {
		t.Fatalf("status = %q, want dst_gap preserved", n.DerivationStatus)
	}
	if !n.TimestampDisagreement {
		t.Fatalf("disagreement not flagged for gap local")
	}
}
