// The effort scales a set can be rated on (effort.ts / hl-effort.ts): RIR, RPE —
// which one a profile logs, and the stepper that walks them.
package opengym

import "math"

// effortScale is one effort scale: the set field it is stored in, its column
// heading and the stepper's range.
type effortScale struct {
	f    string
	hd   string
	step float64
	min  float64
	max  float64
}

// effortScales is hl-effort.ts EFFORT: how hard a set felt, if the profile
// logs it at all. Two scales for the same thing, kept in their own fields: RIR
// counts the reps still in the tank, RPE reads the same effort off a 10-point
// scale from the top (RPE 8 ≈ RIR 2). A set logged on one scale is never
// silently rewritten as the other — switching the setting changes what new
// sets ask for, nothing else. RIR bottoms out at 0 (a set taken to failure);
// RPE bottoms out at 6, since the scale is only meaningful for working sets.
var effortScales = map[string]effortScale{
	"rir": {f: "rir", hd: "RIR", step: 0.5, min: 0, max: 10},
	"rpe": {f: "rpe", hd: "RPE", step: 0.5, min: 6, max: 10},
}

// moduleOn is modules.js isOn: whether module `id` is on for this profile.
// Unknown ids are on (a newer client's module); the Modules screen's own
// boolean decides; before 1.4.4 the check-in had its own switch in Look &
// Home, and it decides until Modules does. (`unavailable` — the build's
// missing modules — is empty on the server: a full build.)
func moduleOn(S any, id string) bool {
	sm := objOf(S)
	if mods := objOf(sm["modules"]); mods != nil {
		if v, ok := mods[id].(bool); ok {
			return v
		}
	}
	if id == "checkin" {
		return !(sm != nil && sm["checkIn"] != nil && !jsTruth(sm["checkIn"]))
	}
	return true
}

// stepEffort is hl-effort.ts stepEffort: one tap of an effort stepper. Empty
// is not 0 — an unlogged effort must not become "went to failure" from one
// stray tap — so − on an empty cell leaves it empty, and + starts at the
// bottom of the scale and walks up from there in even steps. Stepping back
// off the bottom clears the cell again, so a mistap is undoable.
func stepEffort(kind string, cur *float64, dir int) (float64, bool) {
	e, ok := effortScales[kind]
	if !ok {
		if cur == nil {
			return 0, false
		}
		return *cur, true
	}
	if cur == nil {
		if dir < 0 {
			return 0, false
		}
		return e.min, true
	}
	n := tidyWeight((*cur+float64(dir)*e.step)*100) / 100
	if dir < 0 && n < e.min {
		return 0, false
	}
	// only the ceiling is enforced on the way up: a value typed below the
	// floor (nothing stops someone entering RPE 3) still steps in even
	// increments instead of snapping to the floor.
	if dir > 0 {
		return math.Min(e.max, n), true
	}
	return math.Max(e.min, n), true
}

// capEffort is hl-effort.ts capEffort: a typed effort is capped but not
// floored — clamping up while someone types "10" would turn the first
// keystroke into the floor and fight the input.
func capEffort(kind string, v float64) float64 {
	if e, ok := effortScales[kind]; ok {
		return math.Min(e.max, v)
	}
	return v
}

// effortOf is hl-effort.ts effortOf: which scale a profile logs. `showRir` is
// the boolean this replaced and is only consulted when the profile has no
// answer of its own — an explicit 'none' has to win over it, or a backup or
// another device that still carries the old flag would switch the column
// back on.
func effortOf(S any) string {
	sm := objOf(S)
	if sm != nil && !moduleOn(sm, "effort") {
		return "none"
	}
	if sm != nil {
		if s, ok := sm["effort"].(string); ok {
			if s == "none" {
				return "none"
			}
			if _, known := effortScales[s]; known {
				return s
			}
		}
		if jsTruth(sm["showRir"]) {
			return "rir"
		}
	}
	return "none"
}

// warmupEffortOn is hl-effort.ts warmupEffortOn: Settings → Workout → "Rate
// warm-ups too" (#1374). On unless switched off: off leaves warm-up rows
// without an effort cell, so the column asks only about the sets that count.
func warmupEffortOn(S any) bool {
	sm := objOf(S)
	return sm == nil || sm["warmupEffort"] == nil || jsTruth(sm["warmupEffort"])
}

// effortTail is hl-effort.ts effortTail: the "(RIR 2)" / "(RPE 8)" tail on a
// set summary, empty when nothing was logged.
func effortTail(s any) string {
	sm := objOf(s)
	if sm == nil {
		return ""
	}
	kind := ""
	if v, ok := sm["rir"]; ok && v != nil {
		kind = "rir"
	} else if v, ok := sm["rpe"]; ok && v != nil {
		kind = "rpe"
	}
	if kind == "" {
		return ""
	}
	e := effortScales[kind]
	return " (" + e.hd + " " + fmtNum(num0(sm[kind])) + ")"
}
