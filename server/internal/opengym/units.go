// Converting a profile between kg and lb (units.js). Until the unit switch
// only relabelled the numbers (60 kg became "60 lb", issue #22), this walks
// every stored weight once. Rounded to what a gym can load: lb to the nearest
// 0.5, kg to the nearest 0.25 — enough that a value converted there and back
// lands where it started for any plate-loadable number.
//
// The tools only read convertStep (an increment's counterpart in the other
// unit); convertWeight/convertExact/exUnitPin/convertBodyWeight come with it
// because they are its own family. The state-walking half (mapSetWeights,
// mapTargetWeights, mapEntryWeights, convertStateUnit and the bar helpers)
// belongs to the unit switch itself and is not ported.
package opengym

import "math"

// lbToKg is units.js LB_KG: one pound in kilograms.
const lbToKg = 0.45359237

// lbPerKgUnits is units.js LB_PER_KG (the same constant measurements.go
// carries; kept per module so neither imports the other's).
const lbPerKgUnits = 2.2046226218

// exactStorePlaces is units.js EXACT_STORE.
const exactStorePlaces = 4

// exactViewPlaces is units.js EXACT_VIEW.
const exactViewPlaces = 3

// convertWeight is units.js convertWeight: a load between units, on the plate
// grid — lb to the nearest 0.5, kg to the nearest 0.25. Non-numbers and
// empties pass through as they are.
func convertWeight(value any, from, to string) any {
	if from == to || value == nil || value == "" {
		return value
	}
	v, ok := num(value)
	if !ok || v != v || math.IsInf(v, 0) {
		return value
	}
	if to == "lb" {
		return jsRound(v*lbPerKgUnits*2) / 2
	}
	return jsRound(v/lbPerKgUnits*4) / 4
}

// convertExact is units.js convertExact: an exercise with a weight unit of
// its own (#657) converts exactly, not to a plate grid: 45 lb on a kg profile
// is stored as 20.4117 kg and reads back as 45 lb.
func convertExact(value any, from, to string, places int) any {
	if from == to || value == nil || value == "" {
		return value
	}
	v, ok := num(value)
	if !ok || v != v || math.IsInf(v, 0) {
		return value
	}
	p := math.Pow(10, float64(places))
	if to == "lb" {
		return jsRound(v/lbToKg*p) / p
	}
	return jsRound(v*lbToKg*p) / p
}

// stepPairs is units.js STEP_PAIRS: the usual load steps of each unit, pair
// by pair — a 2.5 kg step is a 5 lb one, not 5.51 lb. A step off this list
// converts exactly. The fine ones too (a 0.1 kg microplate step is a 0.25 lb
// one): a plate grid turned 0.1 kg into 0 lb.
var stepPairs = [][2]float64{
	{0.1, 0.25}, {0.25, 0.5}, {0.5, 1}, {1, 2},
	{1.25, 2.5}, {2.5, 5}, {5, 10}, {10, 20},
}

// convertStep is units.js convertStep: an increment in the other unit: its
// usual counterpart (STEP_PAIRS), else converted exactly.
func convertStep(value any, from, to string, places ...int) any {
	p := exactStorePlaces
	if len(places) > 0 {
		p = places[0]
	}
	if from == to {
		return value
	}
	v, ok := num(value)
	if !ok || !(v > 0) {
		return value
	}
	col := 0
	if from != "kg" {
		col = 1
	}
	for _, pair := range stepPairs {
		if math.Abs(pair[col]-v) < 1e-6 {
			outCol := 0
			if to != "kg" {
				outCol = 1
			}
			return pair[outCol]
		}
	}
	return convertExact(v, from, to, p)
}

// exUnitPin is units.js exUnitPin: the unit an exercise is pinned to
// (S.exUnit[id] = { unit, _ts }), or "" for the profile's.
func exUnitPin(S any, exId string) string {
	v := objOf(objOf(S)["exUnit"])[exId]
	if m := objOf(v); m != nil {
		v = m["unit"]
	}
	if s, ok := v.(string); ok && (s == "kg" || s == "lb") {
		return s
	}
	return ""
}

// convertBodyWeight is units.js convertBodyWeight: body weight is not loaded
// on a bar, so the weigh-in sheet steps and stores it at 0.1 and plate
// rounding would move most weigh-ins on a kg → lb → kg round trip. A tenth in
// either unit is fine enough that kg → lb → kg comes home for every 0.1-kg
// value.
func convertBodyWeight(value any, from, to string) any {
	if from == to || value == nil || value == "" {
		return value
	}
	v, ok := num(value)
	if !ok || v != v || math.IsInf(v, 0) {
		return value
	}
	if to == "lb" {
		return jsRound(v*lbPerKgUnits*10) / 10
	}
	return jsRound(v/lbPerKgUnits*10) / 10
}
