// How a session's exercise entries are built from a routine (session-start.js).
// Shared by the live start and by "log a past workout", which is the same
// screen pointed at another day — both must walk up to identical entries, or
// the two paths drift apart the first time a prescription rule changes.
//
// The MCP surface reads this through preview_session: the same builder the app
// starts a session with, so the preview cannot drift from what the screen
// shows.
package opengym

import "math"

// startsFromLast is session-start.js startsFromLast: where a planned session's
// reps come from (Settings → During a workout). 'plan', the default: the
// routine's own sets × reps, with history and the progression policy deciding
// the weight. 'last': the reps you logged last time, the way every planned
// session opened before this setting existed. A profile saved before it, or
// one that never chose, reads as 'plan'.
func startsFromLast(st any) bool {
	sm := objOf(st)
	if sm == nil {
		return false
	}
	s, _ := sm["startFrom"].(string)
	return s == "last"
}

// carriedWarmupRow is session-start.js carriedWarmupRow: one carried warm-up
// row — the load and reps (or duration) the last session logged, reset for the
// new one. Nothing else survives — not done, not effort, not the tick time,
// not drops or bursts. A per-side row keeps each side's own numbers and
// resyncs its aggregate. `edited` stays, so a warm-up you set by hand is
// carried again next time.
func carriedWarmupRow(row any, mode string) map[string]any {
	rm := objOf(row)
	if rm == nil {
		rm = map[string]any{}
	}
	if isSideSet(row) {
		sides := objOf(rm["sides"])
		side := func(v any) map[string]any {
			sm := objOf(v)
			if sm == nil {
				sm = map[string]any{}
			}
			return map[string]any{"w": num0(sm["w"]), "r": num0(sm["r"]), "done": false}
		}
		return syncSideAggregate(map[string]any{
			"phase": "warmup", "warmup": true, "edited": true,
			"sides": map[string]any{"L": side(sides["L"]), "R": side(sides["R"])},
		})
	}
	if mode == "time" {
		out := map[string]any{"w": num0(rm["w"]), "done": false, "phase": "warmup", "warmup": true, "edited": true}
		if rm["sec"] != nil {
			out["sec"] = rm["sec"]
		}
		return out
	}
	return map[string]any{"w": num0(rm["w"]), "r": num0(rm["r"]), "done": false, "phase": "warmup", "warmup": true, "edited": true}
}

// withCarriedWarmups is session-start.js withCarriedWarmups: puts a carried
// warm-up block in front of the finished work rows. Only the rows you set by
// hand (`edited`, workout-model.js markWarmupEdited) keep last time's numbers;
// an automatic rung in the block is built again with insertWarmupRow, so it
// still ramps toward today's work weight instead of freezing at the one it was
// made for. The block's length is last time's.
func withCarriedWarmups(rows []any, carry []any, mode string, cfg any, step any, floor float64) []any {
	out := rows
	for _, row := range carry {
		rm := objOf(row)
		if rm != nil && jsStrictBool(rm["edited"]) {
			at := -1
			for i, item := range out {
				if !isWarmupRow(item) {
					at = i
					break
				}
			}
			nr := carriedWarmupRow(row, mode)
			if at == -1 {
				out = append(out, nr)
			} else {
				next := make([]any, 0, len(out)+1)
				next = append(next, out[:at]...)
				next = append(next, nr)
				next = append(next, out[at:]...)
				out = next
			}
			continue
		}
		out = insertWarmupRow(out, mode, cfg, step, floor)
	}
	return out
}

