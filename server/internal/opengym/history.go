// Reading the document back: what a set counts as (its mode, its completed
// work rows, its best load), what a session counts as (volume, sets done),
// when a workout happened, which routine a date holds, and the last counting
// session of an exercise. The pure helpers over the state object S, ported
// 1:1 from frontend/src/lib/history/ (modes, volume, lookups, day-plan,
// metrics) — the same names their importers kept, so the tool handlers read
// history exactly the way the app's screens do.
package opengym

import (
	"math"
	"regexp"
	"strings"
	"time"
)

/* ---------- modes (history/modes.ts) ---------- */

// modeOf: how an exercise is logged (reps, time, cardio, distance). An
// explicit mode wins; min/speed without one read as cardio (older cardio
// configs carry neither); else the catalogue's body part. The id resolves
// through the registered-customs window, so a custom cardio exercise reads
// as cardio exactly where the app reads it.
func modeOf(cfg any) string {
	m := objOf(cfg)
	if m != nil {
		if s, ok := m["mode"].(string); ok {
			switch s {
			case modeReps, modeTime, modeCardio, modeDistance:
				return s
			}
		}
		if (hasKey(m, "min") && m["min"] != nil) || (hasKey(m, "speed") && m["speed"] != nil) {
			return modeCardio
		}
	}
	var id string
	if m != nil {
		id = str(m["id"])
	}
	if isCardioOf(id) {
		return modeCardio
	}
	return modeReps
}

// isTimed: a timed hold.
func isTimed(cfg any) bool { return modeOf(cfg) == modeTime }

// isBw: the exercise carries no load of its own, so `w` means added weight.
// An explicit bodyweight flag wins; else the equipment field decides.
func isBw(cfg any) bool {
	m := objOf(cfg)
	if m == nil {
		return false
	}
	if v, ok := m["bodyweight"]; ok && v != nil {
		return jsTruth(v)
	}
	return isBodyweightEqOf(str(m["id"]))
}

// isPerSide: the exercise is unilateral — the split is derived for planning,
// never entered.
func isPerSide(cfg any) bool {
	m := objOf(cfg)
	return m != nil && jsTruth(m["side"])
}

// sideReps: what one side did, for display only. Half of an odd total is
// shown as it falls (8.5) rather than rounded away.
func sideReps(v any) float64 { return num0(v) / 2 }

// repStep: unilateral work moves in pairs, so its rep target steps by two.
func repStep(cfg any) float64 {
	if isPerSide(cfg) {
		return 2
	}
	return 1
}

// setsFromRows: how many planned sets a count of logged work rows stands
// for — the inverse of buildSets, which lays a per-side timed hold out as
// one left and one right row per set. A pair with only one side logged
// still counts as its set.
func setsFromRows(cfg any, rows any) float64 {
	n := math.Max(0, num0(rows))
	if modeOf(cfg) == modeTime && isPerSide(cfg) {
		return math.Ceil(n / 2)
	}
	return n
}

// isoDayRE: the shape of a stored calendar date (the app's regex).
var isoDayRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// fmtMetres: metres on screen — "40 m", "1.2 km" from a kilometre on.
func fmtMetres(m any) string {
	v := math.Max(0, num0(m))
	if v >= 1000 {
		return fmtNum(math.Round(v/10)/100) + " km"
	}
	return fmtNum(math.Round(v)) + " m"
}

// fmtSec: mm:ss for a work duration — seconds alone read badly past a
// minute ("90 s" vs "1:30").
func fmtSec(sec any) string {
	n := math.Max(0, math.Round(num0(sec)))
	return itoa(int64(n)/60) + ":" + pad2(int64(n)%60)
}

func itoa(n int64) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

func pad2(n int64) string {
	if n < 10 {
		return "0" + itoa(n)
	}
	return itoa(n)
}

/* ---------- volume (history/volume.ts) ---------- */

// volumeOpts is workoutVolume's options bag: count warm-ups, the session's
// body weight when the profile counts it, and the profile's bands in the
// profile's unit.
type volumeOpts struct {
	warmups    bool
	bodyweight float64
	bands      *bandCount
}

// bandCount: the lifter's bands and the unit the sets are in.
type bandCount struct {
	list []*band
	unit string
}

