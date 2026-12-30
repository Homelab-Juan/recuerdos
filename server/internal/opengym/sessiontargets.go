// Session targets (#972): the exact rows for ONE scheduled workout, written
// by a coach or an outside planner into the synced profile, while the routine
// and its progression stay exactly as they are.
//
//	S.sessionTargets = {
//	  [id]: {
//	    rid: 'routine id', d: 'YYYY-MM-DD',   // which routine, on which local day
//	    unit: 'kg' | 'lb',                    // what the weights below are in
//	    by?: 'Coach Ana',                     // who set it, shown on the workout
//	    ex: [{ id: 'exercise id', slot?: 0,   // slot: its position in the routine
//	           rows: [{ w, r } | { w?, sec }  //   for an exercise held twice
//	                          + { rest?: seconds, warmup?: true }] }],
//	    used?: 'workout id',                  // set when a workout with it is finished
//	    _ts,                                  // edit time (a stamped map)
//	  }
//	}
//
// When that routine is started on that day (session-start.js buildSessionEntries,
// so the phone, the watch's ready list and a past workout logged for that day
// all build the same), each exercise the target names opens at its rows instead
// of the prescription. Nothing about the routine is written. A sync that brings
// a target later never touches a workout already running: targets are only read
// when a session is built.
//
// A target is used once (`used`, stamped when the workout is saved), so doing
// the routine twice that day gives the second session the plan's own rows. A
// target that does not fit is refused whole, never half applied: an exercise
// the routine does not have, a unit that is not kg or lb, a mode the rows
// cannot express (cardio, per-side), a row without its numbers.
package opengym

import (
	"math"
	"sort"
	"strings"
)

// restMax is session-targets.js REST_MAX (lib/duration.js REST_MAX): the
// longest rest a row may ask for.
const restMax = 15 * 60

// targetMaxRows is session-targets.js TARGET_MAX_ROWS.
const targetMaxRows = 20

// targetMaxW is session-targets.js MAX_W.
const targetMaxW = 2000

// byMax is session-targets.js BY_MAX.
const byMax = 40

