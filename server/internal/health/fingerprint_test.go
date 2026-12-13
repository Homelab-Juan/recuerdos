package health

import (
	"encoding/json"
	"regexp"
	"strings"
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

// decodeLooseForFingerprint decodes raw JSON into the DTO without
// the strict structural completeness rule, for fingerprint unit
// tests over partial payloads (the fingerprint must be well-defined
// even for payloads validation will reject).
func decodeLooseForFingerprint(t *testing.T, raw []byte) *MeasureEventRequest {
	t.Helper()
	var req MeasureEventRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		t.Fatalf("loose decode: %v", err)
	}
	for i := range req.Values {
		text, nonString, err := decodeDecimalToken(req.Values[i].ValueRaw)
		if err != nil {
			t.Fatalf("loose decimal: %v", err)
		}
		req.Values[i].ValueText = text
		req.Values[i].ValueNonString = nonString
	}
	if req.ProfileSnapshot != nil {
		text, nonString, err := decodeDecimalToken(req.ProfileSnapshot.HeightValueRaw)
		if err != nil {
			t.Fatalf("loose height: %v", err)
		}
		req.ProfileSnapshot.HeightText = text
		req.ProfileSnapshot.HeightNonString = nonString
	}
	return &req
}

func TestFingerprintShapeAndStability(t *testing.T) {
	// Pinned regression golden for the GV-1 fixture: any canonical-
	// ization drift (field set, sorting, escaping, separator) must
	// fail loudly here. The canonical byte form itself is pinned
	// independently in TestFingerprintGoldenCanonicalBytes.
	fp := Fingerprint(mustDecode(t, gv1Map()))
	if fp != "53a2a5d1349b4b67367caa6e51acba40ef3467a4435201b437dc9af1a4d43423" {
		t.Fatalf("GV-1 fingerprint drifted: %s", fp)
	}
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
	req := decodeLooseForFingerprint(t, raw)
	m := map[string]any{
		"contractVersion": "1.0",
		"eventId":         "00000000-0000-4000-8000-0000000000a1",
		"values": []map[string]any{{
			"kind": "weight", "presenceStatus": "reported", "value": "82.340", "unit": "kg",
			"calculationLocation": "none", "calculatorId": "none", "decoderId": "okok_parser_ios",
		}},
	}
	if Fingerprint(req) != Fingerprint(decodeLooseForFingerprint(t, mustJSON(t, m))) {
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

// The canonical byte form is pinned independently of the hash: a
// hand-written expected string guards key sorting, absent≡null
// rendering, and value sorting against implementation drift.
func TestFingerprintGoldenCanonicalBytes(t *testing.T) {
	raw := []byte(`{"contractVersion":"1.0","eventId":"00000000-0000-4000-8000-0000000000a1","values":[{"kind":"weight","presenceStatus":"reported","value":"72.0","unit":"kg","calculationLocation":"none","calculatorId":"none","decoderId":"okok_parser_ios"}]}`)
	req := decodeLooseForFingerprint(t, raw)
	want := `{"contractVersion":"1.0","deviceClassReported":null,"deviceSlot":null,"eventId":"00000000-0000-4000-8000-0000000000a1","extensions":null,"measuredInstant":null,"measuredLocal":null,"measuredOffsetSeconds":null,"measuredTimezone":null,"profileSnapshot":null,"values":[{"calculationLocation":"none","calculatorId":"none","decoderId":"okok_parser_ios","kind":"weight","presenceStatus":"reported","unit":"kg","value":"72.0"}]}`
	if got := string(encodeCanonical(canonicalRequest(req))); got != want {
		t.Fatalf("canonical bytes drift:\n got %s\nwant %s", got, want)
	}
}

func TestCanonicalJSONStringHasNoHTMLEscape(t *testing.T) {
	if got := string(encodeCanonical(map[string]any{"k": "<>&"})); got != `{"k":"<>&"}` {
		t.Fatalf("canonical escaping = %s", got)
	}
}

func TestFingerprintAbsentSnapshotEqualsEmptySnapshot(t *testing.T) {
	// Both validate legacy to disposition `missing`; identity must
	// not split on absent vs present-all-null snapshot objects.
	a := gv1Map()
	delete(a, "profileSnapshot")
	b := gv1Map()
	b["profileSnapshot"] = map[string]any{}
	if Fingerprint(mustDecode(t, a)) != Fingerprint(mustDecode(t, b)) {
		t.Fatalf("absent vs empty snapshot fingerprinted differently")
	}
}

func TestFingerprintExtensionsNumberTokenIdentity(t *testing.T) {
	// Extensions numbers keep verbatim tokens: 1.0 ≠ 1.00 (same
	// string-identity philosophy as decimal values).
	a := gv1Map()
	a["extensions"] = map[string]any{"n": 1.0}
	b := gv1Map()
	b["extensions"] = map[string]any{"n": 1.00}
	// Go map marshaling renders both as 1 -> build raw instead.
	rawA := replaceExtensions(t, a, "1.0")
	rawB := replaceExtensions(t, b, "1.00")
	reqA, err := DecodeRequest(rawA)
	if err != nil {
		t.Fatalf("decode A: %v", err)
	}
	reqB, err := DecodeRequest(rawB)
	if err != nil {
		t.Fatalf("decode B: %v", err)
	}
	if Fingerprint(reqA) == Fingerprint(reqB) {
		t.Fatalf("extensions 1.0 and 1.00 fingerprinted identically")
	}
}

func replaceExtensions(t *testing.T, m map[string]any, numToken string) []byte {
	t.Helper()
	raw := string(mustJSON(t, m))
	// Map marshal emits "n":1 for both float spellings; rewrite the
	// numeric token verbatim for the identity probe.
	i := strings.Index(raw, `"n":1`)
	if i < 0 {
		t.Fatalf("fixture lacks extensions number: %s", raw)
	}
	return []byte(raw[:i] + `"n":` + numToken + raw[i+len(`"n":1`):])
}
