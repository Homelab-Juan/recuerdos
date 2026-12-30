// Rules that run on a training max (TM): 5/3/1 and accumulation /
// intensification (training-max.ts).
//
// Like every rule in progression nothing here is stored as a counter. Each
// session these rules build stamps what it was on its own target (`tm`, `tmU`,
// and `wk` for the 5/3/1 week or `ph` for the phase, see session-start), and
// the next session is read off the last stamped one. An older app does not
// know these rules: it runs the exercise at its plan numbers (policyFor gives
// 'off') and stamps nothing, so its sessions are simply skipped when the next
// stamp is looked for.
//
// Pure functions of the sessions handed in. The numbers come from
// giulioleuci's engine v2 (#823 to #825): the 5/3/1 cycle, a TM of 90 % of the
// best estimated 1RM, accumulation at 65 %, intensification 3 × 4 at 80 % for
// 4 good sessions.
package opengym

import "math"

// tmPolicies is training-max.ts TM_POLICIES.
var tmPolicies = []string{"wendler", "accumulation"}

// isTmPolicy is training-max.ts isTmPolicy.
func isTmPolicy(p any) bool {
	s, _ := p.(string)
	for _, x := range tmPolicies {
		if x == s {
			return true
		}
	}
	return false
}

// cycleSet is training-max.ts CycleSet.
type cycleSet struct {
	Pct   float64
	Reps  float64
	Amrap bool
}

// wendlerCycle is training-max.ts WENDLER_CYCLE: standard 5/3/1 — one list
// per week of the cycle; the last set of weeks 1 to 3 is as many reps as you
// can (AMRAP), the fourth week is the deload.
var wendlerCycle = [][]cycleSet{
	{{Pct: 65, Reps: 5}, {Pct: 75, Reps: 5}, {Pct: 85, Reps: 5, Amrap: true}},
	{{Pct: 70, Reps: 3}, {Pct: 80, Reps: 3}, {Pct: 90, Reps: 3, Amrap: true}},
	{{Pct: 75, Reps: 5}, {Pct: 85, Reps: 3}, {Pct: 95, Reps: 1, Amrap: true}},
	{{Pct: 40, Reps: 5}, {Pct: 50, Reps: 5}, {Pct: 60, Reps: 5}},
}

// tmFactor is training-max.ts TM_FACTOR: a training max from the best
// estimated 1RM, when the plan names none.
const tmFactor = 0.9

// tmDefaults is training-max.ts TM_DEFAULTS.
type tmDefaults struct {
	AccPct  float64
	IntSets float64
	IntReps float64
	IntPct  float64
	IntWins float64
}

var tmDefaultValues = tmDefaults{AccPct: 65, IntSets: 3, IntReps: 4, IntPct: 80, IntWins: 4}

// tmParams is training-max.ts tmParams: the accumulation / intensification
// numbers of a slot, each one its default when missing or out of range.
func tmParams(cfg any) tmDefaults {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	inRange := func(v any, lo, hi, fallback float64) float64 {
		n := num0(v)
		if n == n && !math.IsInf(n, 0) && n >= lo && n <= hi {
			return n
		}
		return fallback
	}
	whole := func(v any, lo, hi, fallback float64) float64 {
		n := num0(v)
		if n == math.Trunc(n) && n >= lo && n <= hi {
			return n
		}
		return fallback
	}
	return tmDefaults{
		AccPct:  inRange(cm["accPct"], 30, 100, tmDefaultValues.AccPct),
		IntSets: whole(cm["intSets"], 1, 10, tmDefaultValues.IntSets),
		IntReps: whole(cm["intReps"], 1, 30, tmDefaultValues.IntReps),
		IntPct:  inRange(cm["intPct"], 30, 100, tmDefaultValues.IntPct),
		IntWins: whole(cm["intWins"], 1, 20, tmDefaultValues.IntWins),
	}
}

// tmIn is training-max.ts tmIn: a stored training max in `unit`. `tmU` is the
// unit it was stored in: an older app's kg/lb switch converts every weight it
// knows and leaves the TM as it was, and this puts it right. false for no TM.
func tmIn(tm, tmU any, unit string) (float64, bool) {
	v := num0(tm)
	if !(v > 0) || v != v || math.IsInf(v, 0) {
		return 0, false
	}
	if u, _ := tmU.(string); (u == "kg" || u == "lb") && u != unit {
		return num0(convertWeight(v, u, unit)), true
	}
	return v, true
}

