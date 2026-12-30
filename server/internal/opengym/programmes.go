// Programmes (#159, #679; programmes.js): your routines run as a block of 1
// to 16 weeks, each week with its own intensity (a %1RM or an RPE per
// exercise, a week-wide RPE, a deload week).
//
//	S.programmes = { [id]: Programme }   one entry per programme
//	S.programme  = null | Run            the one that is running
//
//	Programme = { id, name, at, weeks: Week[], days?: { [getDay()]: rid[] },
//	              sequence?: (rid|'rest')[], src? }
//	Week      = { deload?: true, rpe?: number,
//	              t?: { [exId | 'rid:exId']: { pct?: number, rpe?: number } } }
//	Run       = { id, startedOn: iso, pausedOn?: iso, cycle: 1, bump: 0,
//	              saved: { week, scheduleMode, rotation, pass } }
//
// THE SCHEDULE IS APPLIED, NOT RESOLVED: starting a programme writes its
// schedule into S.week or S.rotation, so every reader (Home, Plan, the
// reminders, the MCP tools, an older app) follows it without a line of its
// own. THE WEEK IS THE CALENDAR WEEK: week 1 is the calendar week (the
// profile's week start) the programme was started in; a missed session does
// not hold the block up, a pause does. TARGETS WIN WHILE IT RUNS:
// sessionstart.go asks programmeSlot for every planned exercise of a routine
// the programme schedules.
//
// The store half of the module (newProgramme, saveProgramme,
// deleteProgramme, resizeWeeks, stepWeek, startProgramme, pauseProgramme,
// resumeProgramme, endProgramme, repeatProgramme, programmeChip, rpeAs,
// bundleProgramme, importedProgramme and the rotation/schedule plumbing) is
// the UI's; no MCP tool writes a programme, so it does not land here.
package opengym

import (
	"math"
	"sort"
	"strings"
	"time"
)

const (
	// maxWeeks is programmes.js MAX_WEEKS.
	maxWeeks = 16
	// pctMin/pctMax are programmes.js PCT_MIN and PCT_MAX.
	pctMin = 30.0
	pctMax = 110.0
	// rpeMin/rpeMax are programmes.js RPE_MIN and RPE_MAX.
	rpeMin = 6.0
	rpeMax = 10.0
	// repeatBump is programmes.js REPEAT_BUMP.
	repeatBump = 2.5
	// restDay is programmes.js REST (rotation.js): the schedule's rest entry.
	restDay = "rest"
)

// cleanPct is programmes.js cleanPct: a %1RM kept to the half percent and
// inside 30 to 110, else nil.
func cleanPct(v any) *float64 {
	n, ok := numStrict(v)
	if !ok || !(n >= pctMin && n <= pctMax) {
		return nil
	}
	h := jsRound(n*2) / 2
	return &h
}

// cleanRpe is programmes.js cleanRpe: an RPE kept to the half point and
// inside 6 to 10, else nil.
func cleanRpe(v any) *float64 {
	n, ok := numStrict(v)
	if !ok || !(n >= rpeMin && n <= rpeMax) {
		return nil
	}
	h := jsRound(n*2) / 2
	return &h
}

// cleanTarget is programmes.js cleanTarget: one week target, only what it
// says. Nil when it says nothing.
func cleanTarget(x any) map[string]any {
	xm := objOf(x)
	if xm == nil {
		return nil
	}
	pct := cleanPct(xm["pct"])
	rpe := cleanRpe(xm["rpe"])
	if pct == nil && rpe == nil {
		return nil
	}
	out := map[string]any{}
	if pct != nil {
		out["pct"] = *pct
	}
	if rpe != nil {
		out["rpe"] = *rpe
	}
	return out
}

// cleanWeek is programmes.js cleanWeek: one week as stored — only what it
// says, so an empty week is {}. Keys come out sorted so the answer never
// depends on map order.
func cleanWeek(w any) map[string]any {
	out := map[string]any{}
	wm := objOf(w)
	if wm == nil {
		return out
	}
	if jsStrictBool(wm["deload"]) {
		out["deload"] = true
	}
	if rpe := cleanRpe(wm["rpe"]); rpe != nil {
		out["rpe"] = *rpe
	}
	if tm := objOf(wm["t"]); tm != nil {
		t := map[string]any{}
		for _, k := range sortedKeys(tm) {
			// "__proto__" from a parsed file is an own key there, but here it
			// would set t's prototype.
			if k == "" || k == "__proto__" {
				continue
			}
			if c := cleanTarget(tm[k]); c != nil {
				t[k] = c
			}
		}
		if len(t) > 0 {
			out["t"] = t
		}
	}
	return out
}

