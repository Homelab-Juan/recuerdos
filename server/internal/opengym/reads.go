// The read-only tools (mcp-tools.js): each handler returns the MCP server's
// own JSON — the same shapes an openGym client gets — over the principal's
// engine document. ISO dates are validated on the way in; the handlers never
// see 'yesterday'.
package opengym

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

/* ---------- shared helpers (mcp-tools.js helpers) ---------- */

// orNil is the app's `x || null`: the value when it is truthy, nil when it is
// not (0, "", null, false and NaN are falsy).
func orNil(v any) any {
	if jsTruth(v) {
		return v
	}
	return nil
}

// revisionOf is `typeof S._rev === 'number' ? S._rev : null`: the engine's
// revision as list_routines and get_routine answer it.
func revisionOf(S map[string]any) any {
	if f, ok := numStrict(S["_rev"]); ok {
		return f
	}
	return nil
}

// exerciseOfIn is mcp-tools.js exerciseOf inside a withCustomsIndexed window:
// the profile's own row with this id, or the catalogue's (aliases included),
// or exOr's "Unknown exercise" placeholder. Callers feeding muscle resolution
// use customOf and check instead — the placeholder carries no muscles.
func exerciseOfIn(set *exerciseSet, id string) Exercise {
	if ex, ok := set.customOf(id); ok {
		return ex
	}
	return set.or(id)
}

// exerciseOfS is the same lookup outside a window: the profile's custom row
// straight from S.customEx (get_programme reads names this way, exactly where
// the MCP server does).
func exerciseOfS(S map[string]any, id string) Exercise {
	for _, item := range listOf(S["customEx"]) {
		if ex, ok := exerciseFromDoc(item); ok && ex.ID == id {
			return ex
		}
	}
	if ex, ok := lookupExercise(id); ok {
		return ex
	}
	return Exercise{ID: id, Name: "Unknown exercise", Missing: true}
}

// customRowOf is mcp-tools.js customOf: the stored custom row with this id,
// raw (muscle_balance attaches it to the entry so loadOf resolves it).
func customRowOf(S map[string]any, id string) map[string]any {
	for _, item := range listOf(S["customEx"]) {
		if cm := objOf(item); cm != nil && str(cm["id"]) == id {
			return cm
		}
	}
	return nil
}

// noteOf is mcp-tools.js noteOf: a trimmed string note, or "" when it has
// none.
func noteOf(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(s)
}

// formVideos is mcp-tools.js formVideos: how many of an entry's sets have a
// form video — the count only.
func formVideos(e map[string]any) int {
	n := 0
	for _, s := range listOf(e["sets"]) {
		n += len(setVideosOf(s))
	}
	return n
}

// shownFolders is mcp-tools.js shownFolders: each routine's folder as Plan
// shows it (#1740) — folders match without case and take the spelling of the
// first routine in them. The returned function answers the name, or nil.
func shownFolders(S map[string]any) func(map[string]any) any {
	names := map[string]string{}
	for _, f := range foldersOf(S["routines"]) {
		names[strings.ToLower(f)] = f
	}
	return func(r map[string]any) any {
		if n, ok := names[strings.ToLower(folderOf(r))]; ok {
			return n
		}
		return nil
	}
}

// dayNames is mcp-tools.js DAY_NAMES: the weekday names in getDay() order.
func dayNames() []string { return tList("weekday_names") }

// entryView is mcp-tools.js entryView: one logged entry as get_workout (and
// log_workout's preview) shows it. `set` is the call's exercise library
// (customs shadowing the catalogue); `S` the state, for the speed-unit
// default; speedUnit "" reads speedUnitOf(S).
func entryView(set *exerciseSet, e map[string]any, S map[string]any, speedUnit string) map[string]any {
	if e == nil {
		e = map[string]any{}
	}
	if speedUnit == "" {
		speedUnit = speedUnitOf(S)
	}
	id := str(e["id"])
	ex := exerciseOfIn(set, id)
	// Spread id into the cfg the way every call site in the app does
	// (Workout.jsx, Stats.jsx, progression.js) — the sheet saves a cardio
	// target as {sets, min, speed} with no id and no mode, so modeOf needs
	// the id to fall through to isCardio(id).
	cfg := copyMap(objOf(e["target"]))
	if cfg == nil {
		cfg = map[string]any{}
	}
	cfg["id"] = e["id"]
	mode := modeOf(cfg)
	out := map[string]any{
		"id":        e["id"],
		"name":      ex.Name,
		"body_part": orNil(ex.BodyPart),
		"mode":      mode,
		"target":    e["target"],
	}
	sets := []any{}
	for _, sItem := range listOf(e["sets"]) {
		s := objOf(sItem)
		if s == nil {
			s = map[string]any{}
		}
		// Cardio in the profile's speed unit (mph on an lb profile that never
		// chose), as the app shows it. `done: undefined` on the copy: a ticked
		// row is still a row, the label does not read the tick.
		labelCfg := copyMap(s)
		if labelCfg == nil {
			labelCfg = map[string]any{}
		}
		labelCfg["done"] = nil
		row := map[string]any{
			"done":  jsTruth(s["done"]),
			"label": setLabel(id, s, cfg, speedUnit, ""),
		}
		// Taken to failure (the app's "F"): RIR 0 for effort when nothing was
		// rated by hand.
		if isFailureSet(s) {
			row["failure"] = true
		}
		row["w"] = num0(s["w"])
		row["r"] = num0(s["r"])
		row["sec"] = num0(s["sec"])
		row["min"] = num0(s["min"])
		row["speed"] = num0(s["speed"])
		// The set's own note (set menu → Note in the app), when it has one.
		if n := setNoteOf(s); n != "" {
			row["note"] = n
		}
		// The set's colour tag (set menu → Colour tag), the lifter's own code.
		if tag := setTagCell(s); tag != "" {
			row["color_tag"] = tag
		}
		// When the set was ticked, ms since epoch (#1837). Absent on sets
		// logged before the app stored it.
		if at := num0(s["at"]); at > 0 {
			row["at"] = at
		}
		// Its heart rate, { avg, max } bpm, dropped when implausible the way
		// the app's own label drops it (heart-rate.js sanitizeHr).
		if hr := sanitizeHr(s["hr"]); hr != nil {
			row["hr"] = hr
		}
		sets = append(sets, row)
	}
	out["sets"] = sets
	// The note written on the exercise that day, and whether it is pinned.
	if n := noteOf(e["note"]); n != "" {
		out["note"] = n
		if jsStrictBool(e["notePin"]) {
			out["note_pinned"] = true
		}
	}
	// How many of its sets have a form video — the count only.
	if fv := formVideos(e); fv > 0 {
		out["form_videos"] = fv
	}
	return out
}

// rangeOfBest is mcp-tools.js rangeOf: the spread of the estimate (onerm.ts
// estimate1RMRange): what the other models make of the same set, as low and
// high around `est`. A single is a measurement, so low = high = est.
func rangeOfBest(est, w, r float64, formula string) map[string]any {
	if rng, ok := estimate1RMRange(w, r, formula, nil); ok {
		return map[string]any{
			"low":  math.Min(rng.Low, est),
			"high": math.Max(rng.High, est),
		}
	}
	return map[string]any{"low": est, "high": est}
}

// prTable is mcp-tools.js prTable: best estimate per exercise, mirroring the
// UI's PR table — every eligible set across history, biggest wins. It asks
// bestSetOf() rather than scanning the rows here, so this table and the
// per-exercise answer of estimate_1rm are the same reading of the same
// history.
func prTable(set *exerciseSet, S map[string]any, formula string) []any {
	type rowOut struct {
		id  string
		row map[string]any
	}
	byID := map[string]*rowOut{}
	for _, wItem := range listOf(S["workouts"]) {
		w := objOf(wItem)
		if w == nil {
			continue
		}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			best, ok := bestSetOf(e, formula)
			if !ok {
				continue
			}
			id := str(e["id"])
			prev := byID[id]
			if prev != nil && best.Est <= num0(prev.row["est"]) {
				continue
			}
			ex := exerciseOfIn(set, id)
			row := map[string]any{
				"exId":   id,
				"exName": ex.Name,
				"bp":     orNil(ex.BodyPart),
				"est":    best.Est,
				"w":      best.W,
				"r":      best.R,
				"date":   w["d"],
			}
			for k, v := range rangeOfBest(best.Est, best.W, best.R, formula) {
				row[k] = v
			}
			byID[id] = &rowOut{id: id, row: row}
		}
	}
	out := make([]*rowOut, 0, len(byID))
	for _, v := range byID {
		out = append(out, v)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return num0(out[i].row["est"]) > num0(out[j].row["est"])
	})
	rows := make([]any, 0, len(out))
	for _, v := range out {
		rows = append(rows, v.row)
	}
	return rows
}

