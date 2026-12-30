// Estimated one-rep max (issue #18, extended issue #155).
//
// Deliberately knows nothing about the exercise database: an estimate needs a
// weight AND a rep count, and only reps-mode sets carry both. Cardio sets
// ({min, speed}) and timed sets ({sec, w}) therefore drop out of every scan
// here on their own — there is no exercise-type check to keep in sync.
//
// Formulas are submaximal-load estimators. Epley is the default because it is
// the one most lifters have seen; all of them agree closely at low reps and
// diverge as reps rise, which is exactly why REP_CAP exists. The weighted
// ensemble (issue #155) blends seven formulas plus an RIR %1RM map to produce
// a more stable estimate at higher rep ranges.
//
// Not ported (UI only, no tool reads them): e1rmSpread and
// calculate1RMAccuracy.
package opengym

import (
	"math"
)

// repCap is onerm.ts REP_CAP: above this many reps an individual formula says
// more about work capacity than maximal strength, and the formulas disagree by
// double digits. Refusing to guess beats printing a fantasy.
const repCap = 12

// weightedRepCap is onerm.ts WEIGHTED_REP_CAP: the weighted ensemble can
// tolerate slightly higher reps because the blend cancels individual-formula
// drift — but it still has a ceiling.
const weightedRepCap = 15

// oneRmFn is one formula: weight × reps → the estimate.
type oneRmFn func(w, r float64) float64

// formulaOrder is FORMULAS' key order (the ensemble iterates it; floating
// point addition is not associative, so the order is part of the contract).
var formulaOrder = []string{"epley", "brzycki", "lombardi", "oconner", "mayhew", "wathan", "lander"}

// formulas is onerm.ts FORMULAS.
var formulas = map[string]oneRmFn{
	"epley":    func(w, r float64) float64 { return w * (1 + r/30) },
	"brzycki":  func(w, r float64) float64 { return w * 36 / (37 - r) },
	"lombardi": func(w, r float64) float64 { return w * math.Pow(r, 0.1) },
	"oconner":  func(w, r float64) float64 { return w * (1 + r/40) },
	"mayhew":   func(w, r float64) float64 { return (w * 100) / (52.2 + 41.9*math.Exp(-0.055*r)) },
	"wathan":   func(w, r float64) float64 { return (w * 100) / (48.8 + 53.8*math.Exp(-0.075*r)) },
	"lander":   func(w, r float64) float64 { return (w * 100) / (101.3 - 2.67123*r) },
}

// defaultFormula is onerm.ts DEFAULT_FORMULA.
const defaultFormula = "epley"

// formulaNames is onerm.ts FORMULA_NAMES: names as the formulas' authors are
// known, so not translated. 'weighted' blends all seven.
var formulaNames = map[string]string{
	"epley": "Epley", "brzycki": "Brzycki", "lombardi": "Lombardi", "oconner": "O’Conner",
	"mayhew": "Mayhew", "wathan": "Wathan", "lander": "Lander",
}

// formulaOf is onerm.ts formulaOf: the formula a profile picked in Settings
// (Discord "toggle which 1RM formula to use"). Anything this build does not
// know reads as the default, so an older or newer device can't break it.
func formulaOf(S any) string {
	f, _ := objOf(S)["oneRmFormula"].(string)
	if f == "weighted" {
		return f
	}
	if _, ok := formulas[f]; ok {
		return f
	}
	return defaultFormula
}

// rirPct is onerm.ts RIR_PCT: the RIR %1RM map (Mike Tuchscherer / RTS
// scale). Index 0 = 1 rep to failure, index 14 = 15 reps to failure.
var rirPct = []float64{
	100, 95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9,
	71.7, 69.5, 67.5, 65.5, 63.6,
}

// rirEstimate is onerm.ts rirEstimate.
func rirEstimate(w, effectiveReps float64) float64 {
	idx := int(math.Min(math.Max(math.Round(effectiveReps)-1, 0), float64(len(rirPct)-1)))
	return (w * 100) / rirPct[idx]
}

// ensembleWeight is onerm.ts WEIGHTS: a_i the absolute reliability; v_i(r) the
// variable attenuation as effective reps rise. weight_i(r) = a_i * v_i(r).
type ensembleWeight struct {
	a float64
	v func(r float64) float64
}