// workoutVolume: a session's tonnage. Each completed limb counts at its own
// load, including drops; a rest-pause side's r already includes its bursts;
// unchecked limbs and (by default) warm-ups contribute nothing. A per-side
// row's mirror (w = max(L,R), r = L+R) is right for a headline, wrong for a
// product: each side is its own weight × reps. A dumbbell entry logged per
// bell counts both bells (volumeFactor). The saved `vol` never passes the
// body weight or the bands, like body weight.
func workoutVolume(w any, opts ...volumeOpts) float64 {
	var o volumeOpts
	if len(opts) > 0 {
		o = opts[0]
	}
	v := 0.0
	wm := objOf(w)
	if wm == nil {
		return 0
	}
	for _, eItem := range listOf(wm["entries"]) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		f := volumeFactor(e)
		var body *bodyLoad
		if o.bodyweight > 0 {
			body = bodyLoadOf(e["id"])
		}
		own := 0.0
		if body != nil {
			own = o.bodyweight * body.share
		}
		helped := false
		if body != nil {
			helped = body.assisted
		} else if o.bands != nil {
			helped = bandsHelp(e)
		}
		for _, sItem := range listOf(e["sets"]) {
			s := objOf(sItem)
			if !o.warmups && isWarmupRow(s) {
				continue
			}
			reps := modeForSet(s, e["target"]) == modeReps
			band := 0.0
			if o.bands != nil && reps {
				band, _ = setBandLoad(s, o.bands.unit, o.bands.list)
			}
			if body != nil && reps {
				if body.assisted {
					v += completedVolumeOf(withLoad(s, func(x float64) float64 {
						return math.Max(0, own-x-band)
					}))
				} else {
					v += completedVolumeOf(s)*f + completedVolumeOf(withLoad(s, func(float64) float64 {
						return own + band
					}))
				}
			} else {
				v += completedVolumeOf(s) * f
				if band > 0 && !helped {
					v += completedVolumeOf(withLoad(s, func(float64) float64 { return band }))
				}
			}
		}
	}
	return v
}

// withLoad: the same set with every load in it (the row, each side, each
// drop) mapped through fn — the row keeps everything else, so the volume
// reads the mapped copy and nothing is mutated.
func withLoad(row any, fn func(float64) float64) any {
	m := objOf(row)
	if m == nil {
		return row
	}
	if isSideSet(m) {
		out := copyMap(m)
		sides := objOf(m["sides"])
		out["sides"] = map[string]any{
			"L": withLoad(sides["L"], fn),
			"R": withLoad(sides["R"], fn),
		}
		return out
	}
	out := copyMap(m)
	out["w"] = fn(num0(m["w"]))
	if drops := listOf(m["drops"]); drops != nil {
		nd := make([]any, 0, len(drops))
		for _, dItem := range drops {
			d := objOf(dItem)
			if d == nil {
				nd = append(nd, dItem)
				continue
			}
			ndd := copyMap(d)
			ndd["w"] = fn(num0(d["w"]))
			nd = append(nd, ndd)
		}
		out["drops"] = nd
	}
	return out
}

// countsWarmups: Settings → Units → "Count warm-ups in volume", off by
// default. The saved `vol` stays work sets only whatever it says.
func countsWarmups(S any) bool {
	sm := objOf(S)
	return sm != nil && jsStrictBool(sm["volumeWarmups"])
}

// bandCountOf: what sessionVolume counts bands with — the profile's bands
// in the profile's unit. Null without any bands.
func bandCountOf(S any) *bandCount {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	list := bandsOf(sm)
	if len(list) == 0 {
		return nil
	}
	unit := "kg"
	if str(sm["unit"]) == "lb" {
		unit = "lb"
	}
	return &bandCount{list: list, unit: unit}
}

// sessionVolume: the volume a screen shows for one session — counted from
// its sets, so units and the warm-up switch always apply. A legacy record
// without entries only has its cached number.
func sessionVolume(w, S any) float64 {
	wm := objOf(w)
	if wm == nil {
		return 0
	}
	if listOf(wm["entries"]) != nil {
		bodyweight := 0.0
		if countsBodyweight(S) {
			bodyweight = bodyweightFor(wm, S)
		}
		o := volumeOpts{warmups: countsWarmups(S), bodyweight: bodyweight, bands: bandCountOf(S)}
		return math.Max(0, num0(workoutVolume(wm, o)))
	}
	v, ok := numStrict(wm["vol"])
	if !ok {
		return 0
	}
	return math.Max(0, v)
}

// lifetimeVolume: everything ever lifted — each session counted the way it
// shows.
func lifetimeVolume(S any) float64 {
	sm := objOf(S)
	if sm == nil {
		return 0
	}
	n := 0.0
	for _, wItem := range listOf(sm["workouts"]) {
		n += sessionVolume(wItem, sm)
	}
	return n
}

// timestampOf: an epoch-ms value — a number, or a string that reads as one.
func timestampOf(value any) (float64, bool) {
	if s, ok := value.(string); ok {
		if strings.TrimSpace(s) == "" {
			return 0, false
		}
		f, ok := num(s)
		if !ok || f != f || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	}
	return numStrict(value)
}