// warmupsOf is mcp-tools.js warmupsOf: a slot's warm-ups (#1631) in the shape
// create_routine and update_routine take them: 'own' rows are percents of the
// work weight, `about` that percent of the planned weight in the profile's
// unit. 'count' is the older ramp-set number, 'setting' a slot that follows
// Settings → Warm-ups. Nil for a mode that has no warm-ups (JS undefined).
func warmupsOf(S map[string]any, cfg map[string]any, mode string) map[string]any {
	if mode != "reps" {
		return nil
	}
	own := warmupModeOf(cfg)
	if own == "own" {
		rows := ownRowsOf(cfg)
		if len(rows) == 0 {
			return map[string]any{"mode": "none"}
		}
		work := num0(cfg["weight"])
		sets := []any{}
		for _, r := range rows {
			if jsStrictBool(r["wb"]) {
				sets = append(sets, map[string]any{"bar": true, "reps": r["r"]})
				continue
			}
			row := map[string]any{"percent": r["wp"], "reps": r["r"]}
			wp := num0(r["wp"])
			if work > 0 && wp > 0 {
				row["about"] = jsRound(work*wp/50) / 2
			}
			sets = append(sets, row)
		}
		return map[string]any{"mode": "own", "sets": sets, "summary": ownRowsLine(rows)}
	}
	if own == "auto" || own == "none" {
		return map[string]any{"mode": own}
	}
	if ws := jsRound(num0(cfg["warmupSets"])); ws > 0 {
		return map[string]any{"mode": "count", "count": ws}
	}
	return map[string]any{"mode": "setting", "setting": warmupAutoOf(S)}
}

// ruleFieldsOf is mcp-tools.js ruleFieldsOf: what create_routine /
// update_routine take for the training-max rules, % back-off and sets to
// failure, read back from a slot under the same names. Weights are in the
// profile's unit (a TM an older app left in the other unit is converted, as
// the session builder converts it); the accumulation numbers are the ones the
// rule runs on, defaults included. Absent when not set.
func ruleFieldsOf(cfg map[string]any, policy, mode, unit string) map[string]any {
	out := map[string]any{}
	if mode == "reps" && isTmPolicy(policy) {
		if tm, ok := tmIn(cfg["tm"], cfg["tmU"], unit); ok {
			out["training_max"] = jsRound(tm*10) / 10
		}
		inc := num0(cfg["tmInc"])
		if inc > 0 {
			tu := str(cfg["tmU"])
			if (tu == "kg" || tu == "lb") && tu != unit {
				out["training_max_increment"] = convertStep(inc, tu, unit)
			} else {
				out["training_max_increment"] = inc
			}
		}
		if policy == "accumulation" {
			p := tmParams(cfg)
			out["accumulation_percent"] = p.AccPct
			out["intensification_sets"] = p.IntSets
			out["intensification_reps"] = p.IntReps
			out["intensification_percent"] = p.IntPct
			out["intensification_sessions"] = p.IntWins
		}
	}
	if isBackoff(cfg) {
		out["back_off"] = true
		if pct := backoffPctOf(cfg); pct != 0 {
			out["back_off_percent"] = pct
		}
		if reps := backoffRepsOf(cfg); reps != 0 {
			out["back_off_reps"] = reps
		}
	}
	if mode == "reps" || mode == "time" {
		sel := failureSetsOf(cfg)
		if sel.kind != "" {
			out["sets_to_failure"] = sel.kind
		} else if len(sel.sets) > 0 {
			arr := make([]any, len(sel.sets))
			for i, n := range sel.sets {
				arr[i] = n
			}
			out["sets_to_failure"] = arr
		}
	}
	return out
}

// getRoutinePayload is mcp-tools.js getRoutine's handler body: the full
// exercise list for one routine, including set/rep targets. The get_routine
// tool answers it inside the completeness envelope; routine-tools.js
// routineView reads it back after a write. ENOENT when the routine is gone.
func getRoutinePayload(S map[string]any, routineID string) (map[string]any, error) {
	var r map[string]any
	for _, item := range listOf(S["routines"]) {
		if rm := objOf(item); rm != nil && str(rm["id"]) == routineID {
			r = rm
			break
		}
	}
	if r == nil {
		return nil, fmt.Errorf("%w: %s", ErrNotFound, tSub("no_routine", map[string]string{"id": jsonQuoteID(routineID)}))
	}
	set := newExerciseSet(customExercises(S), mergedAwayIds(S))
	unit := profileUnit(S)
	folder := shownFolders(S)
	pol := policyFor(nil, r, "reps", profileRule(S))
	out := map[string]any{
		"id":     r["id"],
		"name":   r["name"],
		"folder": folder(r),
		// The note for the whole routine (#1742), null when it has none.
		"note":                     orNil(routineNoteOf(r)),
		"emoji":                    orNil(r["emoji"]),
		"policy":                   pol,
		"policy_name":              policyName(pol),
		"exclude_from_progression": jsStrictBool(r["excludeFromProgression"]),
		"unit":                     unit,
		// Cardio speed stored in a routine is always canonical km/h.
		"speed_unit": "kmh",
		"revision":   revisionOf(S),
	}
	exercises := []any{}
	for i, item := range listOf(r["ex"]) {
		cfg := objOf(item)
		if cfg == nil {
			cfg = map[string]any{}
		}
		ex := exerciseOfIn(set, str(cfg["id"]))
		mode := modeOf(cfg)
		exRow := map[string]any{
			"position":  i + 1,
			"id":        cfg["id"],
			"name":      ex.Name,
			"body_part": orNil(ex.BodyPart),
			"mode":      mode,
			"sets":      numOr(cfg["sets"], 1),
		}
		if mode == "reps" {
			exRow["reps"] = num0(cfg["reps"])
			if cfg["repsMin"] != nil {
				exRow["reps_min"] = cfg["repsMin"]
			}
			if cfg["repsMax"] != nil {
				exRow["reps_max"] = cfg["repsMax"]
			}
			// Pyramid sets: one rep target per set, in order; 'max' is as many
			// reps as possible.
			py := listOf(cfg["pyramid"])
			if len(py) > 0 {
				exRow["pyramid"] = py
				// Each pyramid set's own rest in seconds, 0 meaning the
				// exercise's rest.
				if pr := listOf(cfg["pyramidRest"]); len(pr) > 0 {
					exRow["pyramid_rest_sec"] = pr
				}
				// Each pyramid set's own planned weight (#445), 0 meaning it
				// starts from that set last time.
				if pw := listOf(cfg["pyramidWeight"]); len(pw) > 0 {
					exRow["pyramid_weight"] = pw
				}
			}
		}
		if mode == "time" {
			exRow["sec"] = num0(cfg["sec"])
		}
		if mode == "cardio" {
			exRow["min"] = num0(cfg["min"])
			exRow["minutes"] = num0(cfg["min"])
			// The editor treats an unset/zero speed as its 8 km/h default.
			// Report that effective target so it agrees with the summary and
			// the session the app opens.
			speed := num0(cfg["speed"])
			if speed == 0 {
				speed = 8
			}
			exRow["speed"] = speed
			exRow["speed_unit"] = "kmh"
			if cfg["incline"] != nil {
				exRow["incline"] = cfg["incline"]
			}
		}
		if cfg["weight"] != nil {
			exRow["weight"] = cfg["weight"]
		}
		// Per side (#1614): `reps` (and reps_min) are the total of both sides,
		// as the app logs them; a hold is done once per side. Bodyweight:
		// `weight` is the load added.
		if (mode == "reps" || mode == "time") && isPerSide(cfg) {
			exRow["side"] = true
		}
		if mode == "reps" && isPerSide(cfg) {
			exRow["reps_per_side"] = num0(cfg["reps"]) / 2
		}
		if mode == "reps" || mode == "time" {
			exRow["bodyweight"] = isBw(cfg)
		}
		if cfg["inc"] != nil {
			exRow["increment"] = cfg["inc"]
		}
		if cfg["deloadFactor"] != nil {
			exRow["deload_factor"] = cfg["deloadFactor"]
		}
		// The exercise's own rest (issue #10). Absent means it inherits the
		// global rest timer; a superset rests once, taking the longest its
		// members ask for.
		if num0(cfg["restSec"]) > 0 {
			exRow["rest_sec"] = cfg["restSec"]
		}
		// Hold each rep (rephold.go): seconds every rep is held, rep exercises
		// only.
		if mode == "reps" {
			if h := cleanRepHold(cfg["repHold"]); h != 0 {
				exRow["hold_sec"] = h
			}
		}
		if w := warmupsOf(S, cfg, mode); w != nil {
			exRow["warmups"] = w
		}
		epol := policyFor(cfg, r, mode, profileRule(S))
		exRow["policy"] = epol
		exRow["policy_override"] = orNil(cfg["prog"])
		for k, v := range ruleFieldsOf(cfg, epol, mode, unit) {
			exRow[k] = v
		}
		exRow["superset_group"] = orNil(cfg["sg"])
		exRow["summary"] = exLine(cfg, unit, "", nil)
		exercises = append(exercises, exRow)
	}
	out["exercises"] = exercises
	return out, nil
}