// carriedWarmups is session-start.js carriedWarmups: the warm-up block "Your
// last session" carries into a planned build (#525), or nil when there is
// nothing to carry — no last entry, no warm-up rows in it, or rows that no
// longer fit the exercise's mode. A block with no row set by hand is an
// automatic ramp, so that is nil too.
func carriedWarmups(st any, cfg any, routine any, noProg bool) []any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	// Rest-pause sessions logged before #1252 (1.4.6) hold the activation set
	// as a warm-up row at the full work weight; carrying that in front of
	// today's work row would do it twice.
	if !startsFromLast(st) || noProg {
		return nil
	}
	if it := objOf(cm["intensifier"]); it != nil && str(it["type"]) == "restpause" {
		return nil
	}
	// A slot that chose its warm-ups (auto, its own saved rows, none) keeps
	// that choice: today's tweaks are today's (#525).
	if warmupModeOf(cm) != "" {
		return nil
	}
	mode := modeOf(cm)
	// Cardio has no carried warm-up block.
	if mode == "cardio" {
		return nil
	}
	var rid *string
	if rm := objOf(routine); rm != nil {
		if s, ok := rm["id"].(string); ok && s != "" {
			rid = &s
		}
	}
	le := lastEntryFor(st, str(cm["id"]), rid)
	if le == nil {
		return nil
	}
	rows := le.warmups
	anyEdited := false
	for _, row := range rows {
		if rm := objOf(row); rm != nil && jsStrictBool(rm["edited"]) {
			anyEdited = true
			break
		}
	}
	if !anyEdited {
		return nil
	}
	fits := func(row any) bool {
		rm := objOf(row)
		if rm == nil {
			return false
		}
		if mode == "time" {
			return num0(rm["sec"]) > 0
		}
		return isSideSet(row) || num0(rm["r"]) > 0
	}
	for _, row := range rows {
		if !fits(row) {
			return nil
		}
	}
	return rows
}

// plannedOpts is session-start.js buildPlannedEntry's opts: noProg builds the
// routine's own numbers with no prescription, as an excluded routine does.
// Today is the session's day for the programme and deload-cycle reads (JS
// todayISO()).
type plannedOpts struct {
	NoProg bool
	Today  string
}

// buildPlannedEntry is session-start.js buildPlannedEntry: one planned
// exercise, built the way a session builds it: the prescription, the rows it
// opens with and the target it is judged against. The session start, a
// mid-session edit of the exercise, and an exercise added to or swapped into a
// planned session all build through here, so an entry cannot come out
// differently depending on where it was made. `routine` is the one the
// exercise is planned in: its own history comes first (#216) and its policy
// applies.
func buildPlannedEntry(stored any, cfg any, routine any, o plannedOpts) map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	return inExUnit(stored, cm, func(st, c any) map[string]any {
		return planEntry(st, c, routine, o.NoProg, o.Today)
	})
}