// cleanDays is programmes.js cleanDays: the weekday schedule, cleaned.
func cleanDays(days any) map[string]any {
	out := map[string]any{}
	dm := objOf(days)
	if dm == nil {
		return out
	}
	for d := 0; d <= 6; d++ {
		// []any, not []string: the cleaned schedule is state, and state is
		// JSON-shaped — a round trip through the engine must not change what
		// listOf() reads.
		var ids []any
		raw := dm[str(d)]
		if l := listOf(raw); l != nil {
			for _, item := range l {
				if s, ok := item.(string); ok && s != "" {
					ids = append(ids, s)
				}
			}
		} else if s, ok := raw.(string); ok && s != "" {
			ids = append(ids, s)
		}
		if len(ids) > 0 {
			out[str(d)] = ids
		}
	}
	return out
}

// normalizeProgramme is programmes.js normalizeProgramme: a programme as this
// app keeps it: 1 to 16 weeks, a schedule of weekdays or a loop, a name. Nil
// for something that is not one. Fields a newer app adds are kept as they
// are, so a phone a version behind never strips them on its next edit.
func normalizeProgramme(p any) map[string]any {
	pm := objOf(p)
	if pm == nil {
		return nil
	}
	id, _ := pm["id"].(string)
	if id == "" {
		return nil
	}
	weeks := []map[string]any{}
	for _, item := range listOf(pm["weeks"]) {
		if len(weeks) >= maxWeeks {
			break
		}
		weeks = append(weeks, cleanWeek(item))
	}
	if len(weeks) == 0 {
		weeks = append(weeks, map[string]any{})
	}
	out := copyMap(pm)
	name := strings.TrimSpace(str(pm["name"]))
	if utf16Len(name) > 80 {
		name = sliceUTF16(name, 80)
	}
	out["name"] = name
	out["weeks"] = anySliceOfMaps(weeks)
	// []any, not []string: sequence is state, and state is JSON-shaped (see
	// cleanDays) — a round trip must not change what listOf() reads.
	var seq []any
	for _, item := range listOf(pm["sequence"]) {
		if s, ok := item.(string); ok && s != "" {
			seq = append(seq, s)
		}
	}
	hasSeq := false
	for _, s := range seq {
		if str(s) != "" && str(s) != restDay {
			hasSeq = true
		}
	}
	if hasSeq {
		out["sequence"] = seq
		delete(out, "days")
	} else {
		delete(out, "sequence")
		out["days"] = cleanDays(pm["days"])
	}
	return out
}

// programmesOf is programmes.js programmesOf: every programme, newest first;
// the malformed ones are left out.
func programmesOf(S any) []map[string]any {
	pm := objOf(objOf(S)["programmes"])
	if pm == nil {
		return nil
	}
	out := []map[string]any{}
	for _, k := range sortedKeys(pm) {
		if p := normalizeProgramme(pm[k]); p != nil {
			out = append(out, p)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		return num0(out[i]["at"]) > num0(out[j]["at"])
	})
	return out
}

// programmeById is programmes.js programmeById.
func programmeById(S any, id string) map[string]any {
	return normalizeProgramme(objOf(objOf(S)["programmes"])[id])
}