// workoutDay: the canonical local calendar day a finished session belongs
// to. Keep it aligned with the history/calendar readers; use the local start
// timestamp only for older records whose date is missing or malformed.
// Invalid records stay out of the activity map.
func workoutDay(w any) (string, bool) {
	wm := objOf(w)
	if wm == nil {
		return "", false
	}
	day, _ := wm["d"].(string)
	if isoDayRE.MatchString(day) {
		t := isoAt(day)
		if localIso(t) == day {
			return day, true
		}
	}
	if start, ok := timestampOf(wm["start"]); ok {
		return localIso(time.UnixMilli(int64(start))), true
	}
	return "", false
}

// workoutDuration: derived from the completed session timestamps rather
// than a cached display value.
func workoutDuration(w any) float64 {
	wm := objOf(w)
	if wm == nil {
		return 0
	}
	start, hasStart := timestampOf(wm["start"])
	end, hasEnd := timestampOf(wm["end"])
	if hasStart && hasEnd {
		return math.Max(0, end-start)
	}
	return 0
}

// setUnits: a unilateral row counts as two toward the "x / y sets" progress
// — one per side — since each side is logged and ticked on its own. Every
// other row counts as one.
func setUnits(s any) float64 {
	if isSideSet(s) {
		return 2
	}
	return 1
}

// doneUnits: how many of a row's units are done — both sides independently
// for a per-side row, else 0/1.
func doneUnits(s any) float64 {
	m := objOf(s)
	if m == nil {
		return 0
	}
	if isSideSet(m) {
		sides := objOf(m["sides"])
		n := 0.0
		if sideDone(sides["L"]) {
			n++
		}
		if sideDone(sides["R"]) {
			n++
		}
		return n
	}
	if jsTruth(m["done"]) {
		return 1
	}
	return 0
}

// setUnitsTotal: total completion-units across a session's rows.
func setUnitsTotal(entries any) float64 {
	n := 0.0
	for _, eItem := range listOf(entries) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		for _, s := range listOf(e["sets"]) {
			n += setUnits(s)
		}
	}
	return n
}

// setsDone: how many of a session's set units are done.
func setsDone(w any) float64 {
	wm := objOf(w)
	if wm == nil {
		return 0
	}
	n := 0.0
	for _, eItem := range listOf(wm["entries"]) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		for _, s := range listOf(e["sets"]) {
			n += doneUnits(s)
		}
	}
	return n
}

// setsDoneActive: the same over the session being edited (null-safe).
func setsDoneActive(a any) float64 {
	am := objOf(a)
	if am == nil {
		return 0
	}
	return setsDone(am)
}

// lastBW: the profile's latest weigh-in row, or nothing.
func lastBW(S any) (map[string]any, bool) {
	sm := objOf(S)
	if sm == nil {
		return nil, false
	}
	bw := listOf(sm["bodyweight"])
	if len(bw) == 0 {
		return nil, false
	}
	last := objOf(bw[len(bw)-1])
	if last == nil {
		return nil, false
	}
	return last, true
}

// workSetsDone: completed non-warm-up sets across a workout's entries,
// counted the way setsDone counts them — each side of a unilateral row on
// its own — so "22 sets · 19 work" never reads as three warm-ups on a
// workout that had none.
func workSetsDone(w any) float64 {
	wm := objOf(w)
	if wm == nil {
		return 0
	}
	n := 0.0
	for _, eItem := range listOf(wm["entries"]) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		for _, s := range listOf(e["sets"]) {
			if isWarmupRow(s) {
				continue
			}
			n += doneUnits(s)
		}
	}
	return n
}

/* ---------- lookups (history/lookups.ts) ---------- */

// workoutAt: when a workout happened, as epoch ms — its own recorded start,
// else noon on its calendar day. Noon rather than midnight because a
// bare date parses as UTC midnight, which any negative offset drags back
// into the day before. NaN when the workout carries neither a start nor a
// usable day.
func workoutAt(w any) float64 {
	wm := objOf(w)
	if wm == nil {
		return math.NaN()
	}
	if f, ok := numStrict(wm["start"]); ok {
		return f
	}
	day, ok := wm["d"].(string)
	if !ok || !isoDayRE.MatchString(day) {
		return math.NaN()
	}
	return float64(msOf(day))
}

// entryExcluded: is this completed entry excluded from progression /
// session read-back? A whole-workout flag (a legacy workout) or the entry's
// own frozen noProg (a rehab routine merged into a real session).
func entryExcluded(w, e any) bool {
	wm := objOf(w)
	em := objOf(e)
	return (wm != nil && jsStrictBool(wm["excludeFromProgression"])) ||
		(em != nil && jsStrictBool(em["noProg"]))
}

