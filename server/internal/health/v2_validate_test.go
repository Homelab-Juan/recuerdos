package health

// ADR 0035 v2 validation unit tests: 422-class rules over strictly
// decoded requests (kind gating, registry units/scales, decimal
// grammar and ranges, span ordering/overlap, closed token sets, caps).

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func decodeV2(t *testing.T, m map[string]any) *EventCreateRequest {
	t.Helper()
	req, err := DecodeEventRequest(mustJSON(t, m))
	if err != nil {
		t.Fatalf("fixture decode: %v", err)
	}
	return req
}

func normalizeV2(t *testing.T, m map[string]any) (*NormalizedV2Event, error) {
	t.Helper()
	return normalizeEventV2(decodeV2(t, m))
}

func mustNormalizeV2(t *testing.T, m map[string]any) *NormalizedV2Event {
	t.Helper()
	n, err := normalizeV2(t, m)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	return n
}

func TestV2AllKindsNormalize(t *testing.T) {
	fixtures := map[string]string{
		EventKindBodyMass:       ClassDirect,
		EventKindActivitySample: ClassDirect,
		EventKindActivityDaily:  ClassProviderAggregate,
		EventKindSleepSession:   ClassDirect,
		EventKindWorkout:        ClassProviderAggregate,
		EventKindNutritionDaily: ClassProviderAggregate,
	}
	maps := map[string]map[string]any{
		EventKindBodyMass:       v2BodyMassMap(),
		EventKindActivitySample: v2ActivitySampleMap(),
		EventKindActivityDaily:  v2DailyAggregateMap(),
		EventKindSleepSession:   v2SleepMap(),
		EventKindWorkout:        v2WorkoutMap(),
		EventKindNutritionDaily: v2NutritionMap(),
	}
	for kind, class := range fixtures {
		n := mustNormalizeV2(t, maps[kind])
		if n.Kind != kind || n.ValueClass != class {
			t.Fatalf("%s: kind=%q class=%q", kind, n.Kind, n.ValueClass)
		}
		if n.ContractVersion != "2.0" || n.OriginSystem != "healthkit" ||
			n.AcquiredVia != "native_ios_app" || n.DecoderID != "healthkit_ios" {
			t.Fatalf("%s: provenance stamps wrong: %+v", kind, n)
		}
	}
}

func TestV2WeightScaledExact(t *testing.T) {
	m := v2BodyMassMap()
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "82.34", "unit": "kg",
	}}
	n := mustNormalizeV2(t, m)
	if len(n.Values) != 1 {
		t.Fatalf("values = %d", len(n.Values))
	}
	v := n.Values[0]
	if v.ValueText == nil || *v.ValueText != "82.34" {
		t.Fatalf("value text not verbatim: %+v", v.ValueText)
	}
	if v.ValueScaled == nil || *v.ValueScaled != 82340 {
		t.Fatalf("scaled = %+v, want 82340", v.ValueScaled)
	}

	// Four fractional digits exceed the scale (1000 => 3): reject, no rounding.
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "82.3405", "unit": "kg",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("over-precise weight = %v, want ErrValidation", err)
	}
	// Non-positive and out-of-range weight reject.
	for _, bad := range []string{"0", "0.000", "1000.001", "-1", "+1", "1e3", ""} {
		m["metrics"] = []any{map[string]any{
			"metricId": "weight", "presenceStatus": "reported", "value": bad, "unit": "kg",
		}}
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("weight %q = %v, want ErrValidation", bad, err)
		}
	}
	// Boundary: exactly 1000 kg is within range.
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "1000", "unit": "kg",
	}}
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("weight 1000: %v", err)
	}
}

func TestV2StepsIntegerOnly(t *testing.T) {
	m := v2ActivitySampleMap()
	for _, bad := range []string{"100.5", "100.0", "100,5", "abc", ""} {
		m["metrics"] = []any{map[string]any{
			"metricId": "steps", "presenceStatus": "reported", "value": bad, "unit": "{count}",
		}}
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("steps %q = %v, want ErrValidation", bad, err)
		}
	}
	m["metrics"] = []any{map[string]any{
		"metricId": "steps", "presenceStatus": "reported", "value": "0", "unit": "{count}",
	}}
	n := mustNormalizeV2(t, m)
	if n.Values[0].ValueScaled == nil || *n.Values[0].ValueScaled != 0 {
		t.Fatalf("steps 0 scaled = %+v", n.Values[0].ValueScaled)
	}
}