// jsonQuoteID is JSON.stringify of an id in the error templates: the quotes
// are the point ("no routine with id \"abc\"").
func jsonQuoteID(id string) string { return fmt.Sprintf("%q", id) }

/* ---------- the 13 read tools ---------- */

// listRoutines is mcp-tools.js listRoutines: names + counts of each routine
// in the user's plan.
func (r *ToolRegistry) listRoutines(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := parseDoc(args); err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	folder := shownFolders(S)
	routines := listOf(S["routines"])
	known := map[string]bool{}
	for _, item := range routines {
		if rm := objOf(item); rm != nil {
			known[str(rm["id"])] = true
		}
	}
	out := []any{}
	for _, item := range routines {
		rn := objOf(item)
		if rn == nil {
			continue
		}
		ex := listOf(rn["ex"])
		sgs := map[string]bool{}
		for _, eItem := range ex {
			if em := objOf(eItem); em != nil {
				if sg := str(em["sg"]); sg != "" {
					sgs[sg] = true
				}
			}
		}
		out = append(out, map[string]any{
			"id":     rn["id"],
			"name":   rn["name"],
			"folder": folder(rn),
			"emoji":  orNil(rn["emoji"]),
			// exercise_count: (r.ex || []).length — the `_` guard above keeps
			// nil lists at 0.
			"exercise_count":           len(ex),
			"superset_groups":          len(sgs),
			"policy":                   policyFor(nil, rn, "reps", profileRule(S)),
			"exclude_from_progression": jsStrictBool(rn["excludeFromProgression"]),
		})
	}
	_ = known
	return map[string]any{
		"unit": profileUnit(S),
		// The profile's revision: what update_routine and delete_routine take
		// as expected_revision.
		"revision": revisionOf(S),
		// The folders in use, in the order Plan lists them.
		"folders":  foldersOf(S["routines"]),
		"routines": out,
	}, nil
}