// tmIncOf is training-max.ts tmIncOf: the step a TM grows by each cycle: the
// slot's own, else the exercise's weight step.
func tmIncOf(cfg any, step float64, unit string) float64 {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	own := num0(cm["tmInc"])
	if !(own > 0) || own != own || math.IsInf(own, 0) {
		return step
	}
	if u, _ := cm["tmU"].(string); (u == "kg" || u == "lb") && u != unit {
		if c := num0(convertStep(own, u, unit)); c != 0 {
			return c
		}
		return step
	}
	return own
}

// round3 is training-max.ts round3.
func round3(v float64) float64 { return jsRound(v*1000) / 1000 }

// snap is training-max.ts snap: a load onto the step's grid, or to the tenth
// without one.
func snap(v, step float64) float64 {
	if step > 0 {
		return round3(math.Round(v/step) * step)
	}
	return jsRound(v*10) / 10
}

// loadAt is training-max.ts loadAt: `pct` % of a TM on what can be loaded: the
// step's grid, or the owned bell or stack plate nearest it.
func loadAt(tm, pct, step float64, owned []float64) float64 {
	ideal := (tm * pct) / 100
	if len(owned) > 0 {
		maxOwned := owned[0]
		for _, x := range owned {
			if x > maxOwned {
				maxOwned = x
			}
		}
		near := ownedAround(ideal, owned, maxOwned, false)
		if len(near) > 0 {
			best := near[0]
			for _, x := range near[1:] {
				if math.Abs(x-ideal) < math.Abs(best-ideal) {
					best = x
				}
			}
			return best
		}
		return owned[0]
	}
	low := step
	if low <= 0 {
		low = 0
	}
	return math.Max(low, snap(ideal, step))
}

// tmSessionRead is training-max.ts SessionRead as its rules read it: a built
// session's stamped target, whether it was clean, how low it went and the plan
// it was built from.
type tmSessionRead struct {
	Target  map[string]any
	Ok      bool
	Low     *float64
	Planned map[string]any
}

// why is training-max.ts Why: a template string with its {0},{1},… arguments.
type why struct {
	Tpl  string
	Args []any
}

// text is the Why rendered through the label templates.
func (w why) text() string { return tmpl(w.Tpl, w.Args...) }

// tmPhases is training-max.ts PHASES.
var tmPhases = map[string]bool{"acc": true, "int": true}

// isStamped is training-max.ts isStamped: whether a session was built and
// stamped under `prog`. A session an older app built carries no week or phase.
func isStamped(s *tmSessionRead, prog string) bool {
	if s == nil || s.Target == nil {
		return false
	}
	if str(s.Target["prog"]) != prog || !(num0(s.Target["tm"]) > 0) {
		return false
	}
	if prog == "wendler" {
		wk := num0(s.Target["wk"])
		return wk == math.Trunc(wk) && wk >= 0 && wk < float64(len(wendlerCycle))
	}
	return tmPhases[str(s.Target["ph"])]
}

// lastStamped is training-max.ts lastStamped: the index of the last session
// stamped under `prog`, or -1: across the exercise's whole history, the way
// the undulating day is found.
func lastStamped(sessions []tmSessionRead, prog string) int {
	for i := len(sessions) - 1; i >= 0; i-- {
		if isStamped(&sessions[i], prog) {
			return i
		}
	}
	return -1
}

// tmStart is training-max.ts TmStart.
type tmStart struct {
	TM   float64
	From string // "plan" | "last" | "1rm"
}

// jsNe is the app's `!==` over stored numbers or null: two nulls equal, a
// number against null never equal, numbers by value.
func jsNe(a, b any) bool {
	an, aok := num(a)
	bn, bok := num(b)
	if aok && bok {
		return an != bn
	}
	if aok != bok {
		return true
	}
	return a != b
}

// plannedTM is `last.planned?.tm ?? null`.
func plannedTM(s *tmSessionRead) any {
	if s == nil || s.Planned == nil {
		return nil
	}
	if v, ok := s.Planned["tm"]; ok && v != nil {
		return v
	}
	return nil
}

