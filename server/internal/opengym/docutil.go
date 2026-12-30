// The document view the tool surface reads and writes: the state shaping
// (mcp-state.js shaped(): the profile defaults under the stored document,
// then the exercise merges brought in line) and the value helpers over it.
//
// The document is a map[string]any decoded with UseNumber — numbers stay
// json.Number so a write-back re-serialises them verbatim (a 90 stays a 90,
// never a 90.0), the same path coach's parseDoc takes. Reads answer the
// shaped state; writes answer the stored document exactly as it came plus
// the mutation, because anything else in the PUT — a default filled in
// here — would be stamped as an edit made now and land on every device.
package opengym

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

// ErrNoState: the profile has never synced from a device, so the stored
// document is null and a write has nothing to build on. Reads answer the
// noState envelope instead of this.
var ErrNoState = errors.New("opengym: profile has no synced state yet")

// ErrValidation marks a bad tool argument (the MCP bridge's -32602).
var ErrValidation = errors.New("opengym: invalid tool arguments")

// ErrNotFound marks an id the profile does not have (a routine, a workout).
var ErrNotFound = errors.New("opengym: not found")

// parseDoc decodes the stored document into the map the tools read. A missing
// or null document decodes as the empty map; the caller decides whether that
// is "no state" (reads) or "nothing to build on" (writes).
func parseDoc(raw []byte) (map[string]any, error) {
	t := bytes.TrimSpace(raw)
	if len(t) == 0 || bytes.Equal(t, []byte("null")) {
		return map[string]any{}, nil
	}
	dec := json.NewDecoder(bytes.NewReader(t))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return nil, fmt.Errorf("opengym: malformed state document: %w", err)
	}
	if m == nil {
		m = map[string]any{}
	}
	return m, nil
}

// shapedState is mcp-state.js shaped(): the defaults under the stored
// document (a field the app added since the snapshot was last saved shows up
// undefined-safe), then applyExerciseMerges brings every place that still
// names a merged-away exercise in line with where that exercise went.
func shapedState(stored map[string]any) map[string]any {
	out := map[string]any{
		"unit": "kg", "restSec": 90, "sound": true, "lang": "en",
		"theme": "dark", "accent": "lime", "body": "male", "targetW": nil,
		"bodyweight": []any{}, "routines": []any{}, "week": map[string]any{},
		"dayPlan": map[string]any{}, "exWeights": map[string]any{},
		"workouts": []any{}, "customEx": []any{}, "gifSize": "full",
		"reminder": map[string]any{"on": false, "time": "08:00", "tz": nil},
	}
	for k, v := range stored {
		out[k] = v
	}
	applyExerciseMerges(out)
	return out
}

/* ---------- value helpers ----------
 *
 * The document is JSON: numbers arrive as json.Number (UseNumber), strings as
 * string, lists as []any, maps as map[string]any. These read a value the way
 * the app's Number()/String()/Array.isArray() guards read it — one helper per
 * question, so a handler never casts. */

// num reads a JSON value as a number: json.Number, float64, int or a numeric
// string. The second result is false when the value is not a number at all.
func num(v any) (float64, bool) {
	switch n := v.(type) {
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return f, err == nil
	}
	return 0, false
}

// numOr is the app's `Number(v) || 0` guard: the number, or 0 (NaN included).
func numOr(v any, def float64) float64 {
	f, ok := num(v)
	if !ok {
		return def
	}
	if f != f { // NaN
		return def
	}
	return f
}

// num0 is numOr(v, 0).
func num0(v any) float64 { return numOr(v, 0) }

// str reads a JSON value as the app's String() reads it: a string as it is, a
// number in its shortest form, anything else as "".
func str(v any) string {
	switch s := v.(type) {
	case string:
		return s
	case json.Number:
		return s.String()
	case float64:
		return strconv.FormatFloat(s, 'f', -1, 64)
	case int:
		// A weekday number or a counter read as a key: JS's String() coerces
		// numbers, so week[str(wd)] finds week["3"], not week[""].
		return strconv.Itoa(s)
	case int64:
		return strconv.FormatInt(s, 10)
	}
	return ""
}

// jsTruth is the app's truthiness: 0, "", null, false and NaN are false,
// everything else is true.
func jsTruth(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case string:
		return t != ""
	case json.Number:
		f, _ := t.Float64()
		return f != 0 && f == f
	case float64:
		return t != 0 && t == t
	case int:
		return t != 0
	}
	return true
}

// listOf is the app's Array.isArray guard: the list as it is, or nil.
func listOf(v any) []any {
	if l, ok := v.([]any); ok {
		return l
	}
	return nil
}

// arrayOf is the muscles.ts arrayOf: a list, a single value wrapped, null and
// "" as nothing.
func arrayOf(v any) []any {
	if l, ok := v.([]any); ok {
		return l
	}
	if v == nil {
		return nil
	}
	if s, ok := v.(string); ok && s == "" {
		return nil
	}
	return []any{v}
}

// objOf is the app's isMap guard: the object as it is, or nil.
func objOf(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return nil
}