func TestV2UnitMustMatchRegistry(t *testing.T) {
	m := v2BodyMassMap()
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "82.340", "unit": "g",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad unit = %v, want ErrValidation", err)
	}
	// Missing unit on a reported metric rejects.
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "reported", "value": "82.340",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing unit = %v, want ErrValidation", err)
	}
}

func TestV2PresenceVocabulary(t *testing.T) {
	// Non-reported metrics are allowed elsewhere but must carry no
	// value/unit.
	m := v2ActivitySampleMap()
	m["metrics"] = []any{map[string]any{
		"metricId": "steps", "presenceStatus": "missing",
	}}
	n := mustNormalizeV2(t, m)
	if n.Values[0].ValueText != nil || n.Values[0].ValueScaled != nil || n.Values[0].Unit != nil {
		t.Fatalf("non-reported metric carries values: %+v", n.Values[0])
	}
	m["metrics"] = []any{map[string]any{
		"metricId": "steps", "presenceStatus": "missing", "value": "5", "unit": "{count}",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("non-reported with value = %v, want ErrValidation", err)
	}
	// Unknown presence token rejects.
	m["metrics"] = []any{map[string]any{
		"metricId": "steps", "presenceStatus": "guessed",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad presence = %v, want ErrValidation", err)
	}
}

func TestV2BodyMassRejectsNonReportedWeight(t *testing.T) {
	m := v2BodyMassMap()
	m["metrics"] = []any{map[string]any{
		"metricId": "weight", "presenceStatus": "missing",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("non-reported weight = %v, want ErrValidation", err)
	}
}

func TestV2TimezoneAndOffset(t *testing.T) {
	m := v2BodyMassMap()
	m["timezone"] = ""
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("empty timezone = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["timezone"] = "Mars/Olympus"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad IANA zone = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["timezone"] = "Local"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("Local timezone = %v, want ErrValidation", err)
	}
	for _, off := range []int64{-50400, 0, 50400} {
		m = v2BodyMassMap()
		m["offsetSeconds"] = off
		if _, err := normalizeV2(t, m); err != nil {
			t.Fatalf("offset %d: %v", off, err)
		}
	}
	for _, off := range []int64{-50401, 50401} {
		m = v2BodyMassMap()
		m["offsetSeconds"] = off
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("offset %d = %v, want ErrValidation", off, err)
		}
	}
	m = v2BodyMassMap()
	delete(m, "offsetSeconds")
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing offset = %v, want ErrValidation", err)
	}
}

func TestV2StrictUTCTimestamps(t *testing.T) {
	bad := []string{
		"2026-01-15T07:30:00+00:00", // offset spelling, not strict Z
		"2026-01-15T07:30:00z",      // lowercase z
		"2026-01-15T07:30Z",         // missing seconds
		"2026-01-15 07:30:00Z",      // not RFC3339
		"2026-01-15T07:30:00",       // no designator
	}
	for _, ts := range bad {
		m := v2BodyMassMap()
		m["measuredAtUtc"] = ts
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("measuredAtUtc %q = %v, want ErrValidation", ts, err)
		}
	}
	// Fractional seconds are fine.
	m := v2BodyMassMap()
	m["measuredAtUtc"] = "2026-01-15T07:30:00.123456789Z"
	n := mustNormalizeV2(t, m)
	if n.MeasuredAtUTC == nil || fmtTimeV2(*n.MeasuredAtUTC) != "2026-01-15T07:30:00.123456789Z" {
		t.Fatalf("nanosecond timestamp not preserved: %+v", n.MeasuredAtUTC)
	}
}

func TestV2ClientCreatedAtRFC3339(t *testing.T) {
	m := v2BodyMassMap()
	delete(m, "clientCreatedAt")
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing clientCreatedAt = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["clientCreatedAt"] = "yesterday"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad clientCreatedAt = %v, want ErrValidation", err)
	}
	// Offsets are allowed for the hint (excluded from fingerprint).
	m = v2BodyMassMap()
	m["clientCreatedAt"] = "2026-01-15T08:35:00+01:00"
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("offset clientCreatedAt: %v", err)
	}
}

func TestV2LocalDate(t *testing.T) {
	for _, bad := range []string{"2026-02-30", "2026-1-5", "2026-13-01", "2026/01/15", "not-a-date"} {
		m := v2DailyAggregateMap()
		m["localDate"] = bad
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("localDate %q = %v, want ErrValidation", bad, err)
		}
	}
	m := v2DailyAggregateMap()
	m["localDate"] = "2024-02-29" // leap day
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("leap day: %v", err)
	}
}

