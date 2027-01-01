package health

// ADR 0035 v2 strict-decode unit tests: 400/413-class rules only
// (size cap, duplicate/reserved keys, unknown fields, UUID shape,
// non-string decimal tokens, contractVersion presence/type).

import (
	"errors"
	"strings"
	"testing"
)

func v2BodyMassMap() map[string]any {
	return map[string]any{
		"contractVersion": "2.0",
		"eventId":         "00000000-0000-4000-8000-0000000000e1",
		"kind":            "body_mass_observation",
		"timezone":        "Europe/Madrid",
		"offsetSeconds":   3600,
		"clientCreatedAt": "2026-01-15T07:35:00Z",
		"source": map[string]any{
			"originSystem": "healthkit",
			"acquiredVia":  "native_ios_app",
			"decoderId":    "healthkit_ios",
		},
		"measuredAtUtc": "2026-01-15T07:30:00Z",
		"metrics": []any{
			map[string]any{
				"metricId": "weight", "presenceStatus": "reported",
				"value": "82.340", "unit": "kg",
			},
		},
	}
}

func v2ActivitySampleMap() map[string]any {
	m := v2BodyMassMap()
	m["eventId"] = "00000000-0000-4000-8000-0000000000e2"
	m["kind"] = "activity_sample"
	delete(m, "measuredAtUtc")
	m["startUtc"] = "2026-01-15T07:00:00Z"
	m["endUtc"] = "2026-01-15T07:05:00Z"
	m["metrics"] = []any{
		map[string]any{
			"metricId": "steps", "presenceStatus": "reported",
			"value": "1234", "unit": "{count}",
		},
	}
	return m
}

func v2DailyAggregateMap() map[string]any {
	m := v2BodyMassMap()
	m["eventId"] = "00000000-0000-4000-8000-0000000000e3"
	m["kind"] = "activity_daily_aggregate"
	delete(m, "measuredAtUtc")
	m["localDate"] = "2026-01-15"
	m["startUtc"] = "2026-01-14T23:00:00Z"
	m["endUtc"] = "2026-01-15T23:00:00Z"
	m["metrics"] = []any{
		map[string]any{"metricId": "steps", "presenceStatus": "reported", "value": "9000", "unit": "{count}"},
		map[string]any{"metricId": "active_energy", "presenceStatus": "reported", "value": "412.5", "unit": "kcal"},
		map[string]any{"metricId": "distance", "presenceStatus": "reported", "value": "6.204", "unit": "km"},
	}
	return m
}

func v2SleepMap() map[string]any {
	m := v2BodyMassMap()
	m["eventId"] = "00000000-0000-4000-8000-0000000000e4"
	m["kind"] = "sleep_session"
	delete(m, "measuredAtUtc")
	delete(m, "metrics")
	m["startUtc"] = "2026-01-14T23:00:00Z"
	m["endUtc"] = "2026-01-15T07:00:00Z"
	m["stages"] = []any{
		map[string]any{"stage": "in_bed", "startUtc": "2026-01-14T23:00:00Z", "endUtc": "2026-01-14T23:15:00Z"},
		map[string]any{"stage": "asleep_core", "startUtc": "2026-01-14T23:15:00Z", "endUtc": "2026-01-15T02:00:00Z"},
		map[string]any{"stage": "awake", "startUtc": "2026-01-15T02:00:00Z", "endUtc": "2026-01-15T02:10:00Z"},
	}
	return m
}

func v2WorkoutMap() map[string]any {
	m := v2BodyMassMap()
	m["eventId"] = "00000000-0000-4000-8000-0000000000e5"
	m["kind"] = "workout"
	delete(m, "measuredAtUtc")
	m["startUtc"] = "2026-01-15T06:00:00Z"
	m["endUtc"] = "2026-01-15T06:45:00Z"
	m["activityType"] = "running"
	m["metrics"] = []any{
		map[string]any{"metricId": "workout_duration", "presenceStatus": "reported", "value": "2700", "unit": "s"},
	}
	return m
}

