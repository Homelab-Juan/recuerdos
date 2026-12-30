// The six write handlers of the openGym tool surface (ADR 0026 D6/D7, slice
// S5a): write-tools.js's log_workout, routine-tools.js's create_routine /
// update_routine / delete_routine / create_exercise and
// bodyweight-tools.js's log_bodyweight, over the Go DocEngine with no HTTP
// hop — the engine IS the document store, the principal rides the context,
// and every write is a full-document write over the revision it read.
//
// log_workout keeps its own attempt loop, as write-tools.js does: the unit
// and the dumbbell-weight meanings are frozen at the first read, so a retry
// after another device switched kg ↔ lb reads the same numbers the same way,
// and what is written is the raw clone plus the workout — a default filled in
// here would be stamped as an edit made now and land on every device. The
// five plan writes go through writePlan (toolsupport.go), the
// routine-tools.js spine: read, change over a deep copy, answer the view,
// write over the revision it read, and rebuild on a 409.
package opengym

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
)

/* ---------- the tool's arguments ---------- */

// buildResult and appendResult carry the lib's answers through
// withCustomsIndexed: the generic takes one type, and Go has no tuples, so
// the two-value answers travel in a struct.
type buildResult struct {
	built    builtWorkout
	problems []logProblem
}

type appendResult struct {
	added   bool
	reason  string
	workout map[string]any
}

// logWorkoutInput is write-tools.js inputOf: the tool's snake_case parameters
// as the lib's description reads them — camelCase, exercises and sets keyed
// the way log-workout.ts keys them. Only what the caller sent is carried;
// exercises and sets are always lists, as `(p.exercises || []).map` makes
// them.
func logWorkoutInput(params map[string]any) map[string]any {
	input := map[string]any{}
	for _, k := range []string{"date", "start", "name", "note", "unit"} {
		if v := params[k]; v != nil {
			input[k] = v
		}
	}
	if v := params["duration_min"]; v != nil {
		input["durationMin"] = v
	}
	if v := params["speed_unit"]; v != nil {
		input["speedUnit"] = v
	}
	exs := []any{}
	for _, item := range listOf(params["exercises"]) {
		ex := objOf(item)
		if ex == nil {
			ex = map[string]any{}
		}
		row := map[string]any{}
		if v := ex["exercise"]; v != nil {
			row["exercise"] = v
		}
		if v := ex["create_custom"]; v != nil {
			row["createCustom"] = v
		}
		if v := ex["body_part"]; v != nil {
			row["bodyPart"] = v
		}
		if v := ex["note"]; v != nil {
			row["note"] = v
		}
		sets := []any{}
		for _, sItem := range listOf(ex["sets"]) {
			s := objOf(sItem)
			if s == nil {
				s = map[string]any{}
			}
			sRow := map[string]any{}
			for _, k := range []string{"reps", "seconds", "weight", "warmup", "failure", "rir", "rpe", "minutes", "speed", "distance", "incline"} {
				if v := s[k]; v != nil {
					sRow[k] = v
				}
			}
			sets = append(sets, sRow)
		}
		row["sets"] = sets
		exs = append(exs, row)
	}
	input["exercises"] = exs
	return input
}

// givenAny is update_routine's guard's reading of "given": the key there and
// not null — the schema's optional, as the app sees it.
func givenAny(params map[string]any, keys ...string) bool {
	for _, k := range keys {
		if v, ok := params[k]; ok && v != nil {
			return true
		}
	}
	return false
}

// expectedRevision is p.expected_revision as the revision a write must land
// on: Number.isInteger's reading — a whole number, or not one at all.
func expectedRevision(v any) (int, bool) {
	switch t := v.(type) {
	case json.Number:
		f, err := t.Float64()
		if err != nil || f != math.Trunc(f) {
			return 0, false
		}
		return int(f), true
	case float64:
		if t != math.Trunc(t) {
			return 0, false
		}
		return int(t), true
	}
	return 0, false
}