// entryRoutineId: which routine a saved entry was planned by — the "slot"
// its numbers belong to. Every entry of a session started since combined
// days carries its own rid; a session saved before that has none, and there
// the workout's routine stands in for all of its entries. The one exception
// is a newer session in which some entries carry a rid and this one does
// not: an exercise added to a freestyle session, belonging to no routine.
func entryRoutineId(w, e any) (string, bool) {
	em := objOf(e)
	if em != nil && str(em["rid"]) != "" {
		return str(em["rid"]), true
	}
	wm := objOf(w)
	if wm == nil {
		return "", false
	}
	anyRid := false
	for _, item := range listOf(wm["entries"]) {
		if em2 := objOf(item); em2 != nil && str(em2["rid"]) != "" {
			anyRid = true
			break
		}
	}
	if anyRid {
		return "", false
	}
	if ids := listOf(wm["routineIds"]); len(ids) > 0 {
		if s := str(ids[0]); s != "" {
			return s, true
		}
	}
	if s := str(wm["routineId"]); s != "" {
		return s, true
	}
	return "", false
}

// lastAcrossRoutines: whether "last time" is the exercise's last session in
// any workout rather than in the routine it is planned in (Settings → "Last
// time means", #770).
func lastAcrossRoutines(S any) bool {
	sm := objOf(S)
	return sm != nil && str(sm["lastFrom"]) == "any"
}

// lastEntry is the last counting session of an exercise: the day, the
// completed work sets, the target the session prescribed, and — when the
// record carries them — the routine slot, the planned shape, the warm-up
// rows the lifter set up, and the per-side timed-hold set count.
type lastEntry struct {
	d            any
	sets         []any
	target       any
	rid          string
	hasRid       bool
	planned      any
	hasPlanned   bool
	warmups      []any
	sideTimeSets float64
	hasSideTime  bool
}

// lastEntryFor: the last counting session of an exercise. Given a routine
// id, the routine's own last session of it (issue #216): the same bench
// press in a heavy day and a light day is two lines of progress. A routine
// that has never trained the exercise falls back to its last session
// anywhere. With "Last time means → Any workout" the routine is ignored and
// the newest session wins.
func lastEntryFor(S any, exId string, rid *string) *lastEntry {
	hS := gymSplitView(S, exId)
	if rid != nil && *rid != "" && !lastAcrossRoutines(hS) {
		if own := lastEntryIn(hS, exId, rid); own != nil {
			return own
		}
	}
	return lastEntryIn(hS, exId, nil)
}

// lastEntryIn: the scan behind lastEntryFor — newest workout first, the
// first non-excluded entry with completed work sets wins.
func lastEntryIn(S any, exId string, rid *string) *lastEntry {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	workouts := listOf(sm["workouts"])
	for i := len(workouts) - 1; i >= 0; i-- {
		w := objOf(workouts[i])
		en, ok := entryIn(w, exId, rid)
		if !ok {
			continue
		}
		if entryExcluded(w, en) {
			continue
		}
		// Work sets only; the warm-up rows ride along separately (a warm-up
		// that was in the finished session is one the lifter set up).
		var work, warmups []any
		for _, sItem := range listOf(en["sets"]) {
			if isWarmupRow(sItem) {
				warmups = append(warmups, sItem)
			} else {
				work = append(work, sItem)
			}
		}
		var done []any
		for _, s := range work {
			if sm2 := objOf(s); sm2 != nil && jsTruth(sm2["done"]) {
				done = append(done, s)
			}
		}
		if len(done) == 0 {
			continue
		}
		out := &lastEntry{d: w["d"], sets: done, target: en["target"]}
		if slot, hasSlot := entryRoutineId(w, en); hasSlot {
			out.rid = slot
			out.hasRid = true
		}
		if planned, ok := en["planned"]; ok && jsTruth(planned) {
			out.planned = planned
			out.hasPlanned = true
		}
		if len(warmups) > 0 {
			out.warmups = warmups
		}
		// A per-side timed hold: only pair adjacent L -> R rows; coach skip
		// compacts unfinished rows, so [L, L] or [R, L] came from separate
		// sets and must each count as one.
		target := en["target"]
		if target == nil {
			target = map[string]any{"id": exId}
		}
		anySide := false
		for _, s := range work {
			if sm2 := objOf(s); sm2 != nil {
				if side := str(sm2["side"]); side == "L" || side == "R" {
					anySide = true
					break
				}
			}
		}
		if modeOf(target) == modeTime && (isPerSide(en["target"]) || anySide) {
			k := 0
			for k < len(work) {
				cur := objOf(work[k])
				var next map[string]any
				if k+1 < len(work) {
					next = objOf(work[k+1])
				}
				pair := cur != nil && str(cur["side"]) == "L" && next != nil && str(next["side"]) == "R"
				curDone := cur != nil && jsTruth(cur["done"])
				nextDone := pair && next != nil && jsTruth(next["done"])
				if curDone || nextDone {
					out.sideTimeSets++
					out.hasSideTime = true
				}
				if pair {
					k += 2
				} else {
					k++
				}
			}
		}
		return out
	}
	return nil
}

