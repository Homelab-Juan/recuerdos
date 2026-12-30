// Automatic progression (issue #17, progression.ts).
//
// Everything here is a pure function of the workout history. Nothing writes
// back into a finished workout: the log is what happened, and the next
// prescription is *derived* from it every time it is needed. That means
// changing a policy — or fixing a mistyped set — immediately produces the
// right next target, with no stored counters to drift out of sync.
//
// It replaces a single hard-coded rule ("all reps done → add 2.5") with a
// small set of named policies. The rule that applies is always visible in the
// app, together with the reason it picked this weight, because a suggestion
// you can't audit is one you stop trusting.
//
// Reading a session honestly is the whole game:
//
//	· a set checked off with at least its target reps  → hit
//	· a set checked off with fewer reps                → miss (you logged what you got)
//	· a set never checked off                          → miss (it was not performed)
//	· fewer sets than prescribed                       → miss
//
// So a session that fell apart can never advance the load as though it had
// succeeded.
package opengym

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
)

// policies is progression.ts POLICIES.
var policies = []string{"off", "linear", "greyskull", "double", "steady", "triple", "undulating", "density", "ladder", "time", "wendler", "accumulation"}

// policiesFor is progression.ts POLICIES_FOR: which policies can sensibly
// drive which logging mode.
var policiesFor = map[string][]string{
	modeReps:   {"off", "linear", "greyskull", "double", "steady", "triple", "undulating", "density", "ladder", "wendler", "accumulation"},
	modeTime:   {"off", "time"},
	modeCardio: {"off"},
}

// routinePolicies is progression.ts ROUTINE_POLICIES: the rules a whole
// routine or the profile can default to. The training-max rules need a TM per
// lift, so they are picked per exercise only.
var routinePolicies = func() []string {
	var out []string
	for _, p := range policiesFor[modeReps] {
		if !isTmPolicy(p) {
			out = append(out, p)
		}
	}
	return out
}()

// policyDescs is progression.ts POLICY_DESC (POLICY_NAME already lives in
// labels.go as policyName12).
var policyDescs = map[string]string{
	"off":          "Targets stay where you set them.",
	"linear":       "Hit every rep in every set and the weight goes up. Repeated misses trigger a deload.",
	"greyskull":    "Two straight sets plus a final set taken to failure. Beat the target on that set and the weight goes up (twice as much if you double the reps). One failure resets 10 %.",
	"double":       "Work up through a rep range at the same weight. Reach the top of the range in every set and the weight goes up, reps back to the bottom.",
	"triple":       "Reps climb to the top of the range, then a set is added, up to your most sets. All of them at the top and the weight goes up, back to your first sets and reps.",
	"steady":       "Work up a rep range one rep at a time. Every set has to hit the target before it moves, and at the top of the range the weight goes up.",
	"undulating":   "Each session rotates: a medium day at your reps, a heavy day with fewer, a light day with more. The weights come from your estimated max, so they climb as you get stronger.",
	"density":      "Same weight, a bit less rest each time every set is clean. At your shortest rest the weight goes up and the rest starts over.",
	"ladder":       "For bodyweight skills. One more rep each clean session up to the top of the range, then the next, harder variation of the ladder, back at the bottom.",
	"time":         "Hold every set for the full duration and the target goes up.",
	"wendler":      "Four weeks on a training max: 5s, 3s, then 5/3/1 with the last set as many reps as you can, then a light week. Every new cycle the training max goes up a step.",
	"accumulation": "Build reps at a light share of your training max up to the top of the range, then a few heavy sessions of low reps. After those the training max goes up and it starts over.",
}

// The deload defaults. The Epley target is a soft objective mapped onto the
// exercise's real load grid; the default stays out of saved configs so plans
// written before this policy stays byte-for-byte compatible.
const (
	deloadFactor     = 0.9
	deloadFactorMin  = 0.5
	deloadFactorMax  = 0.95
	defaultSecInc    = 5
	maxBwSets        = 6
	maxTripleSets    = 10
	densityStepConst = 15
	densityFloor     = 45
	ladderTop        = 12
	ladderBottom     = 5
	dupRir           = 2
	dupLookback      = 3
)

// deloadAfter is progression.ts DELOAD_AFTER: how many missed sessions in a
// row trigger a deload, per policy.
var deloadAfter = map[string]float64{"linear": 3, "greyskull": 1, "double": 3, "steady": 3, "triple": 3, "density": 3, "time": 3}

// dupDays is progression.ts DUP_DAYS: the undulating rotation, medium → heavy
// → light → medium …
var dupDays = []string{"medium", "heavy", "light"}

// isValidDeloadFactor is progression.ts isValidDeloadFactor.
func isValidDeloadFactor(value any) bool {
	f := num0(value)
	return f == f && !math.IsInf(f, 0) && f >= deloadFactorMin && f <= deloadFactorMax
}

// deloadFactorOf is progression.ts deloadFactorOf: the plan's deload factor,
// or the default when it is not one.
func deloadFactorOf(cfg any) float64 {
	if isValidDeloadFactor(objOf(cfg)["deloadFactor"]) {
		return num0(objOf(cfg)["deloadFactor"])
	}
	return deloadFactor
}

// epley1RMs is progression.ts epley1RM: the Epley estimate. Epley uses the
// reps performed by one side for unilateral work — callers pass the stored
// total and this helper makes the split explicit rather than allowing a total
// to inflate the 1RM. false when there is no estimate to make.
func epley1RMs(weight, reps any) (float64, bool) {
	w, wok := num(weight)
	r, rok := num(reps)
	if !wok || !rok || w != w || r != r || math.IsInf(w, 0) || math.IsInf(r, 0) || w <= 0 || r < 1 {
		return 0, false
	}
	result := w * (1 + r/30)
	if result != result || math.IsInf(result, 0) || result <= 0 {
		return 0, false
	}
	return round1(result), true
}

// deloadTarget1RMs is progression.ts deloadTarget1RM: the Epley target of a
// deload — the estimate at the deload factor, rounded to a tenth.
func deloadTarget1RMs(weight, reps any, factor any, perSide bool) (float64, bool) {
	r := reps
	if perSide {
		r = num0(reps) / 2
	}
	base, ok := epley1RMs(weight, r)
	if !ok {
		return 0, false
	}
	f := num0(factor)
	if !isValidDeloadFactor(f) {
		f = deloadFactor
	}
	return round1(base * f), true
}

// weightIncrement is progression.ts weightIncrement: resolve the load step for
// reps-mode weight controls and progression. Timed exercises use `inc` for
// seconds, so their optional weight column must not call this helper.
func weightIncrement(cfg any, unit string) float64 {
	cm := objOf(cfg)
	if cm != nil && num0(cm["inc"]) > 0 {
		return num0(cm["inc"])
	}
	var id any
	if cm != nil {
		id = cm["id"]
	}
	return defaultIncrementOf(id, unit)
}

// profileRule is progression.ts profileRule: the profile's rule for a reps
// exercise whose routine sets none (Settings → Fine-tuning, `S.progDefault`):
// linear, the way the app always behaved, unless the lifter picked another.
func profileRule(S any) string {
	pd := str(objOf(S)["progDefault"])
	for _, p := range routinePolicies {
		if p == pd {
			return pd
		}
	}
	return "linear"
}

// policyFor is progression.ts policyFor: the policy in force for one exercise:
// its own override, else the routine's default, else the mode's default: for
// reps the profile's (fallback, profileRule above), linear without one.
func policyFor(cfg, routine any, mode, fallback string) string {
	// Pyramid sets are never progressed: the lifter picks every set's weight.
	if isPyramid(cfg) {
		return "off"
	}
	if fallback == "" {
		fallback = "linear"
	}
	m := mode
	if m == "" {
		m = modeOf(cfg)
	}
	allowed, ok := policiesFor[m]
	if !ok {
		allowed = []string{"off"}
	}
	pick := ""
	if cm := objOf(cfg); cm != nil {
		if p, _ := cm["prog"].(string); p != "" {
			pick = p
		}
	}
	if pick == "" {
		if rm := objOf(routine); rm != nil {
			if p, _ := rm["prog"].(string); p != "" {
				pick = p
			}
		}
	}
	if pick == "" {
		if m == modeReps {
			pick = fallback
		} else {
			pick = "off"
		}
	}
	// A training-max rule needs a TM of the lift's own: one a routine or the
	// profile names is not followed.
	if isTmPolicy(pick) {
		cm := objOf(cfg)
		if cm == nil || str(cm["prog"]) != pick {
			return "off"
		}
	}
	for _, a := range allowed {
		if a == pick {
			return pick
		}
	}
	return "off"
}

// stepPlaces is progression.ts stepPlaces: the places a step needs — one at
// least, three at most. A 0.25 kg step lands on .25 and .75, which one place
// stored as .3 and .8; a 0.1 step multiplied out leaves float dust
// (52.300000000000004) that this rounds away.
func stepPlaces(step any) int {
	s := numString(num0(step))
	i := strings.Index(s, ".")
	if i < 0 || strings.ContainsAny(s, "eE") {
		return 1
	}
	return int(math.Min(3, math.Max(1, float64(len(s)-i-1))))
}

// roundToStep is progression.ts roundToStep.
func roundToStep(v float64, step any) float64 {
	p := math.Pow(10, float64(stepPlaces(step)))
	return jsRound(v*p)/p + 0
}

// snapWeight is progression.ts snapWeight: snap to a loadable multiple of the
// step. Manual weight controls use this same normalization so fractional
// increments produce the same number as automatic progression.
func snapWeight(v, step float64) float64 {
	if !(step > 0) {
		return round1(v)
	}
	return roundToStep(jsRound(v/step)*step, step)
}

// addStep is progression.ts addStep: add `step` to a weight the way a stepper
// tap does. Snapping to the grid keeps the number identical to what progression
// would prescribe (61.3 → 62.5 with a 1.25 step, not 62.55) — but only when
// the current value already sits on that grid; from 62.5 with a 5 kg step a
// tap gives 67.5, not 70. From a weight off the grid the step is simply added
// (issue #175): a sled logged as 397 lb with a 10 lb step goes to 407, not to
// the grid's 410.
func addStep(w any, step, inc float64) float64 {
	v := num0(w)
	// "On the grid" within a tenth (61.3 is 61.25 as one place stored it), or
	// within a quarter of a step finer than 0.4: with a 0.1 step everything is
	// within a tenth of the grid.
	onGrid := inc > 0 && math.Abs(v-jsRound(v/inc)*inc) <= math.Min(0.1, inc/4)+1e-9
	next := v + step
	if onGrid {
		return math.Max(0, snapWeight(next, inc))
	}
	absStep := math.Abs(step)
	if absStep == 0 {
		absStep = inc
	}
	return roundToStep(next, absStep)
}

// stepWeight is progression.ts stepWeight.
func stepWeight(value any, step, direction float64) float64 {
	return addStep(num0(value), direction*step, step)
}

// deloadTo is progression.ts deloadTo: back off by a factor, landing on
// something you can actually load. This remains the old policy used by
// Greyskull and timed progression; linear/double loaded reps use the Epley
// selector below.
func deloadTo(cur, step, factor float64) float64 {
	next := snapWeight(cur*factor, step)
	if next >= cur {
		next = snapWeight(cur-step, step)
	}
	return math.Max(step, next)
}

// positiveGridAround is progression.ts positiveGridAround: the grid points of
// the step either side of an ideal load, at or under maxWeight.
func positiveGridAround(ideal, step, maxWeight float64, strictLower bool) []float64 {
	if !(ideal > 0) || !(step > 0) || !(maxWeight > 0) {
		return nil
	}
	low := math.Floor(ideal/step) * step
	high := math.Ceil(ideal/step) * step
	seen := map[float64]bool{}
	var values []float64
	for _, v := range []float64{low, high} {
		s := snapWeight(v, step)
		if !seen[s] {
			seen[s] = true
			values = append(values, s)
		}
	}
	var out []float64
	for _, v := range values {
		if v > 0 && v <= maxWeight+1e-9 && (!strictLower || v < maxWeight-1e-9) {
			out = append(out, v)
		}
	}
	sort.Float64s(out)
	return out
}

