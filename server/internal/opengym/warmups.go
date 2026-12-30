// Warm-ups (warmups.ts): the ramp a warm-up block climbs toward the work
// weight (on the step, the dumbbells owned or the gym's plates, never under
// the bar), re-aiming it, adding a warm-up row, and turning a row into a
// warm-up and back.
package opengym

import "math"

// warmupStep is the WarmupStep type: the exercise's own loading step (a
// number), the dumbbells or stack owned (a list), or the gym's plates (a
// func). rungDown/rungWeight read it.

// rungDown is warmups.ts rungDown: a warm-up rung rounded down to something
// loadable: the step's grid, or — when `step` is the list of dumbbells the
// profile owns — the heaviest bell at or under it. A func is the gym's own
// plates (plates.js dropGrid), the heaviest load at or under `x`.
// 1e-9 and the rounding: with a 0.1 step, 52.3 / 0.1 is 522.999… and 3 × 0.1
// is 0.30000000000000004.
func rungDown(x float64, step any) float64 {
	if fn, ok := step.(func(float64) float64); ok {
		return fn(x)
	}
	if list, ok := step.([]any); ok {
		return ownedFloor(toFloats(list), x)
	}
	if list, ok := step.([]float64); ok {
		return ownedFloor(list, x)
	}
	s := num0(step)
	return jsRound(mathFloor(x/s+1e-9)*s*1000) / 1000
}

func mathFloor(v float64) float64 {
	f := float64(int64(v))
	if v < 0 && float64(int64(v)) != v {
		f -= 1
	}
	return f
}

// assistedRung is warmups.ts assistedRung: an assistance machine ramps from
// the other side: the stack carries part of your body weight, so less load is
// harder, and halving it made the warm-up harder than the work sets. Its
// warm-ups give MORE help instead: the first at 1.5× the work weight, each
// next one halving what is left down to it, rounded UP to the step (a notch
// more help is still a warm-up). `from` is the warm-up before it, 0 for the
// first. The step is never a dumbbell list here, but should one arrive the
// rung is kept as is rather than snapped down.
func assistedRung(from, to float64, step any) float64 {
	top := from
	if from <= 0 {
		top = 2 * to
	}
	if !(top > to) {
		return to
	}
	x := to + (top-to)/2
	switch step.(type) {
	case []any, []float64, func(float64) float64:
		return x
	}
	s := num0(step)
	return math.Max(to, jsRound(mathCeil(x/s-1e-9)*s*1000)/1000) // 1e-9: 37.5 / 2.5 must stay 15, not 16
}

func mathCeil(v float64) float64 {
	f := float64(int64(v))
	if v > 0 && f < v {
		f += 1
	}
	return f
}

// keepDone is rerampWarmups' default keep rule: a logged one always
// (rewriting performed work is data loss).
func keepDone(row any) bool { return jsTruth(objOf(row)["done"]) }

// rerampWarmups is warmups.ts rerampWarmups: recompute the warm-up block so
// it ramps toward the weight the work rows ACTUALLY carry. buildSets prepends
// the warm-ups before a prescription is applied, and applyPrescription
// deliberately rewrites work rows only — so without this the ramp still aims
// at last session's weight. On a deload that put the last warm-up above every
// work set, which is the exact opposite of what a warm-up is for.
//
// `keep` says which rows stay as they are: a logged one always, and during a
// workout a rung you typed yourself too (liveReramp).
func rerampWarmups(rows []any, step any, floor float64, assisted bool, keep func(any) bool) []any {
	if keep == nil {
		keep = keepDone
	}
	firstWork := -1
	for i, r := range rows {
		if !isWarmupRow(r) {
			firstWork = i
			break
		}
	}
	if firstWork <= 0 {
		return rows
	}
	target := num0(objOf(rows[firstWork])["w"])
	if !(target > 0) {
		return rows
	}
	out := make([]any, len(rows))
	copy(out, rows)
	from := 0.0
	for i := 0; i < firstWork; i++ {
		if keep(out[i]) {
			from = num0(objOf(out[i])["w"])
			continue
		}
		rm := objOf(out[i])
		var w float64
		// A rung of a generated or saved block keeps its own share of the
		// work weight instead of halving the gap: 60% stays 60% of whatever
		// the work set now weighs.
		if isRungRow(out[i]) && !assisted {
			w = rungWeight(out[i], target, step, floor)
		} else if assisted {
			w = assistedRung(from, target, step)
		} else if target > from {
			w = math.Min(target, math.Max(0, math.Max(floor, rungDown(from+(target-from)/2, step))))
		} else {
			w = target
		}
		// A per-side warm-up ramps the same bar for both limbs: set each
		// side's weight and resync the aggregate, so the L/R rows and the
		// row's own `w` agree. A straight row sets `w` alone.
		if isSideSet(rm) {
			sides := objOf(rm["sides"])
			newSides := map[string]any{}
			for key, v := range sides {
				newSides[key] = v
			}
			for _, side := range []string{"L", "R"} {
				if sm := objOf(newSides[side]); sm != nil {
					nm := map[string]any{}
					for k, v := range sm {
						nm[k] = v
					}
					nm["w"] = w
					newSides[side] = nm
				}
			}
			nr := map[string]any{}
			for k, v := range rm {
				nr[k] = v
			}
			nr["sides"] = newSides
			out[i] = syncSideAggregate(nr)
		} else {
			nr := map[string]any{}
			for k, v := range rm {
				nr[k] = v
			}
			nr["w"] = w
			out[i] = nr
		}
		from = w
	}
	return out
}

