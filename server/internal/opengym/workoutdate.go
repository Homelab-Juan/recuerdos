// Moving a workout that is already in history to another date or start time
// (workout-date.ts) — and, first of all, which workout an edit is about.
//
// Ids are the identity everywhere else, but a legacy record has none and
// `x.id === undefined` would happily match the wrong one, so it is compared by
// the key the sync gives it. That is also what a move or an edit freezes as its
// id — so a sheet still holding the copy from before that still finds its
// workout.
package opengym

import (
	"fmt"
	"time"
)

// legacySyncKey is workout-date.ts legacySyncKey: what tells two copies of a
// workout apart — its id, or a legacy record's day and start.
func legacySyncKey(w any) string {
	wm := objOf(w)
	if wm == nil {
		return "|"
	}
	return str(wm["d"]) + "|" + numString(num0(wm["start"]))
}

// syncKeyOf is workout-date.ts syncKeyOf: which workout an edit is about.
func syncKeyOf(w any) string {
	wm := objOf(w)
	if wm != nil && wm["id"] != nil {
		return str(wm["id"])
	}
	return legacySyncKey(w)
}

// sameWorkout is workout-date.ts sameWorkout: the same workout on both sides.
func sameWorkout(a, b any) bool { return syncKeyOf(a) == syncKeyOf(b) }

// startTimeOf is workout-date.ts startTimeOf: the wall-clock start as HH:MM,
// in the local zone.
func startTimeOf(w any) string {
	d := time.UnixMilli(int64(num0(objOf(w)["start"])))
	return fmt.Sprintf("%02d:%02d", d.Hour(), d.Minute())
}