// deloadCandidate is types/training.ts DeloadCandidate.
type deloadCandidate struct {
	Weight    float64
	Reps      float64
	Epley     float64
	HasEpley  bool
	Error     float64
	RepChange float64
	Fallback  bool
	Target1RM float64
	Factor    float64
	Upper     float64
	Bottom    float64
}

// deloadSelect is selectDeloadCandidate's input bag.
type deloadSelect struct {
	CurrentWeight any
	TargetWeight  any
	TargetReps    any
	Step          float64
	Factor        float64
	Reps          any
	RepsMin       any // nil reads as "not given"
	PerSide       bool
	Owned         []float64
}

// selectDeloadCandidate is progression.ts selectDeloadCandidate: pick a
// bounded load/reps pair for an Epley target. The search is deliberately
// lexicographic: hard constraints first, then closest estimated 1RM, fewer rep
// changes, and greater load. That makes a grid tie predictable without hiding
// a product decision in arbitrary score weights.
//
// `owned`, when given, is the sorted list of weights the lifter can load (a
// dumbbell inventory, lib/dumbbells.js): candidates come from it instead of
// from the step's grid.
func selectDeloadCandidate(in deloadSelect) *deloadCandidate {
	current := num0(in.CurrentWeight)
	baseWeight := num0(in.TargetWeight)
	baseReps := math.NaN()
	if f, ok := num(in.TargetReps); ok {
		baseReps = f
	}
	stride := 1.0
	if in.PerSide {
		stride = 2
	}
	upper := math.Max(stride, math.Ceil(baseReps/stride)*stride)
	var rng *repRangeOut
	if in.RepsMin != nil {
		r := normalizeRepRange(in.Reps, in.RepsMin, stride)
		rng = &r
	}
	top := upper
	bottom := upper
	if rng != nil {
		top = math.Min(rng.reps, math.Max(rng.repsMin, upper))
		bottom = rng.repsMin
	}
	var repValues []float64
	for r := top; r >= bottom; r -= stride {
		repValues = append(repValues, r)
	}
	target1RM, hasTarget := deloadTarget1RMs(baseWeight, upper, in.Factor, in.PerSide)
	if !(current > 0) || !hasTarget || len(repValues) == 0 || !(in.Step > 0) {
		return nil
	}

	type cand struct {
		weight, reps, epley, err, repChange float64
		fallback                            bool
	}
	var cands []cand
	for _, candidateReps := range repValues {
		div := candidateReps
		if in.PerSide {
			div = candidateReps / 2
		}
		ideal := target1RM / (1 + div/30)
		allowCurrent := in.RepsMin != nil && candidateReps < upper
		var grid []float64
		if in.Owned != nil {
			grid = ownedAround(ideal, in.Owned, current, !allowCurrent)
		} else {
			grid = positiveGridAround(ideal, in.Step, current, !allowCurrent)
		}
		if allowCurrent && !floatIn(grid, current) {
			grid = append(grid, current)
		}
		for _, candidateWeight := range grid {
			e, eok := epley1RMs(candidateWeight, div)
			err := 0.0
			if eok {
				err = math.Abs(e - target1RM)
			}
			cands = append(cands, cand{
				weight: candidateWeight, reps: candidateReps, epley: e,
				err: err, repChange: math.Abs(candidateReps - upper), fallback: false,
			})
		}
	}

	// A tiny or below-step lift may have no positive lower grid point. Holding
	// the actual attempted load is safer than rounding it up to one step; it is
	// an explicit, deterministic fallback.
	if len(cands) == 0 {
		for _, candidateReps := range repValues {
			div := candidateReps
			if in.PerSide {
				div = candidateReps / 2
			}
			e, eok := epley1RMs(current, div)
			err := 0.0
			if eok {
				err = math.Abs(e - target1RM)
			}
			cands = append(cands, cand{
				weight: current, reps: candidateReps, epley: e,
				err: err, repChange: math.Abs(candidateReps - upper), fallback: true,
			})
		}
	}
	if len(cands) == 0 {
		return nil
	}
	sort.SliceStable(cands, func(i, j int) bool {
		a, b := cands[i], cands[j]
		if a.err != b.err {
			return a.err < b.err
		}
		if a.repChange != b.repChange {
			return a.repChange < b.repChange
		}
		if b.weight != a.weight {
			return b.weight > a.weight
		}
		return b.reps > a.reps
	})
	best := cands[0]
	return &deloadCandidate{
		Weight: best.weight, Reps: best.reps, Epley: best.epley,
		Error: best.err, RepChange: best.repChange, Fallback: best.fallback,
		Target1RM: target1RM, Factor: deloadFactorOf(map[string]any{"deloadFactor": in.Factor}),
		Upper: upper, Bottom: bottom,
	}
}

func floatIn(list []float64, v float64) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// plannedOf is progression.ts plannedOf: what a routine's exercise asks for —
// its sets and reps (the range, under double progression; the seconds, for a
// hold) — as stamped on every entry a session builds (`entry.planned`, issue
// #275). A prescription moves the session's `target`; this keeps what the
// routine said, which is the only way the next session can tell a plan that
// was edited from one that progressed. The weight never starts one on its own
// — history decides it — but once the sets or reps were edited, a weight edited
// with them is the one the new plan opens at (nextPrescription).
func plannedOf(cfg any) map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	mode := modeOf(cm)
	sets := num0(cm["sets"])
	if sets == 0 {
		sets = 1
	}
	out := map[string]any{"sets": math.Max(1, sets)}
	if mode == modeReps && num0(cm["reps"]) > 0 {
		out["reps"] = cm["reps"]
	}
	if mode == modeReps && num0(cm["repsMin"]) > 0 {
		out["repsMin"] = cm["repsMin"]
	}
	if mode == modeTime && num0(cm["sec"]) > 0 {
		out["sec"] = cm["sec"]
	}
	// A carry or a sled is planned by its distance: without it the workout's
	// plan line fell back to "2 × 20 m" for a routine asking for 40 (QA 1.4.5).
	if mode == modeDistance && num0(cm["m"]) > 0 {
		out["m"] = cm["m"]
	}
	// Triple progression's set ceiling is part of the plan: raising it changes
	// where a cycle ends.
	if mode == modeReps && num0(cm["setsMax"]) > 0 {
		out["setsMax"] = cm["setsMax"]
	}
	if cm["weight"] != nil {
		out["weight"] = cm["weight"]
	}
	// A training-max rule starts again from the slot's TM once it was edited
	// (training-max.ts startTm). Not a plan key: an edit of it restarts nothing
	// else.
	if num0(cm["tm"]) > 0 {
		out["tm"] = cm["tm"]
		if u, _ := cm["tmU"].(string); u == "kg" || u == "lb" {
			out["tmU"] = u
		}
	}
	return out
}

// climbsReps is progression.ts climbsReps: work with no load to enter climbs
// in reps, then sets, when it is logged at 0: a bodyweight exercise, or one
// whose equipment is not a load of its own — an ab wheel, a stability ball, a
// bosu (isLoadedEq). Only a loaded implement logged at 0 is a weight nobody
// typed in. An assistance machine at 0 is the one exception on a stack.
func climbsReps(cfg any) bool {
	cm := objOf(cfg)
	return isBw(cm) || !isLoadedEqOf(cm["id"]) || isAssistedOf(cm)
}

// snapReps is progression.ts snapReps: a rep count down to the step's grid.
func snapReps(v any, step float64) float64 {
	return math.Floor(num0(v)/step) * step
}

// splitSideReps is progression.ts splitSideReps: one side's share of a total.
func splitSideReps(side string, r float64) float64 {
	if side == "L" {
		return math.Ceil(r / 2)
	}
	return math.Floor(r / 2)
}

// planKeys is progression.ts PLAN_KEYS. A carry's distance joined the plan in
// 1.4.5: a session stamped before that has no `m`, and is not a changed plan
// for lacking it.
var planKeys = []string{"sets", "reps", "repsMin", "sec", "m", "setsMax"}

// samePlan is progression.ts samePlan: whether two stamped plans ask for the
// same thing. Double and steady progression judge the reps reached at a
// weight, every set against the same range — neither reads the number of sets,
// so under those two a change of sets alone is no change of plan (#1530).
// Every other policy counts them.
func samePlan(a, b map[string]any, policy string) bool {
	for _, k := range planKeys {
		if k == "m" && (a["m"] == nil || b["m"] == nil) {
			continue
		}
		if k == "sets" && (policy == "double" || policy == "steady") {
			continue
		}
		if jsNe(a[k], b[k]) {
			return false
		}
	}
	return true
}

// planChanged is progression.ts planChanged: did the routine's sets or reps
// change since the session that stamped `planned`? `policy`, when given, is
// the one the exercise progresses by: under double or steady progression a
// change of sets alone is not a change.
func planChanged(planned map[string]any, cfg any, policy string) bool {
	return planned != nil && !samePlan(planned, plannedOf(cfg), policy)
}

// loadOfEntry is progression.ts loadOf: the load the session is judged by. On
// an assistance machine less is harder, so the set that counts is the one with
// the least help — and a 0 there means "no load logged", not "best ever"
// (issue #232).
func loadOfEntry(entry any, sets []any) float64 {
	var done []float64
	for _, s := range sets {
		sm := objOf(s)
		if sm != nil && jsTruth(sm["done"]) {
			done = append(done, num0(sm["w"]))
		}
	}
	em := objOf(entry)
	var assistTarget any
	if em != nil {
		assistTarget = map[string]any{"id": em["id"]}
	} else {
		assistTarget = entry
	}
	if !isAssistedOf(assistTarget) {
		m := 0.0
		for _, w := range done {
			if w > m {
				m = w
			}
		}
		return math.Max(0, m)
	}
	m := 0.0
	found := false
	for _, w := range done {
		if w > 0 && (!found || w < m) {
			m, found = w, true
		}
	}
	if found {
		return m
	}
	return 0
}

// sessionRead is types/training.ts SessionRead: one finished entry as a policy
// judges it (readSession).
type sessionRead struct {
	Mode   string
	Target map[string]any
	Goal   float64
	Weight float64
	Ok     bool
	// Held: timed — the seconds each set was held.
	Held []float64
	Best float64
	// Reps: the reps each set counted for.
	Reps  []float64
	Count float64
	Low   float64
	Amrap float64
}

// session is types/training.ts Session: a past session for an exercise
// (sessionsFor) — its read, day and plan.
type session struct {
	sessionRead
	D       any
	Rid     string
	HasRid  bool
	Planned map[string]any
}