var ensembleWeights = map[string]ensembleWeight{
	"epley": {a: 0.95, v: func(r float64) float64 {
		if r <= 6 {
			return 1
		}
		return math.Max(0.4, 1-(r-6)*0.12)
	}},
	"brzycki": {a: 1.10, v: func(r float64) float64 {
		if r <= 8 {
			return 1
		}
		return math.Max(0.3, 1-(r-8)*0.18)
	}},
	"lombardi": {a: 0.85, v: func(r float64) float64 {
		if r <= 5 {
			return 1
		}
		return math.Max(0.4, 1-(r-5)*0.10)
	}},
	"oconner": {a: 0.90, v: func(r float64) float64 {
		if r <= 6 {
			return 1
		}
		return math.Max(0.4, 1-(r-6)*0.12)
	}},
	"mayhew": {a: 0.95, v: func(r float64) float64 {
		if r <= 8 {
			return 1
		}
		return math.Max(0.5, 1-(r-8)*0.10)
	}},
	"wathan": {a: 0.90, v: func(r float64) float64 {
		if r <= 7 {
			return 1
		}
		return math.Max(0.4, 1-(r-7)*0.12)
	}},
	"lander": {a: 0.85, v: func(r float64) float64 {
		if r <= 7 {
			return 1
		}
		return math.Max(0.35, 1-(r-7)*0.15)
	}},
	"rir": {a: 1.00, v: func(r float64) float64 {
		if r <= 10 {
			return 1
		}
		return math.Max(0.4, 1-(r-10)*0.15)
	}},
}

// weightedEstimate is onerm.ts weightedEstimate: the weighted average of all
// formula estimates and the RIR %1RM map. Exported unrounded so internal
// consumers keep the precise blend; the public estimate1RM() applies display
// rounding.
func weightedEstimate(w, effectiveReps float64) float64 {
	total, wsum := 0.0, 0.0
	for _, name := range formulaOrder {
		wt := ensembleWeights[name].a * ensembleWeights[name].v(effectiveReps)
		total += formulas[name](w, effectiveReps) * wt
		wsum += wt
	}
	rirWt := ensembleWeights["rir"].a * ensembleWeights["rir"].v(effectiveReps)
	total += rirEstimate(w, effectiveReps) * rirWt
	wsum += rirWt
	return total / wsum
}

// estimate1RM is onerm.ts estimate1RM: an estimate from one set. false for
// anything it cannot honestly answer: missing/zero/negative load, no reps,
// non-finite input, or more reps than the cap. A single rep to failure is not
// an estimate — it is the measurement — and comes back unchanged.
func estimate1RM(w, r any, formula string, rir any) (float64, bool) {
	weight, okW := num(w)
	reps, okR := num(r)
	if !okW || !okR || weight != weight || reps != reps || math.IsInf(weight, 0) || math.IsInf(reps, 0) {
		return 0, false
	}
	if weight <= 0 || reps < 1 {
		return 0, false
	}
	validRir := false
	rirVal := 0.0
	if rir != nil {
		if f, ok := num(rir); ok && f >= 0 {
			validRir, rirVal = true, f
		}
	}

	// r === 1, no RIR or RIR 0 → measurement, not estimate
	if reps == 1 && (!validRir || rirVal == 0) {
		return jsRound(weight*10) / 10, true
	}

	if formula == "weighted" {
		effectiveReps := reps
		if validRir {
			effectiveReps += rirVal
		}
		if effectiveReps > weightedRepCap {
			return 0, false
		}
		est := weightedEstimate(weight, effectiveReps)
		if !(est > 0) || math.IsInf(est, 0) {
			return 0, false
		}
		return jsRound(est*10) / 10, true
	}

	if reps > repCap {
		return 0, false
	}
	fn, ok := formulas[formula]
	if !ok {
		fn = formulas[defaultFormula]
	}
	est := weight
	if reps != 1 {
		est = fn(weight, math.Round(reps))
	}
	if !(est > 0) || math.IsInf(est, 0) {
		return 0, false
	}
	return jsRound(est*10) / 10, true
}

// oneRmRange is estimate1RMRange's answer: the spread of the readings behind
// the estimate.
type oneRmRange struct {
	Low  float64
	Mid  float64
	High float64
}

