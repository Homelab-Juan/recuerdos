// askactions.go — what the coach may do from the chat (ported from
// api/coach/core/ask-actions.js). An answer to a question may carry
// `actions`. None of them writes anything: each becomes a preview the
// person confirms in the app, and the plan-shaped ones go through the very
// validators a created plan or a review goes through, so the chat cannot
// reach further than those can.
//
//	routine   a new routine (name, items)                 ┐ together: a created plan (kind 'create'),
//	schedule  a weekday for a routine of this answer      ┘ the plan card, "add to my week" switch
//	swap      exercise exId in routine routineId → to     ┐ a review change-set (kind 'review'),
//	target    sets / reps / sec of exId in routineId      │ the review card, undo
//	schedule  a weekday for an existing routine (or rest) ┘
//	workout   a one-off session (name, items), started on a tap
//	start     start routine routineId now
//	note      remember a line in the coach profile's notes
//	exercise  a custom exercise (name, bp, mode)
//	show      an exercise card from the catalogue (exId)
//	import    a routine from the library the payload listed (libraryId)
//
// One kind per answer: new routines win, then plan edits, then the rest, so
// the screen is always one coherent thing to say yes or no to.
package coach

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
)

// ActionTypes is the closed list of chat actions.
var ActionTypes = []string{"routine", "schedule", "swap", "target", "workout", "start", "note", "exercise", "show", "import"}

const (
	maxActions        = 8
	maxRoutineActions = 4
	maxActionItems    = 14
	noteActionMax     = 300
	maxCardActions    = 6
)

var bodyParts = []string{"waist", "back", "chest", "upper legs", "upper arms", "full body", "cardio", "shoulders", "lower arms", "lower legs", "neck"}

// libId: "0024" sent back as 24 or "24", as validate.go's asLibraryID reads
// it — padded only when the library does not already hold it as sent.
func libID(v any) string {
	s := asLibraryID(v)
	if s != "" && !libraryHas(s) && digitsRe.MatchString(s) {
		return pad4(s)
	}
	return s
}

// itemsOf: the items of a routine or a one-off workout, as a created
// plan's `ex`. Errors name the item.
func itemsOf(a map[string]any, where string, ctx ValCtx) ([]map[string]any, []string) {
	var errors []string
	list := dlist(a["items"])
	if len(list) > maxActionItems {
		list = list[:maxActionItems]
	}
	if len(list) == 0 {
		errors = append(errors, where+".items must list the exercises, each with an id from the library")
		return nil, errors
	}
	var out []map[string]any
	for i, it := range list {
		im := dmap(it)
		if im == nil {
			im = map[string]any{}
		}
		id := libID(im["id"])
		if !libraryHas(id) && !containsStr(ctx.CustomIDs, id) {
			errors = append(errors, fmt.Sprintf("%s.items[%d].id %s is not in the exercise library — copy an id exactly as the library lists it", where, i, jsonOf(im["id"])))
			return nil, errors
		}
		if offEquipment(ctx, id) {
			errors = append(errors, fmt.Sprintf(`%s.items[%d].id "%s" needs equipment the user does not have — use an exercise from the library provided`, where, i, id))
			return nil, errors
		}
		dup := false
		for _, x := range out {
			if x["id"] == id {
				dup = true
				break
			}
		}
		if dup {
			errors = append(errors, fmt.Sprintf(`%s.items[%d].id "%s" is listed twice — list each exercise once`, where, i, id))
			return nil, errors
		}
		ne := map[string]any{"id": id, "sets": 3, "mode": "reps"}
		if sets, ok := dins(im["sets"], 1, 10); ok {
			ne["sets"] = sets
		}
		if sec, ok := dins(im["sec"], 5, 3600); ok {
			ne["mode"] = "time"
			ne["sec"] = sec
		} else {
			reps := 10
			if v, ok := dins(im["reps"], 1, 100); ok {
				reps = v
			}
			ne["reps"] = reps
		}
		if w, ok := dnumf(im["weight"]); ok && w > 0 && w <= maxWeight {
			ne["weight"] = w
		}
		out = append(out, ne)
	}
	return out, errors
}

