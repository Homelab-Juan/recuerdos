package health

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

// DecodeRequest strictly decodes one ingestion body. It enforces, in
// order: the body-size cap (413-class), recursive forbidden-key and
// duplicate-key rejection plus unknown-field rejection (400-class),
// and the structural identity fields a fingerprint lookup needs
// (eventId present and UUID-shaped, contractVersion present,
// deviceSlot a UUID label — a raw MAC can never satisfy this).
//
// Decimal tokens delivered as JSON numbers are NOT a decode error
// here: they are recorded (ValueNonString) so validation can reject
// them as Tier-1 dimensional errors (422) per API_CONTRACT §3.6.
// Extensions logical caps (bytes/depth/nodes) are 422-class.
func DecodeRequest(body []byte) (*MeasureEventRequest, error) {
	if len(body) > MaxBodyBytes {
		return nil, fmt.Errorf("%w: body exceeds limit", ErrPayloadTooLarge)
	}
	if err := scanRaw(body); err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	var req MeasureEventRequest
	if err := dec.Decode(&req); err != nil {
		return nil, fmt.Errorf("%w: invalid JSON or unknown fields", ErrMalformed)
	}
	// Exactly one JSON value per body.
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("%w: trailing data", ErrMalformed)
	}
	if req.EventID == nil || !isUUID(*req.EventID) {
		return nil, fmt.Errorf("%w: eventId must be a UUID", ErrMalformed)
	}
	if req.ContractVersion == nil {
		return nil, fmt.Errorf("%w: contractVersion is required", ErrMalformed)
	}
	// A present-but-malformed/overlong version (including empty or
	// whitespace-only) is NOT rejected here: it falls to the contract
	// gate (422 unsupported_contract_version) after the fingerprint
	// lookup, per the frozen precedence (GV-6i: missing => 400 above,
	// present-but-bad => 422 at the gate).
	if req.DeviceSlot != nil && !isUUID(*req.DeviceSlot) {
		// Covers raw MACs ("0C:11:…"), empty strings, and any other
		// non-label device identity (GV-6f): 400, never stored.
		return nil, fmt.Errorf("%w: deviceSlot must be an opaque UUID label", ErrMalformed)
	}
	for i := range req.Values {
		text, nonString, err := decodeDecimalToken(req.Values[i].ValueRaw)
		if err != nil {
			return nil, err
		}
		req.Values[i].ValueText = text
		req.Values[i].ValueNonString = nonString
	}
	if req.ProfileSnapshot != nil {
		text, nonString, err := decodeDecimalToken(req.ProfileSnapshot.HeightValueRaw)
		if err != nil {
			return nil, err
		}
		req.ProfileSnapshot.HeightText = text
		req.ProfileSnapshot.HeightNonString = nonString
	}
	if err := checkValuesStructure(req.Values); err != nil {
		return nil, err
	}
	if err := checkExtensionsCaps(req.Extensions); err != nil {
		return nil, err
	}
	if err := checkTextLengths(&req); err != nil {
		return nil, err
	}
	return &req, nil
}

// decodeDecimalToken converts a raw JSON token to its string text.
// Absent and explicit null both yield nil (absent ≡ null). A JSON
// string yields its value; any other token type is flagged
// non-string for Tier-1 rejection during validation.
func decodeDecimalToken(raw json.RawMessage) (*string, bool, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, false, nil
	}
	if raw[0] != '"' {
		return nil, true, nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, false, fmt.Errorf("%w: invalid string token", ErrMalformed)
	}
	if len(s) > MaxDecimalTextLen {
		return nil, false, validationf("decimal text too long")
	}
	return &s, false, nil
}

func checkTextLengths(req *MeasureEventRequest) error {
	fields := []*string{
		req.MeasuredInstant, req.MeasuredLocal, req.MeasuredTimezone,
		req.ClientCreatedAt, req.DeviceClassReported,
	}
	if req.ProfileSnapshot != nil {
		s := req.ProfileSnapshot
		fields = append(fields, s.SexCategory, s.SexEncoding, s.HeightUnit,
			s.ProfileConfigStatus, s.UnitPreferencesReported,
			s.ActivityLevelReported, s.AthleteModeReported)
	}
	for _, f := range fields {
		if f != nil && len(*f) > MaxTextFieldLen {
			return validationf("text field too long")
		}
	}
	for _, v := range req.Values {
		for _, f := range []*string{v.Kind, v.PresenceStatus, v.Unit,
			v.CalculationLocation, v.CalculatorID, v.DecoderID} {
			if f != nil && len(*f) > MaxTextFieldLen {
				return validationf("text field too long")
			}
		}
	}
	return nil
}

// checkExtensionsCaps enforces the bounded extensions subtree
// (ADR 0014 D4/U-42): absent/null is fine; otherwise raw size, depth,
// and node count are logical caps (422, not 400/413).
func checkExtensionsCaps(raw json.RawMessage) error {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	if len(raw) > MaxExtensionsBytes {
		return validationf("extensions too large")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return fmt.Errorf("%w: invalid extensions", ErrMalformed)
	}
	nodes := 0
	// Depth counts container nesting only: the root container is
	// depth 1, so exactly MaxExtensionsDepth nested containers pass
	// and one more rejects.
	var walk func(x any, depth int) error
	walk = func(x any, depth int) error {
		nodes++
		if nodes > MaxExtensionsNodes {
			return validationf("extensions too many nodes")
		}
		switch t := x.(type) {
		case map[string]any:
			if depth > MaxExtensionsDepth {
				return validationf("extensions too deep")
			}
			for _, e := range t {
				if err := walk(e, depth+1); err != nil {
					return err
				}
			}
		case []any:
			if depth > MaxExtensionsDepth {
				return validationf("extensions too deep")
			}
			for _, e := range t {
				if err := walk(e, depth+1); err != nil {
					return err
				}
			}
		}
		return nil
	}
	return walk(v, 1)
}