// planEntry is session-start.js planEntry: the body of buildPlannedEntry
// inside the exercise's own unit.
func planEntry(stored any, cfg any, routine any, noProg bool, today string) map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	id := str(cm["id"])
	// What a dumbbell weight means for this exercise today (dumbbells.js): the
	// history it progresses from is read in that meaning, so a switch from
	// "40 total" to per bell opens at 20, not at 40 a hand.
	meaning := dbLoadFor(stored, cm)
	st := historyAs(stored, id, meaning)
	unit := profileUnit(st)
	// `plan` is kept on the entry purely so the workout can explain the number
	// it chose.
	var plan prescription
	if noProg {
		plan = prescription{Policy: "off", Kind: "off"}
	} else {
		plan = nextPrescription(st, cm, routine)
	}
	// The warm-up ramp and the prescription snap to the exercise's own
	// increment (1.25 kg plates exist), not the unit default; a timed
	// exercise's `inc` is seconds, so it keeps the default for its optional
	// load.
	step := defaultIncrementOf(id, unit)
	if modeOf(cm) == "reps" {
		step = weightIncrement(cm, unit)
	}
	// A running programme's target for this exercise this week (programmes.go)
	// replaces the policy's prescription. A training-max rule runs its own
	// percentages: a programme's %1RM and a deload week of your own leave it
	// alone, as its fourth week is the deload already.
	tmRule := isTmPolicy(plan.Policy) && plan.Tm != nil && *plan.Tm > 0
	var rid *string
	if rm := objOf(routine); rm != nil {
		if s, ok := rm["id"].(string); ok && s != "" {
			rid = &s
		}
	}
	at := activeDay(stored, today)
	var slot *programmeSlotOut
	if !noProg && !tmRule {
		slot = programmeSlot(stored, ridText(rid), id, at)
	}
	// A deload week of your own (deloadcycle.go), with no programme running:
	// fewer work sets, the weight and reps where they were, and the session
	// kept out of progression. Only a lifting exercise of a routine; a timed
	// hold or cardio trains as usual.
	cycle := false
	if !noProg && slot == nil && !tmRule && routine != nil && modeOf(cm) == "reps" {
		if py := listOf(cm["pyramid"]); len(py) == 0 {
			stAt := programmeStatus(stored, at)
			progOn := stAt != nil && stAt.Current != nil
			cycle = isDeloadDay(stored, at, progOn)
		}
	}
	if cycle {
		var lastW *float64
		for _, sess := range sessionsFor(st, id, cm, rid) {
			if sess.Mode == "reps" {
				w := sess.Weight
				lastW = &w
			}
		}
		n := deloadSets(cm["sets"])
		oldWeight := plan.Weight
		oldKind := plan.Kind
		plan = prescription{Policy: plan.Policy, Kind: "deloadweek", Sets: &n}
		if lastW != nil && *lastW > 0 {
			plan.Weight = lastW
		} else if oldWeight != nil && oldKind != "up" {
			plan.Weight = oldWeight
		} else if num0(cm["weight"]) > 0 {
			w := num0(cm["weight"])
			plan.Weight = &w
		}
		if num0(cm["reps"]) > 0 {
			r := num0(cm["reps"])
			plan.Reps = &r
		}
		plan.Why = why{Tpl: "Deload week: {0} of {1} sets, same weight. Lighter on purpose.",
			Args: []any{n, math.Max(1, num0(cm["sets"]))}}
		plan.Prog = map[string]any{"deload": true}
	}
	// What the rows are built from: the routine's own, with a deload week's
	// fewer sets, or the sets a training-max rule asks for (5/3/1's three,
	// intensification's own).
	rowCfg := cm
	if cycle || (tmRule && plan.Sets != nil && *plan.Sets > 0) {
		rowCfg = copyMap(cm)
		if plan.Sets != nil {
			rowCfg["sets"] = *plan.Sets
		}
	}
	policyKind := plan.Kind
	if slot != nil {
		plan = programmePlan(st, cm, plan, slot, step)
	}
	planReps := !startsFromLast(st) || plan.Kind == "programme"
	fromLast := !noProg && policyKind == "off" && slot == nil && startsFromLast(st)
	// Warm-ups ramp over the dumbbells you own when the profile lists them
	// (issue #376): a rung lands on the heaviest bell under it, never on a
	// weight in between that no rack holds.
	ramp := any(step)
	var owned []float64
	if modeOf(cm) == "reps" {
		if ws := ownedWeightsFor(st, cm); len(ws) > 0 {
			owned = ws
			ramp = ws
		}
	}
	// Back-off sets step down from the top set by the exercise's own step
	// (backoff.go).
	backoffStep := 0.0
	if !tmRule && modeOf(cm) == "reps" && backoffStepOf(cm, unit) != 0 {
		backoffStep = step
	}
	// Or at a share of the top set, with reps of their own when the plan names
	// them and no rule decided every row's reps. The share lands on what the
	// gym can load (dropGrid), never on a tenth nobody can put on the bar.
	backoffPct := 0.0
	if backoffStep != 0 {
		backoffPct = backoffPctOf(cm)
	}
	backoffReps := 0.0
	if backoffPct != 0 && plan.RowReps == nil {
		backoffReps = backoffRepsOf(cm)
	}
	// Warm-ups carried from the last session ("Your last session") are final:
	// they go in front AFTER the prescription, back-off and intensifier steps,
	// none of which may rewrite them.
	warmCarry := carriedWarmups(st, cm, routine, noProg)
	// A generated or saved warm-up block (warmupramp.go) is built last too,
	// from the weight the first work set really opens at, on the active gym's
	// plates and dumbbells.
	ws := warmupSource(st, cm)
	block := warmCarry == nil && (ws.Kind == "auto" || ws.Kind == "own")
	buildOpts := buildOptions{
		step: ramp, rid: rid,
		useTarget: policyKind == "off" && !fromLast,
		planReps:  planReps, fromLast: fromLast,
	}
	// Bands that go up start the reps again from the bottom (buildsets.go
	// seedBands): the heavier band is this session's progress, not one rep
	// more on top of it.
	climbReps := 0.0
	if plan.Reps != nil {
		climbReps = bandClimbReps(st, rowCfg, buildOpts)
	}
	if climbReps != 0 {
		c := climbReps
		plan.Reps = &c
		plan.RowReps = nil
		plan.Why = why{}
	}
	// On the gym's own bells or stack: history or the confirmed weight may hold
	// a load this rack lacks.
	builtCfg := rowCfg
	if warmCarry != nil || block {
		builtCfg = copyMap(rowCfg)
		builtCfg["warmupSets"] = 0
	}
	built := rowsOnOwned(applyPrescription(buildSets(st, builtCfg, buildOpts), &plan, ramp, barFloor(st, id), isAssistedOf(cm)), anyFloatSlice(owned))
	stepped := withAmrap(built, plan.RowAmrap)
	if backoffStep != 0 {
		var grid any
		if backoffPct != 0 {
			grid = dropGrid(st, cm)
		}
		stepped = applyBackoff(stepped, backoffStep, backoffPct, grid)
	}
	rows := stepped
	if backoffReps != 0 {
		rows = applyBackoffReps(stepped, backoffReps)
	}
	shaped := applyIntensifierPlan(rows, cm, dropGrid(st, cm))
	var sets []any
	floor := barFloor(st, id)
	switch {
	case warmCarry != nil:
		sets = withCarriedWarmups(shaped, warmCarry, modeOf(cm), cm, ramp, floor)
	case block:
		sets = withWarmupBlock(st, cm, shaped, warmupBlockOpts{Grid: dropGrid(st, cm), Floor: floor, Unit: unit})
	default:
		sets = shaped
	}
	// `preType` is the routine editor's memory of the slot before a routine
	// type (circuit.js), not a target.
	target := copyMap(cm)
	delete(target, "preType")
	// Stamped on the session, so the meaning it was logged with stays with it
	// (dumbbells.js).
	if meaning != dbLoadAs {
		target["dbLoad"] = meaning
	}
	// The target says what the rows open at, so it sits on the same rack.
	if owned != nil && plan.Weight != nil && *plan.Weight > 0 {
		w := ownedFloor(owned, *plan.Weight)
		plan.Weight = &w
	}
	if plan.Weight != nil {
		target["weight"] = *plan.Weight
	}
	if plan.Reps != nil {
		target["reps"] = *plan.Reps
	}
	if plan.Sec != nil {
		target["sec"] = *plan.Sec
	}
	if plan.Sets != nil {
		target["sets"] = *plan.Sets
	}
	// Triple progression's per-set aim (readSession grades by it). Only a
	// session whose prescription set it carries one.
	if plan.RowReps != nil {
		target["rowReps"] = plan.RowReps
	} else if backoffReps != 0 {
		// Back-off sets at reps of their own: each work row's aim, the top
		// set's first.
		rr := []float64{}
		for _, s := range rows {
			if !isWarmupRow(s) {
				rr = append(rr, num0(objOf(s)["r"]))
			}
		}
		target["rowReps"] = rr
	} else {
		delete(target, "rowReps")
	}
	// The step the back-off sets were built with, kept on the session so
	// reading it back holds each set to its own weight even after the plan
	// changes. A % back-off session stamps its share instead.
	if backoffStep != 0 && backoffPct == 0 {
		target["backoffStep"] = backoffStep
	} else {
		delete(target, "backoffStep")
	}
	if backoffPct != 0 {
		target["backoffPct"] = backoffPct
	}
	// A training-max rule's TM, the unit it is in, its 5/3/1 week or phase and
	// each row's weight (trainingmax.go): the next session reads on from them.
	// Cleared otherwise, so a target that picked them up from a copied config
	// never reads as a stamped session.
	if tmRule {
		target["tm"] = *plan.Tm
		tu := "kg"
		if unit == "lb" {
			tu = "lb"
		}
		target["tmU"] = tu
	} else {
		delete(target, "tm")
		delete(target, "tmU")
	}
	if tmRule && plan.Wk != nil {
		target["wk"] = *plan.Wk
	} else {
		delete(target, "wk")
	}
	if tmRule && (plan.Ph == "acc" || plan.Ph == "int") {
		target["ph"] = plan.Ph
	} else {
		delete(target, "ph")
	}
	if (tmRule && plan.RowWeights != nil) || backoffPct != 0 {
		rw := []float64{}
		for _, s := range rows {
			if !isWarmupRow(s) {
				rw = append(rw, num0(objOf(s)["w"]))
			}
		}
		target["rowWeights"] = rw
	} else {
		delete(target, "rowWeights")
	}
	// Undulating's day (progression.go DUP_DAYS): the next session reads it to
	// pick the day after.
	if plan.Dup != nil {
		target["dup"] = *plan.Dup
	} else {
		delete(target, "dup")
	}
	// Shorter rests (density): the rest this session runs on, which the next
	// one steps down from. "No timer" on the exercise stays no timer.
	if plan.Rest != nil && *plan.Rest > 0 && !jsTruth(target["restOff"]) {
		target["restSec"] = *plan.Rest
	}
	// Rows that opened at last session's reps rather than the plan's ("Your
	// last session", and no policy that decided reps), so the workout card can
	// say where the number came from. Written only when true, and never saved
	// with the finished workout. An exercise with progression off that opened
	// at last time's numbers (fromLast) says so too.
	carried := !planReps && (plan.Kind != "off" || fromLast) && plan.Reps == nil && modeOf(cm) == "reps"
	if carried {
		for _, s := range stepped {
			if !isWarmupRow(s) && rawNEQ(objOf(s)["r"], cm["reps"]) {
				carried = true
				break
			}
		}
	}
	// `planned` is what the routine asked for, kept apart from the target the
	// prescription moved, so the next session can tell an edited plan from a
	// progressed one (nextPrescription).
	out := map[string]any{"target": target, "plan": plan, "sets": sets, "planned": plannedOf(cm)}
	if carried {
		out["carried"] = true
	}
	if (slot != nil && slot.Deload) || cycle {
		out["deload"] = true
	}
	return out
}