// entryIn: the entry for one exercise in one saved workout. With a routine
// id it is that routine's own entry — a combined A+B day can hold the same
// exercise twice, and the second one is not the first one's history.
// Without, the first one, as it always was.
func entryIn(w any, exId string, rid *string) (map[string]any, bool) {
	wm := objOf(w)
	if wm == nil {
		return nil, false
	}
	for _, item := range listOf(wm["entries"]) {
		e := objOf(item)
		if e == nil || str(e["id"]) != exId {
			continue
		}
		if rid == nil || *rid == "" {
			return e, true
		}
		if slot, ok := entryRoutineId(wm, e); ok && slot == *rid {
			return e, true
		}
	}
	return nil, false
}

// noteMax: how long any single session note may get — a few paragraphs, so
// the long form cues people keep in Hevy or Strong come over whole on
// import instead of being cut mid-sentence.
const noteMax = 2000

// pinnedNote: the most recent session note the user pinned for this
// exercise. A note written mid-session is about that session; the pin is how
// the user says it is about the NEXT one. Only the newest pinned note is
// returned: a stack of them from six sessions ago is noise, not context.
type pinnedNote struct {
	note string
	d    any
}

func pinnedNoteFor(S any, exId string) *pinnedNote {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	workouts := listOf(sm["workouts"])
	// Editing a logged workout: its own pinned note is already in the editor,
	// as that entry's note, so it is not shown a second time.
	editing := ""
	hasEditing := false
	if active := objOf(sm["active"]); active != nil {
		if v, ok := active["editingWorkoutId"]; ok && v != nil {
			editing = str(v)
			hasEditing = true
		}
	}
	for i := len(workouts) - 1; i >= 0; i-- {
		w := objOf(workouts[i])
		if w == nil {
			continue
		}
		if hasEditing {
			key := ""
			if w["id"] != nil {
				key = str(w["id"])
			} else {
				key = str(w["d"]) + "|" + str(w["start"])
			}
			if key == editing {
				continue
			}
		}
		for _, item := range listOf(w["entries"]) {
			e := objOf(item)
			if e == nil || str(e["id"]) != exId {
				continue
			}
			note := strings.TrimSpace(str(e["note"]))
			if note != "" && jsTruth(e["notePin"]) {
				return &pinnedNote{note: note, d: w["d"]}
			}
		}
	}
	return nil
}

// exNoteFor: the standing note for an exercise — the one that is true every
// session.
func exNoteFor(S any, exId string) (string, bool) {
	sm := objOf(S)
	if sm == nil {
		return "", false
	}
	notes := objOf(sm["exNotes"])
	if notes == nil {
		return "", false
	}
	note := strings.TrimSpace(str(notes[exId]))
	if note == "" {
		return "", false
	}
	return note, true
}

// freestyleConfig: a freestyle exercise starts with the last target the user
// actually trained, rather than the generic config sheet defaults used when
// there is no history. The set rows themselves are still built by buildSets,
// which copies each completed set by position; only the target shape and
// number of rows are seeded here so the config sheet and the rows agree.
func freestyleConfig(S any, cfg map[string]any) map[string]any {
	base := copyMap(cfg)
	id := str(base["id"])
	last := lastEntryFor(S, id, nil)
	if last == nil {
		return base
	}
	// What a dumbbell weight meant last time is that session's stamp, not a
	// choice to copy: a freestyle add follows the exercise's own setting.
	lastTarget := objOf(last.target)
	lt := copyMap(lastTarget)
	delete(lt, "dbLoad")
	// The user's own side flag stays; the target's does not ride over it.
	if last.target != nil {
		delete(base, "side")
	}
	for k, v := range lt {
		base[k] = v
	}
	base["id"] = id
	sets := float64(len(last.sets))
	if modeOf(base) == modeTime && isPerSide(base) {
		if last.hasSideTime {
			sets = last.sideTimeSets
		} else if rowsHaveSide(last.sets) {
			sets = setsFromRows(base, float64(len(last.sets)))
		}
	}
	base["sets"] = math.Max(1, sets)
	return base
}

func rowsHaveSide(rows []any) bool {
	for _, item := range rows {
		m := objOf(item)
		if m == nil {
			continue
		}
		if side := str(m["side"]); side == "L" || side == "R" {
			return true
		}
	}
	return false
}

