// weigh-in-check.js: a weigh-in far off the last one is most likely a slip
// of a finger — 7.8 for 78, 87 for 78 a row over. Saved, it bends the curve,
// the weekly mean and everything that reads the body weight (calories,
// body-weight exercises), so the sheet asks once first. Pure: the sheet
// asks, this decides.
package opengym

import "math"

// weighInOffLimit is WEIGH_IN_OFF: how far off counts as "far" — 15 % of the
// last weigh-in, either way.
const weighInOffLimit = 0.15

// weighInOff is weigh-in-check.js weighInOff: whether `typed` is more than
// `limit` away from `last`. No typed weight or no last weigh-in, nothing to
// compare against, and the answer is no.
func weighInOff(typed, last float64, limit ...float64) bool {
	off := weighInOffLimit
	if len(limit) > 0 {
		off = limit[0]
	}
	if !(typed > 0) || !(last > 0) {
		return false
	}
	return math.Abs(typed-last)/last > off
}
