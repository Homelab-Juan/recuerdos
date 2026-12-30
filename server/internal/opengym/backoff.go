// Back-off sets (backoff.js): every work set one weight step lighter than the
// one before it — with a 2 kg step, a plan of 3 × 6 @ 26 kg trains as
// 26 → 24 → 22. The step is the exercise's own progression step (cfg.inc,
// "Step" in its settings), so dumbbells drop by the 2 kg the rack goes up in
// and a lever machine by its 5 kg, without a second number to keep in line.
//
// Only the first set's weight is planned and progressed; the others are
// derived from it every time a session is built, so a raise of the top set
// carries the whole sequence with it (26/24/22 → 28/26/24). Whether it is
// raised is the ordinary policy's call, which already reads every planned
// set: one back-off set short of its reps holds the whole sequence.
package opengym

import "math"

// backoffPctMin/backoffPctMax are backoff.js BACKOFF_PCT_MIN/MAX.
const (
	backoffPctMin = 30
	backoffPctMax = 99
)

// defaultIncrementOf is exercises.ts defaultIncrement for its id form: the
// exercise's own step in the profile's unit.
func defaultIncrementOf(idOrEx any, unit string) float64 {
	ex, ok := exerciseOfID(idOrEx)
	if !ok {
		return 0
	}
	return defaultIncrement(ex, unit)
}

// isBackoff is backoff.js isBackoff: whether a plan asks for back-off sets.
// Off unless switched on, so every plan saved before this field existed builds
// exactly as it did. A pyramid owns each set already, and a rest-pause trains
// one work set, so neither has anything to step down.
func isBackoff(cfg any) bool {
	cm := objOf(cfg)
	if cm == nil {
		return false
	}
	if !jsStrictBool(cm["backoff"]) {
		return false
	}
	mode, _ := cm["mode"].(string)
	if mode == "" {
		mode = modeReps
	}
	if mode != modeReps {
		return false
	}
	if pyramid := listOf(cm["pyramid"]); len(pyramid) > 0 {
		return false
	}
	if it := objOf(cm["intensifier"]); it != nil && str(it["type"]) == "restpause" {
		return false
	}
	return true
}

// backoffAt is backoff.js backoffAt: the weight of work set `k` (0 = the top
// set) below a top set of `top`. The same grid rule a stepper tap uses: a top
// set on the step's grid lands every back-off set on it, one typed off the grid
// steps down from where it is. Never below one step — an empty bar is not a
// set — and never above the top set itself.
func backoffAt(top any, k int, step any) float64 {
	t := num0(top)
	s := num0(step)
	if !(t > 0) || !(s > 0) || !(k > 0) {
		return t
	}
	raw := t - float64(k)*s
	onGrid := math.Abs(t-math.Round(t/s)*s) <= 0.1
	v := raw
	if onGrid {
		v = round1(math.Round(raw/s) * s)
	} else {
		v = round1(raw)
	}
	return math.Max(math.Min(t, s), v)
}

// backoffStepOf is backoff.js backoffStepOf: the step back-off sets use: the
// exercise's own (cfg.inc), else its default — the same number progression's
// weightIncrement gives, and 0 where back-off sets do not apply. An assistance
// machine is left out: less load is harder there, so "lighter" is the wrong
// way.
func backoffStepOf(cfg any, unit string) float64 {
	if !isBackoff(cfg) || isAssistedOf(cfg) {
		return 0
	}
	if inc := num0(objOf(cfg)["inc"]); inc > 0 {
		return inc
	}
	return defaultIncrementOf(objOf(cfg)["id"], unit)
}

// backoffPctOf is backoff.js backoffPctOf: a plan's back-off share in percent,
// or 0 for none (then the sets step down by the step).
func backoffPctOf(cfg any) float64 {
	if !isBackoff(cfg) || isAssistedOf(cfg) {
		return 0
	}
	p := num0(objOf(cfg)["backoffPct"])
	if p != p || math.IsInf(p, 0) {
		return 0
	}
	if p >= backoffPctMin && p <= backoffPctMax {
		return p
	}
	return 0
}

// backoffRepsOf is backoff.js backoffRepsOf: a plan's back-off reps, or 0 when
// the back-off sets keep the top set's reps.
func backoffRepsOf(cfg any) float64 {
	if backoffPctOf(cfg) == 0 {
		return 0
	}
	r := num0(objOf(cfg)["backoffReps"])
	if r == math.Trunc(r) && r >= 1 && r <= 100 {
		return r
	}
	return 0
}

