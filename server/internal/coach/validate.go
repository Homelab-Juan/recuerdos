// validate.go — the gate between a language model's output and someone's
// training plan (ported from api/coach/core/validate.js).
//
// Everything upstream of here is advisory — the prompt asks for a shape,
// the model usually obliges. This file is where "usually" stops mattering.
// Nothing reaches a user that has not resolved against the real exercise
// library, matched the closed list of change types, and stayed inside the
// two things the coach is allowed to touch (routines and the week).
//
// That closed list is the actual security boundary of the feature. A
// hostile note in a user's free text can talk the model into saying
// anything at all; it cannot invent a change type, and a change type that
// does not exist here does nothing. parse.go answers "is there JSON in what
// the provider said"; this file is the only thing that answers "is it safe
// to act on".
//
// Errors are collected rather than thrown one at a time, because they are
// fed back to the model verbatim for the one repair round (FR-48) — and a
// list of six problems produces a better second attempt than the first of
// them does.
package coach

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
)

// ChangeTypes is the closed list (FR-23 / C3). Adding a member here is a
// deliberate act with an apply implementation on the client to match; there
// is no default case anywhere.
var ChangeTypes = []string{
	"add-exercise", "remove-exercise", "swap-exercise",
	"sets", "reps", "repsMin", "repsMax", "sec", "cardio",
	"reorder", "superset",
	"routine-prog", "exercise-prog", "inc",
	"add-routine", "remove-routine", "rename-routine",
	"week",
	"warmup", "programme",
}

// AdaptTypes is the workout-in-progress closed list (one handler per type
// in the apply layer). None of them can reach a set already logged, the
// routine behind the session, or anything outside it.
var AdaptTypes = []string{"swap", "sets", "reps", "weight", "add", "skip", "move", "rest"}

var adaptOnEntry = map[string]bool{
	"swap": true, "sets": true, "reps": true, "weight": true, "skip": true, "move": true, "rest": true,
}

const (
	maxChanges        = 25
	maxRoutines       = 7
	maxExPerRoutine   = 20
	maxInc            = 50
	maxWeight         = 1000
	maxSpeed          = 60
	maxProgrammeWeeks = 16
	maxWeekTargets    = 24
	noteTipMax        = 300
	maxCoachBackups   = 3
	maxAnswerChars    = 2000
	maxDebriefItems   = 5
	maxAdaptChanges   = 6
)

var routinePolicies = filterPolicies("wendler", "accumulation")

func filterPolicies(exclude ...string) []string {
	var out []string
	for _, p := range policies {
		skip := false
		for _, e := range exclude {
			if p == e {
				skip = true
				break
			}
		}
		if !skip {
			out = append(out, p)
		}
	}
	return out
}

var modes = []string{"reps", "time", "cardio"}

var reservedIDs = map[string]bool{"__proto__": true, "constructor": true, "prototype": true}

func safeID(v any) bool {
	s, ok := v.(string)
	return ok && !reservedIDs[s] && strings.TrimSpace(s) != ""
}