// strList reads a list of strings (skipping anything that is not one).
func strList(v any) []string {
	l := listOf(v)
	out := make([]string, 0, len(l))
	for _, item := range l {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// hasKey reports whether the object carries the key (the app's
// Object.prototype.hasOwnProperty).
func hasKey(m map[string]any, key string) bool {
	if m == nil {
		return false
	}
	_, ok := m[key]
	return ok
}

// copyMap is the object spread ({...row}): a shallow copy — the map is new,
// the values it points at are shared. The write paths rebuild over a clone,
// the read paths copy before they touch.
func copyMap(m map[string]any) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// numStrict is the app's `typeof v === 'number' && Number.isFinite(v)`: the
// numeric JSON forms only, never a numeric string (a start of "123" is not a
// timestamp the app reads) and never NaN or an infinity.
func numStrict(v any) (float64, bool) {
	switch n := v.(type) {
	case json.Number:
		f, err := n.Float64()
		if err != nil {
			return 0, false
		}
		return f, f == f && !math.IsInf(f, 0)
	case float64:
		return n, n == n && !math.IsInf(n, 0)
	case float32:
		f := float64(n)
		return f, f == f && !math.IsInf(f, 0)
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	}
	return 0, false
}

// cloneDoc deep-copies a document value the way structuredClone does: the
// write paths rebuild on a conflict against a copy, never over the original.
func cloneDoc(v any) any {
	raw, err := json.Marshal(v)
	if err != nil {
		return v
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var out any
	if err := dec.Decode(&out); err != nil {
		return v
	}
	return out
}

// marshalDoc serialises a document value; numbers inside it are json.Number
// already, so the stored text survives.
func marshalDoc(v any) (json.RawMessage, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("opengym: state document: %w", err)
	}
	return raw, nil
}

/* ---------- dates ----------
 *
 * openGym dates are local calendar dates ('YYYY-MM-DD'); instants are ms
 * since epoch. The MCP contract reports local dates, never UTC-shifted ones
 * (a toISOString() cutoff read the day after the filter used, late in the
 * evening west of Greenwich). */

// localIso builds the 'YYYY-MM-DD' of a time in the server's local zone —
// the app's getFullYear/getMonth/getDate construction, DST included.
func localIso(t time.Time) string {
	return fmt.Sprintf("%04d-%02d-%02d", t.Year(), int(t.Month()), t.Day())
}

// todayIso is the local date now.
func todayIso(now time.Time) string { return localIso(now) }

// isoAt builds the local-noon instant of an ISO date (new Date(iso +
// 'T12:00:00')): noon, so a DST shift cannot move the day. A date the
// calendar does not have parses to the first of the next month, exactly as
// the app's rollover does.
func isoAt(iso string) time.Time {
	y, m, d, ok := splitISO(iso)
	if !ok {
		return time.Time{}
	}
	return time.Date(y, time.Month(m), d, 12, 0, 0, 0, time.Local)
}

func splitISO(iso string) (int, int, int, bool) {
	if len(iso) != 10 || iso[4] != '-' || iso[7] != '-' {
		return 0, 0, 0, false
	}
	y, err1 := strconv.Atoi(iso[:4])
	m, err2 := strconv.Atoi(iso[5:7])
	d, err3 := strconv.Atoi(iso[8:10])
	if err1 != nil || err2 != nil || err3 != nil {
		return 0, 0, 0, false
	}
	return y, m, d, true
}

// validISODate is the MCP's isoDate() refine: the shape the regex allows AND
// a date the calendar has (2026-02-30 rolls over to March 2 in the app's own
// Date, so the round-trip is what decides).
func validISODate(iso string) bool {
	y, m, d, ok := splitISO(iso)
	if !ok || y < 1 || m < 1 || m > 12 || d < 1 || d > 31 {
		return false
	}
	t := time.Date(y, time.Month(m), d, 12, 0, 0, 0, time.Local)
	return t.Year() == y && int(t.Month()) == m && t.Day() == d
}

// msOf is the app's Date.getTime() of an ISO date at local noon; a bad date
// reads as 0 (NaN in JS, guarded at every call site).
func msOf(iso string) int64 {
	t := isoAt(iso)
	if t.IsZero() {
		return 0
	}
	return t.UnixMilli()
}

// millisOf reads an epoch-ms value (a start/end/at stamp) as the app's
// Number(ms) does.
func millisOf(v any) int64 { return int64(num0(v)) }

// addDays moves a local date by whole days (noon arithmetic, so DST cannot
// shift the day).
func addDays(iso string, days int) string {
	t := isoAt(iso)
	if t.IsZero() {
		return iso
	}
	return localIso(t.AddDate(0, 0, days))
}

/* ---------- JS value reads the ports lean on ---------- */

// isString is the app's typeof v === 'string'.
func isString(v any) bool {
	_, ok := v.(string)
	return ok
}

// isBool is the app's typeof v === 'boolean'.
func isBool(v any) bool {
	_, ok := v.(bool)
	return ok
}

// numText is the app's String(number): the shortest form that reads back the
// same value (log-workout.ts's problem texts, weigh-ins.js's bounds).
func numText(v any) string { return numString(num0(v)) }

// utf16Len is JS's string.length: the number of UTF-16 code units, which is
// what the app's slices count in.
func utf16Len(text string) int {
	n := 0
	for _, r := range text {
		n++
		if r > 0xFFFF {
			n++
		}
	}
	return n
}

// sliceUTF16 is JS's text.slice(0, n): the first n UTF-16 code units.
func sliceUTF16(text string, n int) string {
	if n <= 0 {
		return ""
	}
	count := 0
	for i, r := range text {
		sz := 1
		if r > 0xFFFF {
			sz = 2
		}
		if count+sz > n {
			return text[:i]
		}
		count += sz
	}
	return text
}

// tidyText is the app's text tidy (equipment.js cleanKitName's middle,
// log-workout.ts's name read): control characters to a space, runs of spaces
// collapsed, trimmed.
func tidyText(v any) string {
	s := str(v)
	s = controlCharRE.ReplaceAllString(s, " ")
	s = collapseSpaceRE.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// cleanText is the same tidy under log-workout.ts's name.
func cleanText(v any) string { return tidyText(v) }