// bestWeightFor: the best weight ever lifted for an exercise. `as` is the
// meaning of a dumbbell weight to compare in (lib/dumbbells.js) — the
// session's own when a set is judged as a record — so a past "40 total" is
// the 20 each it was. Without one, every weight counts as logged. 0 means
// "nothing logged with a load yet" and must not win a min() for an assisted
// machine.
func bestWeightFor(S any, exId string, as *dbLoad) float64 {
	hS := S
	if as != nil && *as != "" {
		hS = historyAs(S, exId, *as)
	}
	best := 0.0
	sm := objOf(hS)
	if sm == nil {
		return 0
	}
	for _, wItem := range listOf(sm["workouts"]) {
		w := objOf(wItem)
		if w == nil {
			continue
		}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil || str(e["id"]) != exId {
				continue
			}
			entryBest := bestWeightForEntry(e)
			if entryBest > 0 {
				if best > 0 {
					best = betterWeightOf(exId, best, entryBest)
				} else {
					best = entryBest
				}
			}
		}
	}
	return best
}

/* ---------- metrics (history/metrics.ts) ---------- */

// workRowsForMode: completed-state-independent work rows whose authoritative
// mode matches the requested mode.
func workRowsForMode(entry, mode any) []any {
	source := objOf(entry)
	if source == nil {
		source = map[string]any{}
	}
	target := objOf(source["target"])
	if target == nil {
		target = source
	}
	expectedMode := normalizeMode(mode, modeReps)
	var out []any
	for _, s := range listOf(source["sets"]) {
		if phaseForSet(s, phaseWork) == phaseWork && modeForSet(s, target) == expectedMode {
			out = append(out, s)
		}
	}
	return out
}

func completedRowsForMode(entry any, mode string) []any {
	var out []any
	for _, s := range workRowsForMode(entry, mode) {
		if hasCompletedWork(s) && !isWarmupRow(s) {
			out = append(out, s)
		}
	}
	return out
}

// metricModes: the four logging modes, reps first — the authoritative metric
// order.
var metricModes = []string{modeReps, modeTime, modeCardio, modeDistance}

// metricModeForEntry: the authoritative metric for an entry; reps rows take
// precedence over timed/cardio rows. False when the entry's work rows mix
// modes and no fallback was given.
func metricModeForEntry(entry any, fallback any) (string, bool) {
	for _, mode := range metricModes {
		if len(completedRowsForMode(entry, mode)) > 0 {
			return mode, true
		}
	}
	return modeForEntry(entry, fallback)
}

// metricRowsForEntry: the entry's completed rows for its metric — the
// requested one when it is a mode, else the entry's own.
func metricRowsForEntry(entry any, mode any) []any {
	requested := ""
	if s, ok := mode.(string); ok {
		requested = strings.ToLower(strings.TrimSpace(s))
	}
	resolved := ""
	has := false
	for _, m := range metricModes {
		if m == requested {
			resolved, has = requested, true
			break
		}
	}
	if !has {
		resolved, has = metricModeForEntry(entry, nil)
	}
	if !has || resolved == "" {
		return nil
	}
	return completedRowsForMode(entry, resolved)
}

// entriesForExercise: every saved occurrence of an exercise in one workout,
// in its stored order.
func entriesForExercise(w any, exId any) []any {
	var id string
	switch v := exId.(type) {
	case string:
		id = v
	case Exercise:
		id = v.ID
	default:
		id = str(exId)
	}
	if id == "" {
		return nil
	}
	wm := objOf(w)
	if wm == nil {
		return nil
	}
	var out []any
	for _, item := range listOf(wm["entries"]) {
		if e := objOf(item); e != nil && str(e["id"]) == id {
			out = append(out, item)
		}
	}
	return out
}

// metricEntry: one occurrence of an exercise in a workout, with its metric
// and the rows that count for it.
type metricEntry struct {
	entry   map[string]any
	mode    string
	hasMode bool
	rows    []any
}

// metricEntriesForExercise: metric data for every occurrence in one workout,
// including legacy reps topW-only records.
func metricEntriesForExercise(w any, exId any) []metricEntry {
	var out []metricEntry
	for _, eItem := range entriesForExercise(w, exId) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		mode, hasMode := metricModeForEntry(e, nil)
		var rows []any
		if hasMode {
			rows = metricRowsForEntry(e, mode)
		}
		if len(rows) > 0 || (mode == modeReps && bestWeightForEntry(e) > 0) {
			out = append(out, metricEntry{entry: e, mode: mode, hasMode: hasMode, rows: rows})
		}
	}
	return out
}

// completedRepsOf: total reps from one completed row, counting only
// completed limbs of a per-side row.
func completedRepsOf(set any) float64 {
	if isSideSet(set) {
		sides := objOf(set)["sides"]
		sm := objOf(sides)
		total := 0.0
		for _, key := range []string{"L", "R"} {
			side := objOf(sm[key])
			if side != nil && jsStrictBool(side["done"]) {
				total += math.Max(0, num0(side["r"]))
			}
		}
		return total
	}
	m := objOf(set)
	if m == nil || !jsStrictBool(m["done"]) {
		return 0
	}
	return math.Max(0, num0(m["r"]))
}