// programmePlan is session-start.js programmePlan: the prescription a
// programme's target makes of the policy's. A %1RM with an estimate to take it
// from sets the weight; without one (a first session, a body-weight lift) the
// policy's weight stands. A deload week without a %1RM takes the policy's
// weight down by the deload factor. The reps and sets are left to the routine,
// the RPE rides along to be shown.
func programmePlan(st any, cfg any, plan prescription, slot *programmeSlotOut, step float64) prescription {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	id := str(cm["id"])
	reps := modeOf(cm) == "reps" && !isBw(cm) && !isAssistedOf(cm)
	var owned []float64
	if reps {
		owned = ownedWeightsFor(st, cm)
	}
	as := dbLoadOf(cm["dbLoad"])
	if as == "" {
		as = dbLoadOf(objOf(objOf(st)["dbLoad"])[id])
	}
	var weight *float64
	if reps && slot.Pct != nil {
		weight = pctWeight(st, id, *slot.Pct, pctWeightOpts{Step: step, Owned: owned, Floor: barFloor(st, id), As: as})
	}
	if weight == nil && slot.Deload && reps {
		base := num0(cm["weight"])
		if plan.Weight != nil {
			base = *plan.Weight
		}
		if base > 0 {
			w := deloadTo(base, step, deloadFactor)
			weight = &w
		}
	}
	tpl := "Week {0} of {1}"
	if slot.Pct != nil && weight != nil {
		tpl = "Week {0} of {1}: {2}% of your best 1RM"
	} else if slot.Deload {
		tpl = "Week {0} of {1}: deload week"
	}
	args := []any{slot.Week, slot.Weeks}
	if slot.Pct != nil {
		args = append(args, *slot.Pct)
	}
	out := prescription{Policy: plan.Policy, Kind: "programme", Why: why{Tpl: tpl, Args: args}}
	// Without a weight of its own the policy's stands, so the weight still
	// moves as it would have.
	if weight != nil {
		out.Weight = weight
	} else if plan.Weight != nil {
		out.Weight = plan.Weight
	}
	prog := map[string]any{"week": slot.Week, "weeks": slot.Weeks}
	if slot.Pct != nil {
		prog["pct"] = *slot.Pct
	}
	if slot.Rpe != nil {
		prog["rpe"] = *slot.Rpe
	}
	if slot.Deload {
		prog["deload"] = true
	}
	out.Prog = prog
	return out
}

