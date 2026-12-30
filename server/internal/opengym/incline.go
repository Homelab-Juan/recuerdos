// Treadmill incline and resistance level per cardio set (incline.js): a
// cardio set is minutes at a speed; `incline` is the grade on top of it, in
// percent, on the set itself, and `level` is the resistance knob of the
// machines that have one instead of a grade. Both are optional everywhere —
// a set without them is what it always was, and an older app that does not
// know the key leaves it alone.
package opengym

import (
	"math"
	"regexp"
	"strings"
)

// Treadmills top out around 15 %, incline trainers at 40 %. Half a percent is
// the finest step any of them shows.
const (
	inclineMax  = 40
	inclineStep = 0.5
	levelMax    = 30
)

// clampIncline is incline.js clampIncline: a typed or stepped incline as it is
// stored — on the half percent, between 0 and 40. Nothing (a cleared field)
// stays nothing, so the key goes rather than holding a 0 nobody typed.
func clampIncline(v any) (float64, bool) {
	if v == nil {
		return 0, false
	}
	if s, ok := v.(string); ok && s == "" {
		return 0, false
	}
	n, ok := num(v)
	if !ok || n != n || math.IsInf(n, 0) {
		return 0, false
	}
	r := jsRound(n/inclineStep) * inclineStep
	return math.Min(inclineMax, math.Max(0, r)), true
}

// Where a grade means something: on the machines that have one, and on foot,
// where a hill is the same thing outdoors. Read off the catalogue's English
// name and equipment. A bike, a rower, a rope or a jumping jack has no
// incline to set, whatever else its name says.
var (
	hillyNameRE = regexp.MustCompile(`treadmill|\bwalk|\brun\b|running|\bjog|sprint|stepmill|stair|stepper|elliptical|cross ?trainer|\bhik(e|ing)|incline|trot|march`)
	flatNameRE  = regexp.MustCompile(`bike|bicycl|cycl|row(ing|er)?\b|rope|skat|swim|\bski\b|erg\b|jack|burpee|punch|shuffle|hop|jump|climber|crawl`)
	hillyEquip  = map[string]bool{"elliptical machine": true, "stepmill machine": true}
)

// inclineFits is incline.js inclineFits: whether a cardio exercise offers the
// incline column. A catalogue exercise does when its name or equipment says
// treadmill, walking, running, stairs or elliptical. Your own exercise does
// unless its name says it is a bike, a rower and the like: its name can be in
// any language, and an optional field you never fill costs nothing.
func inclineFits(ex Exercise) bool {
	name := ex.Name
	if flatNameRE.MatchString(name) {
		return false
	}
	if hillyNameRE.MatchString(name) || hillyEquip[lowerStr(ex.Equipment)] {
		return true
	}
	return bool(ex.Custom)
}

// hasIncline is incline.js hasIncline: whether a set carries a grade worth
// showing — anything above flat.
func hasIncline(s any) bool { return num0(objOf(s)["incline"]) > 0 }

// inclineFrom is incline.js inclineFrom: what a new row takes over from the
// set it follows — its incline, when it had one.
func inclineFrom(s any) map[string]any {
	if hasIncline(s) {
		return map[string]any{"incline": num0(objOf(s)["incline"])}
	}
	return map[string]any{}
}

/* ---------------------------------------------------------------- resistance level -- */

var (
	leveledNameRE = regexp.MustCompile(`bike|bicycl|cycl|spin|row(ing|er)?\b|\berg\b|elliptical|cross ?trainer|stepper|stepmill|stair ?master|stair climber machine|arc trainer|ski ?erg`)
	leveledEquip  = map[string]bool{
		"stationary bike": true, "elliptical machine": true, "stepmill machine": true,
		"skierg machine": true, "upper body ergometer": true,
	}
	noKnobRE = regexp.MustCompile(`\brope\b|jump|jack|burpee|run|walk|swim|skat`)
	// A treadmill has a grade, not a knob, and a bike outdoors has gears
	// (whatever the catalogue files "run on treadmill" under).
	notKnobNameRE = regexp.MustCompile(`treadmill|outdoor|aqua`)
)

// clampLevel is incline.js clampLevel: a typed or stepped level as it is
// stored — a whole number from 1 to 30; nothing (or 0) is no level.
func clampLevel(v any) (float64, bool) {
	if v == nil {
		return 0, false
	}
	if s, ok := v.(string); ok && s == "" {
		return 0, false
	}
	n := jsRound(num0(v))
	if !(n > 0) {
		return 0, false
	}
	return math.Min(levelMax, n), true
}

// levelFits is incline.js levelFits: whether a cardio exercise offers the
// resistance level — a catalogue or own exercise whose name or equipment says
// bike, rower, elliptical, cross trainer or stepper. A run, a walk or a rope
// has no knob to turn.
func levelFits(ex Exercise) bool {
	name := ex.Name
	if notKnobNameRE.MatchString(name) {
		return false
	}
	eq := lowerStr(ex.Equipment)
	if noKnobRE.MatchString(name) && !leveledEquip[eq] {
		return false
	}
	return leveledNameRE.MatchString(name) || leveledEquip[eq]
}

// hasLevel is incline.js hasLevel: whether a set (or a routine slot) carries
// a level.
func hasLevel(s any) bool { return num0(objOf(s)["level"]) > 0 }

// levelFrom is incline.js levelFrom: what a new row takes over from the set
// it follows — its level, when it had one.
func levelFrom(s any) map[string]any {
	if hasLevel(s) {
		return map[string]any{"level": num0(objOf(s)["level"])}
	}
	return map[string]any{}
}

// cardioCol is incline.js cardioCol: the cardio row's third column — "level"
// or "incline" or "" . What the rows already carry wins, so a log never
// changes column under you; a machine with both (an elliptical) opens on its
// level, the one most people turn.
func cardioCol(ex Exercise, sets []any) string {
	for _, s := range sets {
		if hasLevel(s) {
			return "level"
		}
	}
	for _, s := range sets {
		if hasIncline(s) {
			return "incline"
		}
	}
	if levelFits(ex) {
		return "level"
	}
	if inclineFits(ex) {
		return "incline"
	}
	return ""
}

// lowerStr is the app's String(x).toLowerCase() over an equipment/name field.
func lowerStr(s string) string { return strings.ToLower(s) }
