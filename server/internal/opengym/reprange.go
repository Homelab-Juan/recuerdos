// Normalising the two bounds used by double progression (rep-range.js).
// `reps` is the upper bound and `repsMin` is the lower bound in persisted
// configs; a range that does not hold (the bottom at or above the top) is
// re-opened one step wide, so a plan never asks for fewer reps than it names.
package opengym

import "math"

// repRangeOut is the cleaned pair: the bottom and the top, both on the step.
type repRangeOut struct {
	repsMin float64
	reps    float64
}

// alignRep is rep-range.js align: up to the next whole multiple of the step,
// never below one step.
func alignRep(value, stride float64) float64 {
	return math.Max(stride, math.Ceil(value/stride)*stride)
}

// positiveIntRep is rep-range.js positiveInt: a whole count of at least one,
// the fallback when the value is not one.
func positiveIntRep(value any, fallback float64) float64 {
	n := num0(value)
	if n > 0 {
		return math.Max(1, jsRound(n))
	}
	return fallback
}

// normalizeRepRange is rep-range.js normalizeRepRange.
func normalizeRepRange(reps, repsMin any, stride float64) repRangeOut {
	step := stride
	if step != math.Trunc(step) || step <= 0 {
		step = 1
	}
	upper := alignRep(positiveIntRep(reps, 10), step)
	lower := alignRep(positiveIntRep(repsMin, math.Max(1, upper-2)), step)
	if lower >= upper {
		return repRangeOut{repsMin: lower, reps: lower + step}
	}
	return repRangeOut{repsMin: lower, reps: upper}
}
