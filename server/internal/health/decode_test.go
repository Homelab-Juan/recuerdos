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

func TestDecodeRejectsCaseVariantDuplicatesAndDecodedViewKeys(t *testing.T) {
	// Case-variant duplicate identity keys bypass exact-string
	// duplicate tracking but hit Go's case-insensitive field
	// matching; the raw scan must reject them as duplicates.
	body := []byte(`{"eventId":"00000000-0000-4000-8000-0000000000a1","EventID":"00000000-0000-4000-8000-0000000000a1","contractVersion":"1.0","values":[]}`)
	if err := decodeErr(t, body); !errors.Is(err, ErrMalformed) {
		t.Fatalf("case-variant duplicate err = %v, want ErrMalformed", err)
	}
	// Decoded-view fields are json:"-": wire keys targeting them
	// (any case) are unknown fields, never trusted values.
	m := gv1Map()
	valueOf(m, "weight")["valueText"] = "999"
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("valueText wire key err = %v, want ErrMalformed", err)
	}
	m = gv1Map()
	valueOf(m, "weight")["ValueNonString"] = true
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("ValueNonString wire key err = %v, want ErrMalformed", err)
	}
}

func TestDecodeRejectsRefLikeForbiddenKeys(t *testing.T) {
	for _, key := range []string{"ownerId", "principalId", "credentialId", "token", "accessToken"} {
		m := gv1Map()
		m["extensions"] = map[string]any{"nested": map[string]any{key: "x"}}
		if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
			t.Fatalf("key %s err = %v, want ErrMalformed", key, err)
		}
	}
}

func TestDecodeStructuralCompletenessIsDecodeStage(t *testing.T) {
	// Omission is malformed 400 at strict-decode time, BEFORE any
	// fingerprint lookup (frozen precedence) — not deferred to
	// tiered validation behind 409 classification.
	m := gv1Map()
	m["values"] = m["values"].([]map[string]any)[:10]
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrMalformed) {
		t.Fatalf("10-value payload decode err = %v, want ErrMalformed", err)
	}
}

func TestDecodeWhitespaceContractVersionPassesToGate(t *testing.T) {
	// Present-but-malformed (whitespace-only) => gate 422, not
	// decode 400 (GV-6i). Missing entirely stays decode 400.
	m := gv1Map()
	m["contractVersion"] = " "
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		t.Fatalf("whitespace version rejected at decode: %v", err)
	}
	if err := CheckContractVersion(Str(req.ContractVersion)); !errors.Is(err, ErrUnsupportedContractVersion) {
		t.Fatalf("gate err = %v, want ErrUnsupportedContractVersion", err)
	}
}

func TestCapsBoundariesExact(t *testing.T) {
	// Extensions byte cap: exactly 8192 accepts, 8193 rejects (422).
	pad := MaxExtensionsBytes - len(`{"k":""}`)
	m := gv1Map()
	m["extensions"] = map[string]any{"k": strings.Repeat("x", pad)}
	if err := decodeErr(t, mustJSON(t, m)); err != nil {
		t.Fatalf("extensions at %d bytes rejected: %v", MaxExtensionsBytes, err)
	}
	m["extensions"] = map[string]any{"k": strings.Repeat("x", pad+1)}
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrValidation) {
		t.Fatalf("extensions over cap err = %v, want ErrValidation", err)
	}
	// Extensions depth: exactly 8 nested containers accept, 9 reject.
	nest := func(depth int) any {
		v := any("x")
		for range depth {
			v = map[string]any{"a": v}
		}
		return v
	}
	m = gv1Map()
	m["extensions"] = nest(8)
	if err := decodeErr(t, mustJSON(t, m)); err != nil {
		t.Fatalf("depth-8 extensions rejected: %v", err)
	}
	m["extensions"] = nest(9)
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrValidation) {
		t.Fatalf("depth-9 extensions err = %v, want ErrValidation", err)
	}
	// Extensions nodes: root map + array + 126 scalars = 128 accepts;
	// 127 scalars = 129 rejects.
	arr := make([]any, 126)
	m = gv1Map()
	m["extensions"] = map[string]any{"a": arr}
	if err := decodeErr(t, mustJSON(t, m)); err != nil {
		t.Fatalf("128-node extensions rejected: %v", err)
	}
	m["extensions"] = map[string]any{"a": make([]any, 127)}
	if err := decodeErr(t, mustJSON(t, m)); !errors.Is(err, ErrValidation) {
		t.Fatalf("129-node extensions err = %v, want ErrValidation", err)
	}
	// Body cap: exactly MaxBodyBytes accepts (whitespace-padded valid
	// JSON), one more byte is 413-class.
	valid := mustJSON(t, gv1Map())
	padded := append([]byte(strings.Repeat(" ", MaxBodyBytes-len(valid))), valid...)
	if err := decodeErr(t, padded); err != nil {
		t.Fatalf("body at cap rejected: %v", err)
	}
	if err := decodeErr(t, append([]byte(" "), padded...)); !errors.Is(err, ErrPayloadTooLarge) {
		t.Fatalf("body over cap err = %v, want ErrPayloadTooLarge", err)
	}
}