// startTm is training-max.ts startTm: where the TM stands: the plan's own when
// it was edited since the last stamped session (or there is none), else the
// last stamped TM (a slot an older app saved without its `tm` falls back
// here), else 90 % of the best estimated 1RM on the step. false when there is
// nothing to start from.
func startTm(cfg any, last *tmSessionRead, best1RM any, step float64, unit string) (tmStart, bool) {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	own, hasOwn := tmIn(cm["tm"], cm["tmU"], unit)
	edited := hasOwn && (last == nil || jsNe(plannedTM(last), cm["tm"]))
	if edited {
		return tmStart{TM: own, From: "plan"}, true
	}
	var was *tmSessionRead
	if last != nil {
		was = last
	}
	if was != nil {
		if v, ok := tmIn(was.Target["tm"], was.Target["tmU"], unit); ok {
			return tmStart{TM: v, From: "last"}, true
		}
	}
	if hasOwn {
		return tmStart{TM: own, From: "plan"}, true
	}
	if num0(best1RM) > 0 {
		return tmStart{TM: math.Max(step, snap(num0(best1RM)*tmFactor, step)), From: "1rm"}, true
	}
	return tmStart{}, false
}

// tmPlan is training-max.ts TmPlan: what a TM rule prescribes for the next
// session.
type tmPlan struct {
	Kind       string // "up" | "hold"
	TM         float64
	WK         *int
	Ph         string // "acc" | "int"
	Sets       float64
	Reps       float64
	Weight     float64
	RowReps    []float64
	RowWeights []float64
	RowAmrap   []bool
	Why        why
}

// wendlerWeekNext is training-max.ts wendlerWeekNext: the 5/3/1 week (0 to 3)
// the next session opens at, the way wendlerPrescription picks it: the first
// week with no stamped session or a TM edited since, else the week after the
// last one. Needs no TM or step, so a routine row can say "3 × 3+" in week 2
// without building a session.
func wendlerWeekNext(cfg any, sessions []tmSessionRead) int {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	i := lastStamped(sessions, "wendler")
	if i < 0 {
		return 0
	}
	last := &sessions[i]
	if num0(cm["tm"]) > 0 && jsNe(plannedTM(last), cm["tm"]) {
		return 0
	}
	wk := int(num0(last.Target["wk"]))
	return (wk + 1) % len(wendlerCycle)
}

// wendlerPrescription is training-max.ts wendlerPrescription: the next 5/3/1
// session: the week after the last stamped one, the TM up a step when the
// cycle starts again.
func wendlerPrescription(cfg any, sessions []tmSessionRead, best1RM any, step float64, unit string, owned []float64, stride float64) (tmPlan, bool) {
	if stride <= 0 {
		stride = 1
	}
	i := lastStamped(sessions, "wendler")
	var last *tmSessionRead
	if i >= 0 {
		last = &sessions[i]
	}
	start, ok := startTm(cfg, last, best1RM, step, unit)
	if !ok {
		return tmPlan{}, false
	}
	tm := start.TM
	wk := 0
	kind := "hold"
	var w why
	if start.From == "last" {
		wk = (int(num0(last.Target["wk"])) + 1) % len(wendlerCycle)
		if wk == 0 {
			by := tmIncOf(cfg, step, unit)
			tm = round3(tm + by)
			kind = "up"
			w = why{Tpl: "New 5/3/1 cycle: training max up {0} {1} to {2} {1}.", Args: []any{by, unit, tm}}
		} else if wk == 3 {
			w = why{Tpl: "5/3/1 deload week. Training max {0} {1}.", Args: []any{tm, unit}}
		} else {
			w = why{Tpl: "5/3/1 week {0}: the last set is as many reps as you can. Training max {1} {2}.", Args: []any{wk + 1, tm, unit}}
		}
	} else if start.From == "1rm" {
		w = why{Tpl: "5/3/1 starts at week 1 on a training max of {0} {1}, 90 % of your best estimated 1RM.", Args: []any{tm, unit}}
	} else {
		w = why{Tpl: "5/3/1 starts at week 1 on a training max of {0} {1}, from your plan.", Args: []any{tm, unit}}
	}
	week := wendlerCycle[wk]
	rowWeights := make([]float64, len(week))
	rowReps := make([]float64, len(week))
	rowAmrap := make([]bool, len(week))
	for i, s := range week {
		rowWeights[i] = loadAt(tm, s.Pct, step, owned)
		rowReps[i] = s.Reps * stride
		rowAmrap[i] = s.Amrap
	}
	wkOut := wk
	return tmPlan{
		Kind: kind, TM: tm, WK: &wkOut, Sets: float64(len(week)),
		Reps: rowReps[0], Weight: rowWeights[0],
		RowReps: rowReps, RowWeights: rowWeights, RowAmrap: rowAmrap, Why: w,
	}, true
}