// getRoutine is mcp-tools.js getRoutine: the full exercise list for one
// routine.
func (r *ToolRegistry) getRoutine(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	routineID := str(params["routine_id"])
	out, err := getRoutinePayload(S, routineID)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// previewSession is mcp-tools.js previewSession: what starting this routine
// will actually put on screen — the same builder the app starts a session
// with (sessionstart.go), so the preview cannot drift from what the screen
// shows.
func (r *ToolRegistry) previewSession(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	nowT := r.now()
	iso := str(params["date"])
	if iso == "" {
		iso = localIso(nowT)
	}
	routineID := str(params["routine_id"])
	var rm map[string]any
	if routineID != "" {
		for _, item := range listOf(S["routines"]) {
			if cand := objOf(item); cand != nil && str(cand["id"]) == routineID {
				rm = cand
				break
			}
		}
		if rm == nil {
			return nil, fmt.Errorf("%w: %s", ErrNotFound, tSub("no_routine", map[string]string{"id": jsonQuoteID(routineID)}))
		}
	} else {
		found, ok := effectiveRoutine(S, iso, iso)
		if !ok {
			return map[string]any{
				"date":         iso,
				"routine_id":   nil,
				"routine_name": nil,
				"rest_day":     true,
				"note":         t("no_routine_scheduled"),
				"exercises":    []any{},
			}, nil
		}
		rm = found
	}
	unit := profileUnit(S)
	speedUnit := speedUnitOf(S)
	// The same builder the app starts a session with: prescription, step,
	// progression-off targets, deload routines and warm-up ramps all come from
	// there. The build's own day is the profile's active day or today, exactly
	// where the app builds it (buildSessionEntries).
	exercises := withCustomsIndexed(S, func(set *exerciseSet) []any {
		built := buildSessionEntries(S, rm, localIso(nowT))
		out := []any{}
		cfgs := listOf(rm["ex"])
		for i, item := range cfgs {
			cfg := objOf(item)
			if cfg == nil {
				cfg = map[string]any{}
			}
			ex := exerciseOfIn(set, str(cfg["id"]))
			mode := modeOf(cfg)
			var bEntry map[string]any
			if i < len(built) {
				bEntry = objOf(built[i])
			}
			var plan *prescription
			if bEntry != nil {
				if pp, ok := bEntry["plan"].(prescription); ok {
					plan = &pp
				}
			}
			rows := []any{}
			if bEntry != nil {
				rows = listOf(bEntry["sets"])
			}
			var work []any
			for _, s := range rows {
				if !isWarmupRow(s) {
					work = append(work, s)
				}
			}
			openW, openR, openSec, openMin := 0.0, 0.0, 0.0, 0.0
			if len(work) > 0 {
				ws := objOf(work[0])
				if ws != nil {
					openW, openR = num0(ws["w"]), num0(ws["r"])
					openSec, openMin = num0(ws["sec"]), num0(ws["min"])
				}
			}
			wSrc := sourceOf(S, cfg, plan, "weight", rm)
			rSrc := sourceOf(S, cfg, plan, "reps", rm)
			plannedSets := numOr(cfg["sets"], 1)
			planned := map[string]any{
				"sets":    plannedSets,
				"summary": exLine(cfg, unit, speedUnit, nil),
			}
			if mode == "reps" {
				planned["reps"] = num0(cfg["reps"])
			}
			if mode == "time" {
				planned["sec"] = num0(cfg["sec"])
			}
			if mode == "cardio" {
				planned["min"] = num0(cfg["min"])
			}
			if cfg["weight"] != nil {
				planned["weight"] = cfg["weight"]
			}
			prescriptionOut := map[string]any{"kind": planFieldKind(plan)}
			if plan != nil {
				if plan.Weight != nil {
					prescriptionOut["weight"] = *plan.Weight
				}
				if plan.Reps != nil {
					prescriptionOut["reps"] = *plan.Reps
				}
				if plan.Sets != nil {
					prescriptionOut["sets"] = *plan.Sets
				}
				// Triple progression aims each set on its own ("12, 12, 12,
				// 9"); `reps` is the first set's.
				if plan.RowReps != nil {
					prescriptionOut["row_reps"] = plan.RowReps
				}
				if plan.Sec != nil {
					prescriptionOut["sec"] = *plan.Sec
				}
				if plan.Why.Tpl != "" {
					prescriptionOut["why"] = plan.Why.text()
				} else {
					prescriptionOut["why"] = nil
				}
				// This week's target of a running programme, when it speaks to
				// this exercise.
				if plan.Prog != nil {
					prog := map[string]any{
						"week":       plan.Prog["week"],
						"weeks":      plan.Prog["weeks"],
						"pct_1rm":    plan.Prog["pct"],
						"target_rpe": plan.Prog["rpe"],
						"deload":     jsStrictBool(plan.Prog["deload"]),
					}
					prescriptionOut["programme"] = prog
				}
			}
			opening := []any{}
			for _, s := range rows {
				sm := objOf(s)
				if sm == nil {
					sm = map[string]any{}
				}
				row := map[string]any{
					"phase": "work",
					"type":  orNil(sm["type"]),
				}
				if row["type"] == nil {
					row["type"] = "straight"
				}
				if isFailureSet(s) {
					row["failure"] = true
				}
				labelCfg := copyMap(sm)
				if labelCfg == nil {
					labelCfg = map[string]any{}
				}
				labelCfg["done"] = nil
				cfgID := copyMap(cfg)
				cfgID["id"] = cfg["id"]
				row["label"] = setLabel(str(cfg["id"]), s, cfgID, speedUnit, "")
				row["w"] = num0(sm["w"])
				row["r"] = num0(sm["r"])
				row["sec"] = num0(sm["sec"])
				row["min"] = num0(sm["min"])
				row["speed"] = num0(sm["speed"])
				if isWarmupRow(s) {
					row["phase"] = "warmup"
				}
				opening = append(opening, row)
			}
			changed := []string{}
			differs := false
			if mode == "reps" && cfg["weight"] != nil && openW != num0(cfg["weight"]) {
				changed = append(changed, "weight")
				differs = true
			}
			if mode == "reps" && num0(cfg["reps"]) > 0 && openR != num0(cfg["reps"]) {
				changed = append(changed, "reps")
				differs = true
			}
			if mode == "time" && num0(cfg["sec"]) > 0 && openSec != num0(cfg["sec"]) {
				changed = append(changed, "sec")
				differs = true
			}
			if mode == "cardio" && num0(cfg["min"]) > 0 && openMin != num0(cfg["min"]) {
				changed = append(changed, "min")
				differs = true
			}
			// mcp-tools.js reads plan.policy here — the progression policy the
			// prescription came from, not the prescription's kind.
			polKind := ""
			if plan != nil {
				polKind = plan.Policy
			}
			entry := map[string]any{
				"position":           i + 1,
				"id":                 cfg["id"],
				"name":               ex.Name,
				"mode":               mode,
				"policy":             polKind,
				"policy_name":        policyName(polKind),
				"planned":            planned,
				"prescription":       prescriptionOut,
				"opening_sets":       opening,
				"weight_source":      wSrc,
				"weight_source_text": t("source_" + wSrc),
				"changed":            changed,
				"differs_from_plan":  differs,
			}
			if mode == "reps" {
				entry["reps_source"] = rSrc
				entry["reps_source_text"] = t("source_" + rSrc)
			}
			out = append(out, map[string]any{
				"_full":     entry,
				"_differs":  differs,
				"_name":     ex.Name,
				"_planned":  planned,
				"_opening":  opening,
				"_changed":  changed,
				"_why":      prescriptionOut["why"],
				"_wSrcText": entry["weight_source_text"],
			})
		}
		return out
	})
	// The overridden list and the headline summary read the built exercises;
	// unwrap the interim rows.
	full := make([]any, 0, len(exercises))
	differing := []map[string]any{}
	for _, item := range exercises {
		im := objOf(item)
		e := objOf(im["_full"])
		full = append(full, e)
		if jsStrictBool(im["_differs"]) {
			differing = append(differing, e)
		}
	}
	overridden := []any{}
	for _, e := range differing {
		planned := objOf(e["planned"])
		opening := listOf(e["opening_sets"])
		firstWork := func(key string) any {
			for _, sItem := range opening {
				if sm := objOf(sItem); sm != nil && str(sm["phase"]) == "work" {
					return sm[key]
				}
			}
			return nil
		}
		reason := orNil(objOf(e["prescription"])["why"])
		if reason == nil {
			reason = e["weight_source_text"]
		}
		overridden = append(overridden, map[string]any{
			"name":           e["name"],
			"planned_weight": planned["weight"],
			"opening_weight": firstWork("w"),
			"planned_reps":   planned["reps"],
			"opening_reps":   firstWork("r"),
			"planned_sec":    planned["sec"],
			"opening_sec":    firstWork("sec"),
			"planned_min":    planned["min"],
			"opening_min":    firstWork("min"),
			"changed":        e["changed"],
			"reason":         reason,
		})
	}
	pol := policyFor(nil, rm, "reps", profileRule(S))
	// The profile's "Planned sessions start from" setting: 'plan' opens at the
	// routine's own reps, 'last_session' carries them over from the last time
	// (session-start.js startsFromLast).
	startsFrom := "plan"
	if startsFromLast(S) {
		startsFrom = "last_session"
	}
	return map[string]any{
		"date":         iso,
		"routine_id":   rm["id"],
		"routine_name": rm["name"],
		"unit":         unit,
		"starts_from":  startsFrom,
		"policy":       pol,
		"policy_name":  policyName(pol),
		"exercises":    full,
		// Surfaced separately so a coach reading this cannot miss it: these
		// are the exercises where what the routine stores and what the athlete
		// will see are two different numbers.
		"overridden_count": len(overridden),
		"overridden":       overridden,
	}, nil
}

// planFieldKind is a prescription's kind, or "" without one (freestyle).
func planFieldKind(plan *prescription) string {
	if plan == nil {
		return ""
	}
	return plan.Kind
}

// sourceOf is mcp-tools.js sourceOf: where a number on the session screen
// actually came from. A routine's own weight is the LAST fallback, not the
// first: buildSets() takes the weight of this routine's last session of the
// exercise (any routine's, when this one never trained it), then the confirmed
// working weight, and applyPrescription() then overwrites it with whatever the
// progression policy decided. The reps are the routine's own unless the
// profile starts planned sessions from the last session (startFrom 'last'),
// or a policy that moves reps moved them. Reporting the winner is the whole
// point of this tool — "the plan says 60" is not an answer to "what will the
// app show me".
func sourceOf(S any, cfg any, plan *prescription, field string, routine any) string {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	// Progression off (or a deload routine): the session is built from the
	// routine's own target, exactly as session-start.js does with useTarget —
	// history and the confirmed weight are ignored. Except progression off
	// under "start from your last session" (#217): there both the weight and
	// the reps are last time's, when there is a last time. A deload routine
	// keeps its own numbers.
	if plan == nil {
		return "routine_plan"
	}
	var rid *string
	excluded := false
	if rm := objOf(routine); rm != nil {
		if s, ok := rm["id"].(string); ok && s != "" {
			rid = &s
		}
		excluded = jsStrictBool(rm["excludeFromProgression"])
	}
	// A running programme's %1RM set the weight (programmes.go); its reps are
	// the routine's.
	if plan.Kind == "programme" {
		if field == "weight" && plan.Prog != nil && plan.Prog["pct"] != nil && plan.Weight != nil {
			return "programme"
		}
		if field == "reps" {
			return "routine_plan"
		}
	}
	if plan.Kind == "off" {
		fromLast := startsFromLast(S) && !excluded
		if fromLast && lastEntryFor(S, str(cm["id"]), rid) != nil {
			return "last_session"
		}
		return "routine_plan"
	}
	// A first session decides nothing, unless it carries per-set rows (steady,
	// triple, ladder): applyPrescription writes those, so the reps are the
	// policy's.
	var decided float64
	var hasDecided bool
	if plan.Kind != "first" || plan.RowReps != nil {
		if field == "weight" && plan.Weight != nil {
			decided, hasDecided = *plan.Weight, true
		} else if field == "reps" && plan.Reps != nil {
			decided, hasDecided = *plan.Reps, true
		}
	}
	// A policy that settles on the routine's own reps or hold — a restart after
	// the plan was edited, a bodyweight hold at the plan's count — is the plan
	// speaking, not an override.
	if hasDecided {
		if field != "weight" {
			if f, ok := numStrict(cm[field]); ok && f == decided {
				return "routine_plan"
			}
		}
		return "progression"
	}
	last := lastEntryFor(S, str(cm["id"]), rid)
	if field == "reps" {
		if startsFromLast(S) && last != nil {
			return "last_session"
		}
		return "routine_plan"
	}
	if last != nil {
		return "last_session"
	}
	conf := objOf(objOf(S)["exWeights"])[str(cm["id"])]
	if cm2 := objOf(conf); cm2 != nil && num0(cm2["w"]) > 0 {
		return "confirmed_weight"
	}
	return "routine_plan"
}

// getWeekPlan is mcp-tools.js getWeekPlan: what's scheduled each weekday +
// today, and the coach week when one is running.
func (r *ToolRegistry) getWeekPlan(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := parseDoc(args); err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	nowT := r.now()
	isoToday := localIso(nowT)
	todayWd := int(nowT.Weekday())
	routines := listOf(S["routines"])
	nameOf := func(id string) any {
		for _, item := range routines {
			if rm := objOf(item); rm != nil && str(rm["id"]) == id {
				return orNil(rm["name"])
			}
		}
		return nil
	}
	emojiOf := func(id string) any {
		for _, item := range routines {
			if rm := objOf(item); rm != nil && str(rm["id"]) == id {
				return orNil(rm["emoji"])
			}
		}
		return nil
	}
	routineExists := func(id string) bool {
		for _, item := range routines {
			if rm := objOf(item); rm != nil && str(rm["id"]) == id {
				return true
			}
		}
		return false
	}
	// A weekday holds a routine-id list (combine routines); older states hold
	// one id.
	weekdayIds := func(d int) []string {
		out := []string{}
		dm := objOf(S["week"])
		if dm == nil {
			return out
		}
		raw := dm[str(d)]
		var ids []string
		if l := listOf(raw); l != nil {
			for _, x := range l {
				if s, _ := x.(string); s != "" {
					ids = append(ids, s)
				}
			}
		} else if s, ok := raw.(string); ok && s != "" {
			ids = append(ids, s)
		}
		kept := []string{}
		for _, id := range ids {
			if routineExists(id) {
				kept = append(kept, id)
			}
		}
		return kept
	}
	todayIds := effectiveRoutineIds(S, isoToday, isoToday)
	view := queueView(S, isoToday)
	names := dayNames()
	// How a date's plan was decided — the same precedence as
	// effectiveRoutineIds, named.
	plannedBy := func(iso string, ids []string) string {
		dm := objOf(S["dayPlan"])
		var ov any
		if dm != nil {
			ov = dm[iso]
		}
		ovStr := ""
		if s, ok := ov.(string); ok {
			ovStr = s
		}
		if ovStr == "rest" {
			return "rest_override"
		}
		// A date given several routines in the app (dayPlanIds,
		// daypick.go): the routines its pick still trains, pinned when a
		// coach-week session is among them.
		pick := dayPick(S, iso)
		if len(pick) > 1 && len(ids) > 0 {
			all := true
			for _, id := range ids {
				found := false
				for _, pk := range pick {
					if pk == id {
						found = true
						break
					}
				}
				if !found {
					all = false
					break
				}
			}
			if all {
				for _, pk := range pick {
					if pinState(S, pk, isoToday, iso) == "open" {
						return "pinned"
					}
				}
				return "override"
			}
		}
		pin := pinState(S, ovStr, isoToday, iso)
		if pin == "open" {
			return "pinned"
		}
		if pin == "" && ovStr != "" && routineExists(ovStr) {
			return "override"
		}
		if len(ids) > 0 && queueNext(S, iso, isoToday) == ids[0] {
			return "coach"
		}
		if len(ids) > 0 {
			return "weekday"
		}
		return "rest"
	}
	idNames := func(ids []string) []any {
		out := make([]any, 0, len(ids))
		for _, id := range ids {
			out = append(out, nameOf(id))
		}
		return out
	}
	days := []any{}
	for i := 0; i < 7; i++ {
		d := nowT.AddDate(0, 0, i)
		iso := localIso(d)
		ids := effectiveRoutineIds(S, iso, isoToday)
		if ids == nil {
			ids = []string{}
		}
		wd := int(d.Weekday())
		wdName := ""
		if wd >= 0 && wd < len(names) {
			wdName = names[wd]
		}
		days = append(days, map[string]any{
			"date":          iso,
			"weekday":       wd,
			"weekday_name":  wdName,
			"routine_ids":   ids,
			"routine_names": idNames(ids),
			"planned_by":    plannedBy(iso, ids),
		})
	}
	var coachWeek any
	if view != nil {
		sessions := []any{}
		for _, iItem := range listOf(view["items"]) {
			im := objOf(iItem)
			if im == nil {
				continue
			}
			// state: done | next (today's session) | pinned (to `pinned_to`) | later
			var pinnedTo any
			if on, ok := im["on"].(string); ok && on != "" {
				pinnedTo = on
			}
			sessions = append(sessions, map[string]any{
				"routine_id":   im["id"],
				"routine_name": im["name"],
				"state":        im["state"],
				"pinned_to":    pinnedTo,
			})
		}
		coachWeek = map[string]any{
			"label":     view["label"],
			"starts_on": view["startsOn"],
			"waiting":   view["waiting"],
			"complete":  view["complete"],
			"sessions":  sessions,
		}
	}
	weekdays := []any{}
	for d := 0; d <= 6; d++ {
		ids := weekdayIds(d)
		// Surface today's override only (not the whole dayPlan dict — usually
		// empty, but might have grown from repeated "move this day" actions).
		var overrideForToday any
		if d == todayWd {
			if dm := objOf(S["dayPlan"]); dm != nil {
				overrideForToday = dm[isoToday]
			}
		}
		var routineID, routineName any
		if len(ids) > 0 {
			routineID = ids[0]
			routineName = nameOf(ids[0])
		}
		weekdays = append(weekdays, map[string]any{
			"weekday":                    d,
			"weekday_name":               names[d],
			"routine_ids":                ids,
			"routine_names":              idNames(ids),
			"routine_id":                 routineID,
			"routine_name":               routineName,
			"routine_emoji":              emojiOf(str(routineID)),
			"override_for_today_or_null": overrideForToday,
		})
	}
	var todayRoutineID any
	var todayRoutineName any
	if len(todayIds) > 0 {
		todayRoutineID = todayIds[0]
		todayRoutineName = nameOf(todayIds[0])
	}
	if todayIds == nil {
		todayIds = []string{}
	}
	return map[string]any{
		"today":               isoToday,
		"today_routine_id":    todayRoutineID,
		"today_routine_name":  todayRoutineName,
		"today_routine_ids":   todayIds,
		"today_routine_names": idNames(todayIds),
		"coach_week":          coachWeek,
		"days":                days,
		"weekdays":            weekdays,
	}, nil
}

// listWorkouts is mcp-tools.js listWorkouts: newest-first summary of recent
// sessions.
func (r *ToolRegistry) listWorkouts(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	lim := num0(params["limit"])
	if lim == 0 {
		lim = 25
	}
	lim = math.Min(math.Max(lim, 1), 200)
	// `to` is documented as defaulting to today, and had no default at all. A
	// row dated in the future — another device with a wrong clock — was listed
	// first as the most recent session.
	hi := str(params["to"])
	if hi == "" {
		hi = localIso(r.now())
	}
	from := str(params["from"])
	all := append([]any{}, listOf(S["workouts"])...)
	sort.SliceStable(all, func(i, j int) bool {
		return str(objOf(all[i])["d"]) > str(objOf(all[j])["d"])
	})
	matching := []map[string]any{}
	for _, item := range all {
		w := objOf(item)
		if w == nil {
			continue
		}
		d := str(w["d"])
		if from != "" && d < from {
			continue
		}
		if d > hi {
			continue
		}
		matching = append(matching, w)
	}
	filtered := matching
	if len(filtered) > int(lim) {
		filtered = filtered[:int(lim)]
	}
	_ = withCustomsIndexed(S, func(*exerciseSet) struct{} { return struct{}{} })
	workouts := []any{}
	for _, item := range filtered {
		w := item
		done := setsDone(w)
		planned := setUnitsTotal(w["entries"])
		durMS := any(nil)
		dur := any(nil)
		if jsTruth(w["end"]) && jsTruth(w["start"]) {
			durMS = num0(w["end"]) - num0(w["start"])
			if s, ok := friendlyDuration(num0(w["end"]) - num0(w["start"])); ok {
				dur = s
			}
		}
		workouts = append(workouts, map[string]any{
			// The only thing that identifies a session uniquely. Two workouts
			// on one day is ordinary — a lifting session and an evening run —
			// and without an id here the second one cannot be asked about at
			// all.
			"id":                    orNil(w["id"]),
			"date":                  w["d"],
			"routine_id":            orNil(w["routineId"]),
			"routine_name":          orNil(w["name"]),
			"exercise_count":        len(listOf(w["entries"])),
			"sets_done":             done,
			"sets_planned":          planned,
			"sets_ratio":            ratio(done, planned),
			"volume":                workoutVolume(w),
			"duration_ms":           durMS,
			"duration":              dur,
			"prs":                   len(listOf(w["prs"])),
			"bodyweight_at_workout": orNil(w["bw"]),
			// The gym (equipment profile) it was done at, since 1.4.4; null
			// before, or with no gyms.
			"gym": gymOf(w),
		})
	}
	return map[string]any{
		"unit": profileUnit(S),
		// total_count is all-time and predates the filter — kept as it is,
		// since callers read it that way. matching_count is how many are in
		// the from/to range, and truncated says the limit cut the list.
		"total_count":    len(all),
		"matching_count": len(matching),
		"returned_count": len(filtered),
		"truncated":      len(filtered) < len(matching),
		"workouts":       workouts,
	}, nil
}

// gymOf is mcp-tools.js gymOf: where a workout was done — the name of the gym
// (equipment profile) the app recorded (#808).
func gymOf(w any) any {
	wm := objOf(w)
	if wm == nil {
		return nil
	}
	gm := objOf(wm["gym"])
	if gm == nil {
		return nil
	}
	n := strings.TrimSpace(str(gm["name"]))
	if n == "" {
		return nil
	}
	return n
}

// sessionHr is mcp-tools.js sessionHr: a finished workout's heart rate:
// { avg, max } as the app shows it, plus where it came from ('watch', 'hc'
// Health Connect, 'ah' Apple Health) and how many samples it was worked out
// from.
func sessionHr(v any) map[string]any {
	hr := sanitizeHr(v)
	if hr == nil {
		return nil
	}
	out := map[string]any{"avg": hr.Avg, "max": hr.Max}
	vm := objOf(v)
	if vm != nil {
		if s, ok := vm["src"].(string); ok && s != "" {
			out["src"] = s
		}
		if n := num0(vm["n"]); n > 0 {
			out["n"] = jsRound(n)
		}
	}
	return out
}

// getWorkout is mcp-tools.js getWorkout: full entry/set breakdown for one
// date or id.
func (r *ToolRegistry) getWorkout(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	workouts := listOf(S["workouts"])
	speedUnit := speedUnitOf(S)
	workoutID := str(params["workout_id"])
	date := str(params["date"])
	var wErr error
	out := withCustomsIndexed(S, func(set *exerciseSet) map[string]any {
		var w map[string]any
		if workoutID != "" {
			for _, item := range workouts {
				if cand := objOf(item); cand != nil && str(cand["id"]) == workoutID {
					w = cand
					break
				}
			}
			if w == nil {
				wErr = fmt.Errorf("%w: %s", ErrNotFound, tSub("no_workout_id", map[string]string{"id": workoutID}))
				return nil
			}
		} else if date != "" {
			sameDay := []map[string]any{}
			for _, item := range workouts {
				if cand := objOf(item); cand != nil && str(cand["d"]) == date {
					sameDay = append(sameDay, cand)
				}
			}
			if len(sameDay) == 0 {
				wErr = fmt.Errorf("%w: %s", ErrNotFound, tSub("no_workout_date", map[string]string{"date": date}))
				return nil
			}
			// Answering with the first of two is how a question about the
			// evening run gets the morning's lifting numbers, stated with
			// total confidence. Say there are two instead.
			if len(sameDay) > 1 {
				briefs := []any{}
				for _, x := range sameDay {
					dur := any(nil)
					if jsTruth(x["end"]) && jsTruth(x["start"]) {
						if s, ok := friendlyDuration(num0(x["end"]) - num0(x["start"])); ok {
							dur = s
						}
					}
					briefs = append(briefs, map[string]any{
						"id":           orNil(x["id"]),
						"routine_name": orNil(x["name"]),
						"sets_done":    setsDone(x),
						"volume":       workoutVolume(x),
						"duration":     dur,
					})
				}
				return map[string]any{
					"ambiguous": true,
					"date":      date,
					"message":   tSub("ambiguous_workouts", map[string]string{"count": fmt.Sprintf("%d", len(sameDay)), "date": date}),
					"workouts":  briefs,
				}
			}
			w = sameDay[0]
		} else {
			wErr = fmt.Errorf("%w: %s", ErrValidation, t("need_workout_selector"))
			return nil
		}
		duration := any(nil)
		if jsTruth(w["end"]) && jsTruth(w["start"]) {
			if s, ok := friendlyDuration(num0(w["end"]) - num0(w["start"])); ok {
				duration = s
			}
		}
		prs := []any{}
		for _, pid := range listOf(w["prs"]) {
			ex := exerciseOfIn(set, str(pid))
			if ex.Missing {
				prs = append(prs, pid)
			} else {
				prs = append(prs, ex.Name)
			}
		}
		entries := []any{}
		for _, eItem := range listOf(w["entries"]) {
			if e := objOf(eItem); e != nil {
				entries = append(entries, entryView(set, e, S, speedUnit))
			}
		}
		full := map[string]any{
			"id":                    orNil(w["id"]),
			"date":                  w["d"],
			"routine_id":            orNil(w["routineId"]),
			"routine_name":          orNil(w["name"]),
			"unit":                  profileUnit(S),
			"bodyweight_at_workout": orNil(w["bw"]),
			"gym":                   gymOf(w),
			"volume":                workoutVolume(w),
			"sets_done":             setsDone(w),
			"sets_planned":          setUnitsTotal(w["entries"]),
			"duration":              duration,
			"prs":                   prs,
			"entries":               entries,
		}
		// The session's window, ms since epoch: with each set's `at`, where in
		// it the work sat.
		if num0(w["start"]) > 0 {
			full["started_at"] = num0(w["start"])
		}
		if num0(w["end"]) > 0 {
			full["finished_at"] = num0(w["end"])
		}
		// The session's own heart rate, kept even when no single set got one.
		if hr := sessionHr(w["hr"]); hr != nil {
			full["hr"] = hr
		}
		// The note on the whole session, when it has one.
		if n := noteOf(w["note"]); n != "" {
			full["note"] = n
		}
		// The number of sets filmed that day (form videos), nothing about the
		// videos themselves.
		if fv := setVideoCount(w); fv > 0 {
			full["form_videos"] = fv
		}
		// How many photos and videos are attached to the workout (#1585),
		// counted as the app shows them. A count only.
		if media := workoutMediaOf(w); len(media) > 0 {
			full["attached_media"] = len(media)
		}
		return full
	})
	if wErr != nil {
		return nil, wErr
	}
	return out, nil
}

// getBodyweight is mcp-tools.js getBodyweight: recent weigh-ins with the goal
// line.
func (r *ToolRegistry) getBodyweight(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	goal := orNil(S["targetW"])
	// Same documented default as list_workouts: a future-dated weigh-in is not
	// "latest".
	hi := str(params["to"])
	if hi == "" {
		hi = localIso(r.now())
	}
	from := str(params["from"])
	bw := []map[string]any{}
	for _, item := range listOf(S["bodyweight"]) {
		b := objOf(item)
		if b == nil {
			continue
		}
		d := str(b["d"])
		if from != "" && d < from {
			continue
		}
		if d > hi {
			continue
		}
		bw = append(bw, b)
	}
	sort.SliceStable(bw, func(i, j int) bool { return str(bw[i]["d"]) < str(bw[j]["d"]) })
	var latest any
	if len(bw) > 0 {
		last := bw[len(bw)-1]
		delta := any(nil)
		if goal != nil {
			delta = jsRound((num0(last["w"])-num0(goal))*10) / 10
		}
		latest = map[string]any{"date": last["d"], "weight": last["w"], "delta_vs_goal": delta}
	}
	entries := []any{}
	for _, b := range bw {
		delta := any(nil)
		if goal != nil {
			delta = jsRound((num0(b["w"])-num0(goal))*10) / 10
		}
		readings := []any{}
		for _, rr := range readingsOf(b) {
			row := map[string]any{"time": orNil(rr["at"]), "weight": rr["w"]}
			if src := str(rr["src"]); src != "" {
				row["source"] = src
			}
			readings = append(readings, row)
		}
		entries = append(entries, map[string]any{
			"date":          b["d"],
			"weight":        b["w"],
			"delta_vs_goal": delta,
			"readings":      readings,
		})
	}
	return map[string]any{
		"unit":        profileUnit(S),
		"goal":        goal,
		"daily_value": dailyModeOf(S),
		"count":       len(bw),
		"latest":      latest,
		"entries":     entries,
	}, nil
}

// customUnitOf is mcp-tools.js customUnitOf: what a custom field's stored
// value is in — storage is canonical (measurements.go), so a field shown in
// inches or pounds is still cm or kg here, and a field without a unit has
// none.
func customUnitOf(u any) any {
	switch str(u) {
	case "%":
		return "%"
	case "kg", "lb":
		return "kg"
	case "none":
		return nil
	default:
		return "cm"
	}
}

// fieldLabelOf is mcp-tools.js FIELD_LABEL: a built-in field's name.
func fieldLabelOf(key string) string {
	for _, f := range measurementFields {
		if f.Key == key {
			return f.Label
		}
	}
	return ""
}

// getMeasurements is mcp-tools.js getMeasurements: the body measurements
// (#1205), with each field's change over the window.
func (r *ToolRegistry) getMeasurements(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	from := str(params["from"])
	to := str(params["to"])
	if from != "" && to != "" && from > to {
		return nil, fmt.Errorf("%w: %s", ErrValidation, tSub("from_after_to", map[string]string{"from": from, "to": to}))
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	hi := to
	if hi == "" {
		hi = localIso(r.now())
	}
	// The pass the screen runs first: rows completed, readings checked and
	// rounded, and two rows for one date folded into one, so a backup's
	// duplicate day is not read as a change.
	state := normalizeMeasurementsState(S)
	defs := map[string]map[string]any{}
	for _, item := range listOf(state["customMeasurements"]) {
		if c := objOf(item); c != nil {
			defs[str(c["id"])] = c
		}
	}
	var want map[string]bool
	if fl := listOf(params["fields"]); len(fl) > 0 {
		want = map[string]bool{}
		for _, f := range fl {
			if s, ok := f.(string); ok {
				want[strings.ToLower(strings.TrimSpace(s))] = true
			}
		}
	}
	wanted := func(key, label string) bool {
		if want == nil {
			return true
		}
		return want[strings.ToLower(key)] || (label != "" && want[strings.ToLower(label)])
	}
	units := map[string]any{}
	labels := map[string]any{}
	entries := []any{}
	keyOrder := []string{}
	seenKey := map[string]bool{}
	noteKey := func(k string) string {
		if l := fieldLabelOf(k); l != "" {
			return l
		}
		return ""
	}
	for _, eItem := range listOf(state["measurements"]) {
		e := objOf(eItem)
		if e == nil {
			continue
		}
		d := str(e["d"])
		if (from != "" && d < from) || d > hi {
			continue
		}
		values := map[string]any{}
		for _, k := range measurementKeys {
			if e[k] == nil || !wanted(k, noteKey(k)) {
				continue
			}
			values[k] = e[k]
			u := builtinUnit(k)
			if u == "" {
				u = "cm"
			}
			units[k] = u
			labels[k] = fieldLabelOf(k)
			if !seenKey[k] {
				seenKey[k] = true
				keyOrder = append(keyOrder, k)
			}
		}
		for _, oItem := range listOf(e["other"]) {
			o := objOf(oItem)
			if o == nil {
				continue
			}
			// Keyed apart from the built-ins, so a custom "waist" never reads
			// as the waist.
			key := "other:" + str(o["id"])
			def := defs[str(o["id"])]
			name := "Other"
			if def != nil && str(def["name"]) != "" {
				name = str(def["name"])
			} else if str(o["name"]) != "" {
				name = str(o["name"])
			}
			if o["value"] == nil || !wanted(key, name) {
				continue
			}
			fieldUnit := any(nil)
			if def != nil && def["unit"] != nil {
				fieldUnit = def["unit"]
			} else {
				fieldUnit = o["unit"]
			}
			// A reading of another kind than its field now is (a length under a
			// field made a percentage) cannot be put on one line with the
			// others.
			unitForKind := fieldUnit
			if o["unit"] != nil {
				unitForKind = o["unit"]
			}
			if !sameMeasurementKind(unitForKind, fieldUnit) {
				continue
			}
			values[key] = o["value"]
			units[key] = customUnitOf(fieldUnit)
			labels[key] = name
			if !seenKey[key] {
				seenKey[key] = true
				keyOrder = append(keyOrder, key)
			}
		}
		if len(values) > 0 {
			row := map[string]any{"date": d, "values": values}
			if n := noteOf(e["note"]); n != "" {
				row["note"] = e["note"]
			}
			entries = append(entries, row)
		}
	}
	change := map[string]any{}
	for _, k := range keyOrder {
		pts := []map[string]any{}
		for _, eItem := range entries {
			if em := objOf(eItem); em != nil {
				if vs := objOf(em["values"]); vs != nil {
					if _, has := vs[k]; has {
						pts = append(pts, em)
					}
				}
			}
		}
		if len(pts) < 2 {
			continue
		}
		first := objOf(pts[0]["values"])
		last := objOf(pts[len(pts)-1]["values"])
		change[k] = map[string]any{
			"from":  map[string]any{"date": pts[0]["date"], "value": first[k]},
			"to":    map[string]any{"date": pts[len(pts)-1]["date"], "value": last[k]},
			"delta": jsRound((num0(last[k])-num0(first[k]))*10) / 10,
		}
	}
	var latest any
	if len(entries) > 0 {
		last := objOf(entries[len(entries)-1])
		latest = map[string]any{"date": last["date"], "values": last["values"]}
	}
	unitsOut := map[string]any{}
	labelsOut := map[string]any{}
	for _, k := range keyOrder {
		unitsOut[k] = units[k]
		labelsOut[k] = labels[k]
	}
	out := map[string]any{
		"count":   len(entries),
		"fields":  keyOrder,
		"units":   unitsOut,
		"labels":  labelsOut,
		"latest":  latest,
		"change":  change,
		"entries": entries,
	}
	if len(entries) == 0 {
		out["note"] = t("no_measurements")
	}
	return out, nil
}

// estimate1RM is mcp-tools.js estimate1rm: best-ever 1RM for one exercise or
// a PR table across all reps-mode exercises.
func (r *ToolRegistry) estimate1RM(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	// The formula the user picked in Settings, unless the call names one.
	f := str(params["formula"])
	if f == "" {
		f = formulaOf(S)
	}
	exerciseID := str(params["exercise_id"])
	capText := fmt.Sprintf("%d", repCap)
	note := tSub("estimate_note", map[string]string{"formula": f, "cap": capText})
	var wErr error
	out := withCustomsIndexed(S, func(set *exerciseSet) any {
		if exerciseID != "" {
			ex := exerciseOfIn(set, exerciseID)
			best, ok := best1RM(S, exerciseID, f, "")
			series := e1rmSeries(S, exerciseID, f, "")
			// A null best has two very different causes: never trained, or
			// trained only above the rep cap. Without saying which, an exercise
			// logged for years at 15 reps reads as "no records for calf raise".
			trainedAtAll := false
			for _, wItem := range listOf(S["workouts"]) {
				w := objOf(wItem)
				if w == nil {
					continue
				}
				for _, eItem := range listOf(w["entries"]) {
					e := objOf(eItem)
					if e == nil || str(e["id"]) != exerciseID {
						continue
					}
					for _, sItem := range listOf(e["sets"]) {
						if jsTruth(objOf(sItem)["done"]) {
							trainedAtAll = true
							break
						}
					}
					if trainedAtAll {
						break
					}
				}
				if trainedAtAll {
					break
				}
			}
			// exOr's miss is a placeholder named "Unknown exercise", not nil. A
			// typo'd or made-up id therefore came back as "No completed sets
			// logged for this exercise" — a statement about the athlete's
			// training, when the truth is that no such exercise exists. A
			// deleted custom is unknown to the catalogue too, but it has logged
			// sets, so it keeps the real answer.
			unknown := ex.Missing && !trainedAtAll
			exRow := map[string]any{
				"id":        exerciseID,
				"name":      ex.Name,
				"body_part": orNil(ex.BodyPart),
			}
			if unknown {
				exRow["unknown"] = true
			}
			var bestOut any
			if ok {
				b := map[string]any{
					"est":  best.Est,
					"w":    best.W,
					"r":    best.R,
					"date": best.D,
				}
				for k, v := range rangeOfBest(best.Est, best.W, best.R, f) {
					b[k] = v
				}
				bestOut = b
			}
			var reason any
			switch {
			case ok:
				reason = nil
			case trainedAtAll:
				reason = tSub("no_qualifying_sets", map[string]string{"cap": capText})
			case unknown:
				reason = tSub("unknown_exercise", map[string]string{"id": jsonQuoteID(exerciseID)})
			default:
				reason = t("no_completed_sets")
			}
			trend := []any{}
			for _, pt := range series {
				trend = append(trend, map[string]any{"date": pt.D, "est": pt.Y, "w": pt.W, "r": pt.R})
			}
			return map[string]any{
				"exercise":           exRow,
				"formula":            f,
				"formula_note":       note,
				"best":               bestOut,
				"no_estimate_reason": reason,
				"trend":              trend,
			}
		}
		return map[string]any{
			"formula":      f,
			"formula_note": note,
			"pr_table":     prTable(set, S, f),
		}
	})
	if wErr != nil {
		return nil, wErr
	}
	return out, nil
}

// muscleBalance is mcp-tools.js muscleBalance: training distribution per
// muscle over a period (week/month/all) or a window of dates (#1099).
func (r *ToolRegistry) muscleBalance(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	period := str(params["period"])
	from := str(params["from"])
	to := str(params["to"])
	// A window of dates (#1099) or a period ending today, one of the two.
	dated := givenAny(params, "from", "to")
	invalid := func(key string) error {
		return fmt.Errorf("%w: %s", ErrValidation, tSub(key, map[string]string{"from": from, "to": to}))
	}
	if dated && period != "" {
		return nil, invalid("balance_period_or_dates")
	}
	if !dated && period == "" {
		return nil, invalid("balance_needs_window")
	}
	if from != "" && to != "" && from > to {
		return nil, invalid("from_after_to")
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	// Whole local days, counting today: a week is the 7 dates ending today, a
	// month the 30. The cutoff used to be an instant 7 x 24h back, which for
	// the workouts that carry no clock — an import, a hand-added session; they
	// fall back to their date at local noon — pulled in an EIGHTH calendar
	// date, the one 7 days ago.
	nowT := r.now()
	loc := nowT.Location()
	midnightDaysBack := func(n int) float64 {
		return float64(time.Date(nowT.Year(), nowT.Month(), nowT.Day()-n, 0, 0, 0, 0, loc).UnixMilli())
	}
	// A date window is the same whole local days: midnight of `from` up to the
	// midnight after `to`.
	midnightOf := func(iso string, plus int) float64 {
		t, err := time.Parse("2006-01-02", iso)
		if err != nil {
			return math.Inf(-1)
		}
		y, m, d := t.Date()
		return float64(time.Date(y, m, d+plus, 0, 0, 0, 0, loc).UnixMilli())
	}
	cutoff := math.Inf(-1)
	switch {
	case dated:
		if from != "" {
			cutoff = midnightOf(from, 0)
		}
	case period == "week":
		cutoff = midnightDaysBack(6)
	case period == "month":
		cutoff = midnightDaysBack(29)
	}
	until := math.Inf(1)
	if dated {
		toOrToday := to
		if toOrToday == "" {
			toOrToday = localIso(nowT)
		}
		until = midnightOf(toOrToday, 1)
	}
	workouts := []any{}
	for _, item := range listOf(S["workouts"]) {
		w := objOf(item)
		if w == nil {
			continue
		}
		at := workoutAt(w)
		if at >= cutoff && at < until {
			workouts = append(workouts, w)
		}
	}
	// loadOfWorkouts resolves each entry through the catalogue only, so a
	// custom exercise's sets score zero here. Attaching the custom itself lets
	// its own `historical` branch resolve it. Only a *found* custom: exOr's
	// miss placeholder carries no muscle metadata and no muscleSnapshot, so
	// attaching that would displace the entry and silently zero a *deleted*
	// custom, whose snapshot loadOfWorkouts reads off the entry.
	mapped := make([]any, 0, len(workouts))
	for _, wItem := range workouts {
		w := objOf(wItem)
		nw := copyMap(w)
		entries := []any{}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				entries = append(entries, eItem)
				continue
			}
			if e["exercise"] == nil {
				if c := customRowOf(S, str(e["id"])); c != nil {
					ne := copyMap(e)
					ne["exercise"] = c
					entries = append(entries, ne)
					continue
				}
			}
			entries = append(entries, eItem)
		}
		nw["entries"] = entries
		mapped = append(mapped, nw)
	}
	load := loadOfWorkouts(mapped, nil)
	worked, missed := rankOf(load)
	levels := levelsOf(load, nil)
	workedOut := make([]any, 0, len(worked))
	for _, slug := range worked {
		workedOut = append(workedOut, map[string]any{
			"slug":           slug,
			"name":           muscleName(slug),
			"level":          levels[slug],
			"effective_sets": jsRound(load[slug]*10) / 10,
		})
	}
	neglected := make([]any, 0, len(missed))
	for _, slug := range missed {
		neglected = append(neglected, map[string]any{"slug": slug, "name": muscleName(slug)})
	}
	window := map[string]any{"period": period}
	if dated {
		toOrToday := to
		if toOrToday == "" {
			toOrToday = localIso(nowT)
		}
		window = map[string]any{"from": orNil(from), "to": toOrToday}
	}
	var cutoffISO any
	if !math.IsInf(cutoff, -1) {
		cutoffISO = localIso(time.UnixMilli(int64(cutoff)))
	}
	out := map[string]any{
		// Local, like every other date this API reports (get_week_plan.today,
		// every workout date).
		"cutoff_iso":               cutoffISO,
		"workouts_in_period":       len(workouts),
		"worked":                   workedOut,
		"neglected":                neglected,
		"muscle_order_head_to_toe": muscleOrderHeadToToe(),
	}
	for k, v := range window {
		out[k] = v
	}
	return out, nil
}

// toolBodyParts is mcp-tools.js BODY_PARTS: the body parts search_exercises
// filters by, in the tool's own fixed order.
var toolBodyParts = []string{"back", "cardio", "chest", "lower arms", "lower legs", "neck", "shoulders", "upper arms", "upper legs", "waist"}

// libraryRow is mcp-tools.js libraryRow: one exercise as search_exercises and
// list_favourites give it.
func libraryRow(ex Exercise, S map[string]any) map[string]any {
	out := map[string]any{
		"id":        ex.ID,
		"name":      ex.Name,
		"body_part": orNil(ex.BodyPart),
		"target":    orNil(ex.Target),
		"equipment": orNil(ex.Equipment),
		"category":  "strength",
	}
	if ex.Category != "" {
		out["category"] = ex.Category
	}
	if bool(ex.Hold) {
		out["mode"] = "time"
	} else if ex.BodyPart == "cardio" {
		out["mode"] = "cardio"
	}
	if customRowOf(S, ex.ID) != nil {
		out["own"] = true
	}
	return out
}

// searchExercises is mcp-tools.js searchExercises: the exercise library
// (thousands built in, plus the user's own), with ids. Note the handler reads
// `getState() || {}` — a fresh account still gets the catalogue, never
// noState.
func (r *ToolRegistry) searchExercises(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	params, err := parseDoc(args)
	if err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		S = map[string]any{}
	}
	set := newExerciseSet(customExercises(S), mergedAwayIds(S))
	query := strings.TrimSpace(str(params["query"]))
	bodyPart := str(params["body_part"])
	eq := strings.ToLower(strings.TrimSpace(str(params["equipment"])))
	category := str(params["category"])
	type scoredEx struct {
		score float64
		ex    Exercise
	}
	scored := []scoredEx{}
	for _, ex := range set.list {
		if ex.ID == "" || ex.Name == "" {
			continue
		}
		if bodyPart != "" && ex.BodyPart != bodyPart {
			continue
		}
		if eq != "" && !strings.Contains(strings.ToLower(ex.Equipment), eq) {
			continue
		}
		if category != "" {
			cat := ex.Category
			if cat == "" {
				cat = "strength"
			}
			if cat != category {
				continue
			}
		}
		score := 1.0
		if query != "" {
			score = searchScore(ex, query)
		}
		if score > 0 {
			scored = append(scored, scoredEx{score: score, ex: ex})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].ex.Name < scored[j].ex.Name
	})
	limit := num0(params["limit"])
	if limit == 0 {
		limit = 15
	}
	limit = math.Min(math.Max(limit, 1), 50)
	rows := []any{}
	if len(scored) > int(limit) {
		rows = make([]any, 0, int(limit))
	} else {
		rows = make([]any, 0, len(scored))
	}
	for _, s := range scored {
		if len(rows) >= int(limit) {
			break
		}
		rows = append(rows, libraryRow(s.ex, S))
	}
	out := map[string]any{
		"total":     len(scored),
		"exercises": rows,
	}
	if len(scored) > int(limit) {
		out["more"] = fmt.Sprintf("%d more: narrow the query or add a filter", len(scored)-int(limit))
	}
	return out, nil
}