// readSession is progression.ts readSession: reduce one finished workout entry
// to what a policy needs to judge it.
//
// Workouts only started recording their prescription in v1.2.2, so most
// existing history has no `target` at all. Judging those against nothing would
// score every past session as a miss — and then greet a long-standing user
// with "missed reps 11 sessions running, deload". So an entry without its own
// target is judged against `fallback`, the exercise's current plan, which is
// exactly what the app's old weight hint compared against.
func readSession(entry any, fallback any) sessionRead {
	em := objOf(entry)
	target := objOf(objOf(em)["target"])
	if target == nil {
		target = objOf(fallback)
		if target == nil {
			target = map[string]any{}
		}
	}
	modeCfg := copyMap(target)
	if em != nil {
		modeCfg["id"] = em["id"]
	}
	mode := modeOf(modeCfg)
	// Warm-up rows are prep, not the session: one filtered read beats guarding
	// every consumer below (an undone warm-up otherwise poisons `ok` forever and
	// its reps drag `low`/`count`).
	var logged []any
	if em != nil {
		for _, s := range listOf(em["sets"]) {
			if !isWarmupRow(s) {
				logged = append(logged, s)
			}
		}
	}
	// Triple progression asks each set for its own reps (`target.rowReps`,
	// issue #179): the base sets climb together and an added set climbs on its
	// own, so "12, 12, 12, 9" is one session's plan. Only a session built under
	// triple carries it; every other one reads exactly as before.
	var rowGoals []float64
	if mode == modeReps && em != nil && objOf(em["target"]) != nil {
		if rr := listOf(target["rowReps"]); rr != nil && len(rr) > 0 {
			rowGoals = make([]float64, len(rr))
			for i, r := range rr {
				rowGoals[i] = math.Max(0, num0(r))
			}
		}
	}
	plannedRows := num0(target["sets"])
	if rowGoals != nil {
		plannedRows = float64(len(rowGoals))
	} else if plannedRows == 0 {
		plannedRows = float64(len(logged))
	}
	// A timed per-side hold doubles its row count (buildWorkSets: one set on the
	// plan becomes an L row and an R row) — `target.sets` is still the plan's
	// pre-doubling number, so it has to double here too.
	planned := plannedRows
	if mode == modeTime && isPerSide(target) {
		planned *= 2
	}
	enough := float64(len(logged)) >= planned
	// Only the sets the plan asked for decide what happens next (issue #233).
	// Only a plan the session itself carried may decide where that line falls.
	var sets []any
	if em != nil && objOf(em["target"]) != nil {
		cut := int(math.Max(1, planned))
		if cut > len(logged) {
			cut = len(logged)
		}
		sets = logged[:cut]
	}

	if mode == modeTime {
		goal := num0(target["sec"])
		held := make([]float64, len(sets))
		for i, s := range sets {
			sm := objOf(s)
			if sm != nil && jsTruth(sm["done"]) {
				held[i] = num0(sm["sec"])
			}
		}
		best := 0.0
		for _, h := range held {
			if h > best {
				best = h
			}
		}
		all := len(held) > 0
		for _, h := range held {
			if h < goal {
				all = false
				break
			}
		}
		return sessionRead{Mode: mode, Target: target, Goal: goal, Held: held,
			Weight: loadOfEntry(entry, sets), Best: best,
			Ok: goal > 0 && enough && len(held) > 0 && all}
	}
	// Rest-pause (#1252) is one work row however many sets the plan names: its
	// activation set and its bursts. The row is done when it is ticked at the
	// reps it asks for.
	if mode == modeReps && em != nil && objOf(em["target"]) != nil &&
		str(objOf(target["intensifier"])["type"]) == shapeRestpause {
		var rows []any
		for _, s := range logged {
			if isRestPauseSet(s) {
				rows = append(rows, s)
				break
			}
		}
		// `reps` is the activation set as done (what the bursts leave over), so
		// a policy that climbs reps climbs that one, not the total; an older row
		// without one is its bursts alone.
		act := true
		if len(rows) > 0 {
			rm := objOf(rows[0])
			act = jsStrictBool(rm["act"]) || jsStrictBool(objOf(objOf(rm["sides"])["L"])["act"])
		}
		askedRow := any(map[string]any{"act": true})
		if len(rows) > 0 {
			askedRow = rows[0]
		}
		asked := restPauseGoal(target, askedRow)
		burstsOf := func(s any) float64 {
			var parts []any
			if isSideSet(s) {
				sm := objOf(s)
				parts = []any{objOf(sm["sides"])["L"], objOf(sm["sides"])["R"]}
			} else {
				parts = []any{s}
			}
			n := 0.0
			for _, x := range parts {
				if cl := listOf(objOf(x)["clusters"]); cl != nil {
					for _, c := range cl {
						n += num0(objOf(c)["r"])
					}
				}
			}
			return n
		}
		reps := make([]float64, len(rows))
		for i, s := range rows {
			sm := objOf(s)
			if sm != nil && jsStrictBool(sm["done"]) {
				v := num0(sm["r"])
				if act {
					v -= burstsOf(s)
				}
				reps[i] = math.Max(0, v)
			}
		}
		goal := asked
		if act {
			goal = jsRound(num0(target["reps"]))
			if goal == 0 {
				goal = 1
			}
			goal = math.Max(1, goal)
		}
		low := 0.0
		if len(reps) > 0 {
			low = reps[0]
			for _, r := range reps[1:] {
				if r < low {
					low = r
				}
			}
		}
		amrap := 0.0
		if len(reps) > 0 {
			amrap = reps[len(reps)-1]
		}
		ok := false
		if len(rows) > 0 {
			rm := objOf(rows[0])
			ok = rm != nil && jsStrictBool(rm["done"]) && num0(rm["r"]) >= asked
		}
		return sessionRead{Mode: mode, Target: target, Goal: goal, Reps: reps,
			Weight: loadOfEntry(entry, rows), Count: float64(len(reps)),
			Low: low, Amrap: amrap, Ok: ok}
	}
	goal := num0(target["reps"])
	if rowGoals != nil {
		goal = rowGoals[0]
		for _, r := range rowGoals[1:] {
			if r > goal {
				goal = r
			}
		}
	}
	// Back-off sets (lib/backoff.js): each planned set after the first is held
	// to its own weight, stepped down from the top set as logged. Taking a
	// back-off set lighter to get its reps is not the sequence done, so it reads
	// like a set short of its reps. Only a session that was built with back-off
	// sets carries the step; every other session reads exactly as before.
	step := 0.0
	if em != nil && objOf(em["target"]) != nil {
		step = num0(objOf(em["target"])["backoffStep"])
	}
	top := 0.0
	if step > 0 && len(sets) > 0 {
		top = num0(objOf(sets[0])["w"])
	}
	// A training-max session (lib/training-max.ts) planned each row's weight: a
	// row taken lighter than planned is not the row done. Only a session built
	// under such a rule carries both stamps.
	var rowW []float64
	if em != nil && objOf(em["target"]) != nil && num0(target["tm"]) > 0 {
		if rw := listOf(target["rowWeights"]); rw != nil && !isAssistedOf(map[string]any{"id": em["id"]}) {
			rowW = make([]float64, len(rw))
			for i, w := range rw {
				rowW[i] = num0(w)
			}
		}
	}
	// Top set then % back-off (lib/backoff.js): only the top set decides, and
	// each back-off set is held to its share of the top set as logged, at its
	// planned weight when the top went as planned.
	pct := 0.0
	if em != nil && objOf(em["target"]) != nil && !(step > 0) && rowW == nil {
		pct = backoffPctOf(target)
	}
	topW := 0.0
	if pct > 0 && len(sets) > 0 {
		topW = num0(objOf(sets[0])["w"])
	}
	var planW []float64
	if pct > 0 {
		if rw := listOf(target["rowWeights"]); rw != nil {
			planW = make([]float64, len(rw))
			for i, w := range rw {
				planW[i] = num0(w)
			}
		}
	}
	pctFloor := func(k int) float64 {
		if planW != nil && k < len(planW) && planW[k] > 0 {
			first := 0.0
			if len(planW) > 0 {
				first = planW[0]
			}
			if math.Abs(topW-first) < 0.05 {
				return planW[k] - 0.05
			}
		}
		return topW*pct/100 - weightIncrement(target, "")/2
	}
	heavyEnough := func(s any, k int) bool {
		w := num0(objOf(s)["w"])
		if rowW != nil {
			rw := 0.0
			if k < len(rowW) {
				rw = rowW[k]
			}
			return w >= rw-0.05
		}
		if pct > 0 {
			return k == 0 || !(topW > 0) || w >= pctFloor(k)
		}
		return !(top > 0) || k == 0 || w >= backoffAt(top, k, step)-0.05
	}
	reps := make([]float64, len(sets))
	for i, s := range sets {
		sm := objOf(s)
		if sm != nil && jsTruth(sm["done"]) && heavyEnough(s, i) {
			reps[i] = num0(sm["r"])
		}
	}
	if pct > 0 {
		goal0 := num0(target["reps"])
		if rowGoals != nil && len(rowGoals) > 0 {
			goal0 = rowGoals[0]
		}
		low := 0.0
		if len(reps) > 0 {
			low = reps[0]
		}
		amrap := 0.0
		if len(reps) > 0 {
			amrap = reps[len(reps)-1]
		}
		return sessionRead{Mode: mode, Target: target, Goal: goal0, Reps: reps,
			Weight: loadOfEntry(entry, sets), Count: float64(len(reps)),
			Low: low, Amrap: amrap,
			Ok: goal0 > 0 && enough && len(reps) > 0 && reps[0] >= goal0}
	}
	low := 0.0
	if len(reps) > 0 {
		low = reps[0]
		for _, r := range reps[1:] {
			if r < low {
				low = r
			}
		}
	}
	amrap := 0.0
	if len(reps) > 0 {
		amrap = reps[len(reps)-1]
	}
	ok := goal > 0 && enough && len(reps) > 0
	if ok {
		for k, r := range reps {
			g := goal
			if rowGoals != nil && k < len(rowGoals) {
				g = rowGoals[k]
			}
			if r < g {
				ok = false
				break
			}
		}
	}
	// count is the dimension bodyweight work grows (#33); amrap is Greyskull's
	// final set.
	return sessionRead{Mode: mode, Target: target, Goal: goal, Reps: reps,
		Weight: loadOfEntry(entry, sets), Count: float64(len(reps)),
		Low: low, Amrap: amrap, Ok: ok}
}

// sessionsFor is progression.ts sessionsFor: every past session for one
// exercise, oldest first. `fallback` — see readSession.
//
// With a routine id, the sessions that routine trained (issue #216): a heavy
// day and a light day of the same lift each progress on their own line, and a
// combined day that holds the lift twice is read by the entry that belongs to
// the routine, not by whichever comes first. A routine with no session of its
// own reads the exercise's whole history instead, so a new or copied routine
// continues from where you are. Each session carries the routine it came from
// (`rid`) and the plan it was built from (`planned`), so the caller can tell a
// borrowed or outdated baseline. "Last time means → Any workout" (#770) reads
// the whole history as one line, routine or not.
func sessionsFor(S any, exID string, fallback any, rid *string) []session {
	if rid != nil && !lastAcrossRoutines(S) {
		own := sessionsIn(S, exID, fallback, rid)
		if len(own) > 0 {
			return own
		}
	}
	return sessionsIn(S, exID, fallback, nil)
}

func sessionsIn(S any, exID string, fallback any, rid *string) []session {
	var out []session
	for _, item := range listOf(objOf(S)["workouts"]) {
		w := objOf(item)
		if w == nil {
			continue
		}
		var entry any
		for _, e := range listOf(w["entries"]) {
			em := objOf(e)
			if em == nil || str(em["id"]) != exID {
				continue
			}
			if rid != nil {
				slot, ok := entryRoutineId(w, e)
				if !ok || slot != *rid {
					continue
				}
			}
			entry = e
			break
		}
		if entry == nil {
			continue
		}
		// A session that does not count for this exercise cannot become the
		// baseline for its next prescription. Exclusion is per-entry now
		// (ENG-11): a legacy whole-workout `excludeFromProgression` flag still
		// excludes every entry; a merged rehab block excludes only its own.
		// `noProg` is frozen onto the entry at build time, so later routine
		// edits never rewrite it. This is the only progression-exclusion path
		// in the file.
		if entryExcluded(w, entry) {
			continue
		}
		anyDone := false
		for _, s := range listOf(objOf(entry)["sets"]) {
			if jsTruth(objOf(s)["done"]) && !isWarmupRow(s) {
				anyDone = true
				break
			}
		}
		if !anyDone {
			continue
		}
		sess := session{sessionRead: readSession(entry, fallback), D: w["d"]}
		if slot, ok := entryRoutineId(w, entry); ok && slot != "" {
			sess.Rid = slot
			sess.HasRid = true
		}
		if p := objOf(entry)["planned"]; p != nil {
			sess.Planned = objOf(p)
		}
		out = append(out, sess)
	}
	return out
}

