package health

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sort"
	"strconv"
	"strings"
)

// Fingerprint is the frozen domain-separated SHA-256 over canonical
// JSON of the strictly decoded DTO (ADR 0014 D4) — never over raw
// request bytes, so key order and insignificant whitespace cannot
// change identity, while decimal-string spelling can ("72.0" ≠
// "72.00"). `payload_hash` in the later physical schema IS this
// fingerprint. clientCreatedAt is excluded (untrusted hint, never a
// conflict input). The algorithm is server-defined; golden values
// are server-side test artifacts confirmed against the first real
// client payload later.
const fingerprintPrefix = "health.measurement_event.create/1\n"

func Fingerprint(req *MeasureEventRequest) string {
	canonical := encodeCanonical(canonicalRequest(req))
	h := sha256.New()
	h.Write([]byte(fingerprintPrefix))
	h.Write(canonical)
	return hex.EncodeToString(h.Sum(nil))
}

// canonicalRequest builds the identity-bearing view of the DTO with
// absent ≡ null for every field.
func canonicalRequest(req *MeasureEventRequest) map[string]any {
	values := make([]any, 0, len(req.Values))
	type sortable struct {
		entry map[string]any
		kind  string
		unit  string
		value string
	}
	rows := make([]sortable, 0, len(req.Values))
	for _, v := range req.Values {
		e := map[string]any{
			"calculatorId":        strPtr(v.CalculatorID),
			"calculationLocation": strPtr(v.CalculationLocation),
			"decoderId":           strPtr(v.DecoderID),
			"kind":                strPtr(v.Kind),
			"presenceStatus":      strPtr(v.PresenceStatus),
			"unit":                strPtr(v.Unit),
			"value":               decimalCanonical(v.ValueRaw, v.ValueText, v.ValueNonString),
		}
		rows = append(rows, sortable{
			entry: e, kind: Str(v.Kind), unit: Str(v.Unit),
			value: canonicalValueSortKey(v.ValueRaw, v.ValueText, v.ValueNonString),
		})
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if a.kind != b.kind {
			return a.kind < b.kind
		}
		if a.unit != b.unit {
			return a.unit < b.unit
		}
		if a.value != b.value {
			return a.value < b.value
		}
		// Deterministic tie-break for duplicate kinds (rejected
		// later, but the fingerprint must still be well-defined).
		return string(encodeCanonical(a.entry)) < string(encodeCanonical(b.entry))
	})
	for _, r := range rows {
		values = append(values, r.entry)
	}

	var snapshot any
	// A present-but-all-null snapshot object is canonically the
	// absent snapshot (both validate legacy to disposition
	// `missing`): absent ≡ null applies at object level too, so a
	// legacy resubmit cannot split identity on {} vs absent.
	if req.ProfileSnapshot != nil && !snapshotAllNull(req.ProfileSnapshot) {
		s := req.ProfileSnapshot
		snapshot = map[string]any{
			"activityLevelReported":   strPtr(s.ActivityLevelReported),
			"ageYears":                intPtrAny(s.AgeYears),
			"athleteModeReported":     strPtr(s.AthleteModeReported),
			"heightUnit":              strPtr(s.HeightUnit),
			"heightValue":             decimalCanonical(s.HeightValueRaw, s.HeightText, s.HeightNonString),
			"profileConfigStatus":     strPtr(s.ProfileConfigStatus),
			"sexCategory":             strPtr(s.SexCategory),
			"sexEncoding":             strPtr(s.SexEncoding),
			"unitPreferencesReported": strPtr(s.UnitPreferencesReported),
		}
	}

	var offsetSeconds any
	if req.MeasuredOffsetSeconds != nil {
		offsetSeconds = *req.MeasuredOffsetSeconds
	}

	return map[string]any{
		"contractVersion":       strPtr(req.ContractVersion),
		"deviceClassReported":   strPtr(req.DeviceClassReported),
		"deviceSlot":            strPtr(req.DeviceSlot),
		"eventId":               strPtr(req.EventID),
		"extensions":            canonicalExtensions(req.Extensions),
		"measuredInstant":       strPtr(req.MeasuredInstant),
		"measuredLocal":         strPtr(req.MeasuredLocal),
		"measuredOffsetSeconds": offsetSeconds,
		"measuredTimezone":      strPtr(req.MeasuredTimezone),
		"profileSnapshot":       snapshot,
		"values":                values,
		// clientCreatedAt deliberately excluded (ADR 0014 D4).
	}
}

func intPtrAny(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

// decimalCanonical renders a decimal token identity-exactly: the
// verbatim string when delivered as a string; the verbatim JSON
// number token when (invalidly) delivered as a number, so even a
// rejected payload's fingerprint is well-defined; null when absent.
func decimalCanonical(raw json.RawMessage, text *string, nonString bool) any {
	if text != nil {
		return *text
	}
	if nonString {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		var v any
		if err := dec.Decode(&v); err == nil {
			return v
		}
	}
	return nil
}

func canonicalValueSortKey(raw json.RawMessage, text *string, nonString bool) string {
	if text != nil {
		return *text
	}
	if nonString {
		return string(raw)
	}
	return ""
}

func canonicalExtensions(raw json.RawMessage) any {
	if len(raw) == 0 || string(raw) == "null" {
		return nil // absent ≡ null
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil // unreachable: decode already validated the subtree
	}
	return v
}

// encodeCanonical renders JSON with bytewise-sorted object keys and
// no insignificant whitespace. Numbers parsed with UseNumber keep
// their verbatim tokens ("1.0" ≠ "1.00" inside extensions too).
func encodeCanonical(v any) []byte {
	var buf bytes.Buffer
	writeCanonical(&buf, v)
	return buf.Bytes()
}

func writeCanonical(buf *bytes.Buffer, v any) {
	switch t := v.(type) {
	case nil:
		buf.WriteString("null")
	case bool:
		if t {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
	case string:
		buf.WriteString(canonicalJSONString(t))
	case json.Number:
		buf.WriteString(t.String())
	case int64:
		buf.WriteString(strconv.FormatInt(t, 10))
	case int:
		buf.WriteString(strconv.Itoa(t))
	case []any:
		buf.WriteByte('[')
		for i, e := range t {
			if i > 0 {
				buf.WriteByte(',')
			}
			writeCanonical(buf, e)
		}
		buf.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys) // Go string order is bytewise lexicographic
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			buf.WriteString(canonicalJSONString(k))
			buf.WriteByte(':')
			writeCanonical(buf, t[k])
		}
		buf.WriteByte('}')
	default:
		buf.WriteString("null")
	}
}

func canonicalJSONString(s string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	return strings.TrimRight(buf.String(), "\n")
}
