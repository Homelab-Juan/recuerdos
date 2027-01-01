package health

// ADR 0035 v2 strict decoding. Mirrors the v1 decode precedence
// (decode.go): body-size cap (413-class), recursive duplicate-key and
// reserved-key rejection plus depth cap (400-class), then the structural
// identity fields a fingerprint lookup needs. Differences from v1 by
// contract: `source` IS a required v2 field (allowed as the single
// root key; still forbidden everywhere else), eventId must be a
// canonical LOWERCASE UUID, and decimal values delivered as JSON
// numbers reject here (400) instead of deferring to validation — the
// v2 contract states decimal values are JSON strings, never floats.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

// DecodeEventRequest strictly decodes one v2 health-events body.
func DecodeEventRequest(body []byte) (*EventCreateRequest, error) {
	if len(body) > MaxBodyBytes {
		return nil, fmt.Errorf("%w: body exceeds limit", ErrPayloadTooLarge)
	}
	if err := scanRawV2(body); err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	var req EventCreateRequest
	if err := dec.Decode(&req); err != nil {
		return nil, fmt.Errorf("%w: invalid JSON or unknown fields", ErrMalformed)
	}
	// Exactly one JSON value per body.
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("%w: trailing data", ErrMalformed)
	}
	if req.EventID == nil || !isUUIDLowerV2(*req.EventID) {
		return nil, fmt.Errorf("%w: eventId must be a canonical lowercase UUID", ErrMalformed)
	}
	if req.ContractVersion == nil {
		return nil, fmt.Errorf("%w: contractVersion is required", ErrMalformed)
	}
	// Decimal values are strings, never floats: any present non-null
	// non-string token rejects at decode (400), before the fingerprint.
	for i := range req.Metrics {
		text, err := decodeEventValueToken(req.Metrics[i].ValueRaw)
		if err != nil {
			return nil, err
		}
		req.Metrics[i].ValueText = text
	}
	return &req, nil
}

// decodeEventValueToken converts a raw value token to its string text.
// Absent and explicit null both yield nil. A JSON number or any other
// non-string token is malformed (400): v2 decimal values are strings.
func decodeEventValueToken(raw json.RawMessage) (*string, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	if raw[0] != '"' {
		return nil, fmt.Errorf("%w: decimal values must be JSON strings", ErrMalformed)
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, fmt.Errorf("%w: invalid string token", ErrMalformed)
	}
	if len(s) > MaxDecimalTextLen {
		return nil, validationf("decimal text too long")
	}
	return &s, nil
}

// isUUIDLowerV2 reports canonical 8-4-4-4-12 lowercase hexadecimal
// UUID text. v2 requires the canonical lowercase spelling (the v1
// isUUID also tolerated uppercase; the frozen v1 check is unchanged).
func isUUIDLowerV2(s string) bool {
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
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
				return false
			}
		}
	}
	return true
}

// --- raw-body scan: duplicate keys, reserved keys, depth --------------

// scanRawV2 walks the JSON token stream once like the v1 scanRaw,
// rejecting duplicate object keys (case-variant aware), excessive
// nesting and trailing data. Reserved keys use the v1 forbidden
// vocabulary EXCEPT the single root-level `source` key, which is a
// required v2 contract field; `source` (and every other reserved key)
// remains forbidden at any deeper level, including inside extensions.
func scanRawV2(body []byte) error {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := scanValueV2(dec, 1, true); err != nil {
		return err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return fmt.Errorf("%w: trailing data", ErrMalformed)
	}
	return nil
}

func scanValueV2(dec *json.Decoder, depth int, rootObject bool) error {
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
			// case-insensitively (v1 scanValue precedent).
			norm := strings.ToLower(key)
			if seen[norm] {
				return fmt.Errorf("%w: duplicate key", ErrMalformed)
			}
			seen[norm] = true
			n := normalizeKey(key)
			// `source` is the one reserved-vocabulary key that is a
			// legitimate v2 field, and only as a root key.
			if forbiddenKeyNorms[n] && !(rootObject && n == "source") {
				return fmt.Errorf("%w: forbidden field", ErrMalformed)
			}
			if err := scanValueV2(dec, depth+1, false); err != nil {
				return err
			}
		}
		if _, err := dec.Token(); err != nil { // consume '}'
			return fmt.Errorf("%w: invalid JSON", ErrMalformed)
		}
	case '[':
		for dec.More() {
			if err := scanValueV2(dec, depth+1, false); err != nil {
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