// liveReramp is warmups.ts liveReramp: the open warm-ups re-aimed at the work
// weight after it changed mid-workout (#156): bump the first work set from
// 100 to 110 and the rungs you have not done yet follow it. A warm-up already
// logged, or one you set yourself, stays exactly as it is.
func liveReramp(rows []any, step any, floor float64, assisted bool) []any {
	return rerampWarmups(rows, step, floor, assisted, func(row any) bool {
		rm := objOf(row)
		return jsTruth(rm["done"]) || hasCompletedWork(row) || jsStrictBool(rm["edited"])
	})
}

// insertWarmupRow is warmups.ts insertWarmupRow: insert a warm-up row at the
// end of the warm-up block, ramping toward the working weight. Each added row
// halves what is left between the last warm-up and the first work set, so the
// first one lands at half the working weight, a second at three quarters, and
// so on — and a row you edited by hand is what the next one ramps from.
// `step` is the exercise's own loading step, passed in by the caller: a
// warm-up you cannot actually load onto the bar is noise.
//
// The reference is the first WORK row, never `rows[at - 1]` alone: for the
// first warm-up `at` is 0, and reading `rows[-1]` used to fall through to the
// *last* row — the heaviest work set — so "add warm-up set" handed you a
// full-weight set to correct by hand.
func insertWarmupRow(rows []any, mode string, target any, step any, floor float64) []any {
	firstWork := -1
	for i, r := range rows {
		if !isWarmupRow(r) {
			firstWork = i
			break
		}
	}
	at := len(rows)
	if firstWork != -1 {
		at = firstWork
	}
	var prev, work any
	if at > 0 {
		prev = rows[at-1] // the warm-up this one ramps from
	}
	if firstWork != -1 {
		work = rows[firstWork]
	}
	tm := objOf(target)
	if tm == nil {
		tm = map[string]any{}
	}
	rampTo := func(to float64) float64 {
		from := 0.0
		if prev != nil {
			from = num0(objOf(prev)["w"])
		}
		// Nothing to ramp toward: bodyweight, cardio, a timed hold with no
		// load.
		if !(to > 0) {
			return 0
		}
		if isAssistedOf(target) {
			return assistedRung(from, to, step)
		}
		// Already at or past the work weight — which happens when a warm-up
		// was edited by hand above it. Returning `from` here handed the next
		// warm-up that same too-heavy number and let it propagate down the
		// block. A warm-up is never heavier than the set it warms up for.
		if to <= from {
			return to
		}
		// Rounded DOWN to the step: a warm-up that lands a notch light costs
		// nothing, one that lands a notch heavy is a set you have to strip
		// plates off before you can use it. Never under `floor` (barFloor),
		// and never over the work weight even when the bar is heavier.
		return math.Min(to, math.Max(0, math.Max(floor, rungDown(from+(to-from)/2, step))))
	}
	pv, wk := objOf(prev), objOf(work)
	var warm map[string]any
	switch mode {
	case modeCardio:
		warm = map[string]any{
			"min":   pickNum(pv, wk, tm, "min", 20),
			"speed": pickNum(pv, wk, tm, "speed", 8),
			"done":  false, "phase": phaseWarmup, "warmup": true,
		}
		for k, v := range inclineFrom(pickAny(pv, wk)) {
			warm[k] = v
		}
		for k, v := range levelFrom(pickAny(pv, wk)) {
			warm[k] = v
		}
	case modeDistance:
		warm = map[string]any{
			"m":    pickNum(pv, wk, tm, "m", 20),
			"w":    rampTo(pickW(wk, tm)),
			"done": false, "phase": phaseWarmup, "warmup": true,
		}
	case modeTime:
		warm = map[string]any{
			"sec":  pickNum(pv, wk, tm, "sec", 45),
			"w":    rampTo(pickW(wk, tm)),
			"done": false, "phase": phaseWarmup, "warmup": true,
		}
	default:
		warm = map[string]any{
			"w":    rampTo(pickW(wk, tm)),
			"r":    pickReps(wk, pv, tm),
			"done": false, "phase": phaseWarmup, "warmup": true,
		}
	}
	// A unilateral exercise warms up per side too (issue #60): the warm-up
	// row splits into L/R like the work sets it ramps toward. Only reps-mode
	// warm-ups split — a timed hold or a cardio warm-up is not per side.
	warmRow := any(warm)
	if mode == modeReps && isPerSide(target) {
		warmRow = makeSideSet(warm)
	}
	next := make([]any, 0, len(rows)+1)
	next = append(next, rows[:at]...)
	next = append(next, warmRow)
	next = append(next, rows[at:]...)
	return next
}