// SortActions sorts an answer's actions into one proposal. `payload` is
// the ask payload (its plan and routine library); `answer` the reply text.
func SortActions(data map[string]any, payload map[string]any, answer string, ctx ValCtx) CheckResult {
	raw := dlist(data["actions"])
	if len(raw) == 0 {
		return CheckResult{OK: true, Kind: "ask", Proposal: &Proposal{}}
	}
	var errors []string
	type act struct {
		m map[string]any
		i int
	}
	var acts []act
	for i, a := range raw {
		if i >= maxActions {
			break
		}
		am := dmap(a)
		if am == nil || !inList(ActionTypes, strOf(am["type"])) {
			errors = append(errors, fmt.Sprintf("actions[%d].type %s is not one of: %s", i, jsonOf(orNil(am)["type"]), strings.Join(ActionTypes, ", ")))
			continue
		}
		acts = append(acts, act{m: am, i: i})
	}
	if len(errors) > 0 {
		return failCheck(errors)
	}
	plan := dmap(payload["plan"])
	if plan == nil {
		plan = map[string]any{}
	}
	routineIds := map[string]bool{}
	for _, r := range dlist(plan["routines"]) {
		if rm := dmap(r); rm != nil {
			routineIds[strOf(rm["id"])] = true
		}
	}

	/* ---- new routines: a created plan ---- */
	var made []act
	for _, a := range acts {
		if strOf(a.m["type"]) == "routine" {
			made = append(made, a)
		}
	}
	if len(made) > 0 {
		if len(made) > maxRoutineActions {
			return failCheck([]string{fmt.Sprintf("at most %d routine actions in one answer", maxRoutineActions)})
		}
		var routines []BundleRoutine
		byName := map[string]string{}
		for k, a := range made {
			where := fmt.Sprintf("actions[%d]", a.i)
			name, hasName := a.m["name"].(string)
			if !hasName || strings.TrimSpace(name) == "" {
				errors = append(errors, where+".name is required for a routine")
				continue
			}
			ex, itemErrors := itemsOf(a.m, where, ctx)
			errors = append(errors, itemErrors...)
			if ex == nil {
				continue
			}
			rid := "r" + fmt.Sprint(k)
			byName[strings.ToLower(cutRunes(name, 40))] = rid
			br := BundleRoutine{ID: rid, Name: cutRunes(name, 40), Emoji: "figureStrength", Ex: ex}
			if why, ok := a.m["why"].(string); ok && strings.TrimSpace(why) != "" {
				br.Why = cutRunes(strings.TrimSpace(why), 600)
			}
			routines = append(routines, br)
		}
		week := map[string]string{}
		for _, a := range acts {
			if strOf(a.m["type"]) != "schedule" {
				continue
			}
			where := fmt.Sprintf("actions[%d]", a.i)
			rid := ""
			if name, ok := a.m["name"].(string); ok {
				rid = byName[strings.ToLower(cutRunes(name, 40))]
			}
			dayN, ok := dins(a.m["day"], 0, 6)
			if !ok {
				errors = append(errors, fmt.Sprintf("%s.day must be a weekday number 0-6 (0 is Sunday)", where))
			} else if rid == "" {
				errors = append(errors, fmt.Sprintf("%s schedules %s, which is not the name of a routine action in this answer", where, jsonOf(a.m["name"])))
			} else {
				week[fmt.Sprint(dayN)] = rid
			}
		}
		if len(errors) > 0 {
			return failCheck(errors)
		}
		planName := "Coach routines"
		if len(routines) == 1 {
			planName = routines[0].Name
		}
		if pn, ok := data["planName"].(string); ok && strings.TrimSpace(pn) != "" && len(routines) != 1 {
			planName = cutRunes(pn, 40)
		}
		v := ValidatePlan(map[string]any{
			"name":     cutRunes(planName, 40),
			"summary":  answer,
			"week":     week,
			"routines": toRawRoutines(routines),
		}, ctx)
		if !v.OK {
			return v
		}
		return CheckResult{OK: true, Kind: "create", Proposal: &Proposal{Bundle: v.Bundle, Summary: v.Bundle.Summary}}
	}

	/* ---- edits to routines they have: a review change-set ---- */
	var edits []act
	for _, a := range acts {
		switch strOf(a.m["type"]) {
		case "swap", "target", "schedule":
			edits = append(edits, a)
		}
	}
	if len(edits) > 0 {
		var changes []Change
		for _, a := range edits {
			why := answer
			if w, ok := a.m["why"].(string); ok && strings.TrimSpace(w) != "" {
				why = w
			}
			target := ChangeTarget{RoutineID: strOf(a.m["routineId"])}
			if s := libID(a.m["exId"]); s != "" {
				target.ExID = s
			}
			switch strOf(a.m["type"]) {
			case "swap":
				changes = append(changes, Change{
					ID: "a" + fmt.Sprint(a.i), Type: "swap-exercise", Target: target,
					After: jsonRaw(map[string]any{"id": libID(a.m["to"])}), Why: why,
				})
			case "target":
				got := false
				if sets, ok := dins(a.m["sets"], 1, 10); ok {
					changes = append(changes, Change{ID: "a" + fmt.Sprint(a.i) + "s", Type: "sets", Target: target, After: jsonRaw(sets), Why: why})
					got = true
				}
				if reps, ok := dins(a.m["reps"], 1, 100); ok {
					changes = append(changes, Change{ID: "a" + fmt.Sprint(a.i) + "r", Type: "reps", Target: target, After: jsonRaw(reps), Why: why})
					got = true
				}
				if sec, ok := dins(a.m["sec"], 5, 3600); ok {
					changes = append(changes, Change{ID: "a" + fmt.Sprint(a.i) + "t", Type: "sec", Target: target, After: jsonRaw(sec), Why: why})
					got = true
				}
				if !got {
					errors = append(errors, fmt.Sprintf("actions[%d] (target) needs sets, reps or sec", a.i))
				}
			case "schedule":
				where := fmt.Sprintf("actions[%d]", a.i)
				dayN, ok := dins(a.m["day"], 0, 6)
				if !ok {
					errors = append(errors, where+".day must be a weekday number 0-6 (0 is Sunday)")
					continue
				}
				rid := strOf(a.m["routineId"])
				rest := rid == "rest" || rid == ""
				if !rest && !routineIds[rid] {
					errors = append(errors, fmt.Sprintf(`%s.routineId "%s" is not one of their routines (or "rest")`, where, rid))
					continue
				}
				after := any(rid)
				if rest {
					after = "rest"
				}
				wd := dayN
				changes = append(changes, Change{
					ID: "a" + fmt.Sprint(a.i), Type: "week",
					Target: ChangeTarget{Weekday: &wd}, After: jsonRaw(after), Why: why,
				})
			}
		}
		if len(errors) > 0 {
			return failCheck(errors)
		}
		v := ValidateReview(map[string]any{"summary": answer, "changes": toRawChanges(changes)}, plan, ctx)
		if !v.OK {
			return v
		}
		// Everything asked for is already so: the answer stands on its own.
		if v.NoChange {
			return CheckResult{OK: true, Kind: "ask", Proposal: &Proposal{}}
		}
		return CheckResult{OK: true, Kind: "review", Proposal: v.Proposal}
	}

	/* ---- the cards ---- */
	libraryIds := map[string]bool{}
	for _, e := range dlist(payload["routineLibrary"]) {
		if em := dmap(e); em != nil {
			libraryIds[strOf(em["id"])] = true
		}
	}
	var out []Action
	for _, a := range acts {
		where := fmt.Sprintf("actions[%d]", a.i)
		switch strOf(a.m["type"]) {
		case "workout":
			{
				items, itemErrors := itemsOf(a.m, where, ctx)
				errors = append(errors, itemErrors...)
				name := "Coach session"
				if n, ok := a.m["name"].(string); ok && strings.TrimSpace(n) != "" {
					name = cutRunes(strings.TrimSpace(n), 40)
				}
				if items != nil {
					out = append(out, Action{Type: "workout", Name: name, Items: actionItemsOf(items)})
				}
				break
			}
		case "start":
			{
				rid := strOf(a.m["routineId"])
				if !routineIds[rid] {
					errors = append(errors, fmt.Sprintf(`%s.routineId "%s" is not one of their routines`, where, rid))
				} else {
					out = append(out, Action{Type: "start", RoutineID: rid})
				}
				break
			}
		case "note":
			{
				text, ok := a.m["text"].(string)
				if !ok || strings.TrimSpace(text) == "" {
					errors = append(errors, where+".text is required for a note")
				} else {
					out = append(out, Action{Type: "note", Text: cutRunes(strings.TrimSpace(text), noteActionMax)})
				}
				break
			}
		case "exercise":
			{
				name, ok := a.m["name"].(string)
				if !ok || strings.TrimSpace(name) == "" {
					errors = append(errors, where+".name is required for a custom exercise")
					break
				}
				bp := "full body"
				if s, ok := a.m["bp"].(string); ok && inList(bodyParts, s) {
					bp = s
				}
				mode := "reps"
				if s, ok := a.m["mode"].(string); ok && s == "time" {
					mode = "time"
				}
				out = append(out, Action{Type: "exercise", Name: cutRunes(strings.TrimSpace(name), 60), BP: bp, Mode: mode})
				break
			}
		case "show":
			{
				id := libID(a.m["exId"])
				if !libraryHas(id) {
					errors = append(errors, fmt.Sprintf("%s.exId %s is not in the exercise library", where, jsonOf(a.m["exId"])))
				} else {
					dup := false
					for _, x := range out {
						if x.Type == "show" && x.ExID == id {
							dup = true
							break
						}
					}
					if !dup {
						out = append(out, Action{Type: "show", ExID: id, Name: libraryName(id)})
					}
				}
				break
			}
		case "import":
			{
				libraryID := strOf(a.m["libraryId"])
				if !libraryIds[libraryID] {
					errors = append(errors, fmt.Sprintf("%s.libraryId %s is not one of the routineLibrary entries in the payload", where, jsonOf(a.m["libraryId"])))
				} else {
					title := ""
					for _, e := range dlist(payload["routineLibrary"]) {
						if em := dmap(e); em != nil && strOf(em["id"]) == libraryID {
							title = strOf(em["title"])
							break
						}
					}
					out = append(out, Action{Type: "import", LibraryID: libraryID, Title: title})
				}
				break
			}
		}
	}
	if len(errors) > 0 {
		return failCheck(errors)
	}
	if len(out) > maxCardActions {
		out = out[:maxCardActions]
	}
	return CheckResult{OK: true, Kind: "ask", Proposal: &Proposal{Actions: out}}
}