func inList(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func clampStr(v any, n int) string {
	s, _ := v.(string)
	return cutRunes(s, n)
}

// clampText: prose over the limit is cut at the last sentence (failing
// that, word) boundary and marked with an ellipsis, so the lifter never
// reads a coach's text that stops mid-word.
func clampText(v any, n int) string {
	s := strOf(v)
	if len([]rune(s)) <= n {
		return s
	}
	head := cutRunes(s, n-1)
	best := -1
	for _, marker := range []string{". ", "! ", "? ", "\n"} {
		if i := strings.LastIndex(head, marker); i > best {
			best = i
		}
	}
	rh := []rune(head)
	if best >= 0 && float64(best) > float64(n)*0.6 {
		return strings.TrimRight(string(rh[:best+1]), " ")
	}
	if sp := strings.LastIndex(head, " "); sp >= 0 && float64(sp) > float64(n)*0.6 {
		head = head[:sp]
	}
	return strings.TrimRight(head, " ") + "…"
}

// asLibraryId: catalogue ids are zero-padded strings ("0024"), and a model
// routinely re-serialises one as a JSON number (24) or an unpadded string
// ("24"). Both forms are read as the padded id they mean; anything else is
// judged exactly as it arrived.
var digitsRe = regexp.MustCompile(`^\d{1,5}$`)

func asLibraryID(v any) string {
	switch t := v.(type) {
	case json.Number:
		if i, err := t.Int64(); err == nil && i >= 0 {
			s := fmt.Sprint(i)
			if digitsRe.MatchString(s) {
				return pad4(s)
			}
			return s
		}
	case string:
		if digitsRe.MatchString(t) {
			return pad4(t)
		}
		return t
	}
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func pad4(s string) string {
	for len(s) < 4 {
		s = "0" + s
	}
	return s
}

// resolveExId: an id that already resolves as sent keeps its identity —
// the padded reading is only the fallback, so a custom exercise someone
// really did call "24" is never rewritten to "0024".
func resolveExID(v any, has func(string) bool) string {
	if s, ok := v.(string); ok && has(s) {
		return s
	}
	return asLibraryID(v)
}

// ---------- the validator's context ----------

// ValCtx is what the pipeline hands the validator, derived from the
// payload: the person's own exercises, the equipment answers, the library
// slice the model was offered, and the creation caps.
type ValCtx struct {
	CustomIDs      []string
	CustomNames    map[string]string
	Equipment      []string
	Offered        map[string]bool
	NoDumbbells    bool
	Machines       []string
	WorkingWeights []WorkingWeight
	DaysPerWeek    int
}

// WorkingWeight is what they have actually handled for one exercise (FR-20).
type WorkingWeight struct {
	ID   string
	Best float64
}

func (c ValCtx) knownEx(id string) bool {
	return libraryHas(id) || containsStr(c.CustomIDs, id)
}

func (c ValCtx) nameOf(id string) string {
	if n := libraryName(id); n != "" {
		return n
	}
	return c.CustomNames[id]
}

// offEquipment: a catalogue exercise the person's equipment does not reach,
// and that was not in the library slice they were offered.
func offEquipment(ctx ValCtx, id string) bool {
	if !libraryHas(id) || (ctx.Offered != nil && ctx.Offered[id]) {
		return false
	}
	eqOK := len(ctx.Equipment) == 0 || equipmentAllows(ctx.Equipment, id)
	dumbbellOK := !(ctx.NoDumbbells && isDumbbellLift(id))
	machineOK := machineAllows(ctx.Machines, id)
	return !eqOK || !dumbbellOK || !machineOK
}

func offEquipmentMsg(where, id string) string {
	return fmt.Sprintf(`%s "%s" needs equipment the user does not have — use an exercise from the library provided in the payload`, where, id)
}

func badExIDMsg(where string, v any) string {
	return fmt.Sprintf("%s %s is not an exercise id from the library — copy an id exactly as it appears in the library array, leading zeros included (\"0024\", not 24)",
		where, jsonOf(v))
}

func jsonOf(v any) string {
	if v == nil {
		return "null"
	}
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}

func cardioTargetOf(e map[string]any) map[string]any {
	if modeOf(e, nil) != "cardio" {
		return nil
	}
	out := map[string]any{}
	if n, ok := dins(e["min"], 1, 180); ok {
		out["min"] = n
	}
	if f, ok := dnumf(e["speed"]); ok && f > 0 && f <= maxSpeed {
		out["speed"] = f
	}
	return out
}

// backupsOf: up to three library backups for a taken machine — never the
// exercise itself, never off the gym's equipment.
func backupsOf(list any, selfID string, ctx ValCtx) []string {
	var out []string
	for _, raw := range dlist(list) {
		var id string
		switch t := raw.(type) {
		case string:
			id = t
		case json.Number:
			if i, err := t.Int64(); err == nil {
				id = fmt.Sprint(i)
			}
		default:
			continue
		}
		if id == "" {
			continue
		}
		if !libraryHas(id) {
			id = asLibraryID(id)
		}
		if !libraryHas(id) || id == selfID || containsStr(out, id) || offEquipment(ctx, id) {
			continue
		}
		out = append(out, id)
		if len(out) >= maxCoachBackups {
			break
		}
	}
	return out
}

// ---------- custom exercises (the #1250 gate) ----------

var customMuscles = map[string]bool{
	"trapezius": true, "front-delts": true, "side-delts": true, "rear-delts": true,
	"chest": true, "lats": true, "upper-back": true, "serratus": true,
	"biceps": true, "triceps": true, "forearm": true,
	"abs": true, "obliques": true, "lower-back": true,
	"gluteal": true, "quadriceps": true, "hamstring": true, "adductors": true, "hip-flexors": true,
	"calves": true, "tibialis": true,
	"deltoids": true, "cardiovascular system": true,
}

var customEquipmentSet = func() map[string]bool {
	loadCatalogue()
	m := map[string]bool{}
	for _, e := range library {
		if e.EQ != "" {
			m[e.EQ] = true
		}
	}
	for _, extra := range []string{"clubbell", "macebell", "bench", "adjustable bench", "pull-up bar"} {
		m[extra] = true
	}
	return m
}()

func muscleList(v any) []string {
	seen := map[string]bool{}
	var out []string
	for _, m := range dlist(v) {
		s := strings.ToLower(strings.TrimSpace(strOf(m)))
		if s == "" || !customMuscles[s] || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
		if len(out) >= 6 {
			break
		}
	}
	return out
}

func customMetaOf(c map[string]any) map[string]any {
	out := map[string]any{}
	eq := strings.ToLower(strings.TrimSpace(strOf(c["eq"])))
	if eq != "" && customEquipmentSet[eq] {
		out["eq"] = eq
	}
	prim := muscleList(c["primaries"])
	secRaw := muscleList(c["secondaries"])
	var sec []string
	for _, m := range secRaw {
		if !containsStr(prim, m) {
			sec = append(sec, m)
		}
	}
	if len(prim) > 0 {
		out["primaries"] = prim
	}
	if len(sec) > 0 {
		out["secondaries"] = sec
	}
	if len(prim) > 0 || len(sec) > 0 {
		out["mv"] = 2
	}
	var aliases []string
	for _, a := range dlist(c["aliases"]) {
		if s, ok := a.(string); ok && strings.TrimSpace(s) != "" {
			aliases = append(aliases, cutRunes(strings.TrimSpace(s), 60))
			if len(aliases) >= 5 {
				break
			}
		}
	}
	if len(aliases) > 0 {
		out["aliases"] = aliases
	}
	return out
}

// =============================== created plans ===============================

// ValidatePlan validates a creation bundle into something the apply layer's
// mergePlan can consume unchanged.
func ValidatePlan(data any, ctx ValCtx) CheckResult {
	m := dmap(data)
	if m == nil {
		return failCheck([]string{"the answer was not an object"})
	}
	if nc, _ := m["nochange"].(bool); nc {
		return failCheck([]string{`a plan was requested but the answer said "no change"`})
	}
	routinesRaw := dlist(m["routines"])
	if len(routinesRaw) == 0 {
		if changes := dlist(m["changes"]); changes != nil {
			return failCheck([]string{"this task needs the complete plan (week and every routine with its ex), not a list of changes — start from refine.previous when revising, apply what was asked, and send the whole plan"})
		}
		return failCheck([]string{"routines must be a non-empty array"})
	}

	// A custom id that shadows a library id is the one case where the
	// screen and the plan disagree: the approval card resolves the id
	// against the catalogue and shows that exercise, while mergePlan
	// remaps it to the model's invention. Whatever was approved is not
	// applied — the shadow is refused, not silently remapped.
	var errors []string
	customRaw := dlist(m["customEx"])
	for i, c := range customRaw {
		cm := dmap(c)
		if cm == nil {
			continue
		}
		if id, ok := cm["id"].(string); ok && id != "" && libraryHas(id) {
			errors = append(errors, fmt.Sprintf(`customEx[%d].id "%s" is already a library exercise id — give your own exercises their own ids`, i, id))
		}
	}
	var customEx []BundleCustomEx
	proposedIDs := map[string]bool{}
	for _, c := range customRaw {
		cm := dmap(c)
		if cm == nil {
			continue
		}
		id, _ := cm["id"].(string)
		n, hasN := cm["n"].(string)
		if !safeID(id) || libraryHas(id) || !hasN || strings.TrimSpace(n) == "" {
			continue
		}
		if len(customEx) >= 20 {
			break
		}
		bp := strOf(cm["bp"])
		if bp == "" {
			bp = "waist"
		}
		entry := BundleCustomEx{
			ID: cutRunes(id, 40), N: cutRunes(n, 60), BP: cutRunes(bp, 30),
		}
		if desc, ok := cm["desc"].(string); ok && desc != "" {
			entry.Desc = clampText(desc, 1000)
		}
		meta := customMetaOf(cm)
		if eq, ok := meta["eq"].(string); ok {
			entry.EQ = eq
		}
		if prim, ok := meta["primaries"].([]string); ok {
			entry.Primaries = prim
		}
		if sec, ok := meta["secondaries"].([]string); ok {
			entry.Secondaries = sec
		}
		if mv, ok := meta["mv"].(int); ok {
			entry.MV = mv
		}
		if al, ok := meta["aliases"].([]string); ok {
			entry.Aliases = al
		}
		customEx = append(customEx, entry)
		proposedIDs[id] = true
	}
	for _, id := range ctx.CustomIDs {
		proposedIDs[id] = true
	}

	var routines []BundleRoutine
	for ri, r := range routinesRaw {
		if ri >= maxRoutines {
			break
		}
		rm := dmap(r)
		if rm == nil {
			errors = append(errors, fmt.Sprintf("routines[%d] is not an object", ri))
			continue
		}
		rName, hasName := rm["name"].(string)
		if !hasName || strings.TrimSpace(rName) == "" {
			errors = append(errors, fmt.Sprintf("routines[%d].name is required", ri))
		}
		if rm["prog"] != nil && !inList(routinePolicies, strOf(rm["prog"])) {
			errors = append(errors, fmt.Sprintf(`routines[%d].prog "%s" is not one of %s`, ri, strOf(rm["prog"]), strings.Join(routinePolicies, ", ")))
		}
		var ex []map[string]any
		exList := dlist(rm["ex"])
		for ei, e := range exList {
			if ei >= maxExPerRoutine {
				break
			}
			where := fmt.Sprintf("routines[%d].ex[%d]", ri, ei)
			em := dmap(e)
			if em == nil {
				errors = append(errors, where+".id is required")
				continue
			}
			rawID := em["id"]
			idStr, isStrID := rawID.(string)
			_, isNumID := dfint(rawID)
			if (!isStrID || strings.TrimSpace(idStr) == "") && !isNumID {
				errors = append(errors, where+".id is required")
				continue
			}
			eid := idStr
			if !isStrID {
				eid = asLibraryID(rawID)
			}
			if !libraryHas(eid) && !proposedIDs[eid] {
				if s, ok := rawID.(string); ok {
					eid = asLibraryID(s)
				}
			}
			if !libraryHas(eid) && !proposedIDs[eid] {
				errors = append(errors, fmt.Sprintf("%s.id %s is not in the exercise library and is not one of your own customEx entries — use an id from the library provided in the payload", where, jsonOf(rawID)))
				continue
			}
			if offEquipment(ctx, eid) {
				errors = append(errors, offEquipmentMsg(where+".id", eid))
				continue
			}
			clean := map[string]any{"id": eid}
			if sets, ok := dins(em["sets"], 1, 10); ok {
				clean["sets"] = sets
			} else {
				clean["sets"] = 3
			}
			mode := "reps"
			if ms, ok := em["mode"].(string); ok && inList(modes, ms) {
				mode = ms
			}
			perSide := false
			if side, ok := em["side"].(bool); ok && side {
				perSide = true
			}
			switch mode {
			case "cardio":
				clean["mode"] = "cardio"
				if mn, ok := dins(em["min"], 1, 180); ok {
					clean["min"] = mn
				} else {
					clean["min"] = 20
				}
				if sp, ok := dnumf(em["speed"]); ok && sp > 0 && sp <= maxSpeed {
					clean["speed"] = sp
				} else {
					clean["speed"] = 8.0
				}
			case "time":
				clean["mode"] = "time"
				if sec, ok := dins(em["sec"], 5, 3600); ok {
					clean["sec"] = sec
				} else {
					clean["sec"] = 45
				}
				if w, ok := dnumf(em["weight"]); ok && w > 0 && w <= maxWeight {
					clean["weight"] = w
				}
			default:
				clean["mode"] = "reps"
				reps := 10
				if rp, ok := dins(em["reps"], 1, 100); ok {
					reps = rp
				}
				if perSide && reps%2 != 0 {
					errors = append(errors, oddPerSideMsg(where+".reps"))
					continue
				}
				clean["reps"] = reps
				if w, ok := dnumf(em["weight"]); ok && w > 0 && w <= maxWeight {
					clean["weight"] = w
				}
			}
			if em["prog"] != nil {
				if inList(policies, strOf(em["prog"])) {
					clean["prog"] = strOf(em["prog"])
				} else {
					errors = append(errors, fmt.Sprintf(`%s.prog "%s" is not one of %s`, where, strOf(em["prog"]), strings.Join(policies, ", ")))
				}
			}
			if inc, ok := dnumf(em["inc"]); ok && inc > 0 && inc <= maxInc {
				clean["inc"] = inc
			}
			if v, ok := dins(em["repsMin"], 1, 100); ok {
				clean["repsMin"] = v
			}
			if v, ok := dins(em["repsMax"], 1, 100); ok {
				clean["repsMax"] = v
			}
			if v, ok := dins(em["setsMax"], 1, 10); ok {
				clean["setsMax"] = v
			}
			if clean["repsMax"] != nil && clean["repsMin"] != nil {
				rmax := int(clean["repsMax"].(int))
				rmin := int(clean["repsMin"].(int))
				if rmax < rmin {
					errors = append(errors, invertedRangeMsg(where))
					continue
				}
			}
			if v, ok := em["bodyweight"]; ok && v != nil {
				b, _ := v.(bool)
				clean["bodyweight"] = b
			}
			if perSide {
				clean["side"] = true
			}
			if sg, ok := em["sg"].(string); ok && strings.TrimSpace(sg) != "" {
				clean["sg"] = cutRunes(sg, 20)
			}
			if why, ok := em["why"].(string); ok && strings.TrimSpace(why) != "" {
				clean["why"] = clampText(why, 1500)
			}
			if note, ok := em["note"].(string); ok && strings.TrimSpace(note) != "" {
				clean["note"] = clampText(note, noteTipMax)
			}
			if subs := backupsOf(em["subs"], eid, ctx); len(subs) > 0 {
				clean["subs"] = subs
			}
			dup := false
			for _, x := range ex {
				if x["id"] == clean["id"] {
					dup = true
					break
				}
			}
			if dup {
				errors = append(errors, fmt.Sprintf(`%s.id %s appears twice in "%s" — list each exercise once`, where, jsonOf(rawID), strOf(rm["name"])))
				continue
			}
			ex = append(ex, clean)
		}
		if len(ex) == 0 {
			errors = append(errors, fmt.Sprintf("routines[%d] has no valid exercises", ri))
		}
		rid := fmt.Sprintf("r%d", ri)
		if safeID(rm["id"]) {
			rid = cutRunes(strOf(rm["id"]), 40)
		}
		dupeRID := false
		for _, x := range routines {
			if x.ID == rid {
				dupeRID = true
				break
			}
		}
		if dupeRID {
			errors = append(errors, fmt.Sprintf(`routines[%d].id "%s" is already used by another routine in this plan`, ri, rid))
			continue
		}
		br := BundleRoutine{ID: rid, Name: clampStr(orDefault(rm["name"], "Routine"), 40), Emoji: GlyphStr(rm["emoji"])}
		if p := strOf(rm["prog"]); inList(routinePolicies, p) {
			br.Prog = p
		}
		if why, ok := rm["why"].(string); ok && strings.TrimSpace(why) != "" {
			br.Why = clampText(why, 1500)
		}
		br.Ex = ex
		routines = append(routines, br)
	}

	// The week may only point at routines this bundle actually defines.
	known := map[string]bool{}
	for _, r := range routines {
		known[r.ID] = true
	}
	week := map[string]string{}
	weekRaw := dmap(m["week"])
	if weekRaw != nil {
		var keys []string
		for k := range weekRaw {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, d := range keys {
			dayN, ok := strconvAtoi(d)
			if !ok || dayN < 0 || dayN > 6 {
				errors = append(errors, fmt.Sprintf(`week key "%s" is not a weekday number 0-6`, d))
				continue
			}
			rid := strOf(weekRaw[d])
			if rid == "rest" || rid == "" {
				continue
			}
			if !known[rid] {
				errors = append(errors, fmt.Sprintf(`week[%s] points at "%s", which is not one of the routines in this plan`, d, rid))
				continue
			}
			week[d] = rid
		}
	}

	// FR-20: never start someone above what they have actually lifted.
	caps := map[string]float64{}
	for _, w := range ctx.WorkingWeights {
		caps[w.ID] = w.Best
	}
	for i := range routines {
		for j := range routines[i].Ex {
			e := routines[i].Ex[j]
			wv, has := dnumf(e["weight"])
			if !has {
				continue
			}
			cap, capped := caps[e["id"].(string)]
			if !capped {
				delete(e, "weight")
			} else if wv > cap {
				e["weight"] = cap
			}
		}
	}

	// FR-17: honour the number of training days the user asked for.
	if ctx.DaysPerWeek >= 1 && ctx.DaysPerWeek <= 7 && len(week) != ctx.DaysPerWeek {
		errors = append(errors, fmt.Sprintf("the week schedules %d days but %d were asked for", len(week), ctx.DaysPerWeek))
	}

	if len(errors) > 0 {
		return failCheck(errors)
	}
	name := strOf(m["name"])
	if strings.TrimSpace(name) == "" {
		name = "Coach plan"
	}
	bundle := &PlanBundle{
		OpengymPlan: 1,
		Name:        cutRunes(name, 40),
		Summary:     clampText(m["summary"], 4000),
		BasedOn:     clampText(m["basedOn"], 1500),
		Week:        week,
		Routines:    routines,
		CustomEx:    customEx,
	}
	return CheckResult{OK: true, Bundle: bundle}
}

func orDefault(v any, def string) string {
	if s, ok := v.(string); ok && s != "" {
		return s
	}
	return def
}

func strconvAtoi(s string) (int, bool) {
	n := 0
	if s == "" {
		return 0, false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int(c-'0')
		if n > 100 {
			return 0, false
		}
	}
	return n, true
}

func oddPerSideMsg(where string) string {
	return where + " is a per-side exercise, so reps are the total across both sides and must be an even number"
}

func invertedRangeMsg(where string) string {
	return where + " sets a rep ceiling below its own floor — repsMax must be at least repsMin"
}

func exIDsOf(routine map[string]any) string {
	var ids []string
	for _, e := range dlist(routine["ex"]) {
		if em := dmap(e); em != nil {
			ids = append(ids, `"`+strOf(em["id"])+`"`)
		}
	}
	if len(ids) == 0 {
		return "(none)"
	}
	return strings.Join(ids, ", ")
}

func failCheck(errors []string) CheckResult {
	return CheckResult{OK: false, Errors: errors}
}

// CheckResult is one validator's verdict.
type CheckResult struct {
	OK       bool
	NoChange bool
	Reading  string
	// Kind overrides the job's kind: an ask whose answer is a plan or a
	// change-set waits as that kind (ask-actions.js).
	Kind     string
	Proposal *Proposal
	Bundle   *PlanBundle
	Errors   []string
}

/* =============================== review change-sets =============================== */

// ValidateReview validates a review answer. `plan` is the payload's
// cleaned plan — every target must resolve against it, so a change aimed
// at a routine that no longer exists never reaches the review screen.
func ValidateReview(data any, plan map[string]any, ctx ValCtx) CheckResult {
	m := dmap(data)
	if m == nil {
		return failCheck([]string{"the answer was not an object"})
	}
	if nc, _ := m["nochange"].(bool); nc {
		reading := strOf(m["reading"])
		if reading == "" {
			reading = strOf(m["summary"])
		}
		return CheckResult{OK: true, NoChange: true, Reading: clampText(reading, 4000)}
	}
	var errors []string
	routines := map[string]map[string]any{}
	var routineOrder []string
	for _, r := range dlist(orNil(plan)["routines"]) {
		if rm := dmap(r); rm != nil {
			if id, ok := rm["id"].(string); ok {
				if _, seen := routines[id]; !seen {
					routineOrder = append(routineOrder, id)
				}
				routines[id] = rm
			}
		}
	}
	knownEx := ctx.knownEx

	list, hasList := m["changes"].([]any)
	if !hasList {
		return failCheck([]string{`changes must be an array (or set "nochange": true with a "reading")`})
	}

	// A swap-exercise or add-exercise that brings in an exercise the
	// routine already has is the one refusal that is dropped rather than
	// fatal when the rest of the answer is sound — when it is self-contained.
	// Self-contained is checked, not assumed: another change in the same
	// routine that names the exercise it swapped out or brought in was
	// written with it in mind, so then it is fatal.
	type droppedRef struct {
		where string
		rid   string
		ids   []string
	}
	var dropped []string
	var droppedRefs []droppedRef
	dropDuplicate := func(msg, where string, c map[string]any) {
		errors = append(errors, msg)
		dropped = append(dropped, msg)
		t := dmap(c["target"])
		rid := ""
		if t != nil {
			rid = strOf(t["routineId"])
		}
		var ids []string
		if t != nil {
			if s, ok := t["exId"].(string); ok && s != "" {
				ids = append(ids, s)
			}
		}
		if a := dmap(c["after"]); a != nil {
			if s, ok := a["id"].(string); ok && s != "" {
				ids = append(ids, s)
			}
		}
		droppedRefs = append(droppedRefs, droppedRef{where: where, rid: rid, ids: ids})
	}
	alreadyInMsg := func(where string, c map[string]any, routine map[string]any) string {
		afterID := ""
		if a := dmap(c["after"]); a != nil {
			afterID = strOf(a["id"])
		}
		return fmt.Sprintf("%s (%s) brings in after.id \"%s\", which is already in routine \"%s\" (routineId \"%s\") — "+
			"a swap-exercise or add-exercise must bring in an exercise that routine does not have yet. "+
			"Its exercises now are: %s. Pick a different library id, or leave this change out",
			where, strOf(c["type"]), afterID, strOf(routine["name"]), strOf(routine["id"]), exIDsOf(routine))
	}

	var changes []Change
	seenIDs := map[string]bool{}
	for i, c := range list {
		if i >= maxChanges {
			break
		}
		where := fmt.Sprintf("changes[%d]", i)
		cm := dmap(c)
		if cm == nil {
			errors = append(errors, where+" is not an object")
			continue
		}
		ctype := strOf(cm["type"])
		if !inList(ChangeTypes, ctype) {
			errors = append(errors, fmt.Sprintf(`%s.type "%s" is not allowed — use one of: %s`, where, ctype, strings.Join(ChangeTypes, ", ")))
			continue
		}
		why, hasWhy := cm["why"].(string)
		if !hasWhy || strings.TrimSpace(why) == "" {
			errors = append(errors, where+".why is required — every change must cite the evidence behind it")
			continue
		}
		target := dmap(cm["target"])
		if target == nil {
			target = map[string]any{}
		}
		ridStr := strOf(target["routineId"])
		routine := routines[ridStr]

		// Targets: everything but add-routine, week and programme must name
		// a routine that exists; anything touching an exercise must name one
		// that is actually in it.
		if ctype != "add-routine" && ctype != "week" && ctype != "programme" {
			if routine == nil {
				errors = append(errors, fmt.Sprintf(`%s.target.routineId "%s" is not one of the routines in the plan`, where, ridStr))
				continue
			}
		}
		needsEx := inList([]string{"remove-exercise", "swap-exercise", "sets", "reps", "repsMin", "repsMax", "sec", "cardio", "exercise-prog", "inc", "superset", "warmup"}, ctype)
		var planned map[string]any
		if needsEx {
			exIDRaw, hasEx := target["exId"].(string)
			if !hasEx || exIDRaw == "" {
				errors = append(errors, fmt.Sprintf(`%s.target.exId is required for type "%s"`, where, ctype))
				continue
			}
			// Exact match first, then the padded reading of the id sent.
			for _, e := range dlist(routine["ex"]) {
				if em := dmap(e); em != nil && strOf(em["id"]) == exIDRaw {
					planned = em
					break
				}
			}
			if planned == nil {
				padded := asLibraryID(exIDRaw)
				for _, e := range dlist(routine["ex"]) {
					if em := dmap(e); em != nil && strOf(em["id"]) == padded {
						planned = em
						break
					}
				}
			}
			if planned == nil {
				errors = append(errors, fmt.Sprintf(`%s.target.exId "%s" is not in routine "%s" (routineId "%s") — `+
					`a change's target.exId must be one of that routine's own exercises: %s`,
					where, exIDRaw, strOf(routine["name"]), strOf(routine["id"]), exIDsOf(routine)))
				continue
			}
		}

		// Two changes under one id share a checkbox on the review screen.
		cid := "c" + fmt.Sprint(i)
		if s, ok := cm["id"].(string); ok && strings.TrimSpace(s) != "" {
			cid = cutRunes(s, 40)
		}
		if seenIDs[cid] {
			cid = cid + "-" + fmt.Sprint(i)
		}
		seenIDs[cid] = true

		out := Change{ID: cid, Type: ctype, Why: clampText(why, 1500)}
		if s := strOf(target["routineId"]); s != "" {
			out.Target.RoutineID = cutRunes(s, 40)
		}
		// The plan's own spelling of the id, so the client applies against
		// the entry it has, not against whatever quoting the model sent.
		if planned != nil {
			out.Target.ExID = strOf(planned["id"])
		} else if s, ok := target["exId"].(string); ok && s != "" {
			out.Target.ExID = cutRunes(s, 40)
		}
		if wd, ok := dins(target["weekday"], 0, 6); ok {
			out.Target.Weekday = &wd
		}
		if ctype == "programme" {
			if s, ok := target["programmeId"].(string); ok && s != "" {
				out.Target.ProgrammeID = cutRunes(s, 64)
			}
		}
		if routine != nil {
			out.RoutineName = clampStr(routine["name"], 40)
		}
		out.Before = jsonRaw(currentOf(ctype, routine, planned, plan, target))
		out.After = jsonRaw(cm["after"]) // nil marshals as null

		// Per-type checks on `after`. `before` is not checked because it is
		// not taken: it is read off the plan above.
		after := cm["after"]
		am := dmap(after)
		switch ctype {
		case "add-exercise":
			{
				if am == nil {
					am = map[string]any{}
				}
				aid := resolveExID(am["id"], knownEx)
				if hasExID(routine, aid) {
					c2 := map[string]any{"type": ctype, "target": target, "after": map[string]any{"id": aid}}
					dropDuplicate(alreadyInMsg(where, c2, routine), where, cm)
					continue
				}
				if aid == "" || !knownEx(aid) {
					errors = append(errors, badExIDMsg(where+".after.id", am["id"]))
					continue
				}
				if offEquipment(ctx, aid) {
					errors = append(errors, offEquipmentMsg(where+".after.id", aid))
					continue
				}
				perSide := false
				if side, ok := am["side"].(bool); ok && side {
					perSide = true
				}
				if perSide {
					if reps, ok := dins(am["reps"], 1, 100); ok && reps%2 != 0 {
						errors = append(errors, oddPerSideMsg(where+".after.reps"))
						continue
					}
				}
				if rmax, ok1 := dins(am["repsMax"], 1, 100); ok1 {
					if rmin, ok2 := dins(am["repsMin"], 1, 100); ok2 && rmax < rmin {
						errors = append(errors, invertedRangeMsg(where+".after"))
						continue
					}
				}
				na := map[string]any{
					"id":   aid,
					"name": nilOrEmpty(ctx.nameOf(aid)),
					"sets": 3,
				}
				if sets, ok := dins(am["sets"], 1, 10); ok {
					na["sets"] = sets
				}
				na["mode"] = "reps"
				if ms, ok := am["mode"].(string); ok && inList(modes, ms) {
					na["mode"] = ms
				}
				if reps, ok := dins(am["reps"], 1, 100); ok {
					na["reps"] = reps
				}
				if sec, ok := dins(am["sec"], 5, 3600); ok {
					na["sec"] = sec
				}
				for k, v := range cardioTargetOf(am) {
					na[k] = v
				}
				if w, ok := dnumf(am["weight"]); ok && w > 0 && w <= maxWeight {
					na["weight"] = w
				}
				if p := strOf(am["prog"]); inList(policies, p) {
					na["prog"] = p
				}
				if v, ok := dins(am["repsMin"], 1, 100); ok {
					na["repsMin"] = v
				}
				if v, ok := dins(am["repsMax"], 1, 100); ok {
					na["repsMax"] = v
				}
				if v, ok := dins(am["setsMax"], 1, 10); ok {
					na["setsMax"] = v
				}
				if v, ok := am["bodyweight"]; ok && v != nil {
					b, _ := v.(bool)
					na["bodyweight"] = b
				}
				if perSide {
					na["side"] = true
				}
				if pos, ok := dins(am["position"], 0, maxExPerRoutine); ok {
					na["position"] = pos
				}
				out.After = jsonRaw(na)
				break
			}
		case "swap-exercise":
			{
				if am == nil {
					am = map[string]any{}
				}
				aid := resolveExID(am["id"], knownEx)
				plannedID := ""
				if planned != nil {
					plannedID = strOf(planned["id"])
				}
				if hasExIDExcept(routine, aid, plannedID) {
					c2 := map[string]any{"type": ctype, "target": target, "after": map[string]any{"id": aid}}
					dropDuplicate(alreadyInMsg(where, c2, routine), where, cm)
					continue
				}
				if aid == "" || !knownEx(aid) {
					errors = append(errors, badExIDMsg(where+".after.id", am["id"]))
					continue
				}
				if offEquipment(ctx, aid) {
					errors = append(errors, offEquipmentMsg(where+".after.id", aid))
					continue
				}
				if aid == plannedID {
					errors = append(errors, where+" swaps an exercise for itself")
					continue
				}
				na := map[string]any{"id": aid, "name": nilOrEmpty(ctx.nameOf(aid))}
				if sets, ok := dins(am["sets"], 1, 10); ok {
					na["sets"] = sets
				}
				if reps, ok := dins(am["reps"], 1, 100); ok {
					na["reps"] = reps
				}
				if w, ok := dnumf(am["weight"]); ok && w > 0 && w <= maxWeight {
					na["weight"] = w
				}
				out.After = jsonRaw(na)
				break
			}
		case "remove-exercise", "remove-routine":
			out.After = jsonRaw(nil)
		case "sets":
			if v, ok := dfint(after); !ok || v < 1 || v > 10 {
				errors = append(errors, where+".after must be a whole number of sets (1-10)")
				continue
			}
		case "reps":
			v, ok := dfint(after)
			if !ok || v < 1 || v > 100 {
				errors = append(errors, where+".after must be a whole number of reps (1-100)")
				continue
			}
			if planned != nil {
				if side, _ := planned["side"].(bool); side && v%2 != 0 {
					errors = append(errors, oddPerSideMsg(where+".after"))
					continue
				}
			}
		case "repsMin":
			v, ok := dfint(after)
			if !ok || v < 1 || v > 100 {
				errors = append(errors, where+".after must be a whole number (1-100)")
				continue
			}
			if planned != nil && planned["repsMax"] != nil {
				if rmax, ok2 := dfint(planned["repsMax"]); ok2 && v > rmax {
					errors = append(errors, invertedRangeMsg(where))
					continue
				}
			}
		case "repsMax":
			v, ok := dfint(after)
			if !ok || v < 1 || v > 100 {
				errors = append(errors, where+".after must be a whole number (1-100)")
				continue
			}
			if planned != nil && planned["repsMin"] != nil {
				if rmin, ok2 := dfint(planned["repsMin"]); ok2 && v < rmin {
					errors = append(errors, invertedRangeMsg(where))
					continue
				}
			}
		case "sec":
			if v, ok := dfint(after); !ok || v < 5 || v > 3600 {
				errors = append(errors, where+".after must be seconds (5-3600)")
				continue
			}
		case "cardio":
			{
				if am == nil {
					am = map[string]any{}
				}
				hasMin := false
				var minV int
				if v, ok := dins(am["min"], 1, 180); ok {
					hasMin, minV = true, v
				}
				_, hasSpeed := dnumf(am["speed"])
				if !hasMin && !hasSpeed {
					errors = append(errors, where+".after must carry min and/or speed")
					continue
				}
				na := map[string]any{}
				if hasMin {
					na["min"] = minV
				}
				if sp, ok := dnumf(am["speed"]); ok && sp > 0 && sp <= maxSpeed {
					na["speed"] = sp
				}
				out.After = jsonRaw(na)
				break
			}
		case "inc":
			if f, ok := dnumf(after); !ok || f <= 0 || f > maxInc {
				errors = append(errors, fmt.Sprintf("%s.after must be a positive increment no larger than %d", where, maxInc))
				continue
			}
		case "routine-prog":
			if !inList(routinePolicies, strOf(after)) {
				errors = append(errors, fmt.Sprintf(`%s.after must be one of %s`, where, strings.Join(routinePolicies, ", ")))
				continue
			}
		case "exercise-prog":
			if !inList(policies, strOf(after)) {
				errors = append(errors, fmt.Sprintf(`%s.after must be one of %s`, where, strings.Join(policies, ", ")))
				continue
			}
		case "reorder":
			{
				orderRaw, ok := after.([]any)
				if !ok {
					errors = append(errors, where+".after must be an array of exercise ids in the new order")
					continue
				}
				var have []string
				for _, e := range dlist(routine["ex"]) {
					if em := dmap(e); em != nil {
						have = append(have, strOf(em["id"]))
					}
				}
				// Same padded-id tolerance as everywhere else.
				var order []string
				seenOrder := map[string]bool{}
				for _, v := range orderRaw {
					s := strOf(v)
					if !containsStr(have, s) {
						s = asLibraryID(v)
					}
					order = append(order, s)
					seenOrder[s] = true
				}
				bad := len(order) != len(have) || len(seenOrder) != len(order)
				if !bad {
					for _, s := range order {
						if !containsStr(have, s) {
							bad = true
							break
						}
					}
				}
				if bad {
					errors = append(errors, fmt.Sprintf(`%s.after must list exactly the %d exercise ids already in "%s", each once, reordered`, where, len(have), strOf(routine["name"])))
					continue
				}
				out.After = jsonRaw(order)
				break
			}
		case "superset":
			{
				if am == nil {
					am = map[string]any{}
				}
				link, _ := am["link"].(bool)
				withRaw := am["with"]
				withStr := ""
				if s, ok := withRaw.(string); ok {
					withStr = s
				} else if _, ok := dfint(withRaw); ok {
					withStr = strOf(withRaw)
				}
				if link && withStr == "" {
					errors = append(errors, where+".after.with is required when linking a superset")
					continue
				}
				plannedID := ""
				if planned != nil {
					plannedID = strOf(planned["id"])
				}
				withID := ""
				if link {
					for _, e := range dlist(routine["ex"]) {
						em := dmap(e)
						if em == nil {
							continue
						}
						if strOf(em["id"]) == withStr || strOf(em["id"]) == asLibraryID(withRaw) {
							withID = strOf(em["id"])
							break
						}
					}
					if withID == plannedID {
						errors = append(errors, where+" supersets an exercise with itself")
						continue
					}
					if withID == "" {
						errors = append(errors, fmt.Sprintf(`%s.after.with %s is not in routine "%s"`, where, jsonOf(withRaw), strOf(routine["name"])))
						continue
					}
				}
				na := map[string]any{"link": link}
				if link {
					na["with"] = withID
				}
				out.After = jsonRaw(na)
				break
			}
		case "add-routine":
			{
				if am == nil {
					am = map[string]any{}
				}
				aName, hasName := am["name"].(string)
				if !hasName || strings.TrimSpace(aName) == "" {
					errors = append(errors, where+".after.name is required")
					continue
				}
				listed := dlist(am["ex"])
				badAt := -1
				for idx, e := range listed {
					em := dmap(e)
					if em == nil {
						badAt = idx
						break
					}
					idRaw := em["id"]
					_, isStrID := idRaw.(string)
					_, isNumID := dfint(idRaw)
					if (!isStrID || strOf(idRaw) == "") && !isNumID {
						badAt = idx
						break
					}
					if !knownEx(resolveExID(idRaw, knownEx)) {
						badAt = idx
						break
					}
				}
				if badAt >= 0 {
					bad := dlist(am["ex"])[badAt]
					badM := dmap(bad)
					if badM != nil {
						if _, ok := badM["id"].(string); ok {
							errors = append(errors, fmt.Sprintf(`%s.after.ex "%s" is not in the exercise library — use an id from the library provided in the payload`, where, strOf(badM["id"])))
						} else {
							errors = append(errors, fmt.Sprintf(`%s.after.ex[%d] is not an exercise — each entry needs an id from the library provided in the payload`, where, badAt))
						}
					} else {
						errors = append(errors, fmt.Sprintf(`%s.after.ex[%d] is not an exercise — each entry needs an id from the library provided in the payload`, where, badAt))
					}
					continue
				}
				offEq := ""
				for _, e := range listed {
					em := dmap(e)
					if em == nil {
						continue
					}
					rid := resolveExID(em["id"], knownEx)
					if offEquipment(ctx, rid) {
						offEq = rid
						break
					}
				}
				if offEq != "" {
					errors = append(errors, offEquipmentMsg(where+".after.ex", offEq))
					continue
				}
				if len(listed) == 0 {
					errors = append(errors, where+".after.ex must list at least one exercise from the library")
					continue
				}
				var exOut []map[string]any
				for _, e := range listed {
					if len(exOut) >= maxExPerRoutine {
						break
					}
					em := dmap(e)
					if em == nil {
						continue
					}
					eid := resolveExID(em["id"], knownEx)
					if side, _ := em["side"].(bool); side {
						if reps, ok := dins(em["reps"], 1, 100); ok && reps%2 != 0 {
							errors = append(errors, oddPerSideMsg(where+`.after.ex "`+eid+`"`))
							exOut = nil
							break
						}
					}
					ne := map[string]any{
						"id": eid, "name": nilOrEmpty(ctx.nameOf(eid)),
						"sets": 3, "mode": "reps",
					}
					if sets, ok := dins(em["sets"], 1, 10); ok {
						ne["sets"] = sets
					}
					if ms, ok := em["mode"].(string); ok && inList(modes, ms) {
						ne["mode"] = ms
					}
					if reps, ok := dins(em["reps"], 1, 100); ok {
						ne["reps"] = reps
					}
					if sec, ok := dins(em["sec"], 5, 3600); ok {
						ne["sec"] = sec
					}
					for k, v := range cardioTargetOf(em) {
						ne[k] = v
					}
					if v, ok := dins(em["repsMin"], 1, 100); ok {
						ne["repsMin"] = v
					}
					if v, ok := dins(em["repsMax"], 1, 100); ok {
						ne["repsMax"] = v
					}
					if v, ok := dins(em["setsMax"], 1, 10); ok {
						ne["setsMax"] = v
					}
					if p := strOf(em["prog"]); inList(policies, p) {
						ne["prog"] = p
					}
					if inc, ok := dnumf(em["inc"]); ok && inc > 0 && inc <= maxInc {
						ne["inc"] = inc
					}
					if v, ok := em["bodyweight"]; ok && v != nil {
						b, _ := v.(bool)
						ne["bodyweight"] = b
					}
					if side, _ := em["side"].(bool); side {
						ne["side"] = true
					}
					exOut = append(exOut, ne)
				}
				if exOut == nil && len(listed) > 0 {
					continue // the odd-rep refusal above
				}
				na := map[string]any{
					"name":  clampStr(aName, 40),
					"emoji": GlyphStr(am["emoji"]),
					"ex":    exOut,
				}
				if p := strOf(am["prog"]); inList(routinePolicies, p) {
					na["prog"] = p
				}
				out.After = jsonRaw(na)
				break
			}
		case "rename-routine":
			if s, ok := after.(string); !ok || strings.TrimSpace(s) == "" {
				errors = append(errors, where+".after must be the new routine name")
				continue
			}
			out.After = jsonRaw(cutRunes(strOf(after), 40))
		case "warmup":
			{
				if am == nil {
					am = map[string]any{}
				}
				aMode := strOf(am["mode"])
				if !inList(warmupModes, aMode) {
					errors = append(errors, fmt.Sprintf(`%s.after.mode must be one of %s`, where, strings.Join(warmupModes, ", ")))
					continue
				}
				plannedMode := "reps"
				if planned != nil {
					plannedMode = modeOf(planned, nil)
				}
				if plannedMode != "reps" {
					errors = append(errors, where+" sets warm-ups on an exercise that is not done in reps — only reps exercises warm up")
					continue
				}
				if aMode != "own" {
					out.After = jsonRaw(map[string]any{"mode": aMode})
					break
				}
				rowsRaw := dlist(am["rows"])
				if len(rowsRaw) == 0 || len(rowsRaw) > 5 {
					errors = append(errors, fmt.Sprintf(`%s.after.rows must list 1-5 warm-up sets when mode is "own"`, where))
					continue
				}
				var clean []map[string]any
				failed := false
				for k, r := range rowsRaw {
					rm := dmap(r)
					if rm == nil {
						rm = map[string]any{}
					}
					reps, ok := dins(rm["reps"], 1, 30)
					if !ok {
						errors = append(errors, fmt.Sprintf("%s.after.rows[%d].reps must be a whole number 1-30", where, k))
						failed = true
						break
					}
					if bar, _ := rm["bar"].(bool); bar {
						clean = append(clean, map[string]any{"wb": true, "r": reps})
						continue
					}
					pct, ok := dnumf(rm["pct"])
					if !ok || pct < 0 || pct > 95 {
						errors = append(errors, fmt.Sprintf(`%s.after.rows[%d].pct must be 0-95 (a share of the work weight; 0 is the body alone) or set "bar": true`, where, k))
						failed = true
						break
					}
					if n := len(clean); n > 0 {
						prev := clean[n-1]
						if _, wasBar := prev["wb"]; !wasBar {
							if prevPct, _ := prev["wp"].(int); int(math.Round(pct)) <= prevPct {
								errors = append(errors, where+".after.rows must climb: each warm-up heavier than the one before")
								failed = true
								break
							}
						}
					}
					clean = append(clean, map[string]any{"wp": int(math.Round(pct)), "r": reps})
				}
				if failed {
					continue
				}
				out.After = jsonRaw(map[string]any{"mode": "own", "rows": clean})
				break
			}
		case "programme":
			{
				if am == nil {
					am = map[string]any{}
				}
				var existing map[string]any
				if pid := strOf(target["programmeId"]); pid != "" {
					for _, p := range dlist(orNil(plan)["programmes"]) {
						if pm := dmap(p); pm != nil && strOf(pm["id"]) == pid {
							existing = pm
							break
						}
					}
					if existing == nil {
						errors = append(errors, fmt.Sprintf(`%s.target.programmeId "%s" is not one of plan.programmes — leave it out to write a new programme`, where, pid))
						continue
					}
				}
				if existing == nil {
					if n, ok := am["name"].(string); !ok || strings.TrimSpace(n) == "" {
						errors = append(errors, where+".after.name is required for a new programme")
						continue
					}
				}
				weeksRaw := dlist(am["weeks"])
				if len(weeksRaw) == 0 || len(weeksRaw) > maxProgrammeWeeks {
					errors = append(errors, fmt.Sprintf("%s.after.weeks must list 1-%d weeks", where, maxProgrammeWeeks))
					continue
				}
				inPlan := map[string]map[string]bool{}
				for rid, rm := range routines {
					set := map[string]bool{}
					for _, e := range dlist(rm["ex"]) {
						if em := dmap(e); em != nil {
							set[strOf(em["id"])] = true
						}
					}
					inPlan[rid] = set
				}
				anywhere := func(id string) bool {
					for _, set := range inPlan {
						if set[id] {
							return true
						}
					}
					return false
				}
				var outWeeks []any
				failed := false
				for k, w := range weeksRaw {
					wm := dmap(w)
					if wm == nil {
						wm = map[string]any{}
					}
					week := map[string]any{}
					if d, _ := wm["deload"].(bool); d {
						week["deload"] = true
					}
					if wm["rpe"] != nil {
						rpeF, ok := dnumf(wm["rpe"])
						if !ok || rpeF < 6 || rpeF > 10 {
							errors = append(errors, fmt.Sprintf("%s.after.weeks[%d].rpe must be 6-10", where, k))
							failed = true
							break
						}
						week["rpe"] = halfStep(rpeF)
					}
					targetsRaw := dlist(wm["targets"])
					if len(targetsRaw) > maxWeekTargets {
						targetsRaw = targetsRaw[:maxWeekTargets]
					}
					t := map[string]any{}
					for j, x := range targetsRaw {
						xm := dmap(x)
						if xm == nil {
							xm = map[string]any{}
						}
						at := fmt.Sprintf("%s.after.weeks[%d].targets[%d]", where, k, j)
						exID := strOf(xm["exId"])
						if exID == "" || !anywhere(exID) {
							errors = append(errors, at+".exId must be an exercise of the plan")
							failed = true
							break
						}
						rid := strOf(xm["routineId"])
						if rid != "" && !inPlan[rid][exID] {
							errors = append(errors, fmt.Sprintf(`%s.routineId must be a routine of the plan that has exercise "%s"`, at, exID))
							failed = true
							break
						}
						pctV, hasPct := dnumf(xm["pct"])
						hasPct = hasPct && pctV >= 30 && pctV <= 110
						rpeV, hasRpe := dnumf(xm["rpe"])
						hasRpe = hasRpe && rpeV >= 6 && rpeV <= 10
						if !hasPct && !hasRpe {
							errors = append(errors, at+" needs pct (30-110, a share of the best estimated 1RM) or rpe (6-10)")
							failed = true
							break
						}
						target := map[string]any{}
						if hasPct {
							target["pct"] = halfStep(pctV)
						}
						if hasRpe {
							target["rpe"] = halfStep(rpeV)
						}
						key := exID
						if rid != "" {
							key = rid + ":" + exID
						}
						t[key] = target
					}
					if failed {
						break
					}
					if len(t) > 0 {
						week["t"] = t
					}
					outWeeks = append(outWeeks, week)
				}
				if failed {
					continue
				}
				na := map[string]any{"weeks": outWeeks}
				if n, ok := am["name"].(string); ok && strings.TrimSpace(n) != "" {
					na["name"] = clampStr(n, 60)
				} else if existing != nil {
					na["name"] = clampStr(existing["name"], 60)
				}
				out.After = jsonRaw(na)
				if existing != nil {
					out.Before = jsonRaw(map[string]any{"name": strOf(existing["name"]), "weeks": len(dlist(existing["weeks"]))})
				} else {
					out.Before = jsonRaw(nil)
				}
				break
			}
		case "week":
			{
				_, ok := dins(target["weekday"], 0, 6)
				if !ok {
					errors = append(errors, where+".target.weekday must be 0-6")
					continue
				}
				// null/'rest' clears the day; anything else has to be a routine
				// that exists.
				if after != nil && strOf(after) != "rest" {
					s, isStr := after.(string)
					if !isStr {
						errors = append(errors, where+`.after must be a routine id from the plan, "rest", or null`)
						continue
					}
					if _, ok := routines[s]; !ok {
						errors = append(errors, where+`.after must be a routine id from the plan, "rest", or null`)
						continue
					}
				}
				out.After = jsonRaw(after)
				break
			}
		}
		changes = append(changes, out)
	}

	// The dropped-duplicate dependency check: a dropped change that another
	// change was written against is not self-contained after all.
	namesOf := func(ch Change) []string {
		var ids []string
		if s := ch.Target.ExID; s != "" {
			ids = append(ids, s)
		}
		if am := dmap(ch.After); am != nil {
			if s, ok := am["id"].(string); ok && s != "" {
				ids = append(ids, s)
			}
			if s, ok := am["with"].(string); ok && s != "" {
				ids = append(ids, s)
			}
		}
		return ids
	}
	for _, d := range droppedRefs {
		for _, ch := range changes {
			if ch.Target.RoutineID != d.rid {
				continue
			}
			chNames := namesOf(ch)
			for _, id := range chNames {
				if containsStr(d.ids, id) {
					errors = append(errors, fmt.Sprintf(`%s cannot just be left out: change "%s" (%s) in the same routine also names exercise "%s", `+
						`and without %s it would do something other than what was meant — propose these changes again as one set that holds together`,
						d.where, ch.ID, ch.Type, id, d.where))
					break
				}
			}
		}
	}
	if len(errors) > len(dropped) {
		return failCheck(append([]string{}, errors...))
	}
	if len(dropped) > 0 && len(changes) == 0 {
		return failCheck(errors)
	}
	errors = nil

	// Everything above validates one change against the ORIGINAL plan.
	// These are the things that are only wrong in company.
	scalarTypes := []string{"sets", "reps", "repsMin", "repsMax", "sec", "inc", "routine-prog", "exercise-prog", "rename-routine", "week"}
	sameValue := func(a, b json.RawMessage) bool {
		return string(a) == string(b) || (len(a) == 0 && (len(b) == 0 || string(b) == "null")) || (len(b) == 0 && (len(a) == 0 || string(a) == "null"))
	}
	type rCount struct{ types []string }
	byRoutine := map[string]*rCount{}
	var routineKeys []string
	weekdays := map[int]bool{}
	removedRoutines := map[string]bool{}
	addsPerRoutine := map[string]int{}
	addedRoutines := 0
	programmeChanges := 0

	// A change whose `after` already equals the plan is dropped rather than
	// refused: one redundant entry should not cost the whole review.
	var kept []Change
	for _, ch := range changes {
		redundant := false
		if inList(scalarTypes, ch.Type) && sameValue(ch.Before, ch.After) {
			redundant = true
		}
		if ch.Type == "warmup" {
			if am := dmap(ch.After); am != nil {
				if mode, _ := am["mode"].(string); mode != "own" {
					var beforeMode string
					if decodeInto(ch.Before, &beforeMode) && beforeMode == mode {
						redundant = true
					}
				}
			}
		}
		if redundant {
			dropped = append(dropped, "restates the plan")
			continue
		}
		kept = append(kept, ch)
	}

	incoming := map[string]string{}
	type dropKey struct{ rid, exID string }
	droppedOrSwapped := map[dropKey]Change{}
	for _, ch := range kept {
		rid := ch.Target.RoutineID
		if ch.Type == "add-exercise" || ch.Type == "swap-exercise" {
			afterID := ""
			if am := dmap(ch.After); am != nil {
				afterID = strOf(am["id"])
			}
			key := rid + "\x00" + afterID
			if prev, ok := incoming[key]; ok {
				errors = append(errors, fmt.Sprintf(`changes "%s" and "%s" both bring exercise "%s" into routine "%s" — an exercise can appear in a routine only once, so keep one of them`,
					prev, ch.ID, afterID, routineNameOf(routines, rid)))
			} else {
				incoming[key] = ch.ID
			}
		}
		if ch.Type == "remove-exercise" || ch.Type == "swap-exercise" {
			key := dropKey{rid, ch.Target.ExID}
			if prev, ok := droppedOrSwapped[key]; ok {
				errors = append(errors, fmt.Sprintf(`changes "%s" and "%s" both remove or replace exercise "%s" in routine "%s"`,
					prev.ID, ch.ID, ch.Target.ExID, routineNameOf(routines, rid)))
			} else {
				droppedOrSwapped[key] = ch
			}
		}
		if rid != "" {
			rc := byRoutine[rid]
			if rc == nil {
				rc = &rCount{}
				byRoutine[rid] = rc
				routineKeys = append(routineKeys, rid)
			}
			rc.types = append(rc.types, ch.Type)
		}
		if ch.Type == "remove-routine" {
			removedRoutines[rid] = true
		}
		if ch.Type == "add-routine" {
			addedRoutines++
		}
		if ch.Type == "programme" {
			programmeChanges++
			if programmeChanges == 2 {
				errors = append(errors, "only one programme change per review — write or revise one programme at a time")
			}
		}
		if ch.Type == "add-exercise" {
			addsPerRoutine[rid]++
		}
		if ch.Type == "week" && ch.Target.Weekday != nil {
			d := *ch.Target.Weekday
			if weekdays[d] {
				errors = append(errors, fmt.Sprintf("two changes both reschedule weekday %d — only one can win", d))
			}
			weekdays[d] = true
		}
	}

	for _, rid := range routineKeys {
		types := byRoutine[rid].types
		hasReorder := inList(types, "reorder")
		hasRestructure := inList(types, "add-exercise") || inList(types, "remove-exercise") || inList(types, "swap-exercise")
		if hasReorder && hasRestructure {
			errors = append(errors, fmt.Sprintf(`routine "%s" is both reordered and restructured in one review — propose the reorder next time, against the list it will actually have`,
				routineNameOf(routines, rid)))
		}
		if removedRoutines[rid] {
			other := false
			for _, t := range types {
				if t != "remove-routine" {
					other = true
					break
				}
			}
			if other {
				errors = append(errors, fmt.Sprintf(`routine "%s" is removed and also changed in the same review`, routineNameOf(routines, rid)))
			}
		}
	}

	// A change that targets (or supersets with) an exercise removed or
	// swapped out in the same routine passes per-change validation against
	// the original plan, then throws mid-apply.
	for _, ch := range kept {
		rid := ch.Target.RoutineID
		if rid == "" || ch.Type == "remove-exercise" || ch.Type == "swap-exercise" {
			continue
		}
		var refs []string
		if ch.Target.ExID != "" {
			refs = append(refs, ch.Target.ExID)
		}
		if ch.Type == "superset" {
			if am := dmap(ch.After); am != nil {
				if link, _ := am["link"].(bool); link {
					if s, ok := am["with"].(string); ok && s != "" {
						refs = append(refs, s)
					}
				}
			}
		}
		for _, exID := range refs {
			if killer, ok := droppedOrSwapped[dropKey{rid, exID}]; ok {
				verb := "removes"
				if killer.Type == "swap-exercise" {
					verb = "swaps out"
				}
				errors = append(errors, fmt.Sprintf(`routine "%s" both %s exercise "%s" ("%s") and changes it in "%s" (%s)`,
					routineNameOf(routines, rid), verb, exID, killer.ID, ch.ID, ch.Type))
			}
		}
	}

	var addKeys []string
	for rid := range addsPerRoutine {
		addKeys = append(addKeys, rid)
	}
	sort.Strings(addKeys)
	for _, rid := range addKeys {
		n := addsPerRoutine[rid]
		have := len(dlist(routines[rid]["ex"]))
		if have+n > maxExPerRoutine {
			errors = append(errors, fmt.Sprintf(`routine "%s" would end up with %d exercises, more than the %d allowed`,
				routineNameOf(routines, rid), have+n, maxExPerRoutine))
		}
	}
	// The cap is on what a review may grow the plan to, not on the plan it
	// was handed: a returning lifter is often past seven before the coach
	// reviews anything. Past the cap, a review may change and shrink the
	// plan; it still may not leave it any bigger.
	routinesAfter := len(routines) + addedRoutines - len(removedRoutines)
	if routinesAfter > maxRoutines && routinesAfter > len(routines) {
		errors = append(errors, fmt.Sprintf("the plan would end up with more than the %d routines allowed", maxRoutines))
	}

	if len(errors) > 0 {
		return failCheck(append(append([]string{}, errors...), dropped...))
	}

	// Everything that was proposed turned out to duplicate an exercise or
	// restate the plan. With a duplicate among them this is not an honest
	// "no change" — the summary still describes the swap — so it goes back
	// for repair rather than out as a reading.
	if len(kept) == 0 && len(dropped) > 0 {
		return failCheck(dropped)
	}
	if len(kept) == 0 {
		reading := strOf(m["summary"])
		if reading == "" {
			reading = strOf(m["reading"])
		}
		return CheckResult{OK: true, NoChange: true, Reading: clampText(reading, 4000)}
	}
	notes := []string{}
	for _, n := range dlist(m["notes"]) {
		if s, ok := n.(string); ok && strings.TrimSpace(s) != "" {
			notes = append(notes, clampText(n, 1500))
			if len(notes) >= 6 {
				break
			}
		}
	}
	evidence := Evidence{}
	if em := dmap(m["evidence"]); em != nil {
		if s, ok := em["from"].(string); ok && s != "" {
			evidence.From = ptr(cutRunes(s, 40))
		}
		if s, ok := em["to"].(string); ok && s != "" {
			evidence.To = ptr(cutRunes(s, 40))
		}
		if n, ok := dins(em["sessions"], 0, 10000); ok {
			evidence.Sessions = &n
		}
	}
	return CheckResult{OK: true, Proposal: &Proposal{
		Summary:  clampText(m["summary"], 4000),
		Evidence: &evidence,
		Changes:  kept,
		Notes:    notes,
	}}
}

func routineNameOf(routines map[string]map[string]any, rid string) string {
	if r, ok := routines[rid]; ok {
		return strOf(r["name"])
	}
	return rid
}

func hasExID(routine map[string]any, id string) bool {
	for _, e := range dlist(routine["ex"]) {
		if em := dmap(e); em != nil && strOf(em["id"]) == id {
			return true
		}
	}
	return false
}

func hasExIDExcept(routine map[string]any, id, except string) bool {
	for _, e := range dlist(routine["ex"]) {
		if em := dmap(e); em != nil && strOf(em["id"]) == id && strOf(em["id"]) != except {
			return true
		}
	}
	return false
}

func nilOrEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func ptr[T any](v T) *T { return &v }

func orNil(m map[string]any) map[string]any {
	if m == nil {
		return map[string]any{}
	}
	return m
}

/* =============================== the current value =============================== */

// currentOf: what the plan says right now for whatever a change is about —
// the `before` the client checks for staleness. Read off the plan rather
// than copied from the answer: the model's idea of the current value is
// the one field on a change that nothing else constrains.
func currentOf(ctype string, routine, planned, plan map[string]any, target map[string]any) any {
	if planned != nil {
		switch ctype {
		case "sets":
			return planned["sets"]
		case "reps":
			return planned["reps"]
		case "repsMin":
			return planned["repsMin"]
		case "repsMax":
			return planned["repsMax"]
		case "sec":
			return planned["sec"]
		case "inc":
			return planned["inc"]
		case "exercise-prog":
			return planned["prog"]
		case "warmup":
			return planned["warmup"]
		}
	}
	switch ctype {
	case "routine-prog":
		if routine != nil {
			return routine["prog"]
		}
	case "rename-routine":
		if routine != nil {
			return routine["name"]
		}
	case "week":
		if plan != nil && target != nil {
			if wd, ok := dins(target["weekday"], 0, 6); ok {
				week := dmap(plan["week"])
				if week != nil {
					return week[fmt.Sprint(wd)]
				}
			}
		}
	}
	return nil
}

/* =============================== chat answers =============================== */

// ValidateAsk validates an answer to a question in the chat: one
// non-empty string, and nothing to apply — an answer that tries to carry
// plan changes is refused, the way a debrief's is. A plan-shaped action
// turns the answer into the proposal it is (a created plan or a review),
// checked by those validators (ask-actions.js).
func ValidateAsk(data any, payload map[string]any, ctx ValCtx) CheckResult {
	m := dmap(data)
	if m == nil {
		return failCheck([]string{"the answer was not an object"})
	}
	var errors []string
	if changes := dlist(m["changes"]); len(changes) > 0 {
		errors = append(errors, `an answer carries no "changes" — put what you would do in "actions" (swap, target, schedule, routine) and say it in "answer"`)
	}
	answer, hasAnswer := m["answer"].(string)
	if !hasAnswer || strings.TrimSpace(answer) == "" {
		errors = append(errors, "answer is required — reply to the question in plain text")
	}
	if len(errors) > 0 {
		return failCheck(errors)
	}
	answer = clampText(strings.TrimSpace(answer), maxAnswerChars)
	sorted := SortActions(m, payload, answer, ctx)
	if !sorted.OK {
		return sorted
	}
	if sorted.Kind != "ask" {
		return CheckResult{OK: true, Kind: sorted.Kind, Proposal: sorted.Proposal}
	}
	proposal := &Proposal{Answer: answer}
	if len(sorted.Proposal.Actions) > 0 {
		proposal.Actions = sorted.Proposal.Actions
	}
	return CheckResult{OK: true, Kind: "ask", Proposal: proposal}
}

/* =============================== workout debriefs =============================== */

var debriefLists = []string{"highlights", "watch", "nextTime"}

// ValidateDebrief validates a debrief — a reading of one session with
// nothing to apply. Strings and short lists only: the closed list of
// change types does not apply because a debrief cannot carry a change at
// all, and one that tries is refused rather than trimmed.
func ValidateDebrief(data any) CheckResult {
	m := dmap(data)
	if m == nil {
		return failCheck([]string{"the answer was not an object"})
	}
	var errors []string
	if nc, _ := m["nochange"].(bool); nc {
		errors = append(errors, `a debrief was requested — "nochange" is not an answer here; read the session and say what you saw`)
	}
	if changes := dlist(m["changes"]); len(changes) > 0 {
		errors = append(errors, `a debrief carries no plan changes — drop "changes" and put advice into "nextTime"`)
	}
	summary, hasSummary := m["summary"].(string)
	if !hasSummary || strings.TrimSpace(summary) == "" {
		errors = append(errors, "summary is required — two or three sentences on how the session went")
	}
	var score *int
	if f, ok := dnumf(m["score"]); ok {
		s := int(math.Max(1, math.Min(10, math.Round(f))))
		score = &s
	} else {
		errors = append(errors, "score must be a whole number from 1 to 10")
	}
	lists := map[string][]string{}
	anyItem := false
	for _, k := range debriefLists {
		v := m[k]
		if v != nil {
			if _, ok := v.([]any); !ok {
				errors = append(errors, k+" must be an array of short strings")
				lists[k] = []string{}
				continue
			}
		}
		var items []string
		for _, x := range dlist(v) {
			if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
				items = append(items, clampText(strings.TrimSpace(x.(string)), 1000))
				if len(items) >= maxDebriefItems {
					break
				}
			}
		}
		lists[k] = items
		if len(items) > 0 {
			anyItem = true
		}
	}
	if !anyItem {
		errors = append(errors, "at least one of highlights, watch or nextTime must have an item")
	}
	if len(errors) > 0 {
		return failCheck(errors)
	}
	proposal := &Proposal{
		Summary:    clampText(strings.TrimSpace(summary), 2000),
		Score:      score,
		Highlights: lists["highlights"],
		Watch:      lists["watch"],
		NextTime:   lists["nextTime"],
	}
	return CheckResult{OK: true, Proposal: proposal}
}

/* =============================== the workout in progress =============================== */

// ValidateAdapt validates the answer to "Ask the coach" on an exercise
// mid-workout against the session it was asked about (`today`, the
// payload's own copy, each entry with its index `i`).
func ValidateAdapt(data any, today map[string]any, ctx ValCtx) CheckResult {
	m := dmap(data)
	if m == nil {
		return failCheck([]string{"the answer was not an object"})
	}
	if nc, _ := m["nochange"].(bool); nc {
		reading := strOf(m["reading"])
		if reading == "" {
			reading = strOf(m["summary"])
		}
		return CheckResult{OK: true, NoChange: true, Reading: clampText(reading, 600)}
	}
	var entries []map[string]any
	for _, en := range dlist(orNil(today)["entries"]) {
		if em := dmap(en); em != nil {
			entries = append(entries, em)
		}
	}
	if len(entries) == 0 {
		return failCheck([]string{"there is no workout running to change"})
	}
	list, hasList := m["changes"].([]any)
	if !hasList {
		return failCheck([]string{`changes must be an array (or set "nochange": true with a "reading")`})
	}
	summary, hasSummary := m["summary"].(string)
	if !hasSummary || strings.TrimSpace(summary) == "" {
		return failCheck([]string{"summary is required: one or two sentences on what you suggest and why"})
	}
	knownEx := ctx.knownEx
	inSession := map[string]bool{}
	for _, en := range entries {
		inSession[strOf(en["id"])] = true
	}
	var errors []string
	var changes []Change
	touched := map[int]bool{}
	for k, c := range list {
		if k >= maxAdaptChanges {
			break
		}
		where := fmt.Sprintf("changes[%d]", k)
		cm := dmap(c)
		if cm == nil {
			errors = append(errors, where+" is not an object")
			continue
		}
		ctype := strOf(cm["type"])
		if !inList(AdaptTypes, ctype) {
			errors = append(errors, fmt.Sprintf(`%s.type "%s" is not allowed — use one of: %s`, where, ctype, strings.Join(AdaptTypes, ", ")))
			continue
		}
		why, hasWhy := cm["why"].(string)
		if !hasWhy || strings.TrimSpace(why) == "" {
			errors = append(errors, where+".why is required — say in plain words why this helps today")
			continue
		}
		out := Change{ID: "a" + fmt.Sprint(k), Type: ctype, Why: clampText(why, 400)}
		var en map[string]any
		if adaptOnEntry[ctype] {
			entryN, ok := dfint(cm["entry"])
			if !ok || entryN < 0 || entryN >= len(entries) {
				errors = append(errors, where+`.entry must be the index "i" of an exercise in today.entries`)
				continue
			}
			en = entries[entryN]
			if exID, ok := cm["exId"].(string); ok && exID != "" && exID != strOf(en["id"]) {
				errors = append(errors, fmt.Sprintf(`%s.exId "%s" is not today.entries[%d] — that one is "%s"`, where, exID, entryN, strOf(en["id"])))
				continue
			}
			if openWorkOf(en) == 0 {
				errors = append(errors, fmt.Sprintf("%s changes today.entries[%d], whose sets are all logged — logged sets are never changed", where, entryN))
				continue
			}
			if touched[entryN] {
				errors = append(errors, fmt.Sprintf("%s is a second change to today.entries[%d] — one change per exercise", where, entryN))
				continue
			}
			touched[entryN] = true
			out.Entry = &entryN
			out.ExID = strOf(en["id"])
			out.Name = ctx.nameOf(strOf(en["id"]))
			if out.Name == "" {
				out.Name = strOf(en["name"])
			}
		}
		// Flat fields rather than one `after` of many shapes.
		repsMode := true
		if en != nil {
			repsMode = false
			for _, s := range dlist(en["sets"]) {
				if sm := dmap(s); sm != nil && sm["r"] != nil {
					repsMode = true
					break
				}
			}
		}
		switch ctype {
		case "swap":
			{
				to := strOf(cm["to"])
				if to == "" || !knownEx(to) {
					errors = append(errors, where+".to must be an exercise id from the library provided in the payload")
					continue
				}
				if en != nil && to == strOf(en["id"]) {
					errors = append(errors, where+" swaps an exercise for itself")
					continue
				}
				if inSession[to] {
					errors = append(errors, fmt.Sprintf(`%s.to "%s" is already in today's session — pick another`, where, to))
					continue
				}
				if offEquipment(ctx, to) {
					errors = append(errors, offEquipmentMsg(where+".to", to))
					continue
				}
				out.To = to
				out.ToName = ctx.nameOf(to)
				if reps, ok := dins(cm["reps"], 1, 100); ok {
					out.Reps = &reps
				}
				if w, ok := dnumf(cm["weight"]); ok && w >= 0 && w <= maxWeight {
					out.Weight = &w
				}
				inSession[to] = true
				break
			}
		case "sets":
			{
				left := openWorkOf(en)
				setsN, ok := dfint(cm["sets"])
				if !ok || setsN < 0 || setsN > 10 {
					errors = append(errors, where+".sets must be how many sets are left to do, 0-10")
					continue
				}
				if setsN == left {
					errors = append(errors, where+".sets is the number of sets already left — that is no change")
					continue
				}
				out.Sets = &setsN
				out.Before = jsonRaw(left)
				break
			}
		case "reps":
			{
				if en != nil && !repsMode {
					errors = append(errors, where+" sets reps on an exercise that is not done in reps")
					continue
				}
				repsN, ok := dfint(cm["reps"])
				if !ok || repsN < 1 || repsN > 100 {
					errors = append(errors, where+".reps must be a whole number of reps (1-100)")
					continue
				}
				out.Reps = &repsN
				break
			}
		case "weight":
			{
				pctRaw, ok := dnumf(cm["pct"])
				pct := int(math.Round(pctRaw))
				if !ok || pct < -50 || pct > 10 || pct == 0 {
					errors = append(errors, where+".pct must change the weight of the open sets by -50 to +10 percent")
					continue
				}
				if !openWorkWithWeight(en) {
					errors = append(errors, where+" changes the weight of sets that carry none")
					continue
				}
				out.Pct = &pct
				break
			}
		case "add":
			{
				to := strOf(cm["to"])
				if to == "" || !knownEx(to) {
					errors = append(errors, where+".to must be an exercise id from the library provided in the payload")
					continue
				}
				if inSession[to] {
					errors = append(errors, fmt.Sprintf(`%s.to "%s" is already in today's session`, where, to))
					continue
				}
				if offEquipment(ctx, to) {
					errors = append(errors, offEquipmentMsg(where+".to", to))
					continue
				}
				if cm["entry"] != nil {
					entryN, ok := dfint(cm["entry"])
					if !ok || entryN < 0 || entryN >= len(entries) {
						errors = append(errors, where+`.entry, when given, is the index of the exercise the new one follows`)
						continue
					}
				}
				out.To = to
				out.ToName = ctx.nameOf(to)
				setsN := 3
				if v, ok := dins(cm["sets"], 1, 6); ok {
					setsN = v
				}
				out.Sets = &setsN
				if sec, ok := dins(cm["sec"], 5, 600); ok {
					out.Sec = &sec
				} else {
					reps := 10
					if v, ok := dins(cm["reps"], 1, 50); ok {
						reps = v
					}
					out.Reps = &reps
				}
				if w, ok := dnumf(cm["weight"]); ok && w > 0 && w <= maxWeight {
					out.Weight = &w
				}
				// The anchor's id travels with its index, so the app can find
				// it again if the session changes.
				if cm["entry"] != nil {
					if entryN, ok := dfint(cm["entry"]); ok && entryN >= 0 && entryN < len(entries) {
						anchor := entryN
						out.Entry = &anchor
						out.ExID = strOf(entries[anchor]["id"])
					}
				}
				inSession[to] = true
				break
			}
		case "skip":
			break
		case "move":
			{
				place := strOf(cm["place"])
				if place != "next" && place != "last" {
					errors = append(errors, where+`.place must be "next" (do it now) or "last" (do it at the end)`)
					continue
				}
				if doneWorkOf(en) > 0 {
					errors = append(errors, where+" moves an exercise that is already under way — only one not started can move")
					continue
				}
				out.Place = place
				break
			}
		case "rest":
			{
				restN, ok := dfint(cm["rest"])
				if !ok || restN < 0 || restN > 600 {
					errors = append(errors, where+".rest must be the rest in seconds, 0-600")
					continue
				}
				out.Rest = &restN
				break
			}
		}
		changes = append(changes, out)
	}
	if len(errors) > 0 {
		return failCheck(errors)
	}
	if len(changes) == 0 {
		reading := strOf(m["summary"])
		if reading == "" {
			reading = strOf(m["reading"])
		}
		return CheckResult{OK: true, NoChange: true, Reading: clampText(reading, 600)}
	}
	return CheckResult{OK: true, Proposal: &Proposal{Summary: clampText(summary, 600), Changes: changes}}
}

// openWorkOf: the unfinished (not logged, not warm-up) work sets of an
// entry.
func openWorkOf(en map[string]any) int {
	if en == nil {
		return 0
	}
	n := 0
	for _, s := range dlist(en["sets"]) {
		sm := dmap(s)
		if sm == nil || isWarmupSet(sm) {
			continue
		}
		if d, ok := sm["done"].(bool); !ok || !d {
			n++
		}
	}
	return n
}

func doneWorkOf(en map[string]any) int {
	if en == nil {
		return 0
	}
	n := 0
	for _, s := range dlist(en["sets"]) {
		sm := dmap(s)
		if sm == nil || isWarmupSet(sm) {
			continue
		}
		if d, ok := sm["done"].(bool); ok && d {
			n++
		}
	}
	return n
}

func openWorkWithWeight(en map[string]any) bool {
	if en == nil {
		return false
	}
	for _, s := range dlist(en["sets"]) {
		sm := dmap(s)
		if sm == nil || isWarmupSet(sm) {
			continue
		}
		if d, ok := sm["done"].(bool); ok && d {
			continue
		}
		if dnumOr(sm["w"], 0) > 0 {
			return true
		}
	}
	return false
}