// tmReadsOf is the training-max rules' SessionRead view of a session list.
func tmReadsOf(sessions []session) []tmSessionRead {
	out := make([]tmSessionRead, len(sessions))
	for i, s := range sessions {
		low := s.Low
		out[i] = tmSessionRead{Target: s.Target, Ok: s.Ok, Low: &low, Planned: s.Planned}
	}
	return out
}

func sessionReadsOf(sessions []session) []sessionRead {
	out := make([]sessionRead, len(sessions))
	for i, s := range sessions {
		out[i] = s.sessionRead
	}
	return out
}

// tripleSetsOf is progression.ts tripleSetsOf: where a triple-progression
// cycle starts (the base sets) and where it tops out.
func tripleSetsOf(cfg any) (float64, float64) {
	cm := objOf(cfg)
	setsMin := jsRound(num0(cm["sets"]))
	if setsMin == 0 {
		setsMin = 1
	}
	setsMin = math.Max(1, setsMin)
	setsMaxRaw := num0(cm["setsMax"])
	if setsMaxRaw == 0 {
		setsMaxRaw = setsMin
	}
	setsMax := math.Max(setsMin, math.Min(maxTripleSets, setsMaxRaw))
	return setsMin, setsMax
}

// tripleRowsOf is progression.ts tripleRowsOf: the per-set aim a session was
// asked for. A session from before triple (or a policy switch with no plan
// stamped to tell) has only its flat target: that many sets at those reps.
func tripleRowsOf(sess *sessionRead, setsMin, setsMax float64, rng repRangeOut) []float64 {
	tm := objOf(sess.Target)
	if rr := listOf(tm["rowReps"]); rr != nil && len(rr) > 0 {
		out := make([]float64, len(rr))
		for i, r := range rr {
			out[i] = math.Max(0, num0(r))
		}
		return out
	}
	sets := num0(tm["sets"])
	if sets == 0 {
		sets = setsMin
	}
	n := math.Min(setsMax, math.Max(setsMin, sets))
	reps := num0(tm["reps"])
	if reps == 0 {
		reps = sess.Goal
	}
	if reps == 0 {
		reps = rng.repsMin
	}
	reps = math.Min(rng.reps, math.Max(rng.repsMin, reps))
	return repeatF(reps, int(n))
}

// tripleActive is progression.ts tripleActive: the number a session moves
// under triple progression — the weakest base set while the base sets climb
// together (all aims equal), else the set that was added last. More of it at
// the same weight is progress even when the session fell short of its aims.
func tripleActive(sess *sessionRead) float64 {
	rows := listOf(objOf(sess.Target)["rowReps"])
	reps := sess.Reps
	if rows == nil || len(rows) == 0 {
		return sess.Low
	}
	same := true
	for _, r := range rows {
		if r != rows[0] {
			same = false
			break
		}
	}
	if same {
		m := math.Inf(1)
		for k := range rows {
			v := 0.0
			if k < len(reps) {
				v = reps[k]
			}
			if v < m {
				m = v
			}
		}
		if math.IsInf(m, 1) {
			return 0
		}
		return m
	}
	if len(rows) > 0 && len(rows)-1 < len(reps) {
		return reps[len(rows)-1]
	}
	return 0
}

// rowRepsKey is progression.ts sameRows' JSON.stringify of a session's row
// aims (null when it has none).
func rowRepsKey(sess *sessionRead) string {
	rr := listOf(objOf(sess.Target)["rowReps"])
	if rr == nil || len(rr) == 0 {
		return "null"
	}
	b, err := json.Marshal(rr)
	if err != nil {
		return "null"
	}
	return string(b)
}

func sameRows(a, b *sessionRead) bool { return rowRepsKey(a) == rowRepsKey(b) }

// stallCount is progression.ts stallCount: how many sessions in a row ended in
// a miss, counting back from the most recent. Two things end a stall streak
// (besides a hit of course): a change of weight (per pr !93 — deload should
// reflect the failures in sessions with weight that earned it, not the lighter
// weight that follows), and under double progression a session that beat its
// best at the current weight (double is the only policy that deliberately asks
// for less than it grades against).
func stallCount(sessions []session, policy string) int {
	n := 0
	for i := len(sessions) - 1; i >= 0; i-- {
		if sessions[i].Ok {
			break
		}
		if i < len(sessions)-1 && sessions[i].Weight != sessions[i+1].Weight {
			break
		}
		// So does an edit of the plan (issue #275): misses against the old sets
		// × reps say nothing about the new ones. Only sessions that both carry
		// their plan can show one.
		if i < len(sessions)-1 && sessions[i].Planned != nil && sessions[i+1].Planned != nil &&
			!samePlan(sessions[i].Planned, sessions[i+1].Planned, policy) {
			break
		}
		if policy == "double" {
			var run []float64
			for j := i - 1; j >= 0 && sessions[j].Weight == sessions[i].Weight; j-- {
				run = append(run, sessions[j].Low)
			}
			if len(run) > 0 {
				m := run[0]
				for _, v := range run[1:] {
					if v > m {
						m = v
					}
				}
				// Beating the best of the current run is progress.
				if sessions[i].Low > m {
					break
				}
			}
		}
		if policy == "triple" {
			var run []float64
			for j := i - 1; j >= 0 && sessions[j].Weight == sessions[i].Weight &&
				sameRows(&sessions[j].sessionRead, &sessions[i].sessionRead); j-- {
				run = append(run, tripleActive(&sessions[j].sessionRead))
			}
			if len(run) > 0 {
				m := run[0]
				for _, v := range run[1:] {
					if v > m {
						m = v
					}
				}
				if tripleActive(&sessions[i].sessionRead) > m {
					break
				}
			}
		}
		n++
	}
	return n
}

// dupReps is progression.ts dupReps: the reps of one undulating day, from the
// plan's reps; per-side work stays even.
func dupReps(cfg any, day string) float64 {
	stride := repStep(cfg)
	base := jsRound(num0(objOf(cfg)["reps"]))
	if base == 0 {
		base = 8
	}
	f := 1.0
	if day == "heavy" {
		f = 0.6
	} else if day == "light" {
		f = 1.5
	}
	return math.Max(stride, jsRound(base*f/stride)*stride)
}

// dupDayIndex is progression.ts dupDayIndex: which undulating day comes next —
// the one after the last stamped session, else the medium day.
func dupDayIndex(sessions []sessionRead) int {
	for i := len(sessions) - 1; i >= 0; i-- {
		d := objOf(sessions[i].Target)["dup"]
		if f, ok := num(d); ok && f == math.Trunc(f) && f >= 0 && f < float64(len(dupDays)) {
			return (int(f) + 1) % len(dupDays)
		}
	}
	return 0
}

// recentEstimatedMax is progression.ts recentEstimatedMax: the best estimated
// max of the last few loaded sessions, or false.
func recentEstimatedMax(sessions []sessionRead, perSide bool, lookback int) (float64, bool) {
	if lookback <= 0 {
		lookback = dupLookback
	}
	var loaded []sessionRead
	for _, s := range sessions {
		if s.Mode == modeReps && s.Weight > 0 && s.Low > 0 {
			loaded = append(loaded, s)
		}
	}
	if len(loaded) > lookback {
		loaded = loaded[len(loaded)-lookback:]
	}
	best, found := 0.0, false
	for _, s := range loaded {
		reps := s.Low
		if perSide {
			reps /= 2
		}
		if v, ok := epley1RMs(s.Weight, reps); ok && v > 0 {
			if !found || v > best {
				best = v
			}
			found = true
		}
	}
	return best, found
}

// densityRestOf is progression.ts densityRestOf: the rest range a density
// session works in — where it starts and the floor it stops at.
func densityRestOf(S, cfg any) (float64, float64) {
	cm := objOf(cfg)
	start := num0(cm["restSec"])
	if start <= 0 {
		start = num0(objOf(S)["restSec"])
	}
	if start <= 0 {
		start = 90
	}
	floor := num0(cm["restMin"])
	if floor <= 0 {
		floor = densityFloor
	}
	return start, math.Min(start, floor)
}

// prescription is types/training.ts Prescription: the next prescription for
// one exercise. A field the policy has no opinion on stays nil and the caller
// keeps whatever the plan said.
type prescription struct {
	Policy       string
	Kind         string // first | up | hold | deload | off | ladder
	Weight       *float64
	Reps         *float64
	Sets         *float64
	Sec          *float64
	Rest         *float64
	RowReps      []float64
	Dup          *int
	Tm           *float64
	Wk           *int
	Ph           string // acc | int
	RowWeights   []float64
	RowAmrap     []bool
	Next         string // the skill ladder's next rung
	Target1RM    *float64
	DeloadFactor *float64
	Why          why
	// Prog is the programme stamp (session-start.js programmePlan and the
	// deload week): { week, weeks, pct?, rpe?, deload? } — preview_session
	// answers it, and sourceOf reads pct to name 'programme' as the weight's
	// source. Absent on every other policy.
	Prog map[string]any
}

func fp(v float64) *float64 { return &v }