// estimate1RMRange is onerm.ts estimate1RMRange: the same estimate with the
// spread of the eight readings behind it (seven formulas and the RIR map) at
// the same effective reps. A single rep to failure is a measurement, so it has
// no spread. The RIR only widens the blend's reps, the way estimate1RM() reads
// it; a named formula ignores it there too.
func estimate1RMRange(w, r any, formula string, rir any) (oneRmRange, bool) {
	mid, ok := estimate1RM(w, r, formula, rir)
	if !ok {
		return oneRmRange{}, false
	}
	reps := math.Round(num0(r))
	if formula == "weighted" {
		reps = num0(r)
		if rir != nil {
			if f, ok := num(rir); ok && f > 0 {
				reps += f
			}
		}
	}
	if reps <= 1 {
		return oneRmRange{Low: mid, Mid: mid, High: mid}, true
	}
	weight := num0(w)
	round := func(x float64) float64 { return jsRound(x*10) / 10 }
	readings := make([]float64, 0, len(formulaOrder)+1)
	for _, name := range formulaOrder {
		readings = append(readings, formulas[name](weight, reps))
	}
	readings = append(readings, rirEstimate(weight, reps))
	low, high := math.Inf(1), math.Inf(-1)
	for _, x := range readings {
		low = math.Min(low, x)
		high = math.Max(high, x)
	}
	return oneRmRange{
		Low:  math.Min(round(low), mid),
		Mid:  mid,
		High: math.Max(round(high), mid),
	}, true
}

// bestSet is onerm.ts BestSet: the best estimate one entry holds.
type bestSet struct {
	Est float64
	W   float64
	R   float64
}

// oneRmRepsOf is onerm.ts oneRmRepsOf: the reps a logged row proves for a
// one-rep max. A rest-pause row's own `r` is the whole total, bursts included,
// so a rest-pause row counts the set in front of its bursts (the activation
// set), and a cluster set its biggest mini-set, since every mini-set is at the
// same weight with a rest between. Any other row counts its reps as they are.
func oneRmRepsOf(set any, reps any) float64 {
	sm := objOf(set)
	if sm == nil {
		sm = map[string]any{}
	}
	total := num0(reps)
	if reps == nil {
		total = num0(sm["r"])
	}
	clusters := clustersOf(sm)
	if len(clusters) == 0 {
		return total
	}
	var parts []float64
	biggest := 0.0
	sum := 0.0
	for _, c := range clusters {
		r := num0(objOf(c)["r"])
		parts = append(parts, r)
		sum += r
		if r > biggest {
			biggest = r
		}
	}
	if jsStrictBool(sm["cluster"]) {
		return jsOr(minF(total, biggest), total)
	}
	before := total - sum
	if before > 0 {
		return before
	}
	return jsOr(minF(total, biggest), total)
}

// minF and jsOr are the app's Math.min and `||` over two numbers: 0 reads as
// "fall back to the other one".
func minF(a, b float64) float64 { return math.Min(a, b) }

func jsOr(x, fallback float64) float64 {
	if x == 0 {
		return fallback
	}
	return x
}

// bestSetOf is onerm.ts bestSetOf: the best estimate out of one workout
// entry's completed sets. `topW` is ignored on purpose: it records the working
// weight a user confirmed after the exercise, with no rep count attached, so
// it cannot produce an estimate.
func bestSetOf(entry any, formula string) (bestSet, bool) {
	em := objOf(entry)
	if em == nil {
		em = map[string]any{}
	}
	// An assistance machine has no one-rep max to estimate: the load is the
	// help you were given, so Epley on it would rise as you got weaker and
	// call that a record (issue #232).
	if jsStrictBool(objOf(em["target"])["assisted"]) || isAssistedOf(em) || isAssistedOf(em["id"]) {
		return bestSet{}, false
	}
	var best *bestSet
	for _, item := range metricRowsForEntry(em, "reps") {
		s := objOf(item)
		if s == nil {
			continue
		}
		var sets []any
		if isSideSet(s) {
			for _, side := range []string{"L", "R"} {
				if sm := objOf(objOf(s["sides"])[side]); sm != nil && jsStrictBool(sm["done"]) {
					sets = append(sets, sm)
				}
			}
		} else {
			sets = []any{s}
		}
		for _, set := range sets {
			sm := objOf(set)
			reps := oneRmRepsOf(sm, nil)
			est, ok := estimate1RM(sm["w"], reps, formula, sm["rir"])
			if !ok {
				continue
			}
			if best == nil || est > best.Est {
				best = &bestSet{Est: est, W: num0(sm["w"]), R: math.Round(reps)}
			}
		}
	}
	if best == nil {
		return bestSet{}, false
	}
	return *best, true
}