// bestWeightForEntry: best load from completed work rows, with a guarded
// reps-only legacy topW fallback. Reps rows are the authoritative load
// metric for a mixed entry; otherwise every completed work row counts (timed
// holds can carry an added load too). On an assistance machine the smallest
// load is the best set, so "best" folds the other way (issue #232).
func bestWeightForEntry(entry any) float64 {
	e := objOf(entry)
	if e == nil {
		e = map[string]any{}
	}
	target := objOf(e["target"])
	if target == nil {
		target = e
	}
	var workRows []any
	for _, s := range listOf(e["sets"]) {
		if phaseForSet(s, phaseWork) == phaseWork {
			workRows = append(workRows, s)
		}
	}
	repsRows := metricRowsForEntry(e, modeReps)
	completedRows := repsRows
	if len(completedRows) == 0 {
		completedRows = nil
		for _, s := range workRows {
			if hasCompletedWork(s) && !isWarmupRow(s) {
				completedRows = append(completedRows, s)
			}
		}
	}
	// The entry's own id resolves the catalogue row; an entry without one is
	// judged on its own fields.
	var assistedRef any
	if id := str(e["id"]); id != "" {
		assistedRef = Exercise{ID: id}
	} else {
		assistedRef = e
	}
	assisted := isAssistedOf(assistedRef)
	best := 0.0
	hasUsableWeight := false
	for _, set := range completedRows {
		var completedSets []any
		if isSideSet(set) {
			sides := objOf(set)["sides"]
			sm := objOf(sides)
			for _, key := range []string{"L", "R"} {
				side := objOf(sm[key])
				if side != nil && jsStrictBool(side["done"]) {
					completedSets = append(completedSets, side)
				}
			}
		} else {
			completedSets = []any{set}
		}
		for _, cs := range completedSets {
			csm := objOf(cs)
			weight, ok := numStrict(csm["w"])
			if !ok {
				continue
			}
			// A 0 on an assistance machine is a row with no load entered, not
			// a set done with no help at all.
			if assisted && !(weight > 0) {
				continue
			}
			if hasUsableWeight {
				best = betterWeightOf(str(e["id"]), best, weight)
			} else {
				best = weight
			}
			hasUsableWeight = true
		}
	}
	// A real completed row, including an explicit zero for an unloaded
	// bodyweight set, always wins. A manual topW is only useful for old
	// records whose rows did not carry a usable load.
	if hasUsableWeight {
		return best
	}
	parentMode := modeForSet(map[string]any{}, target)
	hasNonRepsWorkRow := false
	for _, s := range workRows {
		if modeForSet(s, target) != modeReps {
			hasNonRepsWorkRow = true
			break
		}
	}
	hasWarmupRow := false
	for _, s := range listOf(e["sets"]) {
		if isWarmupRow(s) {
			hasWarmupRow = true
			break
		}
	}
	topWeight, hasTop := numStrict(e["topW"])
	// topW predates phase-tagged warm-ups. It remains a fallback for legacy
	// all-work records, but cannot override resolved work rows once any
	// warm-up marker exists.
	if parentMode == modeReps && !hasNonRepsWorkRow && !hasWarmupRow && hasTop &&
		(best <= 0 || (assisted && topWeight > 0 && topWeight < best) || (!assisted && topWeight > best)) {
		best = topWeight
	}
	return best
}

/* ---------- day plan (history/day-plan.ts) ---------- */

// routineExists: the profile has a routine with this id.
func routineExists(S map[string]any, id string) bool {
	for _, item := range listOf(S["routines"]) {
		if r := objOf(item); r != nil && str(r["id"]) == id {
			return true
		}
	}
	return false
}