// withAmrap is session-start.js withAmrap: a training-max rule's AMRAP rows
// (5/3/1's last set of weeks 1 to 3): taken to failure, at least the reps they
// ask for. `amrap` is one flag per work row in order; a logged row is kept.
func withAmrap(rows []any, amrap []bool) []any {
	anyTrue := false
	for _, b := range amrap {
		if b {
			anyTrue = true
			break
		}
	}
	if !anyTrue {
		return rows
	}
	k := -1
	out := make([]any, len(rows))
	for i, s := range rows {
		if isWarmupRow(s) {
			out[i] = s
			continue
		}
		k++
		if k < len(amrap) && amrap[k] {
			sm := objOf(s)
			if sm != nil && !jsTruth(sm["done"]) {
				nr := copyMap(sm)
				nr["failure"] = true
				out[i] = nr
				continue
			}
		}
		out[i] = s
	}
	return out
}

// inExUnit is session-start.js inExUnit: an exercise with a weight unit of its
// own (#657, ex-unit.js) is built in that unit: on the state as it sees it, so
// the progression's step, the warm-up ramp, the plates and a programme's %1RM
// land on that unit's grid. What comes out is stored back in the profile's
// unit, the numbers of the config it was built from kept as they were.
func inExUnit(stored any, cfg any, build func(st, cfg any) map[string]any) map[string]any {
	cm := objOf(cfg)
	id := ""
	if cm != nil {
		id = str(cm["id"])
	}
	if !exConverted(stored, id) {
		return build(stored, cfg)
	}
	out := build(exView(stored, id), viewTarget(stored, id, cfg))
	if out == nil {
		out = map[string]any{}
	}
	res := copyMap(out)
	res["target"] = storedTarget(stored, id, out["target"], cfg)
	if out["planned"] != nil {
		res["planned"] = storedTarget(stored, id, out["planned"], plannedOf(cfg))
	}
	sets := []any{}
	for _, s := range listOf(out["sets"]) {
		sets = append(sets, storedRow(stored, id, s, nil))
	}
	res["sets"] = sets
	return res
}

