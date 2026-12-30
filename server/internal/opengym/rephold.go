// Hold each rep (rep-hold.ts): a rep exercise where every rep stops in a
// position for a few seconds before going back to rest — "3 × 10, hold 5 s".
// Not the tempo: a hold is one number people already use, up to two minutes,
// shown in words on every line that reads the plan. Stored as `repHold`
// (whole seconds) on a routine slot and, by the session copying the slot, on
// a workout entry's target, so the history keeps the hold the sets were done
// with even after the plan changes. A row may carry its own (row.repHold,
// from a CSV import), which wins, as a row's tempo does. Absent means no
// hold: every plan and workout from before keeps its exact shape.
package opengym

import "math"

// repHoldMax is the longest hold one rep can ask for, in seconds.
const repHoldMax = 120

// repHoldBack is the seconds the guide gives to go back to rest and into the
// next rep.
const repHoldBack = 3

// cleanRepHold is rep-hold.ts cleanRepHold: a hold in whole seconds, 1 to
// REP_HOLD_MAX, or 0 for none (anything that is not a number).
func cleanRepHold(raw any) float64 {
	if raw == nil || raw == "" {
		return 0
	}
	if _, isBool := raw.(bool); isBool {
		return 0
	}
	n := jsRound(num0(raw))
	if !(n > 0) {
		return 0
	}
	return math.Min(repHoldMax, n)
}

// repHoldOf is rep-hold.ts repHoldOf: the hold a set is done with — its own,
// else the exercise's. 0 for none.
func repHoldOf(target, row any) float64 {
	if rm := objOf(row); rm != nil {
		if h := cleanRepHold(rm["repHold"]); h > 0 {
			return h
		}
	}
	if tm := objOf(target); tm != nil {
		return cleanRepHold(tm["repHold"])
	}
	return 0
}