// programmeRoutineIds is programmes.js programmeRoutineIds: the routine ids a
// programme schedules that still exist, each once, in schedule order.
func programmeRoutineIds(S any, p map[string]any) []string {
	have := map[string]bool{}
	for _, item := range listOf(objOf(S)["routines"]) {
		if rm := objOf(item); rm != nil {
			have[str(rm["id"])] = true
		}
	}
	var ids []string
	if p != nil {
		if seq := listOf(p["sequence"]); seq != nil {
			for _, item := range seq {
				if s, ok := item.(string); ok {
					ids = append(ids, s)
				}
			}
		} else if dm := objOf(p["days"]); dm != nil {
			for _, k := range sortedKeys(dm) {
				if l := listOf(dm[k]); l != nil {
					for _, item := range l {
						if s, ok := item.(string); ok {
							ids = append(ids, s)
						}
					}
				}
			}
		}
	}
	seen := map[string]bool{}
	out := []string{}
	for _, id := range ids {
		if id == restDay || !have[id] || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// programmesMS is programmes.js daysBetween's instant: an ISO date at local
// (here: UTC) noon.
func programmesMS(iso string) float64 {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return math.NaN()
	}
	return float64(t.UTC().Add(12 * time.Hour).UnixMilli())
}

// programmesDaysBetween is programmes.js daysBetween.
func programmesDaysBetween(a, b string) float64 {
	return jsRound((programmesMS(b) - programmesMS(a)) / 86400000)
}

// programmesWeeksBetween is programmes.js weeksBetween on week keys.
func programmesWeeksBetween(a, b string, ws int) float64 {
	return jsRound(programmesDaysBetween(weekKey(a, ws), weekKey(b, ws)) / 7)
}

// programmeStatusOut is programmes.js programmeStatus's answer:
// { programme, run, week (1-based), weeks, paused, done, current (the Week,
// or nil once done) }.
type programmeStatusOut struct {
	Programme map[string]any
	Run       map[string]any
	Week      float64
	Weeks     int
	Done      bool
	Paused    bool
	Cycle     float64
	Current   map[string]any // nil when done or paused
}

// programmeStatus is programmes.js programmeStatus: where the running
// programme stands on `today`. Nil with no programme running, or one whose
// definition is gone (removed on another device: the schedule it wrote just
// stays).
func programmeStatus(S any, today string) *programmeStatusOut {
	if today == "" {
		today = todayIso(time.Now())
	}
	run := objOf(objOf(S)["programme"])
	if run == nil || !isISODate(run["startedOn"]) {
		return nil
	}
	p := programmeById(S, str(run["id"]))
	if p == nil {
		return nil
	}
	ws := weekStartOf(S)
	started := str(run["startedOn"])
	at := today
	if isISODate(run["pausedOn"]) && str(run["pausedOn"]) < today {
		at = str(run["pausedOn"])
	}
	week := math.Max(1, programmesWeeksBetween(started, at, ws)+1)
	weeksList := listOf(p["weeks"])
	weeks := len(weeksList)
	done := week > float64(weeks)
	out := &programmeStatusOut{
		Programme: p, Run: run,
		Week: math.Min(week, float64(weeks)), Weeks: weeks,
		Done: done, Paused: isISODate(run["pausedOn"]),
	}
	c := num0(run["cycle"])
	out.Cycle = math.Max(1, jsRound(c))
	if !done && !out.Paused && weeks > 0 {
		if i := int(week) - 1; i >= 0 && i < len(weeksList) {
			out.Current = objOf(weeksList[i])
		}
	}
	return out
}

// programmeSlotOut is programmes.js programmeSlot's answer: the programme's
// target for one exercise of one routine on `iso`.
type programmeSlotOut struct {
	Pct    *float64
	Rpe    *float64
	Deload bool
	Week   float64
	Weeks  int
	Name   string
	Bump   float64
}

// programmeSlot is programmes.js programmeSlot: the programme's target for one
// exercise of one routine on `iso`, or nil when no running programme speaks to
// it (paused, done, a routine it does not schedule, a week with nothing for
// it).
func programmeSlot(S any, rid, exId, iso string) *programmeSlotOut {
	st := programmeStatus(S, iso)
	if st == nil || st.Current == nil || rid == "" {
		return nil
	}
	scheduled := false
	for _, id := range programmeRoutineIds(S, st.Programme) {
		if id == rid {
			scheduled = true
			break
		}
	}
	if !scheduled {
		return nil
	}
	w := st.Current
	tm := objOf(w["t"])
	own := map[string]any{}
	if tm != nil {
		if c, ok := tm[rid+":"+exId].(map[string]any); ok {
			own = c
		} else if c, ok := tm[exId].(map[string]any); ok {
			own = c
		}
	}
	var pct *float64
	if own["pct"] != nil {
		if f, ok := numStrict(own["pct"]); ok {
			pct = &f
		}
	}
	var rpe *float64
	if own["rpe"] != nil {
		if f, ok := numStrict(own["rpe"]); ok {
			rpe = &f
		}
	} else if w["rpe"] != nil {
		if f, ok := numStrict(w["rpe"]); ok {
			rpe = &f
		}
	}
	deload := jsStrictBool(w["deload"])
	if pct == nil && rpe == nil && !deload {
		return nil
	}
	out := &programmeSlotOut{Deload: deload, Week: st.Week, Weeks: st.Weeks}
	if nm, ok := st.Programme["name"].(string); ok {
		out.Name = nm
	}
	out.Bump = num0(objOf(objOf(S)["programme"])["bump"])
	if pct != nil {
		v := math.Min(pctMax, *pct+out.Bump)
		out.Pct = &v
	}
	if rpe != nil {
		out.Rpe = rpe
	}
	return out
}

// pctWeightOpts is programmes.js pctWeight's options.
type pctWeightOpts struct {
	Step  float64 // 0 reads as "no grid": the nearest tenth
	Owned []float64
	Floor float64
	As    dbLoad
}

// pctWeight is programmes.js pctWeight: the weight `pct` percent of the
// exercise's best estimated 1RM comes to, on something you can load: the
// nearest owned weight when the profile lists them, else the nearest multiple
// of `step`, never under the bar (`floor`). Nil without an estimate to take it
// from.
func pctWeight(S any, exId string, pct float64, o pctWeightOpts) *float64 {
	best, ok := best1RM(S, exId, "", o.As)
	if !ok || !(best.Est > 0) || !(pct > 0) {
		return nil
	}
	ideal := best.Est * pct / 100
	var w float64
	if len(o.Owned) > 0 {
		w = o.Owned[0]
		for _, x := range o.Owned[1:] {
			if math.Abs(x-ideal) < math.Abs(w-ideal) {
				w = x
			}
		}
	} else if o.Step > 0 {
		w = jsRound(jsRound(ideal/o.Step)*o.Step*10) / 10
	} else {
		w = jsRound(ideal*10) / 10
	}
	v := math.Max(w, o.Floor)
	return &v
}