// nextPrescription is progression.ts nextPrescription: the next prescription
// for one exercise. Returns `{ weight, reps, sec, why, kind }` — `kind` being
// one of first | up | hold | deload | off, and `why` a translatable template +
// args so the app can always answer "why this number?". A field the policy has
// no opinion on comes back undefined and the caller keeps whatever the plan
// said — for reps, unless the profile starts planned sessions from the last
// session, in which case the rows keep last time's (startsFromLast in
// session-start.js).
func nextPrescription(S any, cfg any, routine any) prescription {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	// An exercise kept per gym (#988, lib/gym-split.js) progresses from this
	// gym's (or brand's) sessions only: 15 kg on one cable stack says nothing
	// about the next weight on another.
	S = gymSplitView(S, str(cm["id"]))
	mode := modeOf(cm)
	policy := policyFor(cm, routine, mode, profileRule(S))
	unit := str(objOf(S)["unit"])
	if unit == "" {
		unit = "kg"
	}
	var inc float64
	if mode == modeTime {
		inc = num0(cm["inc"])
		if inc <= 0 {
			inc = defaultSecInc
		}
	} else {
		inc = weightIncrement(cm, unit)
	}
	if policy == "off" {
		return prescription{Policy: policy, Kind: "off"}
	}
	// An assistance machine progresses downwards: the stack carries part of
	// your weight, so the reward for a clean session is less help, and a stall
	// means taking more (issue #232). Only the direction changes — the step, the
	// grid and the stall counting are the same.
	assisted := isAssistedOf(cm)
	// The dumbbells you own (issue #376, lib/dumbbells.js), when the profile
	// has listed them and this is a dumbbell lift: a raise goes to the next bell
	// up (a double jump two up), a deload to the owned bell nearest the deload
	// target, and at the heaviest bell the weight holds. Without a list, nil,
	// and the increment's grid decides as it always did. A machine with its own
	// stack listed (#688) walks that list the same way.
	var owned []float64
	if mode == modeReps && !assisted {
		owned = ownedWeightsFor(S, cm)
	}
	harder := func(weight, step float64) float64 {
		if assisted {
			return math.Max(0, addStep(weight, -step, inc))
		}
		if owned != nil {
			n := 1
			if step > inc {
				n = 2
			}
			if v, ok := ownedUp(owned, weight, n); ok {
				return v
			}
			return weight
		}
		return addStep(weight, step, inc)
	}
	easier := func(weight float64) float64 {
		if assisted {
			return addStep(weight, inc, inc)
		}
		if owned != nil {
			return ownedDeload(owned, weight, deloadFactor)
		}
		return deloadTo(weight, inc, deloadFactor)
	}
	// At the heaviest bell there is nothing to raise to: the weight holds and
	// the line says why.
	topped := func(weight float64) bool {
		if owned == nil {
			return false
		}
		_, ok := ownedUp(owned, weight, 1)
		return !ok
	}
	// A machine's own stack (#688) walks the same way; only the line at the top
	// says which it is.
	onStack := owned != nil && ownedKindFor(S, cm) == "stack"
	toppedOut := func(weight float64, mutate func(p *prescription)) prescription {
		p := prescription{Policy: policy, Kind: "hold", Weight: fp(weight)}
		if mutate != nil {
			mutate(&p)
		}
		if onStack {
			p.Why = why{Tpl: "That’s the whole stack: {0} {1} is the heaviest it goes, so the weight stays.", Args: []any{weight, unit}}
		} else {
			p.Why = why{Tpl: "You’ve outgrown the rack: {0} {1} is your heaviest dumbbell, so the weight stays.", Args: []any{weight, unit}}
		}
		return p
	}

	// The routine's own sessions of this exercise, or the exercise's whole
	// history when the routine has none yet (issue #216) — see sessionsFor.
	// 5/3/1 and accumulation / intensification run on their own training max
	// (lib/training-max.ts). They read the exercise's whole history and skip the
	// plan-changed restart below: only an edit of the TM itself starts them
	// again.
	var routineID *string
	if rm := objOf(routine); rm != nil {
		if id := str(rm["id"]); id != "" {
			routineID = &id
		}
	}
	if isTmPolicy(policy) && mode == modeReps {
		return tmPrescription(S, cm, policy, inc, unit, owned, assisted)
	}

	var allSessions []session
	for _, s := range sessionsFor(S, str(cm["id"]), cm, routineID) {
		if s.Mode == mode {
			allSessions = append(allSessions, s)
		}
	}
	var last *session
	if len(allSessions) > 0 {
		last = &allSessions[len(allSessions)-1]
	}
	// Triple progression starts a cycle at the base sets and the bottom of the
	// range, so its first session does too; the weight is still the plan's.
	triple := policy == "triple" && mode == modeReps
	var range3 *repRangeOut
	var sets3Min, sets3Max float64
	if triple {
		r := normalizeRepRange(jsOr(num0(cm["reps"]), 10), cm["repsMin"], repStep(cm))
		range3 = &r
		sets3Min, sets3Max = tripleSetsOf(cm)
	}
	startRows := func(reps float64) []float64 { return repeatF(reps, int(sets3Min)) }
	// Steady double progression starts a range at its bottom, every set together.
	steady := policy == "steady" && mode == modeReps
	var rangeS *repRangeOut
	if steady {
		base := num0(cm["reps"])
		if base == 0 && last != nil {
			base = last.Goal
		}
		if base == 0 {
			base = 10
		}
		r := normalizeRepRange(base, cm["repsMin"], repStep(cm))
		rangeS = &r
	}
	if policy == "ladder" && mode == modeReps {
		return ladderPrescription(S, cm, last, policy)
	}
	if policy == "undulating" && mode == modeReps {
		out, ok := undulatingPrescription(S, cm, policy, inc, unit, owned, assisted)
		if ok {
			return out
		}
	}
	baseline := why{Tpl: "Nothing logged yet, so this session sets the baseline."}
	if last == nil {
		if steady {
			rp := rangeS.repsMin
			return prescription{Policy: policy, Kind: "first", Reps: &rp,
				RowReps: repeatF(rangeS.repsMin, int(math.Max(1, num0(cm["sets"])))), Why: baseline}
		}
		if triple {
			rp := range3.repsMin
			return prescription{Policy: policy, Kind: "first", Reps: &rp, Sets: fp(sets3Min),
				RowReps: startRows(range3.repsMin), Why: baseline}
		}
		return prescription{Policy: policy, Kind: "first", Why: baseline}
	}

	// Start again from the plan (issue #275) when the last session was built
	// from a different one: the routine's sets or reps were edited since, or the
	// session is borrowed from another routine (this one has none of its own
	// yet, see sessionsFor) whose plan was not this one's. Its numbers were
	// judged against the old target, so they cannot say where the new one stands
	// — a bodyweight goal climbing from the old count, or a deload aimed at reps
	// and sets the routine no longer asks for. The sets and reps are the
	// routine's own (double progression aims inside its new range, from what you
	// managed). A borrowed session saved before plans were stamped is taken as a
	// different plan. With "Last time means → Any workout" (#770) another
	// routine's session is not borrowed, it is simply the last one: one line of
	// progress across routines, so only an edit of this routine's own plan
	// restarts it. Held against the other routine's plan, Monday's 3 × 5 would
	// restart Thursday's 3 × 8 every single week.
	across := lastAcrossRoutines(S)
	borrowed := routineID != nil && !across && last.Rid != *routineID
	ownPlan := !across || routineID == nil || last.Rid == *routineID
	// Under double and steady progression the sets are not part of the plan
	// (samePlan), except for a bodyweight climb: there the sets are what
	// progression adds, so a count edited away from the one it reached has to
	// start again.
	setsPolicy := ""
	if mode == modeReps && !(last.Weight <= 0 && climbsReps(cm)) {
		setsPolicy = policy
	}
	restart := borrowed
	if last.Planned != nil && ownPlan {
		restart = planChanged(last.Planned, cm, setsPolicy)
	}
	if restart {
		w := why{Tpl: "Plan changed, so starting from your new target."}
		if borrowed {
			w = why{Tpl: "First time in this routine, so starting from its own target."}
		}
		// The weight holds at what was last lifted, unless the plan's own weight
		// is not the one the session was built from: the same edit that turned
		// 3 × 5 @ 100 into 3 × 10 @ 70 set 70, and 102.5 × 10 is a load never
		// lifted for those reps. A routine whose weight nobody touched still
		// carries the one it was created with, so there the history decides.
		var setWeight *float64
		if num0(cm["weight"]) > 0 && last.Planned != nil && jsNe(last.Planned["weight"], cm["weight"]) {
			setWeight = fp(num0(cm["weight"]))
		}
		if mode == modeTime {
			sec := num0(cm["sec"])
			if sec == 0 {
				sec = last.Goal
			}
			var secPtr *float64
			if sec != 0 {
				secPtr = fp(sec)
			}
			return prescription{Policy: policy, Kind: "hold", Weight: setWeight, Sec: secPtr, Why: w}
		}
		if setWeight == nil && last.Weight <= 0 && climbsReps(cm) {
			rp := num0(cm["reps"])
			var repsPtr *float64
			if rp != 0 {
				repsPtr = fp(rp)
			}
			return prescription{Policy: policy, Kind: "hold", Weight: fp(0), Reps: repsPtr, Why: w}
		}
		// A loaded lift logged at 0 had no weight typed in (see below): the
		// plan's, if it has one.
		heldWeight := setWeight
		if heldWeight == nil {
			if last.Weight > 0 {
				heldWeight = fp(last.Weight)
			} else if num0(cm["weight"]) > 0 {
				heldWeight = fp(num0(cm["weight"]))
			}
		}
		if triple {
			// The base sets, at the reps managed (as double progression aims), or
			// the bottom with a new weight. Sets added under the old plan say
			// nothing about the new set range.
			step := repStep(cm)
			aim := range3.repsMin
			if setWeight == nil {
				aim = math.Min(range3.reps, math.Max(range3.repsMin, snapReps(last.Low, step)+step))
			}
			return prescription{Policy: policy, Kind: "hold", Weight: heldWeight, Reps: fp(aim),
				Sets: fp(sets3Min), RowReps: startRows(aim), Why: w}
		}
		if policy == "double" || steady {
			step := repStep(cm)
			base := num0(cm["reps"])
			if base == 0 {
				base = last.Goal
			}
			if base == 0 {
				base = 10
			}
			rng := normalizeRepRange(base, cm["repsMin"], step)
			// A new weight starts at the bottom of the range, the way a raise
			// does: the reps managed were managed at another load.
			aim := rng.repsMin
			if setWeight == nil {
				aim = math.Min(rng.reps, math.Max(rng.repsMin, snapReps(last.Low, step)+step))
			}
			return prescription{Policy: policy, Kind: "hold", Weight: heldWeight, Reps: fp(aim), Why: w}
		}
		rp := num0(cm["reps"])
		var repsPtr *float64
		if rp != 0 {
			repsPtr = fp(rp)
		}
		return prescription{Policy: policy, Kind: "hold", Weight: heldWeight, Reps: repsPtr, Why: w}
	}

	stalls := stallCount(allSessions, policy)
	deloadAt := 3.0
	if v, ok := deloadAfter[policy]; ok {
		deloadAt = v
	}

	if mode == modeTime {
		if last.Ok {
			sec := last.Goal
			if sec == 0 {
				sec = num0(cm["sec"])
			}
			sec += inc
			return prescription{Policy: policy, Kind: "up", Sec: fp(sec),
				Why: why{Tpl: "Held every set for the full time. Target goes up by {0}s.", Args: []any{inc}}}
		}
		if float64(stalls) >= deloadAt {
			sec := last.Goal
			if sec == 0 {
				sec = num0(cm["sec"])
			}
			sec = deloadTo(sec, 5, deloadFactor)
			return prescription{Policy: policy, Kind: "deload", Sec: fp(sec),
				Why: why{Tpl: "Short {0} sessions in a row. Back off to {1}s and build up again.", Args: []any{stalls, sec}}}
		}
		sec := last.Goal
		if sec == 0 {
			sec = num0(cm["sec"])
		}
		var secPtr *float64
		if sec != 0 {
			secPtr = fp(sec)
		}
		return prescription{Policy: policy, Kind: "hold", Sec: secPtr,
			Why: why{Tpl: "Came up short last time. Same target again."}}
	}

	w := last.Weight
	// Bodyweight work carries no external load, so there is nothing to add or
	// take away — "deload your push-ups to 2.5 kg" is not advice. Progress in
	// reps instead. This runs ahead of the individual policies because it is
	// true for all of them. The trigger is work with no load to enter logged
	// without one (climbsReps): a dip done with a belt has a load to progress
	// and belongs on the normal policies.
	if w <= 0 && climbsReps(cm) {
		step := repStep(cm)
		rawGoal := last.Goal
		if rawGoal == 0 {
			rawGoal = num0(cm["reps"])
		}
		goal := rawGoal
		if step > 1 && rawGoal > 0 {
			goal = math.Max(step, snapReps(rawGoal, step))
		}
		// The set count this has reached: the plan's, or more once the ceiling
		// below added sets. Read off the last session's target, or the added set
		// lasted one session and the next clean one dropped back to the plan's
		// count (issue #33 means it to stay). Only a session that stamped its
		// plan can say so — this plan, or it would have restarted above.
		planSets := num0(cm["sets"])
		if planSets == 0 {
			planSets = 1
		}
		planSets = math.Max(1, planSets)
		reached := planSets
		if last.Planned != nil {
			reached = math.Max(planSets, num0(last.Target["sets"]))
		}
		var keepSets *float64
		if reached > planSets {
			keepSets = fp(reached)
		}
		if !last.Ok || rawGoal <= 0 {
			var repsPtr *float64
			if goal != 0 {
				repsPtr = fp(goal)
			}
			return prescription{Policy: policy, Kind: "hold", Weight: fp(0), Reps: repsPtr, Sets: keepSets,
				Why: why{Tpl: "Bodyweight: same target again until every set is clean."}}
		}
		// A ceiling turns "+1 rep forever" into a plan (issue #33). Past the top
		// of the range the reps go back to the bottom and a set is added instead,
		// which is how bodyweight work actually progresses once a set of 30
		// push-ups stops being a strength stimulus.
		top := num0(cm["repsMax"])
		if top > 0 && rawGoal >= top {
			sets := reached + 1
			rawBottom := math.Max(1, math.Min(jsOr(num0(cm["reps"]), top), top))
			bottom := rawBottom
			if step > 1 {
				bottom = math.Max(step, snapReps(rawBottom, step))
			}
			if sets <= maxBwSets {
				return prescription{Policy: policy, Kind: "up", Weight: fp(0), Reps: fp(bottom), Sets: fp(sets),
					Why: why{Tpl: "{0} reps in every set! Add a set and go back to {1}.", Args: []any{rawGoal, bottom}}}
			}
			// Out of sets worth adding: more volume is no longer the answer, load
			// or a harder variation is — and that is a decision for a person, not
			// a policy.
			return prescription{Policy: policy, Kind: "hold", Weight: fp(0), Reps: fp(goal), Sets: keepSets,
				Why: why{Tpl: "{0} sets of {1}. Time to add weight or try a harder variation.", Args: []any{sets - 1, goal}}}
		}
		// Unilateral work steps by two, so the total stays even and both sides
		// get the rep.
		return prescription{Policy: policy, Kind: "up", Weight: fp(0), Reps: fp(goal + step), Sets: keepSets,
			Why: why{Tpl: "Bodyweight: every rep last time, so go for {0} this time.", Args: []any{goal + step}}}
	}
	// A loaded lift logged at 0 had its weight never typed in — a quick-added
	// exercise starts at 0 kg. Climbing its reps as though it were a push-up
	// turned a 2 × 10 bench into 2 × 11, 12… There is nothing to progress from,
	// so it asks for the weight: the plan's, when it has one. Only a bar, a
	// bell, a stack or a sled gets here; an ab wheel at 0 climbed reps above.
	if w <= 0 {
		p := prescription{Policy: policy, Kind: "hold",
			Why: why{Tpl: "No weight logged last time. Enter what you lift and progression takes it from there."}}
		if num0(cm["weight"]) > 0 {
			p.Weight = fp(num0(cm["weight"]))
		}
		return p
	}

	// Epley deloads apply only to externally loaded rep work. Keep the
	// prescribed target from the session that stalled (falling back field-by-field
	// to the current config), while the logged weight remains the hard upper
	// bound for the selected candidate.
	epleyDeload := func() *prescription {
		// Epley reads load as the work done; on an assistance machine it is the
		// work taken away.
		if assisted {
			return nil
		}
		if mode != modeReps || (policy != "linear" && policy != "double" && policy != "steady") {
			return nil
		}
		previous := objOf(last.Target)
		if previous == nil {
			previous = map[string]any{}
		}
		target := copyMap(cm)
		for k, v := range previous {
			target[k] = v
		}
		if previous["weight"] == nil {
			target["weight"] = cm["weight"]
		}
		if previous["reps"] == nil {
			target["reps"] = cm["reps"]
		}
		if previous["repsMin"] == nil {
			target["repsMin"] = cm["repsMin"]
		}
		// The sets are always the plan's: a loaded lift never gets a set count
		// from progression, so an older one here can only be a plan since edited
		// — and would grow the session back.
		if cm["sets"] != nil {
			target["sets"] = cm["sets"]
		} else {
			target["sets"] = previous["sets"]
		}
		if previous["bodyweight"] == nil {
			target["bodyweight"] = cm["bodyweight"]
		}
		if previous["side"] == nil {
			target["side"] = cm["side"]
		}
		if previous["intensifier"] == nil {
			target["intensifier"] = cm["intensifier"]
		}
		// Rest-pause rows have burst reps rather than an independent rep
		// prescription. Warm-up rows are already removed by readSession;
		// bodyweight (including added-weight bodyweight) stays on the ordinary
		// non-load progression path.
		if isBw(target) || str(objOf(target["intensifier"])["type"]) == shapeRestpause {
			return nil
		}
		repsMinArg := any(nil)
		if policy == "double" || policy == "steady" {
			repsMinArg = target["repsMin"]
		}
		candidate := selectDeloadCandidate(deloadSelect{
			CurrentWeight: w, TargetWeight: target["weight"], TargetReps: target["reps"],
			Step: inc, Factor: deloadFactorOf(cm), Reps: target["reps"], RepsMin: repsMinArg,
			PerSide: isPerSide(target), Owned: owned,
		})
		if candidate == nil {
			return nil
		}
		held := candidate.Weight >= w
		tpl := "Stuck for {0} sessions. Epley deload to {1} {2} for {3} reps."
		if held {
			tpl = "Stuck for {0} sessions. Hold {1} {2} and use {3} reps."
		}
		p := prescription{Policy: policy, Kind: "deload",
			Weight: fp(candidate.Weight), Reps: fp(candidate.Reps),
			Target1RM: fp(candidate.Target1RM), DeloadFactor: fp(candidate.Factor),
			Why: why{Tpl: tpl, Args: []any{stalls, candidate.Weight, unit, candidate.Reps}}}
		if v := target["sets"]; v != nil {
			p.Sets = fp(num0(v))
		}
		return &p
	}

	if triple {
		top := range3.reps
		bottom := range3.repsMin
		setsMin, setsMax := sets3Min, sets3Max
		step := repStep(cm)
		rows := tripleRowsOf(&last.sessionRead, setsMin, setsMax, *range3)
		for k, r := range rows {
			if step > 1 {
				rows[k] = math.Max(bottom, math.Min(top, snapReps(r, step)))
			}
		}
		out := func(kind string, weight float64, next []float64, w why) prescription {
			return prescription{Policy: policy, Kind: kind, Weight: fp(weight), Reps: fp(next[0]),
				Sets: fp(float64(len(next))), RowReps: next, Why: w}
		}
		if float64(stalls) >= deloadAt {
			// Back to the start of a cycle at a lighter load. Epley picks it: the
			// estimated max from the stalled session's top aim, less the deload
			// factor, at the bottom of the range, on the weight grid and below
			// what was lifted. An assistance machine takes more help instead.
			dw := 0.0
			if !assisted {
				perSide := isPerSide(cm)
				target1RM, _ := deloadTarget1RMs(w, maxOf(rows), deloadFactorOf(cm), perSide)
				div := bottom
				if perSide {
					div = bottom / 2
				}
				ideal := target1RM / (1 + div/30)
				var grid []float64
				if owned != nil {
					grid = ownedAround(ideal, owned, w, true)
				} else {
					grid = positiveGridAround(ideal, inc, w, true)
				}
				if len(grid) > 0 {
					dw = grid[0]
					for _, b := range grid[1:] {
						if math.Abs(b-ideal) < math.Abs(dw-ideal) {
							dw = b
						}
					}
				}
			}
			if dw == 0 {
				dw = easier(w)
			}
			if assisted {
				return out("deload", dw, startRows(bottom), why{
					Tpl:  "Stuck for {0} sessions. Back to {1} {2} of help, start again at {3} sets of {4}.",
					Args: []any{stalls, dw, unit, setsMin, bottom}})
			}
			return out("deload", dw, startRows(bottom), why{
				Tpl:  "Stuck for {0} sessions. Deload to {1} {2} and start again at {3} sets of {4}.",
				Args: []any{stalls, dw, unit, setsMin, bottom}})
		}
		// Short of the aims: the same sets and reps again. Unlike double
		// progression nothing is cut, and an added set is not taken away; more
		// reps than before still counts (stallCount).
		if !last.Ok {
			if stalls == 0 {
				return out("hold", w, rows, why{Tpl: "Short of the target, but more reps than before. Same sets and reps again."})
			}
			return out("hold", w, rows, why{
				Tpl:  "Missed reps last time. Same sets and reps again ({0} of {1} to go).",
				Args: []any{deloadAt - float64(stalls), deloadAt}})
		}
		// Hit: read on from what was lifted, capped at the top, so reps beyond
		// the aim count.
		got := make([]float64, len(rows))
		for k, r := range rows {
			v := r
			if k < len(last.Reps) {
				v = math.Max(r, last.Reps[k])
			}
			got[k] = math.Min(top, v)
		}
		climb := func(v float64) float64 { return math.Min(top, math.Max(bottom, snapReps(v, step)+step)) }
		n := len(got)
		baseN := n
		if int(setsMin) < baseN {
			baseN = int(setsMin)
		}
		baseLow := math.Inf(1)
		for _, v := range got[:baseN] {
			if v < baseLow {
				baseLow = v
			}
		}
		if float64(n) <= setsMin && baseLow < top {
			aim := climb(baseLow)
			fillN := n
			if int(setsMin) > fillN {
				fillN = int(setsMin)
			}
			return out("hold", w, repeatF(aim, fillN), why{
				Tpl: "Same weight, aim for {0} reps in every set.", Args: []any{aim}})
		}
		active := got[n-1]
		if float64(n) > setsMin && active < top {
			aim := climb(active)
			next := make([]float64, 0, n)
			for k := 0; k < n-1; k++ {
				next = append(next, top)
			}
			next = append(next, aim)
			return out("hold", w, next, why{
				Tpl: "Same weight, aim for {0} reps on the last set.", Args: []any{aim}})
		}
		if float64(n) < setsMax {
			next := make([]float64, 0, n+1)
			for range got {
				next = append(next, top)
			}
			next = append(next, bottom)
			return out("up", w, next, why{
				Tpl: "{0} reps in every set! Add a set at {1} reps.", Args: []any{top, bottom}})
		}
		if topped(w) {
			return toppedOut(w, func(p *prescription) {
				p.Reps = fp(top)
				p.Sets = fp(float64(n))
				rowReps := repeatF(top, n)
				p.RowReps = rowReps
			})
		}
		up := harder(w, inc)
		by := inc
		if owned != nil {
			by = jsRound((up-w)*100) / 100
		}
		if assisted {
			return out("up", up, startRows(bottom), why{
				Tpl:  "Top of the range on all {0} sets. {1} {2} less help, back to {3} sets of {4}.",
				Args: []any{n, inc, unit, setsMin, bottom}})
		}
		return out("up", up, startRows(bottom), why{
			Tpl:  "Top of the range on all {0} sets. {1} {2} more, back to {3} sets of {4}.",
			Args: []any{n, by, unit, setsMin, bottom}})
	}

	if steady {
		top := rangeS.reps
		bottom := rangeS.repsMin
		step := repStep(cm)
		// The target the last session was held to, inside today's range: a
		// session from before the switch to this rule held to the top of the
		// range starts where it stands.
		aim := math.Min(top, math.Max(bottom, snapReps(jsOr(last.Goal, bottom), step)))
		if last.Ok && aim >= top {
			if topped(w) {
				return toppedOut(w, func(p *prescription) { p.Reps = fp(top) })
			}
			up := harder(w, inc)
			by := inc
			if owned != nil {
				by = jsRound((up-w)*100) / 100
			}
			if assisted {
				return prescription{Policy: policy, Kind: "up", Weight: fp(up), Reps: fp(bottom),
					Why: why{Tpl: "Top of the rep range in every set. {0} {1} less help, back to {2} reps.", Args: []any{inc, unit, bottom}}}
			}
			return prescription{Policy: policy, Kind: "up", Weight: fp(up), Reps: fp(bottom),
				Why: why{Tpl: "Top of the rep range in every set. {0} {1} more, back to {2} reps.", Args: []any{by, unit, bottom}}}
		}
		if last.Ok {
			next := math.Min(top, aim+step)
			return prescription{Policy: policy, Kind: "hold", Weight: fp(w), Reps: fp(next),
				Why: why{Tpl: "Every set hit {0}. Same weight, {1} reps this time.", Args: []any{aim, next}}}
		}
		if float64(stalls) >= deloadAt {
			if selected := epleyDeload(); selected != nil {
				return *selected
			}
			dw := easier(w)
			if assisted {
				return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Reps: fp(bottom),
					Why: why{Tpl: "Stuck for {0} sessions. Back to {1} {2} of help, then build up again.", Args: []any{stalls, dw, unit}}}
			}
			return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Reps: fp(bottom),
				Why: why{Tpl: "Stuck for {0} sessions. Deload to {1} {2}.", Args: []any{stalls, dw, unit}}}
		}
		return prescription{Policy: policy, Kind: "hold", Weight: fp(w), Reps: fp(aim),
			Why: why{Tpl: "Not every set reached {0} yet. Same weight and target again ({1} of {2} to go).", Args: []any{aim, deloadAt - float64(stalls), deloadAt}}}
	}

	if policy == "density" {
		start, floor := densityRestOf(S, cm)
		had := num0(last.Target["restSec"])
		if had <= 0 {
			had = start
		}
		rest := math.Min(start, math.Max(floor, had))
		if last.Ok && rest-densityStepConst >= floor {
			next := rest - densityStepConst
			return prescription{Policy: policy, Kind: "hold", Weight: fp(w), Rest: fp(next),
				Why: why{Tpl: "Every set clean. Same weight with {0}s less rest: {1}s.", Args: []any{densityStepConst, next}}}
		}
		if last.Ok {
			if topped(w) {
				return toppedOut(w, func(p *prescription) { p.Rest = fp(rest) })
			}
			up := harder(w, inc)
			by := inc
			if owned != nil {
				by = jsRound((up-w)*100) / 100
			}
			if assisted {
				return prescription{Policy: policy, Kind: "up", Weight: fp(up), Rest: fp(start),
					Why: why{Tpl: "Clean at your shortest rest. {0} {1} less help, rest back to {2}s.", Args: []any{inc, unit, start}}}
			}
			return prescription{Policy: policy, Kind: "up", Weight: fp(up), Rest: fp(start),
				Why: why{Tpl: "Clean at your shortest rest. {0} {1} more, rest back to {2}s.", Args: []any{by, unit, start}}}
		}
		// Missing reps on short rest is the rest talking, so a stall gives the
		// rest back, not the weight.
		if float64(stalls) >= deloadAt && rest < start {
			back := math.Min(start, rest+2*densityStepConst)
			return prescription{Policy: policy, Kind: "deload", Weight: fp(w), Rest: fp(back),
				Why: why{Tpl: "Stuck for {0} sessions. Same weight with more rest: {1}s.", Args: []any{stalls, back}}}
		}
		if float64(stalls) >= deloadAt {
			dw := easier(w)
			if assisted {
				return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Rest: fp(start),
					Why: why{Tpl: "Stuck for {0} sessions. Back to {1} {2} of help, then build up again.", Args: []any{stalls, dw, unit}}}
			}
			return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Rest: fp(start),
				Why: why{Tpl: "Stuck for {0} sessions. Deload to {1} {2}.", Args: []any{stalls, dw, unit}}}
		}
		return prescription{Policy: policy, Kind: "hold", Weight: fp(w), Rest: fp(rest),
			Why: why{Tpl: "Missed reps last time. Same weight and rest again ({0} of {1} to go).", Args: []any{deloadAt - float64(stalls), deloadAt}}}
	}

	if policy == "double" {
		step := repStep(cm)
		base := num0(cm["reps"])
		if base == 0 {
			base = last.Goal
		}
		if base == 0 {
			base = 10
		}
		rng := normalizeRepRange(base, cm["repsMin"], step)
		top := rng.reps
		bottom := rng.repsMin
		// `last.ok` only means "matched whatever was recorded as this session's
		// target" — and that target can sit below the top of the range: the
		// bottom stamped after a raise, or a count from before the exercise moved
		// to double progression. Hitting it is compliance with that session, not
		// "reached the top". Double progression must not add weight until every
		// set actually reaches the top of the range (issue #278).
		if last.Ok && last.Low >= top {
			if topped(w) {
				return toppedOut(w, func(p *prescription) { p.Reps = fp(top) })
			}
			up := harder(w, inc)
			// Over owned bells the step is whatever the next one is: 9 → 11 is
			// 2 kg, 18 → 19 is 1.
			by := inc
			if owned != nil {
				by = jsRound((up-w)*100) / 100
			}
			if assisted {
				return prescription{Policy: policy, Kind: "up", Weight: fp(up), Reps: fp(bottom),
					Why: why{Tpl: "Top of the rep range in every set. {0} {1} less help, back to {2} reps.", Args: []any{inc, unit, bottom}}}
			}
			return prescription{Policy: policy, Kind: "up", Weight: fp(up), Reps: fp(bottom),
				Why: why{Tpl: "Top of the rep range in every set. {0} {1} more, back to {2} reps.", Args: []any{by, unit, bottom}}}
		}
		if float64(stalls) >= deloadAt {
			if selected := epleyDeload(); selected != nil {
				return *selected
			}
			dw := easier(w)
			if assisted {
				return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Reps: fp(bottom),
					Why: why{Tpl: "Stuck for {0} sessions. Back to {1} {2} of help, then build up again.", Args: []any{stalls, dw, unit}}}
			}
			return prescription{Policy: policy, Kind: "deload", Weight: fp(dw), Reps: fp(bottom),
				Why: why{Tpl: "Stuck for {0} sessions. Deload to {1} {2}.", Args: []any{stalls, dw, unit}}}
		}
		aim := math.Min(top, math.Max(bottom, snapReps(last.Low, step)+step))
		return prescription{Policy: policy, Kind: "hold", Weight: fp(w), Reps: fp(aim),
			Why: why{Tpl: "Same weight, aim for {0} reps this time.", Args: []any{aim}}}
	}

	// linear + greyskull
	if last.Ok {
		// Greyskull's final set is taken to failure: double the target reps
		// there and you have earned a double jump.
		dbl := policy == "greyskull" && last.Goal > 0 && last.Amrap >= last.Goal*2
		if topped(w) {
			return toppedOut(w, nil)
		}
		stepAmount := inc
		if dbl {
			stepAmount = inc * 2
		}
		up := harder(w, stepAmount)
		// Over owned bells the jump is the distance to the bell it lands on.
		stepShown := stepAmount
		if owned != nil {
			stepShown = jsRound((up-w)*100) / 100
		}
		if dbl {
			return prescription{Policy: policy, Kind: "up", Weight: fp(up),
				Why: why{Tpl: "Last set hit {0} reps, twice the target! Take a double jump of {1} {2}.", Args: []any{last.Amrap, stepShown, unit}}}
		}
		if assisted {
			return prescription{Policy: policy, Kind: "up", Weight: fp(up),
				Why: why{Tpl: "Every rep last time. {0} {1} less help.", Args: []any{stepShown, unit}}}
		}
		return prescription{Policy: policy, Kind: "up", Weight: fp(up),
			Why: why{Tpl: "Every rep last time. {0} {1} more.", Args: []any{stepShown, unit}}}
	}
	if float64(stalls) >= deloadAt {
		if selected := epleyDeload(); selected != nil {
			return *selected
		}
		dw := easier(w)
		if assisted {
			return prescription{Policy: policy, Kind: "deload", Weight: fp(dw),
				Why: why{Tpl: "Missed reps. {0} {1} of help while you build back up.", Args: []any{dw, unit}}}
		}
		if stalls > 1 {
			return prescription{Policy: policy, Kind: "deload", Weight: fp(dw),
				Why: why{Tpl: "Missed reps {0} sessions running. Reset to {1} {2} and work back up.", Args: []any{stalls, dw, unit}}}
		}
		return prescription{Policy: policy, Kind: "deload", Weight: fp(dw),
			Why: why{Tpl: "Missed reps. Reset to {0} {1} and work back up.", Args: []any{dw, unit}}}
	}
	return prescription{Policy: policy, Kind: "hold", Weight: fp(w),
		Why: why{Tpl: "Missed reps last time. Same weight again ({0} of {1} to go).", Args: []any{deloadAt - float64(stalls), deloadAt}}}
}

