package health

// ADR 0035 addendum (2027-01-01): nutrition daily aggregate validation
// tests — the extended kind/metric vocabulary over the v2 422-class
// rules (kind gating, closed metric sets, registry units/scales, decimal
// grammar, per-kind cardinality).

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
)

func v2NutritionMap() map[string]any {
	m := v2BodyMassMap()
	m["eventId"] = "00000000-0000-4000-8000-0000000000e6"
	m["kind"] = "nutrition_daily_aggregate"
	delete(m, "measuredAtUtc")
	m["localDate"] = "2026-01-15"
	m["startUtc"] = "2026-01-14T23:00:00Z"
	m["endUtc"] = "2026-01-15T23:00:00Z"
	m["metrics"] = []any{
		map[string]any{"metricId": "dietary_energy", "presenceStatus": "reported", "value": "2143.5", "unit": "kcal"},
		map[string]any{"metricId": "dietary_carbohydrates", "presenceStatus": "reported", "value": "250.25", "unit": "g"},
		map[string]any{"metricId": "dietary_fat_total", "presenceStatus": "reported", "value": "71.125", "unit": "g"},
		map[string]any{"metricId": "dietary_protein", "presenceStatus": "reported", "value": "142", "unit": "g"},
	}
	return m
}

func TestV2NutritionDailyNormalizes(t *testing.T) {
	n := mustNormalizeV2(t, v2NutritionMap())
	if n.Kind != EventKindNutritionDaily {
		t.Fatalf("kind = %q", n.Kind)
	}
	if n.ValueClass != ClassProviderAggregate {
		t.Fatalf("value class = %q, want provider_aggregate", n.ValueClass)
	}
	if n.LocalDate == nil || *n.LocalDate != "2026-01-15" {
		t.Fatalf("localDate = %+v", n.LocalDate)
	}
	want := map[string]int64{
		"dietary_energy":        2143500,
		"dietary_carbohydrates": 250250,
		"dietary_fat_total":     71125,
		"dietary_protein":       142000,
	}
	if len(n.Values) != len(want) {
		t.Fatalf("values = %d, want %d", len(n.Values), len(want))
	}
	for _, v := range n.Values {
		got, ok := want[v.MetricID]
		if !ok {
			t.Fatalf("unexpected metric %q", v.MetricID)
		}
		if v.ValueScaled == nil || *v.ValueScaled != got {
			t.Fatalf("%s scaled = %+v, want %d", v.MetricID, v.ValueScaled, got)
		}
	}
}

// Single-metric days are legal (only what was logged is reported).
func TestV2NutritionSingleMetricDay(t *testing.T) {
	m := v2NutritionMap()
	m["metrics"] = []any{
		map[string]any{"metricId": "dietary_energy", "presenceStatus": "reported", "value": "612", "unit": "kcal"},
	}
	n := mustNormalizeV2(t, m)
	if len(n.Values) != 1 || n.Values[0].MetricID != "dietary_energy" {
		t.Fatalf("values = %+v", n.Values)
	}
}

func TestV2NutritionDailyRejects(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(m map[string]any)
	}{
		{"five metrics exceed cap", func(m map[string]any) {
			m["metrics"] = append(m["metrics"].([]any), map[string]any{
				"metricId": "dietary_energy", "presenceStatus": "reported", "value": "1", "unit": "kcal",
			})
		}},
		{"activity metric not admitted for kind", func(m map[string]any) {
			m["metrics"] = []any{map[string]any{
				"metricId": "steps", "presenceStatus": "reported", "value": "9000", "unit": "{count}",
			}}
		}},
		{"unknown metric id", func(m map[string]any) {
			m["metrics"] = []any{map[string]any{
				"metricId": "sugar", "presenceStatus": "reported", "value": "12", "unit": "g",
			}}
		}},
		{"reserved metric id", func(m map[string]any) {
			m["metrics"] = []any{map[string]any{
				"metricId": "sleep_asleep_duration", "presenceStatus": "reported", "value": "28800", "unit": "s",
			}}
		}},
		{"unit must match registry", func(m map[string]any) {
			m["metrics"] = []any{map[string]any{
				"metricId": "dietary_energy", "presenceStatus": "reported", "value": "8948", "unit": "kJ",
			}}
		}},
		{"more fractional digits than scale", func(m map[string]any) {
			m["metrics"] = []any{map[string]any{
				"metricId": "dietary_protein", "presenceStatus": "reported", "value": "142.0005", "unit": "g",
			}}
		}},
		{"zero metrics", func(m map[string]any) { m["metrics"] = []any{} }},
		{"localDate required", func(m map[string]any) { delete(m, "localDate") }},
		{"startUtc required", func(m map[string]any) { delete(m, "startUtc") }},
		{"activityType rejected", func(m map[string]any) { m["activityType"] = "running" }},
		{"stages rejected", func(m map[string]any) { m["stages"] = []any{} }},
		{"measuredAtUtc rejected", func(m map[string]any) { m["measuredAtUtc"] = "2026-01-15T07:00:00Z" }},
	}
	for _, tc := range cases {
		m := v2NutritionMap()
		tc.mutate(m)
		if _, err := normalizeV2(t, m); !errors.Is(err, ErrValidation) {
			t.Fatalf("%s: err = %v, want ErrValidation", tc.name, err)
		}
	}
}

