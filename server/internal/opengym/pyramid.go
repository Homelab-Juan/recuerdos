// Pyramid sets (pyramid.js): one rep target per set, in order — a number, or
// "max" for as many reps as you can. A set may carry its own planned weight
// (pyramidWeight); the exercise is never progressed. Imports nothing from
// history, which imports this.
package opengym

import (
	"math"
	"strings"
)

// pyramidMax is the "as many reps as you can" target; maxPyramidSets is the
// most sets one pyramid can plan.
const (
	pyramidMax     = "max"
	maxPyramidSets = 10
)

// isPyramid is pyramid.js isPyramid.
func isPyramid(cfg any) bool {
	cm := objOf(cfg)
	if cm == nil {
		return false
	}
	if len(listOf(cm["pyramid"])) == 0 {
		return false
	}
	m := str(cm["mode"])
	if m == "" {
		m = modeReps
	}
	return m == modeReps
}

// normalizePyramid is pyramid.js normalizePyramid: what the editor and a
// hand-edited plan file can hold, kept to what the session can train — whole
// targets of at least one rep, "max", and no more than MAX_PYRAMID_SETS sets.
// `stride` 2 is a per-side exercise: each target is rounded up to even, so it
// splits evenly between L and R.
func normalizePyramid(list any, stride float64) []any {
	items := listOf(list)
	if items == nil {
		return nil
	}
	if stride <= 0 {
		stride = 1
	}
	out := []any{}
	for _, v := range items {
		if s, ok := v.(string); ok && s == pyramidMax {
			out = append(out, pyramidMax)
			continue
		}
		if v == nil || v == "" {
			continue
		}
		f, ok := num(v)
		if !ok || f != f || math.IsInf(f, 0) {
			continue
		}
		n := math.Max(1, jsRound(f))
		out = append(out, math.Ceil(n/stride)*stride)
	}
	if len(out) > maxPyramidSets {
		out = out[:maxPyramidSets]
	}
	return out
}

// pyramidFromFlat is pyramid.js pyramidFromFlat: turning the toggle on starts
// from the flat "sets × reps" already there.
func pyramidFromFlat(cfg any) []any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	n := num0(cm["sets"])
	if n == 0 {
		n = 1
	}
	n = math.Max(1, math.Min(maxPyramidSets, jsRound(n)))
	reps := num0(cm["reps"])
	if reps == 0 {
		reps = 10
	}
	out := make([]any, int(n))
	for i := range out {
		out[i] = reps
	}
	return out
}

// flatFromPyramid is pyramid.js flatFromPyramid: turning it off goes back to
// "sets × reps" — the set count and the first numeric target.
func flatFromPyramid(list any) (sets float64, reps float64) {
	items := listOf(list)
	sets = float64(len(items))
	for _, v := range items {
		if f, ok := num(v); ok {
			reps = f
			break
		}
	}
	if reps == 0 {
		reps = 10
	}
	return sets, reps
}

// pyramidLabel is pyramid.js pyramidLabel: "12 · 8 · 6 · Max · 12".
func pyramidLabel(list []any) string {
	parts := make([]string, 0, len(list))
	for _, v := range list {
		if s, ok := v.(string); ok && s == pyramidMax {
			parts = append(parts, t("Max"))
			continue
		}
		parts = append(parts, numString(num0(v)))
	}
	return strings.Join(parts, " · ")
}

// pyramidTargetAt is pyramid.js pyramidTargetAt: an extra set added
// mid-session copies the last target.
func pyramidTargetAt(list []any, i int) any {
	if len(list) == 0 {
		return nil
	}
	if i < len(list) {
		return list[i]
	}
	return list[len(list)-1]
}

// normalizePyramidRest is pyramid.js normalizePyramidRest: each set's own
// rest in seconds, beside the targets. 0 is "the exercise's rest". Sized to
// the list; all zeros is no field at all, so a pyramid that never set a rest
// stays the shape it was.
func normalizePyramidRest(rest any, length int) []float64 {
	src := listOf(rest)
	out := make([]float64, length)
	anyPos := false
	for i := 0; i < length; i++ {
		var v float64
		if i < len(src) {
			v = math.Max(0, jsRound(num0(src[i])))
		}
		out[i] = v
		if v > 0 {
			anyPos = true
		}
	}
	if !anyPos {
		return nil
	}
	return out
}