// maxOf is Math.max(...rows).
func maxOf(rows []float64) float64 {
	m := math.Inf(-1)
	for _, v := range rows {
		if v > m {
			m = v
		}
	}
	if math.IsInf(m, -1) {
		return 0
	}
	return m
}

// ladderPrescription is progression.ts ladderPrescription: the skill ladder
// (lib/ladders.js). Reps climb one at a time while every set is clean, at the
// top of the range every set has to hit it, and then the plan names the next
// rung (`next`, an exercise id) for the workout to offer. The reps start at the
// bottom on the new rung (a new exercise has its own history). No deload: a
// missed session just repeats. A weighted rung (a belt, a vest) keeps its
// weight; nothing here ever adds any.
func ladderPrescription(S any, cm map[string]any, last *session, policy string) prescription {
	// Per-side work steps by two, so the total stays even and each side gets
	// whole reps.
	k := repStep(cm)
	repsArg := jsOr(num0(cm["reps"]), ladderTop)
	repsMinArg := cm["repsMin"]
	if repsMinArg == nil {
		repsMinArg = math.Min(ladderBottom, math.Max(1, repsArg-1))
	}
	rng := normalizeRepRange(repsArg, repsMinArg, k)
	var weight *float64
	if last != nil && last.Weight > 0 {
		weight = fp(last.Weight)
	}
	if last == nil {
		return prescription{Policy: policy, Kind: "first", Reps: fp(rng.repsMin),
			RowReps: repeatF(rng.repsMin, int(math.Max(1, num0(cm["sets"])))),
			Why:     why{Tpl: "Nothing logged yet, so this session sets the baseline."}}
	}
	// An odd goal (stamped before this step, or from a plain range) rounds down
	// to a whole pair.
	goal := math.Max(rng.repsMin, math.Min(rng.reps, math.Floor(jsOr(last.Goal, rng.repsMin)/k)*k))
	if !last.Ok {
		return prescription{Policy: policy, Kind: "hold", Weight: weight, Reps: fp(goal),
			Why: why{Tpl: "Not every set made {0} yet. Same again.", Args: []any{goal}}}
	}
	if goal >= rng.reps {
		if next := nextRung(S, str(cm["id"])); next != "" {
			return prescription{Policy: policy, Kind: "ladder", Weight: weight, Reps: fp(rng.reps), Next: next,
				Why: why{Tpl: "Every set at {0}. You’re ready for the next rung.", Args: []any{rng.reps}}}
		}
		return prescription{Policy: policy, Kind: "hold", Weight: weight, Reps: fp(rng.reps),
			Why: why{Tpl: "Top of the ladder. Add weight, slow the tempo or make your own next rung."}}
	}
	return prescription{Policy: policy, Kind: "up", Weight: weight, Reps: fp(goal + k),
		Why: why{Tpl: "Every set hit {0}. One more rep each.", Args: []any{goal}}}
}