// The v1/fingerprint vocabulary must not shift under the addendum:
// canonicalization is order-insensitive over metrics exactly as before.
func TestV2NutritionFingerprintStable(t *testing.T) {
	m := v2NutritionMap()
	a := FingerprintEventV2(decodeV2(t, m))
	m2 := v2NutritionMap()
	m2["metrics"] = []any{
		m2["metrics"].([]any)[3],
		m2["metrics"].([]any)[0],
		m2["metrics"].([]any)[1],
		m2["metrics"].([]any)[2],
	}
	b := FingerprintEventV2(decodeV2(t, m2))
	if a != b {
		t.Fatalf("fingerprint order-sensitive: %s != %s", a, b)
	}
}

// Migration 00034 end-to-end: the extended DDL CHECKs accept the new
// kind and metric ids through real ingest, persisted rows carry the
// registry unit/scale, replay is idempotent and owner-scoped reads show
// the kind to the owner only.
func TestV2NutritionAcceptPersistRoundTrip(t *testing.T) {
	w := newV2World(t)

	m := v2NutritionMap()
	m["eventId"] = v2EventID(t, "0000000000b6")
	w.ingestOK(t, w.aCred, m)

	var kind, valueClass string
	var localDate sql.NullString
	err := w.db.QueryRowContext(context.Background(), `
		SELECT kind, value_class, local_date FROM health_events WHERE id = ?`,
		m["eventId"]).Scan(&kind, &valueClass, &localDate)
	if err != nil {
		t.Fatal(err)
	}
	if kind != EventKindNutritionDaily || valueClass != ClassProviderAggregate ||
		!localDate.Valid || localDate.String != "2026-01-15" {
		t.Fatalf("header = %q %q %v", kind, valueClass, localDate)
	}

	rows, err := w.db.QueryContext(context.Background(), `
		SELECT metric_id, value_decimal, value_scaled, unit, scale
		FROM health_event_values WHERE event_id = ? ORDER BY ordinal`, m["eventId"])
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]int64{}
	for rows.Next() {
		var (
			metricID    string
			valueDec    sql.NullString
			valueScaled sql.NullInt64
			unit        sql.NullString
			scale       sql.NullInt64
		)
		if err := rows.Scan(&metricID, &valueDec, &valueScaled, &unit, &scale); err != nil {
			t.Fatal(err)
		}
		if !valueScaled.Valid || !unit.Valid || !scale.Valid {
			t.Fatalf("%s row missing scaled/unit/scale", metricID)
		}
		seen[metricID] = valueScaled.Int64
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for id, scaled := range map[string]int64{
		"dietary_energy":        2143500,
		"dietary_carbohydrates": 250250,
		"dietary_fat_total":     71125,
		"dietary_protein":       142000,
	} {
		if seen[id] != scaled {
			t.Fatalf("%s scaled = %d, want %d", id, seen[id], scaled)
		}
	}
	if len(seen) != 4 {
		t.Fatalf("stored metrics = %+v", seen)
	}

	// Replay acks idempotently (same fingerprint).
	code, _, body := w.postEvent(t, w.aCred, mustJSON(t, m))
	if code != http.StatusOK {
		t.Fatalf("replay = %d %s", code, body)
	}

	// Owner-scoped list: the kind filter sees Alice's event, Bob sees none.
	code, _, body = w.do(t, "GET", "/api/v1/health/events?kind=nutrition_daily_aggregate",
		"", w.aCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("alice list = %d %s", code, body)
	}
	var aliceList struct {
		Events []map[string]any `json:"events"`
	}
	if err := json.Unmarshal([]byte(body), &aliceList); err != nil {
		t.Fatal(err)
	}
	if len(aliceList.Events) != 1 {
		t.Fatalf("alice sees %d nutrition events, want 1", len(aliceList.Events))
	}
	code, _, body = w.do(t, "GET", "/api/v1/health/events?kind=nutrition_daily_aggregate",
		"", w.bCookie, "", nil)
	if code != http.StatusOK {
		t.Fatalf("bob list = %d %s", code, body)
	}
	var bobList struct {
		Events []map[string]any `json:"events"`
	}
	if err := json.Unmarshal([]byte(body), &bobList); err != nil {
		t.Fatal(err)
	}
	if len(bobList.Events) != 0 {
		t.Fatalf("bob sees %d nutrition events, want 0", len(bobList.Events))
	}
}