// bestSetOfEntries is onerm.ts bestSetOfEntries (private upstream).
func bestSetOfEntries(entries []any, formula string) (bestSet, bool) {
	var best *bestSet
	for _, item := range entries {
		candidate, ok := bestSetOf(item, formula)
		if ok && (best == nil || candidate.Est > best.Est) {
			c := candidate
			best = &c
		}
	}
	if best == nil {
		return bestSet{}, false
	}
	return *best, true
}

// e1rmPoint is onerm.ts E1rmPoint: one point of the trend chart.
type e1rmPoint struct {
	T  float64
	D  string
	Y  float64
	W  float64
	R  float64
	BW float64 // the body weight checked in for that session, when there is one; 0 for none
}

// e1rmSeries is onerm.ts e1rmSeries: one point per workout in which the
// exercise produced an estimate — feeds the trend chart. Chronological,
// matching the order workouts are appended in.
//
// `as` is the meaning a dumbbell weight is read in: the exercise's own by
// default, so a session logged as "40 total" sits on the same curve as one
// logged as "20 each".
func e1rmSeries(S any, exID, formula string, as dbLoad) []e1rmPoint {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	if isAssistedOf(exID) {
		return nil
	}
	if as == "" {
		as = currentDbLoad(sm, exID)
	}
	var pts []e1rmPoint
	for _, item := range listOf(sm["workouts"]) {
		w := objOf(item)
		if w == nil {
			continue
		}
		best, ok := bestSetOfEntries(entriesForExercise(workoutAs(w, exID, as), exID), formula)
		if !ok {
			continue
		}
		p := e1rmPoint{T: workoutAt(w), D: str(w["d"]), Y: best.Est, W: best.W, R: best.R}
		if num0(w["bw"]) > 0 {
			p.BW = num0(w["bw"])
		}
		pts = append(pts, p)
	}
	return pts
}

// best1RMOut is onerm.ts Best1RM: the all-time best estimate for an exercise,
// with the set and date it came from — the source matters, because "142.5 kg
// est. from 100×10" is a very different claim from "from 140×1".
type best1RMOut struct {
	Est float64
	W   float64
	R   float64
	D   string
	T   float64
}

// best1RM is onerm.ts best1RM: the all-time best estimate for an exercise.
func best1RM(S any, exID, formula string, as dbLoad) (best1RMOut, bool) {
	var best *best1RMOut
	for _, p := range e1rmSeries(S, exID, formula, as) {
		if best == nil || p.Y > best.Est {
			best = &best1RMOut{Est: p.Y, W: p.W, R: p.R, D: p.D, T: p.T}
		}
	}
	if best == nil {
		return best1RMOut{}, false
	}
	return *best, true
}

// oneRmRecord is onerm.ts OneRmRecord: a new best, with the estimate it beat.
type oneRmRecord struct {
	Est  float64
	W    float64
	R    float64
	Prev float64
}

// is1RMRecord is onerm.ts is1RMRecord: did this workout beat every estimate
// that came before it? Used for the finish summary, so it compares against
// history that does not yet contain `w` — callers pass the entry built from
// the workout about to be logged.
func is1RMRecord(S any, exID string, entry any, formula string) (oneRmRecord, bool) {
	now, ok := bestSetOf(entry, formula)
	if !ok {
		return oneRmRecord{}, false
	}
	// Held against history read the way this session logged its weight.
	prev, hadPrev := best1RM(S, exID, formula, entryDbLoad(entry))
	if hadPrev && now.Est <= prev.Est {
		return oneRmRecord{}, false
	}
	prevEst := 0.0
	if hadPrev {
		prevEst = prev.Est
	}
	return oneRmRecord{Est: now.Est, W: now.W, R: now.R, Prev: prevEst}, true
}