// undulatingPrescription is progression.ts undulatingPrescription: the
// undulating day's prescription, or false to fall back to the shared rules:
// nothing loaded yet (a bodyweight lift climbs reps, a first session sets the
// baseline) or an assistance machine, whose "max" would be the help it gives.
func undulatingPrescription(S any, cm map[string]any, policy string, inc float64, unit string, owned []float64, assisted bool) (prescription, bool) {
	if assisted {
		return prescription{}, false
	}
	var all []session
	for _, s := range sessionsFor(S, str(cm["id"]), cm, nil) {
		if s.Mode == modeReps {
			all = append(all, s)
		}
	}
	reads := sessionReadsOf(all)
	day := dupDayIndex(reads)
	reps := dupReps(cm, dupDays[day])
	perSide := isPerSide(cm)
	max, hasMax := recentEstimatedMax(reads, perSide, dupLookback)
	if !(hasMax && max > 0) {
		lastW := 0.0
		if len(all) > 0 {
			lastW = all[len(all)-1].Weight
		}
		if len(all) > 0 && !(lastW > 0) {
			return prescription{}, false
		}
		return prescription{Policy: policy, Kind: "first", Dup: &day, Reps: fp(reps),
			Why: why{Tpl: "Nothing logged yet, so this session sets the baseline."}}, true
	}
	div := reps
	if perSide {
		div = reps / 2
	}
	ideal := max / (1 + (div+dupRir)/30)
	var weight float64
	if owned != nil {
		maxOwned := owned[0]
		for _, x := range owned {
			if x > maxOwned {
				maxOwned = x
			}
		}
		near := ownedAround(ideal, owned, maxOwned, false)
		if len(near) > 0 {
			weight = near[0]
			for _, x := range near[1:] {
				if math.Abs(x-ideal) < math.Abs(weight-ideal) {
					weight = x
				}
			}
		} else {
			weight = owned[0]
		}
	} else {
		weight = math.Max(inc, snapWeight(ideal, inc))
	}
	// Compared with the last session of the same kind of day: that is what "up"
	// means here.
	prevW, hasPrev := 0.0, false
	for i := len(all) - 1; i >= 0; i-- {
		if d, ok := num(objOf(all[i].Target)["dup"]); ok && d == float64(day) && all[i].Weight > 0 {
			prevW, hasPrev = all[i].Weight, true
			break
		}
	}
	kind := "hold"
	if hasPrev && weight > prevW+1e-9 {
		kind = "up"
	}
	tpl := "Medium day: {0} reps at {1} {2}, from your estimated max of {3} {2}."
	if day == 1 {
		tpl = "Heavy day: {0} reps at {1} {2}, from your estimated max of {3} {2}."
	} else if day == 2 {
		tpl = "Light day: {0} reps at {1} {2}, from your estimated max of {3} {2}."
	}
	return prescription{Policy: policy, Kind: kind, Dup: &day, Weight: fp(weight), Reps: fp(reps),
		Why: why{Tpl: tpl, Args: []any{reps, weight, unit, round1(max)}}}, true
}