func TestV2SpanOrdering(t *testing.T) {
	m := v2ActivitySampleMap()
	m["startUtc"] = "2026-01-15T07:05:00Z"
	m["endUtc"] = "2026-01-15T07:00:00Z"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("end<start = %v, want ErrValidation", err)
	}
	// end == start is allowed for samples/aggregates/workouts.
	m = v2ActivitySampleMap()
	m["endUtc"] = m["startUtc"]
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("end==start: %v", err)
	}
}

func TestV2DailyAggregateMetricCount(t *testing.T) {
	one := v2ActivitySampleMap()["metrics"].([]any)[0]
	base := v2DailyAggregateMap()
	base["metrics"] = []any{}
	if _, err := normalizeV2(t, base); !errors.Is(err, ErrValidation) {
		t.Fatalf("zero metrics = %v, want ErrValidation", err)
	}
	base["metrics"] = []any{one, one, one, one}
	if _, err := normalizeV2(t, base); !errors.Is(err, ErrValidation) {
		t.Fatalf("four metrics = %v, want ErrValidation", err)
	}
	// Duplicate metric ids reject.
	base["metrics"] = []any{one, one}
	if _, err := normalizeV2(t, base); !errors.Is(err, ErrValidation) {
		t.Fatalf("duplicate metrics = %v, want ErrValidation", err)
	}
}

func TestV2SleepStages(t *testing.T) {
	// Overlap rejects.
	m := v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
		map[string]any{"stage": "asleep_core", "startUtc": "2026-01-15T01:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
	}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("overlap = %v, want ErrValidation", err)
	}
	// Unsorted rejects.
	m = v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "awake", "startUtc": "2026-01-15T02:00:00Z", "endUtc": "2026-01-15T02:10:00Z"},
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T02:00:00Z"},
	}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("unsorted = %v, want ErrValidation", err)
	}
	// Outside the session span rejects.
	m = v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T22:00:00Z", "endUtc": "2026-01-14T23:00:00Z"},
	}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("outside span = %v, want ErrValidation", err)
	}
	// Empty (zero-length) stage rejects; adjacent stages are allowed.
	m = v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-14T23:00:00Z"},
	}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("empty stage = %v, want ErrValidation", err)
	}
	m = v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T00:00:00Z"},
		map[string]any{"stage": "asleep_deep", "startUtc": "2026-01-15T00:00:00Z", "endUtc": "2026-01-15T07:00:00Z"},
	}
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("adjacent stages: %v", err)
	}
	// Bad stage token rejects.
	m = v2SleepMap()
	m["stages"] = []any{
		map[string]any{"stage": "dreaming", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-15T07:00:00Z"},
	}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad stage token = %v, want ErrValidation", err)
	}
	// More than 256 stages rejects; exactly 256 adjacent stages pass.
	tooMany := []any{}
	for i := 0; i < 257; i++ {
		tooMany = append(tooMany, map[string]any{
			"stage":    "asleep_core",
			"startUtc": fmt.Sprintf("2026-01-14T23:%02d:%02dZ", i/60, i%60),
			"endUtc":   fmt.Sprintf("2026-01-15T00:%02d:%02dZ", (i+1)/60, (i+1)%60),
		})
	}
	m = v2SleepMap()
	m["stages"] = tooMany
	m["endUtc"] = "2026-01-15T04:17:00Z"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("257 stages = %v, want ErrValidation", err)
	}
	exactly := []any{}
	for i := 0; i < 256; i++ {
		start := testNow.Add(time.Duration(i) * time.Minute)
		end := testNow.Add(time.Duration(i+1) * time.Minute)
		exactly = append(exactly, map[string]any{
			"stage": "asleep_core", "startUtc": start.Format(time.RFC3339), "endUtc": end.Format(time.RFC3339),
		})
	}
	m = v2SleepMap()
	m["stages"] = exactly
	m["startUtc"] = testNow.Format(time.RFC3339)
	m["endUtc"] = testNow.Add(256 * time.Minute).Format(time.RFC3339)
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("256 stages: %v", err)
	}
	// Sleep carries no metrics.
	m = v2SleepMap()
	m["metrics"] = []any{map[string]any{
		"metricId": "steps", "presenceStatus": "reported", "value": "1", "unit": "{count}",
	}}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("sleep metrics = %v, want ErrValidation", err)
	}
}