// backoffPctAt is backoff.js backoffPctAt: a back-off set's weight at `pct` %
// of a top set of `top`, on something you can load (QA 1.4.7: 90 % of 77.5
// opened at 69.8 kg, "1.15 kg short"). `grid` is what warm-ups and drop sets
// snap to (plates.js dropGrid): the gym's own plates or the dumbbells and
// stack it owns (a func or a list), the nearest load they make; without one,
// the step. On the step, the nearer of two loadable weights: a multiple of the
// step, or the top set less whole steps, which a top set typed off the grid (a
// sled with its own weight) can always be stripped to. Never below one step,
// never above the top set.
func backoffPctAt(top, pct, step any, grid ...any) float64 {
	var g any
	if len(grid) > 0 {
		g = grid[0]
	}
	t := num0(top)
	s := num0(step)
	p := num0(pct)
	if !(t > 0) || !(p > 0) {
		return t
	}
	raw := t * p / 100
	tidy := func(x float64) float64 { return jsRound(x*1000)/1000 + 0 }
	// The grid: the gym's plates (a func) or the dumbbells and stack it owns
	// (a list); anything else reads as no grid, and the step is in charge.
	gridList := []any(nil)
	_, isFn := g.(func(float64) float64)
	if gl, ok := g.([]any); ok {
		gridList = gl
	} else if gl, ok := g.([]float64); ok {
		gridList = make([]any, len(gl))
		for i, v := range gl {
			gridList[i] = v
		}
	}
	var v float64
	if isFn || len(gridList) > 0 {
		// The nearer of the load at or under the share and the next one up
		// (one step further on).
		down := snapDown(raw, g)
		up := down
		if s > 0 {
			up = snapDown(raw+s, g)
		}
		if up > raw && up-raw < raw-down {
			v = up
		} else {
			v = down
		}
	} else if s > 0 {
		onStep := tidy(math.Round(raw/s) * s)
		fromTop := tidy(t - math.Round((t-raw)/s)*s)
		if math.Abs(fromTop-raw) < math.Abs(onStep-raw)-1e-9 {
			v = fromTop
		} else {
			v = onStep
		}
	} else {
		v = round1(raw)
	}
	low := 0.0
	if s > 0 {
		low = math.Min(t, s)
	}
	return math.Min(t, math.Max(low, v))
}

// backoffWeights is backoff.js backoffWeights: the planned weights for `n`
// work sets: "26 → 24 → 22".
func backoffWeights(top any, n int, step any) []float64 {
	if n < 0 {
		n = 0
	}
	out := make([]float64, n)
	for k := 0; k < n; k++ {
		out[k] = backoffAt(top, k, step)
	}
	return out
}

// applyBackoff is backoff.js applyBackoff: step the open work rows of a
// freshly built entry down from its first work row. Warm-ups are left alone
// (they ramp toward the top set), a logged row is never rewritten, and a
// per-side row steps both limbs. `grid` is the loadable grid a % back-off
// lands on (backoffPctAt).
func applyBackoff(rows []any, step float64, pct float64, grid any) []any {
	if !(step > 0) {
		return rows
	}
	var first any
	for _, r := range rows {
		if !isWarmupRow(r) {
			first = r
			break
		}
	}
	top := num0(objOf(first)["w"])
	if !(top > 0) {
		return rows
	}
	k := -1
	out := make([]any, 0, len(rows))
	for _, row := range rows {
		if isWarmupRow(row) {
			out = append(out, row)
			continue
		}
		k++
		if k == 0 {
			out = append(out, row)
			continue
		}
		w := backoffAt(top, k, step)
		if pct > 0 {
			w = backoffPctAt(top, pct, step, grid)
		}
		rm := objOf(row)
		if rm == nil {
			out = append(out, row)
			continue
		}
		if isSideSet(rm) {
			sides := objOf(rm["sides"])
			newSides := map[string]any{}
			for key, v := range sides {
				newSides[key] = v
			}
			for _, side := range []string{"L", "R"} {
				if sm := objOf(newSides[side]); sm != nil && !jsTruth(sm["done"]) {
					nm := map[string]any{}
					for kk, vv := range sm {
						nm[kk] = vv
					}
					nm["w"] = w
					newSides[side] = nm
				}
			}
			nr := map[string]any{}
			for kk, vv := range rm {
				nr[kk] = vv
			}
			nr["sides"] = newSides
			out = append(out, syncSideAggregate(nr))
			continue
		}
		if jsTruth(rm["done"]) {
			out = append(out, row)
			continue
		}
		nr := map[string]any{}
		for kk, vv := range rm {
			nr[kk] = vv
		}
		nr["w"] = w
		out = append(out, nr)
	}
	return out
}

// applyBackoffReps is backoff.js applyBackoffReps: the open back-off rows
// (every work row after the first) at `reps`; a per-side row splits them.
func applyBackoffReps(rows []any, reps float64) []any {
	if !(reps > 0) {
		return rows
	}
	k := -1
	out := make([]any, 0, len(rows))
	for _, row := range rows {
		if isWarmupRow(row) {
			out = append(out, row)
			continue
		}
		k++
		if k == 0 {
			out = append(out, row)
			continue
		}
		rm := objOf(row)
		if rm == nil {
			out = append(out, row)
			continue
		}
		if isSideSet(rm) {
			sides := objOf(rm["sides"])
			newSides := map[string]any{}
			for key, v := range sides {
				newSides[key] = v
			}
			for _, side := range []string{"L", "R"} {
				if sm := objOf(newSides[side]); sm != nil && !jsTruth(sm["done"]) {
					nm := map[string]any{}
					for kk, vv := range sm {
						nm[kk] = vv
					}
					nm["r"] = reps / 2
					newSides[side] = nm
				}
			}
			nr := map[string]any{}
			for kk, vv := range rm {
				nr[kk] = vv
			}
			nr["sides"] = newSides
			out = append(out, syncSideAggregate(nr))
			continue
		}
		if jsTruth(rm["done"]) {
			out = append(out, row)
			continue
		}
		nr := map[string]any{}
		for kk, vv := range rm {
			nr[kk] = vv
		}
		nr["r"] = reps
		out = append(out, nr)
	}
	return out
}