// tmWeekFor is progression.ts tmWeekFor: where a slot's training-max rule
// stands next session, for its routine row (history.ts exLine `at`): the 5/3/1
// week. An empty map when the rule is not wendler or the slot has no id.
func tmWeekFor(S any, cfg any) map[string]any {
	cm := objOf(cfg)
	if cm == nil || str(cm["prog"]) != "wendler" || str(cm["id"]) == "" {
		return map[string]any{}
	}
	var repsOnly []session
	for _, s := range sessionsFor(S, str(cm["id"]), cm, nil) {
		if s.Mode == modeReps {
			repsOnly = append(repsOnly, s)
		}
	}
	return map[string]any{"wk": float64(wendlerWeekNext(cm, tmReadsOf(repsOnly)))}
}

// tmAtFor is progression.ts tmAtFor: where a slot's training-max rule stands
// next session and on which training max, for its routine row and the
// printout (history.ts exLine `at`): the week or phase and the TM the workout
// will build on (tmPrescription), so an empty Training max reads as the one
// derived from your best e1RM or your last session, "3 × 5+ · TM 70 kg". `tmU`
// is the profile's unit, the TM's own. Just the week when there is no TM to
// work from yet (nothing in the plan, no history, no 1RM).
func tmAtFor(S any, cfg any, routine any) map[string]any {
	cm := objOf(cfg)
	if cm == nil || str(cm["id"]) == "" || !isTmPolicy(str(cm["prog"])) || modeOf(cm) != modeReps {
		return map[string]any{}
	}
	p := nextPrescription(S, cm, routine)
	if p.Tm == nil || !(num0(*p.Tm) > 0) {
		return tmWeekFor(S, cm)
	}
	unit := str(objOf(S)["unit"])
	if unit == "" {
		unit = "kg"
	}
	out := map[string]any{"tm": *p.Tm, "tmU": unit}
	if p.Wk != nil {
		out["wk"] = float64(*p.Wk)
	}
	if p.Ph != "" {
		out["ph"] = p.Ph
	}
	return out
}

// tmPrescription is progression.ts tmPrescription: a training-max rule's
// prescription, or the first session's baseline when there is no TM yet
// (nothing in the plan, no stamped session, no estimated 1RM). An assistance
// machine has no training max to speak of: its "load" is the help it gives.
func tmPrescription(S any, cm map[string]any, policy string, inc float64, unit string, owned []float64, assisted bool) prescription {
	if assisted {
		return prescription{Policy: policy, Kind: "off"}
	}
	var sessions []session
	for _, s := range sessionsFor(S, str(cm["id"]), cm, nil) {
		if s.Mode == modeReps {
			sessions = append(sessions, s)
		}
	}
	stride := repStep(cm)
	var best any
	if id := str(cm["id"]); id != "" {
		if b, ok := best1RM(S, id, defaultFormula, ""); ok {
			best = b.Est
		}
	}
	reads := tmReadsOf(sessions)
	var plan tmPlan
	var ok bool
	if policy == "wendler" {
		plan, ok = wendlerPrescription(cm, reads, best, inc, unit, owned, stride)
	} else {
		rng := normalizeRepRange(jsOr(num0(cm["reps"]), 12), cm["repsMin"], stride)
		plan, ok = accumulationPrescription(cm, reads, best, inc, unit, owned, stride, rng)
	}
	if !ok {
		return prescription{Policy: policy, Kind: "first",
			Why: why{Tpl: "Nothing logged yet, so this session sets the baseline."}}
	}
	p := prescription{Policy: policy, Kind: plan.Kind,
		Weight: fp(plan.Weight), Reps: fp(plan.Reps), Sets: fp(plan.Sets),
		RowReps: plan.RowReps, RowWeights: plan.RowWeights, Tm: fp(plan.TM), Why: plan.Why}
	if plan.WK != nil {
		p.Wk = plan.WK
	}
	if plan.Ph != "" {
		p.Ph = plan.Ph
	}
	anyAmrap := false
	for _, a := range plan.RowAmrap {
		if a {
			anyAmrap = true
		}
	}
	if anyAmrap {
		p.RowAmrap = plan.RowAmrap
	}
	return p
}

// applyPrescription is progression.ts applyPrescription: apply a prescription
// to freshly built sets. Only the fields the policy actually decided are
// touched, and only on sets that have not been logged yet. `step` is the
// loading step the warm-ups ramp on — a number, the dumbbells owned, or a
// plate grid (session-start.js hands it the ramp, which may be a list);
// `floor` is the lift's bar (barFloor), which the re-ramped warm-ups never go
// under. `assisted` (isAssisted): an assistance machine, whose warm-ups ramp
// down from more help instead.
func applyPrescription(sets []any, p *prescription, step any, floor float64, assisted bool) []any {
	// A first session has nothing to prescribe from, except triple progression's
	// start of a cycle.
	if p == nil || p.Kind == "off" || (p.Kind == "first" && p.RowReps == nil) {
		return sets
	}
	out := make([]any, len(sets))
	copy(out, sets)
	for i, s := range sets {
		sm := objOf(s)
		// Never rewrite a logged set (a ticked warm-up falling through here would
		// be the data-loss the cascade fix removed, two files over). The
		// prescription speaks to the work rows; an open warm-up only follows the
		// reps or the hold it settled on, because insertWarmupRow copied those
		// from the work row before the policy had spoken. Its weight is re-ramped
		// last.
		if sm != nil && jsTruth(sm["done"]) {
			continue
		}
		if isWarmupRow(s) {
			if p.Reps != nil && sm != nil && sm["r"] != nil {
				nr := copyMap(sm)
				nr["r"] = *p.Reps
				out[i] = nr
			} else if p.Sec != nil && sm != nil && sm["sec"] != nil {
				nr := copyMap(sm)
				nr["sec"] = *p.Sec
				out[i] = nr
			}
			continue
		}
		if isSideSet(s) {
			sides := objOf(sm["sides"])
			newSides := map[string]any{}
			for _, side := range []string{"L", "R"} {
				row := objOf(sides[side])
				if row != nil && jsTruth(row["done"]) {
					newSides[side] = row
					continue
				}
				nr := copyMap(row)
				if p.Weight != nil {
					nr["w"] = *p.Weight
				}
				if p.Reps != nil {
					nr["r"] = splitSideReps(side, *p.Reps)
				}
				newSides[side] = nr
			}
			nr := copyMap(sm)
			nr["sides"] = newSides
			out[i] = syncSideAggregate(nr)
			continue
		}
		nr := copyMap(sm)
		if p.Weight != nil {
			nr["w"] = *p.Weight
		}
		if p.Reps != nil {
			nr["r"] = *p.Reps
		}
		if p.Sec != nil {
			nr["sec"] = *p.Sec
		}
		out[i] = nr
	}
	// A policy that decided on a set count gets to grow the list — bodyweight
	// progression adds a set where a barbell would have added a plate. Only ever
	// upwards, and only by copying a row that is already there: a session in
	// progress must not lose a set it has logged.
	workCount := 0
	var seed any
	for _, s := range out {
		if !isWarmupRow(s) {
			workCount++
			seed = s
		}
	}
	if p.Sets != nil && num0(*p.Sets) > float64(workCount) {
		// An all-warm-up entry has no work row to seed growth from — growing
		// warm-up copies would both invent work and never terminate the loop.
		// Leave the entry untouched.
		if workCount == 0 {
			return rerampWarmups(out, step, floor, assisted, nil)
		}
		// A freshly appended row hasn't been performed, so it never inherits a
		// seed's already-logged drops/clusters — that would invent extra work the
		// row never actually did. Its `type` is kept: that's the exercise's plan
		// (every set is a drop-set/rest-pause), not something this particular row
		// logged.
		plainSeed := copyMap(objOf(seed))
		delete(plainSeed, "drops")
		delete(plainSeed, "clusters")
		for countWorkRows(out) < int(num0(*p.Sets)) {
			if isSideSet(seed) {
				w := num0(objOf(seed)["w"])
				if p.Weight != nil {
					w = *p.Weight
				}
				r := num0(objOf(seed)["r"])
				if p.Reps != nil {
					r = *p.Reps
				}
				out = append(out, makeSideSet(map[string]any{"w": w, "r": r}))
			} else {
				nr := copyMap(plainSeed)
				nr["done"] = false
				out = append(out, nr)
			}
		}
	}
	// Triple progression's per-set aims, one per open work row in order (the rows
	// grown above included). A logged row keeps what it logged.
	if p.RowReps != nil {
		k := -1
		for i := range out {
			if isWarmupRow(out[i]) {
				continue
			}
			k++
			if k >= len(p.RowReps) {
				continue
			}
			r := p.RowReps[k]
			sm := objOf(out[i])
			if sm != nil && jsTruth(sm["done"]) {
				continue
			}
			if !(r > 0) {
				continue
			}
			if isSideSet(out[i]) {
				sides := objOf(sm["sides"])
				newSides := map[string]any{}
				for _, side := range []string{"L", "R"} {
					row := objOf(sides[side])
					if row != nil && jsTruth(row["done"]) {
						newSides[side] = row
						continue
					}
					nr := copyMap(row)
					nr["r"] = splitSideReps(side, r)
					newSides[side] = nr
				}
				nr := copyMap(sm)
				nr["sides"] = newSides
				out[i] = syncSideAggregate(nr)
			} else {
				nr := copyMap(sm)
				nr["r"] = r
				out[i] = nr
			}
		}
	}
	// A training-max rule's weight per row (lib/training-max.ts), one per open
	// work row in order.
	if p.RowWeights != nil {
		k := -1
		for i := range out {
			if isWarmupRow(out[i]) {
				continue
			}
			k++
			if k >= len(p.RowWeights) {
				continue
			}
			w := p.RowWeights[k]
			sm := objOf(out[i])
			if sm != nil && jsTruth(sm["done"]) {
				continue
			}
			if !(w > 0) {
				continue
			}
			if isSideSet(out[i]) {
				sides := objOf(sm["sides"])
				newSides := map[string]any{}
				for _, side := range []string{"L", "R"} {
					row := objOf(sides[side])
					if row != nil && jsTruth(row["done"]) {
						newSides[side] = row
						continue
					}
					nr := copyMap(row)
					nr["w"] = w
					newSides[side] = nr
				}
				nr := copyMap(sm)
				nr["sides"] = newSides
				out[i] = syncSideAggregate(nr)
			} else {
				nr := copyMap(sm)
				nr["w"] = w
				out[i] = nr
			}
		}
	}
	// Last, because the work rows now carry their final weight: the warm-up block
	// ramps toward what you are actually about to lift, not toward what you
	// lifted last time.
	return rerampWarmups(out, step, floor, assisted, nil)
}

func countWorkRows(rows []any) int {
	n := 0
	for _, s := range rows {
		if !isWarmupRow(s) {
			n++
		}
	}
	return n
}