// isISODate is the YYYY-MM-DD test this file keeps for itself (docutil has
// the parser; this is the regex shape check).
func isISODate(v any) bool {
	s, ok := v.(string)
	if !ok || len(s) != 10 {
		return false
	}
	if s[4] != '-' || s[7] != '-' {
		return false
	}
	for _, i := range []int{0, 1, 3, 5, 8, 9} {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// intIn is session-targets.js intIn: a whole number inside [lo, hi].
func intIn(v any, lo, hi int) bool {
	f, ok := num(v)
	if !ok || f != math.Trunc(f) {
		return false
	}
	return f >= float64(lo) && f <= float64(hi)
}

// numIn is session-targets.js numIn: a finite number inside [lo, hi].
func numIn(v any, lo, hi float64) bool {
	f, ok := num(v)
	if !ok || f != f || math.IsInf(f, 0) {
		return false
	}
	return f >= lo && f <= hi
}

// targetsFor is session-targets.js targetsFor: the targets for routine `rid`
// on day `d` not used yet, newest first, with their ids folded in.
func targetsFor(S any, rid, d string) []map[string]any {
	all := objOf(objOf(S)["sessionTargets"])
	var out []map[string]any
	for id, v := range all {
		x := objOf(v)
		if x == nil || str(x["rid"]) != rid || str(x["d"]) != d {
			continue
		}
		if x["used"] != nil || x["off"] != nil {
			continue
		}
		nx := copyMap(x)
		nx["id"] = id
		out = append(out, nx)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return num0(out[i]["_ts"]) > num0(out[j]["_ts"])
	})
	return out
}

// targetSlot is checkTarget's per-routine-position result: the mode the rows
// are in and the rows themselves.
type targetSlot struct {
	mode string
	rows []any
}

// checkTargetOut is checkTarget's result: the rows per routine position, or
// the errors in plain words.
type checkTargetOut struct {
	OK     bool
	Slots  map[int]targetSlot
	Errors []string
}

// checkTarget is session-targets.js checkTarget: a target against the routine
// it is for and the profile. modeOf/isPerSide are the caller's (history.go's).
func checkTarget(target, routine any) checkTargetOut {
	out := checkTargetOut{Slots: map[int]targetSlot{}}
	tm := objOf(target)
	if tm == nil {
		out.Errors = append(out.Errors, "not a target")
		return out
	}
	rm := objOf(routine)
	if rm == nil || str(tm["rid"]) != str(rm["id"]) {
		out.Errors = append(out.Errors, "it is for another routine")
	}
	if !isISODate(tm["d"]) {
		out.Errors = append(out.Errors, "its day is not a date (YYYY-MM-DD)")
	}
	if u := str(tm["unit"]); u != "kg" && u != "lb" {
		out.Errors = append(out.Errors, "it does not say whether its weights are kg or lb")
	}
	list := listOf(tm["ex"])
	if len(list) == 0 {
		out.Errors = append(out.Errors, "it names no exercises")
	}
	var exs []any
	if rm != nil {
		exs = listOf(rm["ex"])
	}
	for k, item := range list {
		where := "exercise " + itoa(int64(k+1))
		t := objOf(item)
		if t == nil || !isString(t["id"]) {
			out.Errors = append(out.Errors, where+" has no id")
			continue
		}
		tid := str(t["id"])
		at := -1
		if t["slot"] != nil {
			if intIn(t["slot"], 0, len(exs)-1) {
				if e := objOf(exs[int(num0(t["slot"]))]); e != nil && str(e["id"]) == tid {
					at = int(num0(t["slot"]))
				}
			}
		} else {
			for i, eItem := range exs {
				if e := objOf(eItem); e != nil && str(e["id"]) == tid {
					at = i
					break
				}
			}
		}
		if at < 0 {
			msg := tid + " is not in this routine"
			if t["slot"] != nil {
				msg += " at that place"
			}
			out.Errors = append(out.Errors, msg)
			continue
		}
		if _, dup := out.Slots[at]; dup {
			out.Errors = append(out.Errors, tid+" is named twice")
			continue
		}
		cfg := exs[at]
		mode := modeOf(cfg)
		if mode == "cardio" {
			out.Errors = append(out.Errors, tid+" is cardio, which a target cannot set")
			continue
		}
		if isPerSide(cfg) {
			out.Errors = append(out.Errors, tid+" is logged per side, which a target cannot set")
			continue
		}
		rows := listOf(t["rows"])
		if len(rows) == 0 || len(rows) > targetMaxRows {
			out.Errors = append(out.Errors, tid+" needs 1 to "+itoa(targetMaxRows)+" rows")
			continue
		}
		bad := ""
		for i, rItem := range rows {
			if bad != "" {
				continue
			}
			r := objOf(rItem)
			if r == nil {
				bad = "row " + itoa(int64(i+1)) + " is not a row"
				continue
			}
			switch {
			case r["w"] != nil && !numIn(r["w"], 0, targetMaxW):
				bad = "row " + itoa(int64(i+1)) + " has a weight that is not a number from 0 to " + itoa(targetMaxW)
			case mode == "time" && !intIn(r["sec"], 1, 3600):
				bad = "row " + itoa(int64(i+1)) + " needs seconds (sec)"
			case mode != "time" && !intIn(r["r"], 1, 100):
				bad = "row " + itoa(int64(i+1)) + " needs reps (r)"
			case mode != "time" && r["w"] == nil:
				bad = "row " + itoa(int64(i+1)) + " needs a weight (w, 0 for none)"
			case r["rest"] != nil && !intIn(r["rest"], 0, restMax):
				bad = "row " + itoa(int64(i+1)) + " has a rest that is not 0 to " + itoa(restMax) + " seconds"
			case r["warmup"] != nil && !isBool(r["warmup"]):
				bad = "row " + itoa(int64(i+1)) + " has a warmup that is not true or false"
			}
		}
		if bad != "" {
			out.Errors = append(out.Errors, tid+": "+bad)
			continue
		}
		working := false
		for _, rItem := range rows {
			if r := objOf(rItem); r != nil && r["warmup"] != true {
				working = true
				break
			}
		}
		if !working {
			out.Errors = append(out.Errors, tid+" has warm-ups but no working rows")
			continue
		}
		out.Slots[at] = targetSlot{mode: mode, rows: rows}
	}
	if len(out.Errors) > 0 {
		out.OK = false
		return out
	}
	out.OK = true
	return out
}

// targetRowOf is session-targets.js rowOf: one prescribed row as a session
// row, its weight in the profile's unit.
func targetRowOf(r any, mode, from, to string) map[string]any {
	rm := objOf(r)
	if rm == nil {
		return map[string]any{}
	}
	w := any(float64(0))
	if rm["w"] != nil {
		w = rm["w"]
		if from != to {
			w = convertExact(rm["w"], from, to, exactStorePlaces)
		}
	}
	row := map[string]any{"done": false}
	if mode == "time" {
		row["sec"] = rm["sec"]
	} else {
		row["w"] = w
		row["r"] = rm["r"]
	}
	if mode == "time" {
		row["w"] = w
	}
	if rm["warmup"] == true {
		row["phase"] = "warmup"
		row["warmup"] = true
		row["edited"] = true
	}
	if rm["rest"] != nil {
		row["restSec"] = rm["rest"]
	}
	return row
}

// withSessionTarget is session-targets.js withSessionTarget: the session's
// entries for `routine` with today's target applied. `entries` are
// buildSessionEntries' own, in the routine's order. Returns them unchanged
// when there is no target for the day or it was refused.
func withSessionTarget(S any, routine any, entries []any, d string) []any {
	var target map[string]any
	if rm := objOf(routine); rm != nil {
		ts := targetsFor(S, str(rm["id"]), d)
		if len(ts) > 0 {
			target = ts[0]
		}
	}
	if target == nil {
		return entries
	}
	checked := checkTarget(target, routine)
	if !checked.OK {
		return entries
	}
	to := profileUnit(S)
	out := make([]any, 0, len(entries))
	for i, eItem := range entries {
		e := objOf(eItem)
		slot, has := checked.Slots[i]
		if e == nil || !has {
			out = append(out, eItem)
			continue
		}
		var warm, work []any
		for _, r := range slot.rows {
			row := targetRowOf(r, slot.mode, str(target["unit"]), to)
			if objOf(r)["warmup"] == true {
				warm = append(warm, row)
			} else {
				work = append(work, row)
			}
		}
		ne := copyMap(e)
		delete(ne, "carried")
		ne["sets"] = append(append([]any{}, warm...), work...)
		st := map[string]any{"id": target["id"]}
		if by, ok := target["by"].(string); ok && strings.TrimSpace(by) != "" {
			st["by"] = sliceUTF16(strings.TrimSpace(by), byMax)
		}
		ne["sessionTarget"] = st
		out = append(out, ne)
	}
	return out
}

// refusalsFor is session-targets.js refusalsFor: why today's targets for
// these routines were refused, for the start of a workout to say. Only
// today's: a target for another day is not a problem, just not today's.
func refusalsFor(S any, routines []any, d string) []map[string]any {
	var out []map[string]any
	for _, rItem := range routines {
		r := objOf(rItem)
		if r == nil {
			continue
		}
		ts := targetsFor(S, str(r["id"]), d)
		if len(ts) == 0 {
			continue
		}
		checked := checkTarget(ts[0], r)
		if checked.OK {
			continue
		}
		out = append(out, map[string]any{
			"id":      ts[0]["id"],
			"routine": str(r["name"]),
			"errors":  strList(checked.Errors),
		})
	}
	return out
}

// markUsed is session-targets.js markUsed: the targets a finished workout
// used marked as used by it, stamped.
func markUsed(m map[string]any, entries []any, workoutID any, now int64) map[string]any {
	if m == nil {
		return m
	}
	ids := map[string]bool{}
	for _, eItem := range entries {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		st := objOf(e["sessionTarget"])
		if st == nil {
			continue
		}
		id, _ := st["id"].(string)
		if id == "" {
			continue
		}
		if _, ok := m[id]; ok {
			ids[id] = true
		}
	}
	if len(ids) == 0 {
		return m
	}
	out := copyMap(m)
	used := "true"
	if workoutID != nil {
		used = str(workoutID)
	}
	for id := range ids {
		nx := copyMap(objOf(m[id]))
		nx["used"] = used
		nx["_ts"] = float64(now)
		out[id] = nx
	}
	return out
}
