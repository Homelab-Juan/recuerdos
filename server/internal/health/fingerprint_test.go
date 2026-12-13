package health

import (
	"regexp"
	"testing"
)

func mustDecode(t *testing.T, m map[string]any) *MeasureEventRequest {
	t.Helper()
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		t.Fatalf("decode fixture: %v", err)
	}
	return req
}

func TestFingerprintShapeAndStability(t *testing.T) {
	fp := Fingerprint(mustDecode(t, gv1Map()))
	if !regexp.MustCompile(`^[0-9a-f]{64}$`).MatchString(fp) {
		t.Fatalf("fingerprint %q is not lowercase hex sha256", fp)
	}
	if again := Fingerprint(mustDecode(t, gv1Map())); again != fp {
		t.Fatalf("unstable: %s vs %s", fp, again)
	}
}

// Reordered object keys (raw bytes) must not change the fingerprint:
// identity is over the decoded DTO, never raw request bytes.
func TestFingerprintIgnoresKeyOrderAndWhitespace(t *testing.T) {
	raw := []byte(`{ "values" : [ { "unit":"kg","kind":"weight","value":"82.340","presenceStatus":"reported","decoderId":"okok_parser_ios","calculatorId":"none","calculationLocation":"none" } ], "eventId":"00000000-0000-4000-8000-0000000000a1", "contractVersion":"1.0" }`)
	req, err := DecodeRequest(raw)
	if err != nil {
		t.Fatalf("decode shuffled: %v", err)
	}
	m := map[string]any{
		"contractVersion": "1.0",
		"eventId":         "00000000-0000-4000-8000-0000000000a1",
		"values": []map[string]any{{
			"kind": "weight", "presenceStatus": "reported", "value": "82.340", "unit": "kg",
			"calculationLocation": "none", "calculatorId": "none", "decoderId": "okok_parser_ios",
		}},
	}
	if Fingerprint(req) != Fingerprint(mustDecode(t, m)) {
		t.Fatalf("key order changed fingerprint")
	}
}

func TestFingerprintDecimalStringIdentity(t *testing.T) {
	// "72.0" vs "72.00": same normalized value, different identity (GV-5).
	a := gv1Map()
	valueOf(a, "weight")["value"] = "72.0"
	b := gv1Map()
	valueOf(b, "weight")["value"] = "72.00"
	if Fingerprint(mustDecode(t, a)) == Fingerprint(mustDecode(t, b)) {
		t.Fatalf("72.0 and 72.00 fingerprinted identically")
	}
	for _, m := range []map[string]any{a, b} {
		n, err := validateMap(t, m)
		if err != nil {
			t.Fatalf("validate: %v", err)
		}
		if got := scaledOf(n, "weight"); got != 72000 {
			t.Fatalf("scaled = %d, want 72000", got)
		}
	}
}

func TestFingerprintSensitivity(t *testing.T) {
	base := Fingerprint(mustDecode(t, gv1Map()))
	cases := map[string]func(m map[string]any){
		"provenance change": func(m map[string]any) {
			valueOf(m, "body_fat_percent")["calculatorId"] = "something_else"
		},
		"snapshot change": func(m map[string]any) {
			m["profileSnapshot"].(map[string]any)["ageYears"] = 42
		},
		"slot change": func(m map[string]any) {
			m["deviceSlot"] = "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2d"
		},
		"extensions change": func(m map[string]any) {
			m["extensions"] = map[string]any{"note": "x"}
		},
		"time change": func(m map[string]any) {
			m["measuredInstant"] = "2026-01-15T07:31:00Z"
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			m := gv1Map()
			mutate(m)
			if Fingerprint(mustDecode(t, m)) == base {
				t.Fatalf("%s did not change fingerprint", name)
			}
		})
	}
}

func TestFingerprintExcludesClientCreatedAt(t *testing.T) {
	a := gv1Map()
	a["clientCreatedAt"] = "2026-01-15T07:30:05Z"
	b := gv1Map()
	b["clientCreatedAt"] = "2030-06-06T06:06:06Z"
	c := gv1Map() // absent entirely
	fa := Fingerprint(mustDecode(t, a))
	if fa != Fingerprint(mustDecode(t, b)) || fa != Fingerprint(mustDecode(t, c)) {
		t.Fatalf("excluded clientCreatedAt changed fingerprint")
	}
}

func TestFingerprintAbsentEqualsNullAndValueOrder(t *testing.T) {
	// Absent value field vs explicit null on a non-reported entry.
	a := gv1Map()
	delete(valueOf(a, "visceral_fat_index"), "unit") // absent; b has explicit null
	b := gv1Map()
	if Fingerprint(mustDecode(t, a)) != Fingerprint(mustDecode(t, b)) {
		t.Fatalf("absent vs null unit changed fingerprint")
	}
	// Absent extensions vs explicit null extensions.
	a = gv1Map()
	delete(a, "extensions")
	b = gv1Map()
	b["extensions"] = nil
	if Fingerprint(mustDecode(t, a)) != Fingerprint(mustDecode(t, b)) {
		t.Fatalf("absent vs null extensions changed fingerprint")
	}
	// values[] order is canonicalized.
	a = gv1Map()
	vals := a["values"].([]map[string]any)
	for i, j := 0, len(vals)-1; i < j; i, j = i+1, j-1 {
		vals[i], vals[j] = vals[j], vals[i]
	}
	if Fingerprint(mustDecode(t, a)) != Fingerprint(mustDecode(t, gv1Map())) {
		t.Fatalf("values order changed fingerprint")
	}
}
