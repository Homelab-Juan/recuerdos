// Heart rate per set, from the Apple Watch (watch-sync.js, ios/App/Watch).
// Two optional fields on a logged set, written only when the watch measured
// something:
//
//	hr     { avg, max }  beats per minute while the set was done
//	restHr { avg, max }  during the rest after it
//
// Nothing else changes: a set without them is exactly the set it always was.
//
// The phone health-hub half of heart-rate.js (cleanSamples, hrFromSamples and
// the session-level reading) serves the watch-sync screens and is not ported:
// the tools only ever read the set's own hr/restHr.
package opengym

import "math"

const (
	hrBPMMin = 25
	hrBPMMax = 250
)

// hrReading is one cleaned { avg, max } pair.
type hrReading struct {
	Avg int64 `json:"avg"`
	Max int64 `json:"max"`
}

// sanitizeHr is heart-rate.js sanitizeHr: { avg, max } as whole beats per
// minute, or nil for anything that is not a plausible reading.
func sanitizeHr(v any) *hrReading {
	m := objOf(v)
	if m == nil {
		return nil
	}
	avg, ok1 := num(m["avg"])
	max, ok2 := num(m["max"])
	if !ok1 || !ok2 || avg != avg || max != max || math.IsInf(avg, 0) || math.IsInf(max, 0) {
		return nil
	}
	a, x := int64(jsRound(avg)), int64(jsRound(max))
	if a < hrBPMMin || a > hrBPMMax || x < hrBPMMin || x > hrBPMMax || x < a {
		return nil
	}
	return &hrReading{Avg: a, Max: x}
}

// hrMap is the JSON shape sanitizeHr returns: the pair, or nil (the field is
// then absent or null, as the caller's envelope decides).
func hrMap(v any) map[string]any {
	hr := sanitizeHr(v)
	if hr == nil {
		return nil
	}
	return map[string]any{"avg": hr.Avg, "max": hr.Max}
}

// hrLabel is heart-rate.js hrLabel: " ♥ 132/151" after a set's label, or ”
// for a set without a reading.
func hrLabel(s any) string {
	if hr := sanitizeHr(objOf(s)["hr"]); hr != nil {
		return " ♥ " + itoa(hr.Avg) + "/" + itoa(hr.Max)
	}
	return ""
}