// builtOutOfProgression is session-start.js builtOutOfProgression: whether an
// entry is rebuilt the way an excluded routine builds its exercises: at the
// routine's own numbers, with no prescription. Only an entry whose routine is
// itself kept out is built that way — a hand-set noProg on one session only
// stops the session from counting.
func builtOutOfProgression(entry, routine any) bool {
	em := objOf(entry)
	rm := objOf(routine)
	if em == nil || rm == nil {
		return false
	}
	return jsStrictBool(em["noProg"]) && jsStrictBool(rm["excludeFromProgression"])
}

// buildSessionEntry is session-start.js buildSessionEntry: an exercise added
// to or swapped into a running session, beside `slot`. A planned slot builds
// it the way its routine would; freestyle reproduces what you did last time,
// so swapping barbell for dumbbell bench does not start you at an empty bar.
// Read from before the session's day when it is logged into the past
// (backfill.go sessionHistory).
func buildSessionEntry(st any, id string, cfg any, routine any, slot any, today string) map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	full := copyMap(cm)
	full["id"] = id
	past := sessionHistory(st)
	if routine != nil {
		return buildPlannedEntry(past, full, routine, plannedOpts{
			NoProg: builtOutOfProgression(slot, routine),
			Today:  today,
		})
	}
	return inExUnit(st, full, func(v, c any) map[string]any {
		return freestyleEntry(v, id, viewTarget(st, id, cfg))
	})
}

