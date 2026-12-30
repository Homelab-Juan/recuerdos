// The history a session logged into the past is built from (backfill.js):
// only what came before it. The date arithmetic and the filing itself live
// with the log tools (logworkout.go); this is the read half session-start
// needs — a session built for a past day reads its history as of that day,
// the way the app does (#284).
package opengym

// historyAsOf is backfill.js historyAsOf: S as the history looked on `d` at
// `start`: earlier days, and earlier the same day, and the confirmed working
// weights dated by then. `replaceId` is the workout being re-logged (its own
// sets are gone once this is saved, so they are not its past either);
// `strict` leaves out a workout started at the very same moment too.
//
// A view for reading only: the lists are new, everything else is S's own.
func historyAsOf(S any, d string, start float64, replaceID *string, strict bool) map[string]any {
	full := objOf(S)
	if full == nil {
		return map[string]any{}
	}
	sameDayBefore := func(w map[string]any) bool {
		ws := num0(w["start"])
		if strict {
			return ws < start
		}
		return ws <= start
	}
	filedBefore := func(w map[string]any) bool {
		wd := str(w["d"])
		return wd < d || (wd == d && sameDayBefore(w))
	}
	var workouts []any
	for _, item := range listOf(full["workouts"]) {
		w := objOf(item)
		if w == nil || !filedBefore(w) {
			continue
		}
		if replaceID != nil && str(w["id"]) == *replaceID {
			continue
		}
		workouts = append(workouts, item)
	}
	exW := map[string]any{}
	for k, v := range objOf(full["exWeights"]) {
		kept := objOf(v)
		if kept == nil || str(kept["d"]) == "" || str(kept["d"]) <= d {
			exW[k] = v
		}
	}
	out := copyMap(full)
	out["workouts"] = workouts
	out["exWeights"] = exW
	return out
}

// sessionHistory is backfill.js sessionHistory: the history the running
// session is built from and held against — as of its own day while it is
// logged into the past, and the whole log for a live one (S itself, so that
// costs nothing). A saved workout open in the editor is held against what
// came before it, without itself: read from the whole log, its "Last time"
// line was itself, or a later session, and the Best chip compared it with
// lifts made after it (QA 1.3.9).
func sessionHistory(S any) any {
	a := objOf(objOf(S)["active"])
	if a == nil {
		return S
	}
	if bf := objOf(a["backfill"]); bf != nil {
		var rid *string
		if v, ok := bf["replaceId"]; ok && v != nil {
			s := str(v)
			rid = &s
		}
		return historyAsOf(S, str(a["d"]), num0(a["start"]), rid, false)
	}
	if v, ok := a["editingWorkoutId"]; ok && v != nil {
		s := str(v)
		return historyAsOf(S, str(a["d"]), num0(a["start"]), &s, true)
	}
	return S
}