func TestV2WorkoutActivityType(t *testing.T) {
	for _, at := range v2ActivityTypes {
		m := v2WorkoutMap()
		m["activityType"] = at
		if _, err := normalizeV2(t, m); err != nil {
			t.Fatalf("activityType %q: %v", at, err)
		}
	}
	for _, bad := range []string{"", "sprinting", "Running", "yoga_yin"} {
		m := v2WorkoutMap()
		m["activityType"] = bad
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("activityType %q = %v, want ErrValidation", bad, err)
		}
	}
	m := v2WorkoutMap()
	delete(m, "activityType")
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing activityType = %v, want ErrValidation", err)
	}
	// Optional metrics: zero, and 0..3 unique from the workout set.
	m = v2WorkoutMap()
	delete(m, "metrics")
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("workout without metrics: %v", err)
	}
	m = v2WorkoutMap()
	m["metrics"] = []any{
		map[string]any{"metricId": "active_energy", "presenceStatus": "reported", "value": "350.5", "unit": "kcal"},
		map[string]any{"metricId": "distance", "presenceStatus": "reported", "value": "8.4", "unit": "km"},
		map[string]any{"metricId": "workout_duration", "presenceStatus": "reported", "value": "2700", "unit": "s"},
	}
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("workout three metrics: %v", err)
	}
	m["metrics"] = append(m["metrics"].([]any), map[string]any{
		"metricId": "steps", "presenceStatus": "reported", "value": "1", "unit": "{count}",
	})
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("workout steps metric = %v, want ErrValidation", err)
	}
}

func TestV2KindGating(t *testing.T) {
	// Fields that do not belong to the kind reject.
	m := v2BodyMassMap()
	m["startUtc"] = "2026-01-15T07:00:00Z"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("body_mass with startUtc = %v, want ErrValidation", err)
	}
	m = v2ActivitySampleMap()
	m["measuredAtUtc"] = "2026-01-15T07:30:00Z"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("sample with measuredAtUtc = %v, want ErrValidation", err)
	}
	m = v2ActivitySampleMap()
	m["localDate"] = "2026-01-15"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("sample with localDate = %v, want ErrValidation", err)
	}
	m = v2ActivitySampleMap()
	m["activityType"] = "running"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("sample with activityType = %v, want ErrValidation", err)
	}
	m = v2ActivitySampleMap()
	m["stages"] = []any{}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("sample with stages = %v, want ErrValidation", err)
	}
	m = v2WorkoutMap()
	m["localDate"] = "2026-01-15"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("workout with localDate = %v, want ErrValidation", err)
	}
	// Unknown kind rejects.
	m = v2BodyMassMap()
	m["kind"] = "weigh_in"
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("v1 kind on v2 route = %v, want ErrValidation", err)
	}
}

func TestV2SourceStamps(t *testing.T) {
	m := v2BodyMassMap()
	delete(m, "source")
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing source = %v, want ErrValidation", err)
	}
	for field, wrong := range map[string]string{
		"originSystem": "garmin",
		"acquiredVia":  "file_import",
		"decoderId":    "other_decoder",
	} {
		m := v2BodyMassMap()
		m["source"].(map[string]any)[field] = wrong
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("source.%s = %q: %v, want ErrValidation", field, wrong, err)
		}
	}
	// Optional bounded labels are accepted.
	m = v2BodyMassMap()
	src := m["source"].(map[string]any)
	src["sourceBundleId"] = "com.recuerdos.ios"
	src["deviceName"] = "Juan's Watch"
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("optional source labels: %v", err)
	}
}

func TestV2ExtensionsCaps(t *testing.T) {
	m := v2BodyMassMap()
	ext := map[string]string{}
	for i := 0; i < 16; i++ {
		ext[fmt.Sprintf("key%d", i)] = "v"
	}
	m["extensions"] = ext
	if _, err := normalizeV2(t, m); err != nil {
		t.Fatalf("16 extensions: %v", err)
	}
	ext["key16"] = "v"
	m["extensions"] = ext
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("17 extensions = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["extensions"] = map[string]string{strings.Repeat("k", 65): "v"}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("long key = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["extensions"] = map[string]string{"k": strings.Repeat("v", 257)}
	if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("long value = %v, want ErrValidation", err)
	}
	m = v2BodyMassMap()
	m["extensions"] = map[string]string{"bindingId": "x"}
	// Reserved keys are forbidden at ANY depth (decode scan), so this
	// rejects at decode time (400-class), before validation ever runs.
	if _, err := DecodeEventRequest(mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("reserved extension key = %v, want ErrMalformed at decode", err)
	}
}

func TestV2ContractGate(t *testing.T) {
	for _, v := range []string{"1.0", "1.9", "2", "2.1", "3.0", ""} {
		m := v2BodyMassMap()
		m["contractVersion"] = v
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrUnsupportedContractVersion) {
			t.Fatalf("contractVersion %q = %v, want ErrUnsupportedContractVersion", v, err)
		}
	}
}