// freestyleEntry is session-start.js freestyleEntry: a freestyle exercise's
// entry — last time's rows, on the exercise's own step or the gym's bells,
// with the generated warm-up block when its source asks for one.
func freestyleEntry(st any, id string, cfg any) map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	full := copyMap(cm)
	full["id"] = id
	past := sessionHistory(st)
	// Freestyle stamps the meaning of a dumbbell weight and reads last time in
	// it, the way buildPlannedEntry does for a planned exercise (dumbbells.js).
	unit := profileUnit(st)
	step := any(defaultIncrementOf(id, unit))
	if modeOf(full) == "reps" {
		if ws := ownedWeightsFor(st, full); len(ws) > 0 {
			step = ws
		} else {
			step = weightIncrement(full, unit)
		}
	}
	ws := warmupSource(st, full)
	block := ws.Kind == "auto" || ws.Kind == "own"
	var owned []float64
	if modeOf(full) == "reps" {
		owned = ownedWeightsFor(st, full)
	}
	buildCfg := full
	if block {
		buildCfg = copyMap(full)
		buildCfg["warmupSets"] = 0
	}
	rows := buildSets(historyAs(past, id, dbLoadFor(st, full)), buildCfg, buildOptions{step: step, preferLast: true})
	rows = rowsOnOwned(rows, anyFloatSlice(owned))
	rows = applyIntensifierPlan(rows, full, dropGrid(st, full))
	sets := rows
	if block {
		sets = withWarmupBlock(st, full, rows, warmupBlockOpts{Grid: dropGrid(st, full), Floor: barFloor(st, id), Unit: unit})
	}
	return map[string]any{"target": withMeaning(st, cm, id), "plan": nil, "sets": sets}
}

// buildSessionEntries is session-start.js buildSessionEntries: a bare array of
// session entries. "Excluded from progression" is per-entry now
// (`entry.noProg`, written only when true) rather than a wrapper flag — a
// rehab routine merged into real work must exclude only its own exercises.
func buildSessionEntries(st any, r any, today string) []any {
	rm := objOf(r)
	noProg := false
	var cfgs []any
	if rm != nil {
		noProg = jsStrictBool(rm["excludeFromProgression"])
		cfgs = listOf(rm["ex"])
	}
	entries := make([]any, 0, len(cfgs))
	for _, item := range cfgs {
		cfg := objOf(item)
		if cfg == nil {
			continue
		}
		// The prescription is applied as the session is built, so you walk up
		// to the bar with the right weight already on the screen instead of
		// being told about it afterwards.
		built := buildPlannedEntry(st, cfg, r, plannedOpts{NoProg: noProg, Today: today})
		out := map[string]any{"id": str(cfg["id"])}
		if cfg["sg"] != nil {
			out["sg"] = cfg["sg"]
		}
		for k, v := range built {
			out[k] = v
		}
		// A programme's deload week stays out of progression, as a deload
		// routine does.
		if noProg || jsStrictBool(built["deload"]) {
			out["noProg"] = true
		}
		entries = append(entries, out)
	}
	// The rows a coach or planner set for this routine on this day (#972,
	// sessiontargets.go), in place of the prescription's; the routine and its
	// targets stay what they built.
	return withSessionTarget(st, r, entries, activeDay(st, today))
}

// activeDay is session-start.js `stored?.active?.d || todayISO()`: the day a
// planned session reads as running on.
func activeDay(stored any, today string) string {
	if sm := objOf(stored); sm != nil {
		if am := objOf(sm["active"]); am != nil {
			if s, ok := am["d"].(string); ok && s != "" {
				return s
			}
		}
	}
	return today
}

// ridText is a *string rid as the plain text programmeSlot takes.
func ridText(rid *string) string {
	if rid == nil {
		return ""
	}
	return *rid
}

// anyFloatSlice is a []float64 as the []any the owned-weight readers take.
func anyFloatSlice(list []float64) []any {
	out := make([]any, len(list))
	for i, v := range list {
		out[i] = v
	}
	return out
}

// rawNEQ is the app's `!==` on two stored values: nil and nil are equal, a
// nil against a value is not, two numbers compare as numbers, two strings as
// strings, and anything else is never equal.
func rawNEQ(a, b any) bool {
	if a == nil && b == nil {
		return false
	}
	if a == nil || b == nil {
		return true
	}
	af, aok := num(a)
	bf, bok := num(b)
	if aok && bok {
		return af != bf
	}
	as, aIsStr := a.(string)
	bs, bIsStr := b.(string)
	if aIsStr && bIsStr {
		return as != bs
	}
	return true
}