// checkValuesStructure enforces the strict-decode completeness rule
// (API_CONTRACT §3.6: exactly one entry per v1 registry metric for
// known kinds; omission is malformed 400, never `missing`). It runs
// at decode time — strict decode/size precedes the fingerprint
// lookup in the frozen precedence, so structural 400s must not wait
// behind 409 classification. NormalizeAndValidate re-checks as
// defense in depth for direct service callers.
func checkValuesStructure(values []MetricValueInput) error {
	if len(values) != len(registry) {
		return fmt.Errorf("%w: values must contain exactly one entry per registry metric", ErrMalformed)
	}
	seen := map[string]bool{}
	for i := range values {
		v := &values[i]
		kind := Str(v.Kind)
		if kind == "" {
			return fmt.Errorf("%w: value kind is required", ErrMalformed)
		}
		if _, ok := LookupMetric(kind); !ok {
			return fmt.Errorf("%w: unknown metric kind", ErrMalformed)
		}
		if seen[kind] {
			return fmt.Errorf("%w: duplicate metric kind", ErrMalformed)
		}
		seen[kind] = true
		if v.PresenceStatus == nil {
			return fmt.Errorf("%w: presenceStatus is required", ErrMalformed)
		}
	}
	for _, def := range registry {
		if !seen[def.Kind] {
			return fmt.Errorf("%w: missing metric entry", ErrMalformed)
		}
	}
	return nil
}

// --- raw-body scan: duplicate keys, forbidden keys, depth -----------

// forbiddenKeyNorms are normalized (lowercase, '_'/'-' stripped) key
// names that may never appear anywhere in a payload, recursively —
// including inside extensions (ADR 0014 D4, GV-6b/6f). Unknown fields
// outside extensions are separately rejected by DisallowUnknownFields.
var forbiddenKeyNorms = map[string]bool{}

func init() {
	for _, k := range []string{
		"userId", "householdId", "ownerUserId", "visibility", "source",
		"ownerId", "principalId", "credentialId", "bindingId",
		"credential", "credentials", "credentialDigest", "deviceCredential",
		"token", "accessToken", "authorization", "slotDigest",
		"mac", "macAddress", "embeddedMac",
		"companyID", "deviceRef", "slotRef",
		"sourceAccountId", "externalSubjectRef",
	} {
		forbiddenKeyNorms[strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(k))] = true
	}
}

func normalizeKey(k string) string {
	return strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(k))
}

// scanRaw walks the JSON token stream once, rejecting duplicate
// object keys (ambiguous identity), forbidden reserved keys at any
// depth, and excessive nesting. It never inspects values for logging.
func scanRaw(body []byte) error {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := scanValue(dec, 1); err != nil {
		return err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return fmt.Errorf("%w: trailing data", ErrMalformed)
	}
	return nil
}

func scanValue(dec *json.Decoder, depth int) error {
	if depth > MaxBodyDepth {
		return fmt.Errorf("%w: nesting too deep", ErrMalformed)
	}
	tok, err := dec.Token()
	if err != nil {
		return fmt.Errorf("%w: invalid JSON", ErrMalformed)
	}
	delim, isDelim := tok.(json.Delim)
	if !isDelim {
		return nil
	}
	switch delim {
	case '{':
		seen := map[string]bool{}
		for dec.More() {
			ktok, err := dec.Token()
			if err != nil {
				return fmt.Errorf("%w: invalid JSON", ErrMalformed)
			}
			key, _ := ktok.(string)
			// Case-variant duplicates ("eventId" + "EventID") are
			// duplicates too: Go's decoder matches field names
			// case-insensitively, so exact-string tracking would
			// let two spellings of one identity field through.
			norm := strings.ToLower(key)
			if seen[norm] {
				return fmt.Errorf("%w: duplicate key", ErrMalformed)
			}
			seen[norm] = true
			if forbiddenKeyNorms[normalizeKey(key)] {
				return fmt.Errorf("%w: forbidden field", ErrMalformed)
			}
			if err := scanValue(dec, depth+1); err != nil {
				return err
			}
		}
		if _, err := dec.Token(); err != nil { // consume '}'
			return fmt.Errorf("%w: invalid JSON", ErrMalformed)
		}
	case '[':
		for dec.More() {
			if err := scanValue(dec, depth+1); err != nil {
				return err
			}
		}
		if _, err := dec.Token(); err != nil { // consume ']'
			return fmt.Errorf("%w: invalid JSON", ErrMalformed)
		}
	default:
		return fmt.Errorf("%w: invalid JSON", ErrMalformed)
	}
	return nil
}

// isUUID reports canonical 8-4-4-4-12 hexadecimal UUID text (any
// version nibble; the wire identity is the string itself).
func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < 36; i++ {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			isHex := (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
			if !isHex {
				return false
			}
		}
	}
	return true
}