// listFavourites is mcp-tools.js listFavourites: the exercises the user
// starred (S.favEx, favourites.go), in the order they starred them. A star on
// an exercise merged into another since names the one it went into, once; a
// star whose exercise is gone says so instead of vanishing (#1577).
func (r *ToolRegistry) listFavourites(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := parseDoc(args); err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	seen := map[string]bool{}
	exercises := []any{}
	for _, star := range favIds(S) {
		if star == "" {
			continue
		}
		id := mergedInto(S, star)
		if seen[id] {
			continue
		}
		seen[id] = true
		ex := exerciseOfS(S, id)
		row := libraryRow(ex, S)
		if ex.Missing {
			row["missing"] = true
		}
		exercises = append(exercises, row)
	}
	return map[string]any{
		"total":     len(exercises),
		"exercises": exercises,
	}, nil
}

// getProgramme is mcp-tools.js getProgramme: the programmes saved, and where
// the running one stands (#159).
func (r *ToolRegistry) getProgramme(ctx context.Context, args json.RawMessage) (any, error) {
	p, err := principalOf(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := parseDoc(args); err != nil {
		return nil, err
	}
	S, exists, err := r.loadState(ctx, p)
	if err != nil {
		return nil, err
	}
	if !exists {
		return noStateData(), nil
	}
	nowIso := localIso(r.now())
	routines := listOf(S["routines"])
	nameOf := func(id string) any {
		for _, item := range routines {
			if rm := objOf(item); rm != nil && str(rm["id"]) == id {
				return orNil(rm["name"])
			}
		}
		return nil
	}
	names := dayNames()
	weekOut := func(w map[string]any) map[string]any {
		out := map[string]any{
			"deload": jsStrictBool(w["deload"]),
			"rpe":    orNil(w["rpe"]),
		}
		targets := []any{}
		tm := objOf(w["t"])
		if tm != nil {
			for _, key := range sortedKeys(tm) {
				v := objOf(tm[key])
				if v == nil {
					v = map[string]any{}
				}
				i := strings.Index(key, ":")
				exId := key
				var routineID any
				if i >= 0 {
					exId = key[i+1:]
					routineID = key[:i]
				}
				targets = append(targets, map[string]any{
					"exercise_id":   exId,
					"exercise_name": exerciseOfS(S, exId).Name,
					"routine_id":    routineID,
					"pct_1rm":       orNil(v["pct"]),
					"rpe":           orNil(v["rpe"]),
				})
			}
		}
		out["targets"] = targets
		return out
	}
	st := programmeStatus(S, nowIso)
	var running any
	if st != nil {
		thisWeek := any(nil)
		if st.Current != nil {
			thisWeek = weekOut(st.Current)
		}
		running = map[string]any{
			"id":            st.Programme["id"],
			"name":          st.Programme["name"],
			"week":          st.Week,
			"weeks":         st.Weeks,
			"paused":        st.Paused,
			"done":          st.Done,
			"round":         st.Cycle,
			"started_on":    st.Run["startedOn"],
			"extra_pct_1rm": num0(st.Run["bump"]),
			"this_week":     thisWeek,
		}
	}
	programmes := []any{}
	for _, p := range programmesOf(S) {
		var schedule any
		if seq := listOf(p["sequence"]); seq != nil {
			items := make([]any, 0, len(seq))
			for _, id := range seq {
				if id == restDay {
					items = append(items, restDay)
				} else {
					items = append(items, nameOf(str(id)))
				}
			}
			schedule = map[string]any{"kind": "rotation", "sequence": items}
		} else {
			daysOut := map[string]any{}
			if dm := objOf(p["days"]); dm != nil {
				for _, k := range sortedKeys(dm) {
					// The key is the weekday number as a string; JS indexes
					// DAY_NAMES[d] with it directly.
					d := -1
					if f, ok := num(k); ok {
						d = int(f)
					}
					var idList []any
					for _, item := range listOf(dm[k]) {
						if s, ok := item.(string); ok {
							if n := nameOf(s); n != nil {
								idList = append(idList, n)
							}
						}
					}
					if d >= 0 && d < len(names) {
						daysOut[names[d]] = idList
					}
				}
			}
			schedule = map[string]any{"kind": "weekdays", "days": daysOut}
		}
		weeksList := listOf(p["weeks"])
		weekTargets := make([]any, 0, len(weeksList))
		for _, wItem := range weeksList {
			weekTargets = append(weekTargets, weekOut(objOf(wItem)))
		}
		programmes = append(programmes, map[string]any{
			"id":           p["id"],
			"name":         p["name"],
			"weeks":        len(weeksList),
			"schedule":     schedule,
			"routine_ids":  programmeRoutineIds(S, p),
			"week_targets": weekTargets,
		})
	}
	return map[string]any{
		"today":      nowIso,
		"running":    running,
		"programmes": programmes,
	}, nil
}
