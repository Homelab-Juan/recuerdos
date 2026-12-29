// doc.go — navigation over the engine's state document. The document is
// openGym's state verbatim (ADR 0026 D2): a JSON object whose keys are
// categories (routines, week, workouts, customEx, coach, …). The payload
// builder reads it and the apply layer writes it through the same
// representation: map[string]any decoded with json.Number, so every number
// keeps the document's own spelling ("60" never becomes 60.0) and the
// allowlist copy in payload.go can bound each field by what it is.
package coach

import (
	"bytes"
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// dmap is the value as a JSON object, or nil (isMap: an object and not
// an array).
func dmap(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

// dlist is the value as a JSON array, or empty (list()).
func dlist(v any) []any {
	l, _ := v.([]any)
	return l
}

// dstr is a non-empty string (isStr).
func dstr(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok && strings.TrimSpace(s) != ""
}

// dnumf is a finite number, or a number written as a short string (the
// app writes numbers, but a hand-made import may not). Kept as a float for
// comparisons; the document's own spelling is read elsewhere. Native Go
// numbers ride too: the validator's internal callers (the chat's action
// conversion, the plan re-validation) hand it ints and floats they built
// themselves, exactly as a JSON decode would have.
func dnumf(v any) (float64, bool) {
	switch t := v.(type) {
	case json.Number:
		f, err := t.Float64()
		return f, err == nil && !math.IsInf(f, 0) && !math.IsNaN(f)
	case float64:
		return t, !math.IsInf(t, 0) && !math.IsNaN(t)
	case float32:
		f := float64(t)
		return f, !math.IsInf(f, 0) && !math.IsNaN(f)
	case int:
		return float64(t), true
	case int64:
		return float64(t), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		if err != nil {
			return 0, false
		}
		return f, !math.IsInf(f, 0) && !math.IsNaN(f)
	}
	return 0, false
}

// dins is a whole number inside [lo, hi] (isInt).
func dins(v any, lo, hi int) (int, bool) {
	f, ok := dnumf(v)
	if !ok || f != math.Trunc(f) {
		return 0, false
	}
	n := int(f)
	return n, n >= lo && n <= hi
}

// dfint is a whole number with no range (Number.isInteger).
func dfint(v any) (int, bool) {
	f, ok := dnumf(v)
	if !ok || f != math.Trunc(f) {
		return 0, false
	}
	return int(f), true
}

// dbool is an explicit boolean.
func dbool(v any) (bool, bool) {
	b, ok := v.(bool)
	return b, ok
}

// dweekday is a weekday 0-6, as a number or a one-digit string; a null
// never turns into Sunday (weekday()).
func dweekday(v any) (int, bool) {
	switch t := v.(type) {
	case float64, json.Number:
		if n, ok := dfint(t); ok && n >= 0 && n <= 6 {
			return n, true
		}
	case string:
		if len(t) == 1 && t >= "0" && t <= "6" {
			return int(t[0] - '0'), true
		}
	}
	return 0, false
}

var dayRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)

// dday is the ISO day a date field holds, or "" (day()).
func dday(v any) string {
	s, _ := v.(string)
	if dayRe.MatchString(s) {
		return s[:10]
	}
	return ""
}

// dtext cuts a string to n characters (text()); a wrong-typed value reads
// as absent rather than "[object Object]".
func dtext(v any, n int) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return cutRunes(s, n)
}

// dword is a string cut to n characters, or nil when absent/empty (word()).
func dword(v any, n int) any {
	s, ok := v.(string)
	if !ok || s == "" {
		return nil
	}
	return cutRunes(s, n)
}

// cutRunes cuts at a rune boundary (the JS slice is UTF-16; a rune cut is
// the honest equivalent for text the model reads).
func cutRunes(s string, n int) string {
	if n < 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// dnumOr is a finite number or a fallback.
func dnumOr(v any, fallback float64) float64 {
	f, ok := dnumf(v)
	if !ok {
		return fallback
	}
	return f
}

// dcount clamps a number into [lo, hi]; zero and absent read as nil
// (count()).
func dcount(v any, lo, hi int) any {
	f, ok := dnumf(v)
	if !ok || f == 0 {
		return nil
	}
	n := int(math.Round(f))
	if n < lo {
		n = lo
	}
	if n > hi {
		n = hi
	}
	return n
}

// dident is an exercise/routine id: a string cut at ID_MAX or a finite
// number, kept as given (ident()).
func dident(v any) any {
	switch t := v.(type) {
	case string:
		return cutRunes(t, IDMax)
	case json.Number:
		if _, err := t.Int64(); err == nil {
			return t
		}
		f, _ := t.Float64()
		if f == math.Trunc(f) && math.Abs(f) < 1e15 {
			return t
		}
	case float64:
		if t == math.Trunc(t) && math.Abs(t) < 1e15 {
			return json.Number(strconv.FormatInt(int64(t), 10))
		}
	}
	return nil
}

// jsonRaw marshals a value for storage in the document, tolerating nil.
func jsonRaw(v any) json.RawMessage {
	if v == nil {
		return nil
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	return b
}

// decodeInto decodes a stored JSON document into v with json.Number
// fidelity (a warmup `before`, a stale check's value).
func decodeInto(raw []byte, v any) bool {
	if len(raw) == 0 {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	return dec.Decode(v) == nil
}

// sameJSON is deep equality through re-serialisation (the engine's
// canonicalEqual, for the staleness checks this package owns).
func sameJSON(a, b any) bool {
	ja, err1 := json.Marshal(a)
	jb, err2 := json.Marshal(b)
	if err1 != nil || err2 != nil {
		return false
	}
	return string(ja) == string(jb)
}