func actionItemsOf(items []map[string]any) []ActionItem {
	out := make([]ActionItem, 0, len(items))
	for _, e := range items {
		it := ActionItem{ID: strOf(e["id"]), Sets: 3, Mode: "reps"}
		if sets, ok := e["sets"].(int); ok {
			it.Sets = sets
		}
		if mode, ok := e["mode"].(string); ok {
			it.Mode = mode
		}
		if reps, ok := e["reps"].(int); ok {
			it.Reps = &reps
		}
		if sec, ok := e["sec"].(int); ok {
			it.Sec = &sec
		}
		if w, ok := e["weight"].(float64); ok {
			it.Weight = &w
		}
		out = append(out, it)
	}
	return out
}

// toRawRoutines turns validated bundle routines back into raw answers for
// ValidatePlan (the chat's plan rides the same gate as a created one).
func toRawRoutines(routines []BundleRoutine) []any {
	out := make([]any, 0, len(routines))
	for _, r := range routines {
		rm := map[string]any{"id": r.ID, "name": r.Name, "emoji": r.emoji()}
		if r.Prog != "" {
			rm["prog"] = r.Prog
		}
		if r.Why != "" {
			rm["why"] = r.Why
		}
		// The validator reads lists as []any (the JSON shape); a typed
		// slice assigned as any would read as empty.
		exRaw := make([]any, 0, len(r.Ex))
		for _, e := range r.Ex {
			exRaw = append(exRaw, e)
		}
		rm["ex"] = exRaw
		out = append(out, rm)
	}
	return out
}

func (r BundleRoutine) emoji() string {
	if r.Emoji != "" {
		return r.Emoji
	}
	return "figureStrength"
}

// toRawChanges turns validated review changes back into raw answers for
// ValidateReview. The change's After is a json.RawMessage here (the typed
// shape the validator produced); the validator reads answers as JSON
// values, so it is decoded back into one — a RawMessage assigned as any
// would read as an empty object.
func toRawChanges(changes []Change) []any {
	out := make([]any, 0, len(changes))
	for _, c := range changes {
		tm := map[string]any{}
		if c.Target.RoutineID != "" {
			tm["routineId"] = c.Target.RoutineID
		}
		if c.Target.ExID != "" {
			tm["exId"] = c.Target.ExID
		}
		if c.Target.Weekday != nil {
			tm["weekday"] = *c.Target.Weekday
		}
		out = append(out, map[string]any{
			"id": c.ID, "type": c.Type, "target": tm,
			"after": decodeRaw(c.After), "before": decodeRaw(c.Before), "why": c.Why,
		})
	}
	return out
}

// decodeRaw is a json.RawMessage as the plain value it holds, or nil.
func decodeRaw(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if dec.Decode(&v) != nil {
		return nil
	}
	return v
}