// pickNum is the app's `prev ? prev.X : (work ? work.X : (target.X || dflt))`.
func pickNum(pv, wk, tm map[string]any, key string, dflt float64) float64 {
	if pv != nil {
		if v, ok := num(pv[key]); ok {
			return v
		}
	}
	if wk != nil {
		if v, ok := num(wk[key]); ok {
			return v
		}
	}
	return num0(tm[key]) + orDefault(num0(tm[key]), dflt)
}

func orDefault(v, dflt float64) float64 {
	if v == 0 {
		return dflt
	}
	return 0
}

func pickAny(pv, wk map[string]any) any {
	if pv != nil {
		return pv
	}
	return wk
}

func pickW(wk, tm map[string]any) float64 {
	if wk != nil {
		return num0(wk["w"])
	}
	return num0(tm["weight"])
}

// pickReps is `work ? work.r : (prev ? prev.r : target.reps)` — the first
// defined value wins, 0 included (a logged zero reps is a zero).
func pickReps(wk, pv, tm map[string]any) float64 {
	if wk != nil {
		return num0(wk["r"])
	}
	if pv != nil {
		return num0(pv["r"])
	}
	return num0(tm["reps"])
}

// canBeWarmup is warmups.ts canBeWarmup: only a straight set: a warm-up is one
// weight times one rep count, so a drop set would lose its drops and a
// rest-pause row would add its bursts into one inflated rep count.
func canBeWarmup(row any) bool {
	return row != nil && !isWarmupRow(row) && !isDropSet(row) && !isRestPauseSet(row)
}

// keepIdentity is warmups.ts keepIdentity: it is still the same set: its id
// (what the watches name it by, #1162), when it was ticked and edited, and the
// heart rate measured on it stay.
func keepIdentity(warm, src map[string]any) {
	for _, k := range []string{"sid", "at", "eat", "hr", "restHr"} {
		if src[k] != nil {
			warm[k] = src[k]
		}
	}
}

// placeRow is warmups.ts placeRow: takes row i out and puts `row` where the
// work sets begin.
func placeRow(rows []any, i int, row any) []any {
	next := make([]any, 0, len(rows))
	for j, r := range rows {
		if j != i {
			next = append(next, r)
		}
	}
	at := len(next)
	for k, r := range next {
		if !isWarmupRow(r) {
			at = k
			break
		}
	}
	out := make([]any, 0, len(next)+1)
	out = append(out, next[:at]...)
	out = append(out, row)
	out = append(out, next[at:]...)
	return out
}

// makeWarmupAt is warmups.ts makeWarmupAt: the set-number menu's "Make it a
// warm-up set": the row takes the shape insertWarmupRow gives a warm-up (its
// weight, reps and tick kept; drops, bursts, sides and effort dropped, since a
// warm-up has none) and moves to the end of the warm-ups. A row that is one
// already is left alone. It is a warm-up you chose, so it is marked `edited`.
// A per-side row (#575) stays per side: each side keeps its own weight, reps
// and tick, so it can be made a work set again with nothing lost.
func makeWarmupAt(rows []any, i int) []any {
	if i < 0 || i >= len(rows) {
		return rows
	}
	src := objOf(rows[i])
	if !canBeWarmup(src) {
		return rows
	}
	if isSideSet(src) {
		var warm map[string]any
		sides := objOf(src["sides"])
		newSides := map[string]any{}
		for _, side := range []string{"L", "R"} {
			if sm := objOf(sides[side]); sm != nil {
				newSides[side] = map[string]any{"w": num0(sm["w"]), "r": num0(sm["r"]), "done": jsTruth(sm["done"])}
			}
		}
		warm = map[string]any{"phase": phaseWarmup, "warmup": true, "edited": true, "sides": newSides}
		warm = syncSideAggregate(warm)
		keepIdentity(warm, src)
		return placeRow(rows, i, warm)
	}
	warm := map[string]any{"w": num0(src["w"]), "r": src["r"], "done": jsTruth(src["done"]), "phase": phaseWarmup, "warmup": true, "edited": true}
	keepIdentity(warm, src)
	return placeRow(rows, i, warm)
}

// makeWorkAt is warmups.ts makeWorkAt: "Count it as a working set" makes it
// the first work set.
func makeWorkAt(rows []any, i int) []any {
	if i < 0 || i >= len(rows) {
		return rows
	}
	src := objOf(rows[i])
	if src == nil || !isWarmupRow(src) {
		return rows
	}
	work := map[string]any{}
	for k, v := range src {
		if k == "phase" || k == "warmup" || k == "edited" {
			continue
		}
		work[k] = v
	}
	return placeRow(rows, i, work)
}