func TestV2DecodeAllKinds(t *testing.T) {
	for name, m := range map[string]map[string]any{
		"body_mass_observation":    v2BodyMassMap(),
		"activity_sample":          v2ActivitySampleMap(),
		"activity_daily_aggregate": v2DailyAggregateMap(),
		"sleep_session":            v2SleepMap(),
		"workout":                  v2WorkoutMap(),
	} {
		req, err := DecodeEventRequest(mustJSON(t, m))
		if err != nil {
			t.Fatalf("%s decode: %v", name, err)
		}
		if Str(req.EventID) == "" || Str(req.ContractVersion) != "2.0" {
			t.Fatalf("%s: identity fields not decoded", name)
		}
	}
}

func TestV2DecodeRejectsMalformed(t *testing.T) {
	cases := []struct {
		name string
		body string
	}{
		{"unknown top-level field", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","kind":"body_mass_observation","bogus":1}`},
		{"unknown metric field", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","kind":"body_mass_observation","metrics":[{"metricId":"weight","presenceStatus":"reported","value":"1","unit":"kg","extra":true}]}`},
		{"duplicate key", `{"contractVersion":"2.0","contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1"}`},
		{"case-variant duplicate key", `{"contractVersion":"2.0","ContractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1"}`},
		{"reserved key at top level", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","userId":"someone"}`},
		{"reserved key inside extensions", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","extensions":{"householdId":"hh-1"}}`},
		{"source inside extensions", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","extensions":{"source":"x"}}`},
		{"uppercase uuid", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000E1"}`},
		{"non-uuid eventId", `{"contractVersion":"2.0","eventId":"not-a-uuid"}`},
		{"missing contractVersion", `{"eventId":"00000000-0000-4000-8000-0000000000e1"}`},
		{"contractVersion wrong type", `{"contractVersion":2.0,"eventId":"00000000-0000-4000-8000-0000000000e1"}`},
		{"float value", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","kind":"body_mass_observation","metrics":[{"metricId":"weight","presenceStatus":"reported","value":82.34,"unit":"kg"}]}`},
		{"boolean value", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","kind":"body_mass_observation","metrics":[{"metricId":"weight","presenceStatus":"reported","value":true,"unit":"kg"}]}`},
		{"offsetSeconds wrong type", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","offsetSeconds":"3600"}`},
		{"extensions non-string value", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1","extensions":{"note":42}}`},
		{"trailing data", `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1"} {}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := DecodeEventRequest([]byte(tc.body))
			if !errors.Is(err, ErrMalformed) {
				t.Fatalf("decode error = %v, want ErrMalformed", err)
			}
		})
	}
}

func TestV2DecodeBodySizeCap(t *testing.T) {
	// Oversize body: 413-class, before any JSON parsing.
	big := make([]byte, MaxBodyBytes+1)
	for i := range big {
		big[i] = ' '
	}
	_, err := DecodeEventRequest(big)
	if !errors.Is(err, ErrPayloadTooLarge) {
		t.Fatalf("oversize decode error = %v, want ErrPayloadTooLarge", err)
	}
}

func TestV2DecodeRootSourceAllowed(t *testing.T) {
	// `source` is the one reserved-vocabulary key that is a legitimate
	// v2 field — as a root key only.
	m := v2BodyMassMap()
	body := mustJSON(t, m)
	if !strings.Contains(string(body), `"source"`) {
		t.Fatal("fixture lost source")
	}
	if _, err := DecodeEventRequest(body); err != nil {
		t.Fatalf("root source rejected: %v", err)
	}
	// Case-variant root source is the same field (Go matches
	// case-insensitively), so it must decode too.
	cased := []byte(strings.Replace(string(body), `"source"`, `"Source"`, 1))
	if _, err := DecodeEventRequest(cased); err != nil {
		t.Fatalf("case-variant root source rejected: %v", err)
	}
}