// accumulationPrescription is training-max.ts accumulationPrescription: the
// next accumulation / intensification session. Accumulation: the plan's sets
// from the bottom of its rep range at `accPct` of the TM, a rep more after
// every clean session; clean at the top of the range moves to intensification:
// `intSets` × `intReps` at `intPct`. After `intWins` good sessions there (in
// total, not in a row) it is back to accumulation with the TM a step higher.
func accumulationPrescription(cfg any, sessions []tmSessionRead, best1RM any, step float64, unit string, owned []float64, stride float64, rng repRangeOut) (tmPlan, bool) {
	if stride <= 0 {
		stride = 1
	}
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	i := lastStamped(sessions, "accumulation")
	var last *tmSessionRead
	if i >= 0 {
		last = &sessions[i]
	}
	start, ok := startTm(cfg, last, best1RM, step, unit)
	if !ok {
		return tmPlan{}, false
	}
	p := tmParams(cm)
	sets := num0(cm["sets"])
	if sets != sets || math.IsInf(sets, 0) {
		sets = 1
	}
	sets = math.Max(1, math.Round(sets))
	top := rng.reps
	bottom := rng.repsMin

	acc := func(tm float64, aim float64, kind string, w why) tmPlan {
		wt := loadAt(tm, p.AccPct, step, owned)
		return tmPlan{
			Kind: kind, TM: tm, Ph: "acc", Sets: sets, Reps: aim, Weight: wt,
			RowReps:    repeatF(aim, int(sets)),
			RowWeights: repeatF(wt, int(sets)),
			Why:        w,
		}
	}
	intn := func(tm float64, kind string, mk func(w, reps float64) why) tmPlan {
		wt := loadAt(tm, p.IntPct, step, owned)
		reps := p.IntReps * stride
		return tmPlan{
			Kind: kind, TM: tm, Ph: "int", Sets: p.IntSets, Reps: reps, Weight: wt,
			RowReps:    repeatF(reps, int(p.IntSets)),
			RowWeights: repeatF(wt, int(p.IntSets)),
			Why:        mk(wt, reps),
		}
	}

	if start.From != "last" {
		var w why
		if start.From == "1rm" {
			w = why{Tpl: "Accumulation starts at {0} reps on a training max of {1} {2}, 90 % of your best estimated 1RM.", Args: []any{bottom, start.TM, unit}}
		} else {
			w = why{Tpl: "Accumulation starts at {0} reps on a training max of {1} {2}, from your plan.", Args: []any{bottom, start.TM, unit}}
		}
		return acc(start.TM, bottom, "hold", w), true
	}

	tm := start.TM
	t := last.Target
	if str(t["ph"]) == "int" {
		// The good sessions of this intensification run: the stamped sessions
		// back to the last accumulation one. Sessions of another rule in
		// between are not part of it.
		wins := 0
		for j := i; j >= 0; j-- {
			s := &sessions[j]
			if !isStamped(s, "accumulation") {
				continue
			}
			if str(s.Target["ph"]) != "int" {
				break
			}
			if s.Ok {
				wins++
			}
		}
		if float64(wins) >= p.IntWins {
			by := tmIncOf(cm, step, unit)
			next := round3(tm + by)
			return acc(next, bottom, "up", why{
				Tpl:  "Intensification done. Training max up {0} {1}, back to {2} reps.",
				Args: []any{by, unit, bottom},
			}), true
		}
		return intn(tm, "hold", func(w, reps float64) why {
			return why{
				Tpl:  "Intensification: {0} reps at {1} {2} ({3} of {4} good sessions).",
				Args: []any{reps, w, unit, wins, p.IntWins},
			}
		}), true
	}

	aim := num0(t["reps"])
	if aim == 0 {
		aim = bottom
	}
	aim = math.Min(top, math.Max(bottom, aim))
	lowOf := func(s *tmSessionRead) float64 {
		if s.Low != nil {
			return *s.Low
		}
		return 0
	}
	if last.Ok && lowOf(last) >= top {
		return intn(tm, "up", func(w, reps float64) why {
			return why{
				Tpl:  "Top of the range in every set. Intensification: {0} reps at {1} {2}.",
				Args: []any{reps, w, unit},
			}
		}), true
	}
	if last.Ok {
		next := math.Min(top, aim+stride)
		wt := loadAt(tm, p.AccPct, step, owned)
		return acc(tm, next, "up", why{
			Tpl:  "Every set clean. Accumulation goes to {0} reps at {1} {2}.",
			Args: []any{next, wt, unit},
		}), true
	}
	wt := loadAt(tm, p.AccPct, step, owned)
	return acc(tm, aim, "hold", why{
		Tpl:  "Not every set made it. Same {0} reps at {1} {2} again.",
		Args: []any{aim, wt, unit},
	}), true
}

func repeatF(v float64, n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = v
	}
	return out
}
