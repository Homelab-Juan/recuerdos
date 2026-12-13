package health

import (
	"errors"
	"strings"
	"testing"
)

func TestDecodeValidGV1Shape(t *testing.T) {
	req, err := DecodeRequest(mustJSON(t, gv1Map()))
	if err != nil {
		t.Fatalf("valid GV-1 shape rejected at decode: %v", err)
	}
	if Str(req.EventID) != "00000000-0000-4000-8000-0000000000a1" {
		t.Fatalf("eventId = %q", Str(req.EventID))
	}
	if len(req.Values) != 11 {
		t.Fatalf("values = %d, want 11", len(req.Values))
	}
	if got := Str(req.Values[0].ValueText); got != "82.340" {
		t.Fatalf("weight text = %q", got)
	}
	if got := Str(req.ProfileSnapshot.HeightText); got != "167" {
		t.Fatalf("height text = %q", got)
	}
}

func TestDecodeRejectsUnknownFieldsEverywhere(t *testing.T) {
	cases := map[string]func(m map[string]any){
		"top-level":        func(m map[string]any) { m["surprise"] = 1 },
		"in-value":         func(m map[string]any) { valueOf(m, "weight")["ownerUserId"] = "x" },
		"in-snapshot":      func(m map[string]any) { m["profileSnapshot"].(map[string]any)["householdId"] = "x" },
		"normalized-value": func(m map[string]any) { valueOf(m, "weight")["normalizedValueScaled"] = 82340 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			m := gv1Map()
			mutate(m)
			if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
				t.Fatalf("err = %v, want ErrMalformed", err)
			}
		})
	}
}

func TestDecodeRejectsForbiddenFieldsRecursively(t *testing.T) {
	// GV-6b: forbidden identity keys inside extensions, recursively.
	for _, key := range []string{"userId", "householdId", "ownerUserId", "visibility", "source", "companyID"} {
		m := gv1Map()
		m["extensions"] = map[string]any{"deep": []any{map[string]any{key: "x"}}}
		if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
			t.Fatalf("extensions key %s: err = %v, want ErrMalformed", key, err)
		}
	}
	// Case/underscore variants normalize to the same reserved keys.
	m := gv1Map()
	m["extensions"] = map[string]any{"USER_ID": "x"}
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("USER_ID variant: err = %v, want ErrMalformed", err)
	}
}

func TestDecodeRejectsDuplicateKeysAndTrailingData(t *testing.T) {
	body := []byte(`{"contractVersion":"1.0","contractVersion":"1.0","eventId":"00000000-0000-4000-8000-0000000000a1","values":[]}`)
	if err := decodeErr(t, body); !errors.Is(err, ErrMalformed) {
		t.Fatalf("duplicate key err = %v", err)
	}
	good := mustJSON(t, gv1Map())
	if err := decodeErr(t, append(good, []byte(` {}`)...)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("trailing data err = %v", err)
	}
	if err := decodeErr(t, []byte(`{`)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("truncated err = %v", err)
	}
	if err := decodeErr(t, []byte(``)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("empty err = %v", err)
	}
}

func TestDecodeStructuralIdentityFields(t *testing.T) {
	// Missing eventId / contractVersion => 400-class (GV-6i missing case).
	m := gv1Map()
	delete(m, "eventId")
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("missing eventId err = %v", err)
	}
	m = gv1Map()
	delete(m, "contractVersion")
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("missing contractVersion err = %v", err)
	}
	m = gv1Map()
	m["eventId"] = "not-a-uuid"
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("bad eventId err = %v", err)
	}
	// GV-6f: raw MAC as deviceSlot => 400.
	m = gv1Map()
	m["deviceSlot"] = "0C:11:22:33:44:55"
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("MAC deviceSlot err = %v", err)
	}
	m = gv1Map()
	m["deviceSlot"] = ""
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("empty deviceSlot err = %v", err)
	}
}

func TestDecodeDecimalNumberIsFlaggedNotDecoded(t *testing.T) {
	// GV-6e: JSON number where a decimal string belongs must be
	// rejectable as Tier-1 (422) during validation, not silently
	// accepted as 70.5 and not a generic 400.
	m := gv1Map()
	valueOf(m, "weight")["value"] = 70.5
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		t.Fatalf("decode err = %v (number flagging belongs to validation)", err)
	}
	w := req.Values[0]
	if !w.ValueNonString || w.ValueText != nil {
		t.Fatalf("weight nonString=%v text=%v", w.ValueNonString, w.ValueText)
	}
	// Height number flags the same way.
	m = gv1Map()
	m["profileSnapshot"].(map[string]any)["heightValue"] = 167
	req, err = DecodeRequest(mustJSON(t, m))
	if err != nil || !req.ProfileSnapshot.HeightNonString {
		t.Fatalf("height number: err=%v nonString=%v", err, req.ProfileSnapshot.HeightNonString)
	}
}

func TestDecodeExtensionsCapsAre422Class(t *testing.T) {
	m := gv1Map()
	deep := any("x")
	for range 12 {
		deep = map[string]any{"a": deep}
	}
	m["extensions"] = deep
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrValidation) {
		t.Fatalf("deep extensions err = %v, want ErrValidation", err)
	}
	m = gv1Map()
	big := map[string]any{}
	for i := range 300 {
		big[string(rune('a'+i%26))+string(rune('0'+i/26%10))+string(rune('0'+i%10))] = i
	}
	m["extensions"] = big
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrValidation) {
		t.Fatalf("many-node extensions err = %v, want ErrValidation", err)
	}
}

func TestDecodeBodyTooLarge(t *testing.T) {
	big := []byte(strings.Repeat(" ", MaxBodyBytes+1))
	if err := decodeErr(t, big); !errors.Is(err, ErrPayloadTooLarge) {
		t.Fatalf("err = %v, want ErrPayloadTooLarge", err)
	}
}
