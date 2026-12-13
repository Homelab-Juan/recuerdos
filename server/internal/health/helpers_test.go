package health

import (
	"encoding/json"
	"testing"
)

// Synthetic fixtures only (GV-1…GV-6 invented values; readiness §5).

func gv1Values() []map[string]any {
	mk := func(kind, presence string, value any, unit any, loc, calc, dec string) map[string]any {
		return map[string]any{
			"kind": kind, "presenceStatus": presence, "value": value, "unit": unit,
			"calculationLocation": loc, "calculatorId": calc, "decoderId": dec,
		}
	}
	direct := []any{"none", "none", "okok_parser_ios"}
	comp := []any{"native_client", "okok_v2lib_ios_port", "okok_parser_ios"}
	_ = direct
	return []map[string]any{
		mk("weight", "reported", "82.340", "kg", "none", "none", "okok_parser_ios"),
		mk("impedance", "reported", "512.5", "Ohm", "none", "none", "okok_parser_ios"),
		mk("body_fat_percent", "reported", "21.3750", "%", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("water_percent", "reported", "48.1255", "%", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("muscle_percent", "reported", "33.3333", "%", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("protein_percent", "reported", "18.05", "%", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("bone_mass", "reported", "2.7505", "kg", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("lean_body_mass", "reported", "64.802", "kg", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("basal_metabolic_rate", "reported", "1712.5", "kcal", comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("visceral_fat_index", "reported", "7.25", nil, comp[0].(string), comp[1].(string), comp[2].(string)),
		mk("metabolic_age", "reported", "31", nil, comp[0].(string), comp[1].(string), comp[2].(string)),
	}
}

func gv1Snapshot() map[string]any {
	return map[string]any{
		"ageYears": 41, "sexCategory": "female", "sexEncoding": "bool_isMale_v1",
		"heightValue": "167", "heightUnit": "cm", "profileConfigStatus": "user_configured",
		"unitPreferencesReported": nil, "activityLevelReported": nil, "athleteModeReported": nil,
	}
}

// gv1Map returns a fresh mutable GV-1-shaped payload per call.
func gv1Map() map[string]any {
	return map[string]any{
		"contractVersion":       "1.0",
		"eventId":               "00000000-0000-4000-8000-0000000000a1",
		"measuredInstant":       "2026-01-15T07:30:00Z",
		"measuredLocal":         nil,
		"measuredTimezone":      nil,
		"measuredOffsetSeconds": nil,
		"deviceSlot":            "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c",
		"deviceClassReported":   "OKOK C0",
		"profileSnapshot":       gv1Snapshot(),
		"values":                gv1Values(),
		"extensions":            map[string]any{},
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}
	return b
}

func valueOf(m map[string]any, kind string) map[string]any {
	for _, v := range m["values"].([]map[string]any) {
		if v["kind"] == kind {
			return v
		}
	}
	return nil
}

func decodeErr(t *testing.T, body []byte) error {
	t.Helper()
	_, err := DecodeRequest(body)
	return err
}
