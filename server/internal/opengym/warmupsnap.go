// Where one warm-up rung lands on the bar (warmup-snap.js). Kept apart from
// warmup-ramp.go because history needs it too (rerampWarmups re-aims a
// generated block when the work weight moves) and warmup-ramp imports history.
package opengym

import "math"

const snapEPS = 1e-9

// snapDown is warmup-snap.js snapDown: `x` rounded DOWN to something loadable.
// `grid` is what the rest of the app snaps to (plates.js dropGrid): a number
// is the exercise's step, a list is the dumbbells or the machine stack you
// own, and a func is the gym's own plates (the heaviest load at or under x).
// Down, never up: a rung a notch light costs nothing, a notch heavy is a plate
// to strip.
func snapDown(x float64, grid any) float64 {
	tidy := func(v float64) float64 { return jsRound(v*1000) / 1000 }
	if !(x > 0) {
		return 0
	}
	if fn, ok := grid.(func(float64) float64); ok {
		return tidy(fn(x))
	}
	if list, ok := grid.([]any); ok {
		return tidy(ownedFloor(toFloats(list), x))
	}
	if list, ok := grid.([]float64); ok {
		return tidy(ownedFloor(list, x))
	}
	step := num0(grid)
	if step <= 0 {
		step = 2.5
	}
	return tidy(math.Floor(x/step+snapEPS) * step)
}

// rungWeight is warmup-snap.js rungWeight: the weight of a generated rung:
// `pct` percent of the work weight (`wb` the bare bar, `pct` 0 the body alone
// on a weighted bodyweight lift), never under the bar (`floor`) and never
// above the set it warms you up for.
func rungWeight(rung any, work float64, grid any, floor float64) float64 {
	if !(work > 0) {
		return 0
	}
	rm := objOf(rung)
	if rm == nil {
		rm = map[string]any{}
	}
	if jsTruth(rm["wb"]) {
		return math.Min(work, math.Max(0, floor))
	}
	pct := num0(rm["wp"])
	if !(pct > 0) {
		return 0
	}
	return math.Min(work, math.Max(0, math.Max(floor, snapDown(work*pct/100, grid))))
}

// isRungRow is warmup-snap.js isRungRow: whether a set row was made from a
// rung (a generated or a saved warm-up), not by halving.
func isRungRow(row any) bool {
	rm := objOf(row)
	if rm == nil {
		return false
	}
	if jsStrictBool(rm["wb"]) {
		return true
	}
	if f, ok := num(rm["wp"]); ok && f == f && !math.IsInf(f, 0) {
		return true
	}
	return false
}