// idListOf: the app's `([] as string[]).concat(value || [])` — a list, a
// single value wrapped, null and "" as nothing.
func idListOf(v any) []string {
	var out []string
	for _, item := range arrayOf(v) {
		if s, ok := item.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

// effectiveRoutineIds: the routines planned for a date, in merge order.
// Plural is the primary form now that a weekday can hold several routines
// (S.week[wd] is string[]); [] — a stray empty array, or a key that is
// absent — all mean rest, so "is this a rest day?" is
// len(effectiveRoutineIds(...)) == 0.
//
// S.dayPlan[iso] stays scalar (a routine id, the 'rest' sentinel, or
// undefined). A date given several routines keeps the whole list in
// S.dayPlanIds[iso], read only while its first id is still S.dayPlan[iso]
// (day-pick.ts). A coach week (S.queue) has no weekdays: its sessions are
// done in order, and the first undone one is today's session — so it goes
// in front of whatever the weekday holds. An override naming a queue
// session is a PIN: the session is that day's, with the weekday's own
// routines riding along as on any queue day.
func effectiveRoutineIds(S any, iso, today string) []string {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	dayPlan := objOf(sm["dayPlan"])
	ov, hasOv := dayPlan[iso]
	if !hasOv {
		ov = nil
	}
	if s, ok := ov.(string); ok && s == "rest" {
		return nil
	}
	if list := dayPickList(sm, iso); list != nil {
		var left []string
		for _, id := range list {
			if routineExists(sm, id) && pinState(sm, id, today, iso) != "done" {
				left = append(left, id)
			}
		}
		if len(left) > 0 {
			return left
		}
	}
	ovID := ""
	if s, ok := ov.(string); ok {
		ovID = s
	}
	pin := ""
	if ovID != "" && ovID != "rest" {
		pin = pinState(sm, ovID, today, iso)
	}
	if pin == "" && ovID != "" && ovID != "rest" && routineExists(sm, ovID) {
		return []string{ovID}
	}
	wd := int(isoAt(iso).Weekday())
	loop := loopIds(sm)
	var weekday []string
	if week := objOf(sm["week"]); week != nil {
		for _, id := range idListOf(week[str(wd)]) {
			if routineExists(sm, id) && !loop[id] {
				weekday = append(weekday, id)
			}
		}
	}
	q := ""
	if pin == "open" {
		q = ovID
	} else {
		q = queueNext(sm, iso, today)
	}
	// The planner's weekday pointers stay hidden on the queue's day even
	// when it has no session for it: those sessions have their days.
	if q != "" || queueLiveOn(sm, iso, today) {
		queueIDs := map[string]bool{}
		if qm := objOf(sm["queue"]); qm != nil {
			for _, id := range idListOf(qm["ids"]) {
				queueIDs[id] = true
			}
		}
		var filtered []string
		for _, id := range weekday {
			if !queueIDs[id] {
				filtered = append(filtered, id)
			}
		}
		weekday = filtered
	}
	if q != "" {
		out := []string{q}
		return append(out, weekday...)
	}
	return weekday
}

// dayOverridden: whether a date's own pick is in force (the "changed for
// this day" / "rescheduled" marks): a rest marker, or a pick with something
// not yet fulfilled.
func dayOverridden(S any, iso, today string) bool {
	sm := objOf(S)
	if sm == nil {
		return false
	}
	dayPlan := objOf(sm["dayPlan"])
	ov, hasOv := dayPlan[iso]
	if !hasOv {
		return false
	}
	if s, ok := ov.(string); ok && s == "rest" {
		return true
	}
	// A combined pick counts by the routines it still holds; with none left,
	// as its first id alone.
	var held []string
	for _, id := range dayPick(sm, iso) {
		if routineExists(sm, id) {
			held = append(held, id)
		}
	}
	ovID := str(ov)
	var check []string
	if len(held) > 1 {
		check = held
	} else {
		check = []string{ovID}
	}
	for _, id := range check {
		if pinState(sm, id, today, iso) != "done" {
			return true
		}
	}
	return false
}

// effectiveRoutines: the routine rows a date holds, in merge order.
func effectiveRoutines(S any, iso, today string) []map[string]any {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	var out []map[string]any
	for _, id := range effectiveRoutineIds(sm, iso, today) {
		for _, item := range listOf(sm["routines"]) {
			if r := objOf(item); r != nil && str(r["id"]) == id {
				out = append(out, r)
				break
			}
		}
	}
	return out
}

// effectiveRoutineId: the first routine a date holds, or nothing.
func effectiveRoutineId(S any, iso, today string) (string, bool) {
	ids := effectiveRoutineIds(S, iso, today)
	if len(ids) == 0 {
		return "", false
	}
	return ids[0], true
}

// effectiveRoutine: the first routine a date holds, or nothing.
func effectiveRoutine(S any, iso, today string) (map[string]any, bool) {
	rs := effectiveRoutines(S, iso, today)
	if len(rs) == 0 {
		return nil, false
	}
	return rs[0], true
}

// nextTrainingDayInfo: the next day that actually has something to train —
// the whole day's routines plus the first for the "what's next" label. A
// routine with no exercises does not count: starting one lands you in an
// empty session.
type nextTrainingDayInfo struct {
	iso      string
	weekday  int
	routines []map[string]any
	routine  map[string]any
}

// nextTrainingDayFor looks forward from iso (exclusive), taking a date
// string rather than reading the clock so callers and tests agree on "today".
func nextTrainingDayFor(S any, iso, today string) *nextTrainingDayInfo {
	base := isoAt(iso)
	for i := 1; i <= 7; i++ {
		d := base.AddDate(0, 0, i)
		nextISO := localIso(d)
		routines := effectiveRoutines(S, nextISO, today)
		for _, r := range routines {
			if len(listOf(r["ex"])) > 0 {
				return &nextTrainingDayInfo{iso: nextISO, weekday: int(d.Weekday()), routines: routines, routine: routines[0]}
			}
		}
	}
	return nil
}