/* ---------- the answers ---------- */

// planViewGo is routine-tools.js planView: the routine as get_routine reads
// it from the document just built, plus the custom exercises the call made
// for it, so a preview shows both.
func planViewGo(S map[string]any, out planOut) any {
	ro, ok := out.result.(routineWriteOut)
	if !ok {
		return nil
	}
	v := routineViewGo(S, str(ro.routine["id"]))
	if len(ro.created) > 0 {
		nce := make([]any, 0, len(ro.created))
		for _, c := range ro.created {
			nce = append(nce, map[string]any{"id": c["id"], "name": c["n"], "body_part": c["bp"]})
		}
		v["new_custom_exercises"] = nce
	}
	return v
}

// routineViewGo is routine-tools.js routineView: the routine as get_routine
// reads it. The engine's revision is writePlan's to add, and the weekdays
// are the ones the write just put it on.
func routineViewGo(S map[string]any, id string) map[string]any {
	v, err := getRoutinePayload(S, id)
	if err != nil || v == nil {
		v = map[string]any{"id": id}
	}
	out := copyMap(v)
	delete(out, "revision")
	out["weekdays"] = routineWeekdays(S, id)
	return map[string]any{"routine": out}
}

// deleteRoutineView is delete_routine's view: what went, and the dates it
// was cleared from — Object.keys of the dropped map, sorted here so the
// answer does not depend on map order.
func deleteRoutineView(S map[string]any, out planOut) any {
	ro, ok := out.result.(deleteRoutineOut)
	if !ok {
		return nil
	}
	v := map[string]any{"deleted": map[string]any{"id": ro.routine["id"], "name": ro.routine["name"]}}
	if len(ro.dropped) > 0 {
		keys := make([]string, 0, len(ro.dropped))
		for k := range ro.dropped {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		v["dates_cleared"] = strListAny(keys)
	}
	return v
}

// exerciseViewGo is create_exercise's view: the exercise as the app stores
// it, read back in the tool's words.
func exerciseViewGo(S map[string]any, out planOut) any {
	eo, ok := out.result.(exerciseWriteOut)
	if !ok {
		return nil
	}
	c := eo.exercise
	ev := map[string]any{"id": c["id"], "name": c["n"], "body_part": c["bp"]}
	if c["eq"] != nil {
		ev["equipment"] = c["eq"]
	}
	if str(c["desc"]) != "" {
		ev["description"] = c["desc"]
	}
	if jsTruth(c["primaries"]) {
		ev["primary_muscles"] = c["primaries"]
		if c["secondaries"] != nil {
			ev["secondary_muscles"] = c["secondaries"]
		}
	}
	v := map[string]any{"exercise": ev}
	if eo.closeMatches != nil {
		v["close_matches"] = eo.closeMatches
	}
	return v
}

// weighInViewGo is log_bodyweight's view: the weigh-in that landed and the
// day it landed on, as the charts read it — the day's value is the one the
// profile's daily-value setting picks.
func weighInViewGo(S map[string]any, out planOut) any {
	bo, ok := out.result.(bwOut)
	if !ok {
		return nil
	}
	var day map[string]any
	for _, item := range listOf(S["bodyweight"]) {
		if b := objOf(item); b != nil && str(b["d"]) == bo.d {
			day = b
			break
		}
	}
	dayWeight := bo.reading["w"]
	if day != nil && day["w"] != nil {
		dayWeight = day["w"]
	}
	readings := []any{}
	for _, r := range readingsOf(day) {
		at := r["at"]
		if str(at) == "" {
			at = nil
		}
		readings = append(readings, map[string]any{"time": at, "weight": r["w"]})
	}
	weighIn := map[string]any{"date": bo.d, "time": bo.reading["at"], "weight": bo.reading["w"], "unit": bo.unit}
	if bo.corrected {
		weighIn["corrected"] = true
	}
	return map[string]any{
		"weigh_in": weighIn,
		"day": map[string]any{
			"date":        bo.d,
			"weight":      dayWeight,
			"daily_value": dailyModeOf(S),
			"readings":    readings,
		},
	}
}

/* ---------- log_workout ---------- */

// logWorkout is write-tools.js's handler over the engine: the session the
// user described, built, checked and filed into their history as if it had
// been logged on the phone. What the lib will not guess at comes back as
// `problems` with candidates, for the model to put to the user.
func (r *ToolRegistry) logWorkout(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	dryRun := jsStrictBool(params["dry_run"])
	allowDuplicate := jsStrictBool(params["allow_duplicate"])
	speedUnitArg := str(params["speed_unit"])

	// One clock for every attempt: a retry after a conflict files the same
	// workout, not a later one.
	nowT := r.now()
	nowMS := nowT.UnixMilli()
	key := r.saveKey(p)
	if !dryRun && len(r.savesOf(key, nowT)) >= writeLimit {
		return nil, fmt.Errorf("%w: log_workout already saved %d workouts in the last hour, the most it takes in one go; nothing was saved. Wait a bit, or log the rest in the app.", ErrRateLimited, writeLimit)
	}
	if str(params["date"]) == "" {
		params["date"] = localIso(nowT)
	}
	input := logWorkoutInput(params)

	snap, err := r.Engine.Load(ctx, p)
	if err != nil {
		return nil, err
	}
	// A description without a unit is in the profile's, as the profile was
	// when first read: a retry after another device switched kg ↔ lb reads
	// the same numbers the same way.
	var unit string
	var meanings map[string]any
	for attempt := 1; attempt <= planMaxAttempts; attempt++ {
		if !snap.Exists || len(snap.Doc) == 0 {
			return nil, fmt.Errorf("%w: this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again", ErrNoState)
		}
		doc, err := parseDoc(snap.Doc)
		if err != nil {
			return nil, err
		}
		// The document exactly as it is stored, plus the workout: anything
		// else in the write — a default filled in here — would be stamped as
		// an edit made now and land on every device.
		S, _ := cloneDoc(doc).(map[string]any)
		if S == nil {
			S = map[string]any{}
		}
		if unit == "" {
			unit = "kg"
			if str(S["unit"]) == "lb" {
				unit = "lb"
			}
		}
		// The profile's own exercises indexed for the build, as the app has
		// them: a custom one-arm dumbbell press counts one bell, a custom
		// assisted machine folds towards less help.
		buildRes := withCustomsIndexed(S, func(*exerciseSet) buildResult {
			b, probs := buildLoggedWorkout(S, input, nowMS, unit, meanings)
			return buildResult{built: b, problems: probs}
		})
		built, problems := buildRes.built, buildRes.problems
		if len(problems) > 0 {
			return map[string]any{
				"logged":   false,
				"problems": problems,
				"next":     "Nothing was saved. Settle these with the user (pick a candidate id, fix a set) and call again.",
			}, nil
		}
		// What each dumbbell weight meant on the first read stays what it
		// means on a retry.
		if meanings == nil {
			meanings = map[string]any{}
			for _, item := range listOf(built.workout["entries"]) {
				e := objOf(item)
				if e == nil {
					continue
				}
				dl := "as"
				if tgt := objOf(e["target"]); tgt != nil && str(tgt["dbLoad"]) != "" {
					dl = str(tgt["dbLoad"])
				}
				meanings[str(e["id"])] = dl
			}
		}
		su := speedUnitArg
		if su == "" {
			su = speedUnitOf(S)
		}
		if dryRun {
			// Filed into a throw-away copy, so the preview carries the PR
			// badges the save will give (they are decided against the
			// history around it); a duplicate previews the description.
			dupW, sameReq, found := findDuplicate(S, built.workout)
			refused := found && (sameReq || !allowDuplicate)
			shown, against := built.workout, S
			if !refused {
				copyS, _ := cloneDoc(S).(map[string]any)
				if copyS == nil {
					copyS = map[string]any{}
				}
				idx := map[string]any{"customEx": append(listOf(copyS["customEx"]), anySliceOfMaps(built.customEx)...)}
				appRes := withCustomsIndexed(idx, func(*exerciseSet) appendResult {
					added, _, w := appendLoggedWorkout(copyS, built, nowMS, allowDuplicate)
					return appendResult{added: added, workout: w}
				})
				if appRes.added {
					shown, against = appRes.workout, copyS
				}
			}
			out := map[string]any{"logged": false, "dry_run": true, "would_log": viewOfLogged(shown, against, built, su)}
			if refused {
				out["duplicate_of"] = dupW["id"]
			}
			return out, nil
		}
		idx := map[string]any{"customEx": append(listOf(S["customEx"]), anySliceOfMaps(built.customEx)...)}
		appRes := withCustomsIndexed(idx, func(*exerciseSet) appendResult {
			added, _, w := appendLoggedWorkout(S, built, nowMS, allowDuplicate)
			return appendResult{added: added, workout: w}
		})
		added, filed := appRes.added, appRes.workout
		if !added {
			return map[string]any{
				"logged":     false,
				"duplicate":  true,
				"workout_id": filed["id"],
				"date":       filed["d"],
				"message":    "This session is already in the history; nothing was added. If it really was a second session, call again with allow_duplicate: true and a different start or name.",
			}, nil
		}
		rev := snap.Rev
		raw, err := marshalDoc(S)
		if err != nil {
			return nil, err
		}
		res, conf, err := r.Engine.Write(ctx, p, raw, &rev)
		if err != nil {
			return nil, err
		}
		if conf != nil {
			// Another device wrote in between: the engine sent its current
			// document back with the 409, so the workout is built again on
			// top of that one. A 409 without one is not something to build
			// on.
			if len(conf.State) == 0 {
				return nil, fmt.Errorf("%w: the engine answered 409 without the current profile; nothing was saved", ErrNoState)
			}
			snap = &DocSnapshot{Exists: true, Doc: conf.State, Rev: conf.Rev}
			continue
		}
		r.pushSave(key, nowT)
		// The operator's trail would name the workout, the day and the
		// revision; the model gets the session read back in the app's words.
		out := map[string]any{"logged": true}
		for k, v := range viewOfLogged(filed, S, built, su) {
			out[k] = v
		}
		out["revision"] = res.Rev
		return out, nil
	}
	return nil, fmt.Errorf("%w: the profile kept changing on the server (%d attempts); nothing was saved, try again in a moment", ErrConflictPersisted, planMaxAttempts)
}

/* ---------- create_routine ---------- */

// createRoutine is routine-tools.js createRoutineTool's handler: a routine
// described, built the way picking it in the editor starts it, filed on the
// plan.
func (r *ToolRegistry) createRoutine(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	dryRun := jsStrictBool(params["dry_run"])
	nowMS := r.now().UnixMilli()
	return r.writePlan(ctx, p, func(S map[string]any) planOut {
		return withCustomsIndexed(S, func(*exerciseSet) planOut {
			routine, made, problems := createRoutine(S, params, "", nowMS)
			if problems != nil {
				return planOut{problems: problems}
			}
			return planOut{
				result: routineWriteOut{routine: routine, created: made},
				what:   "new routine " + str(routine["id"]),
			}
		})
	}, planViewGo, nil, dryRun)
}

/* ---------- update_routine ---------- */

// updateRoutine is routine-tools.js updateRoutineTool's handler: a change to
// a routine the user saw — rename it, replace or append its exercises, move
// its folder or weekdays. With expected_revision it lands on exactly that
// revision or not at all.
func (r *ToolRegistry) updateRoutine(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	if !givenAny(params, "name", "exercises", "add_exercises", "weekdays", "policy", "folder", "note") {
		return map[string]any{
			"saved":    false,
			"problems": []any{map[string]any{"field": "routine", "problem": "nothing to change: pass name, exercises, add_exercises, policy, folder, note or weekdays"}},
		}, nil
	}
	dryRun := jsStrictBool(params["dry_run"])
	routineID := str(params["routine_id"])
	var exact *int
	if er, ok := expectedRevision(params["expected_revision"]); ok {
		exact = &er
	}
	nowMS := r.now().UnixMilli()
	return r.writePlan(ctx, p, func(S map[string]any) planOut {
		return withCustomsIndexed(S, func(*exerciseSet) planOut {
			routine, made, problems := updateRoutine(S, routineID, params, nowMS)
			if problems != nil {
				return planOut{problems: problems}
			}
			return planOut{
				result: routineWriteOut{routine: routine, created: made},
				what:   "routine " + routineID + " changed",
			}
		})
	}, planViewGo, exact, dryRun)
}

/* ---------- delete_routine ---------- */

// deleteRoutine is routine-tools.js deleteRoutineTool's handler: a routine
// gone from the plan and from every weekday and date it was planned on —
// only after the user said yes, over exactly the revision they saw.
func (r *ToolRegistry) deleteRoutine(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	if !jsStrictBool(params["confirm"]) {
		return map[string]any{
			"saved":    false,
			"problems": []any{map[string]any{"field": "confirm", "problem": "ask the user first, then pass confirm: true"}},
		}, nil
	}
	er, ok := expectedRevision(params["expected_revision"])
	if !ok {
		return map[string]any{
			"saved":    false,
			"problems": []any{map[string]any{"field": "expected_revision", "problem": "read the routine first (get_routine) and pass its revision"}},
		}, nil
	}
	dryRun := jsStrictBool(params["dry_run"])
	routineID := str(params["routine_id"])
	return r.writePlan(ctx, p, func(S map[string]any) planOut {
		routine, dropped, problems := removeRoutine(S, routineID)
		if problems != nil {
			return planOut{problems: problems}
		}
		return planOut{
			result: deleteRoutineOut{routine: routine, dropped: dropped},
			what:   "routine " + routineID + " deleted",
		}
	}, deleteRoutineView, &er, dryRun)
}

/* ---------- create_exercise ---------- */

// createExercise is routine-tools.js createExerciseTool's handler: one of
// the user's own exercises in their library, with no routine and no session.
func (r *ToolRegistry) createExercise(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	dryRun := jsStrictBool(params["dry_run"])
	return r.writePlan(ctx, p, func(S map[string]any) planOut {
		ex, matches, problems := createCustomExercise(S, params)
		if problems != nil {
			return planOut{problems: problems}
		}
		return planOut{
			result: exerciseWriteOut{exercise: ex, closeMatches: matches},
			what:   "new exercise " + str(ex["id"]),
		}
	}, exerciseViewGo, nil, dryRun)
}

/* ---------- log_bodyweight ---------- */

// logBodyweight is bodyweight-tools.js's handler: a weigh-in the user tells
// the assistant, into their body-weight log the way the weigh-in sheet
// saves it — a second save at the same time of the same day corrects the
// first instead of adding a twin.
func (r *ToolRegistry) logBodyweight(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	dryRun := jsStrictBool(params["dry_run"])
	nowMS := r.now().UnixMilli()
	return r.writePlan(ctx, p, func(S map[string]any) planOut {
		bo, problems := addBodyweight(S, params, nowMS)
		if problems != nil {
			return planOut{problems: problems}
		}
		return planOut{
			result: bo,
			what:   "weigh-in " + bo.d + " " + str(bo.reading["at"]),
		}
	}, weighInViewGo, nil, dryRun)
}