// normalizePyramidWeight is pyramid.js normalizePyramidWeight: each set's own
// planned weight, beside the targets, in the plan's unit. 0 is "no plan": the
// set starts from what that same set lifted last time. Sized to the list;
// all zeros is no field at all, like pyramidRest.
func normalizePyramidWeight(weights any, length int) []float64 {
	src := listOf(weights)
	out := make([]float64, length)
	anyPos := false
	for i := 0; i < length; i++ {
		var w float64
		if i < len(src) {
			if f, ok := num(src[i]); ok && f > 0 {
				w = tidyWeight(f)
			}
		}
		out[i] = w
		if w > 0 {
			anyPos = true
		}
	}
	if !anyPos {
		return nil
	}
	return out
}

// pyramidWeightAt is pyramid.js pyramidWeightAt: the weight planned for work
// set `i` of a pyramid, or 0 when that set has none. An extra set added
// mid-session copies the last one's, like its target.
func pyramidWeightAt(cfg any, i int) float64 {
	cm := objOf(cfg)
	if cm == nil || !isPyramid(cm) {
		return 0
	}
	pw := listOf(cm["pyramidWeight"])
	if len(pw) == 0 {
		return 0
	}
	return math.Max(0, num0(pyramidTargetAt(pw, i)))
}

// pyramidRestFor is pyramid.js pyramidRestFor: the rest a ticked work row of
// a pyramid earns, or 0 to fall back to the exercise's rest. `i` indexes
// `rows`, warm-ups included; the pyramid counts work sets only.
func pyramidRestFor(target any, rows []any, i int) float64 {
	tm := objOf(target)
	if tm == nil || !isPyramid(tm) {
		return 0
	}
	pr := listOf(tm["pyramidRest"])
	if len(pr) == 0 {
		return 0
	}
	if i >= len(rows) {
		return 0
	}
	row := objOf(rows[i])
	if row == nil || isWarmupRow(row) {
		return 0
	}
	k := 0
	for _, r := range rows[:i] {
		if rm := objOf(r); rm != nil && !isWarmupRow(rm) {
			k++
		}
	}
	return math.Max(0, num0(pyramidTargetAt(pr, k)))
}

/* ---- Max sets read back from history ---- */

// maxSetRow is one completed Max set of an exercise, oldest first.
type maxSetRow struct {
	w float64
	r float64
	d any
	t any
}

// maxSetsOf is pyramid.js maxSetsOf (private upstream).
func maxSetsOf(workouts []any, exId string) []maxSetRow {
	var out []maxSetRow
	for _, wItem := range workouts {
		w := objOf(wItem)
		if w == nil {
			continue
		}
		for _, enItem := range listOf(w["entries"]) {
			en := objOf(enItem)
			if en == nil || str(en["id"]) != exId {
				continue
			}
			for _, s := range listOf(en["sets"]) {
				sm := objOf(s)
				if sm == nil || !jsTruth(sm["max"]) || !jsTruth(sm["done"]) || !(num0(sm["r"]) > 0) || isWarmupRow(sm) {
					continue
				}
				out = append(out, maxSetRow{w: num0(sm["w"]), r: num0(sm["r"]), d: w["d"], t: w["start"]})
			}
		}
	}
	return out
}

// maxRecordAt is pyramid.js maxRecordAt: the record a Max set at weight `w`
// is up against — the most reps any Max set of this exercise did at `w` or
// heavier (more reps on less weight is not a record). Ties: heavier, then
// first.
func maxRecordAt(workouts []any, exId string, w float64) *maxSetRow {
	sets := maxSetsOf(workouts, exId)
	var best *maxSetRow
	for i := range sets {
		s := &sets[i]
		if s.w < w {
			continue
		}
		if best == nil || s.r > best.r || (s.r == best.r && s.w > best.w) {
			best = s
		}
	}
	return best
}

// maxRepsSeries is pyramid.js maxRepsSeries: most reps in a Max set, per
// workout, for the Stats chart.
func maxRepsSeries(workouts []any, exId string) []maxSetRow {
	type key struct {
		t string
		d string
	}
	var order []key
	byKey := map[key]*maxSetRow{}
	for _, s := range maxSetsOf(workouts, exId) {
		k := key{t: str(s.t), d: str(s.d)}
		cur, ok := byKey[k]
		if !ok {
			byKey[k] = &maxSetRow{t: s.t, d: s.d, r: s.r, w: s.w}
			order = append(order, k)
			continue
		}
		if s.r > cur.r {
			cur.r = s.r
			cur.w = s.w
		}
	}
	out := make([]maxSetRow, 0, len(order))
	for _, k := range order {
		out = append(out, *byKey[k])
	}
	return out
}
