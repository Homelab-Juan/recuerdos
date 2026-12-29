// refinechanges.go — a revision that came back as a list of changes
// instead of a whole plan (#471), ported from
// api/coach/core/refine-changes.js.
//
// The refine task asks for the complete revised plan, and the prompt says
// so. A model that does not enforce the schema can still answer "swap the
// leverage machine" in the review format it knows best: one swap-exercise
// against the plan it was shown. Turning that into a failed job throws
// away an answer whose meaning is perfectly clear, so the exercise-level
// changes are laid onto the plan being revised here and the result goes
// through the plan validator like any other plan. Nothing is trusted on
// the way: an id, a set count or a rep target that is wrong is still the
// validator's to refuse.
//
// Only changes that can be placed without guessing are taken. A change
// names a routine by the id it saw, and the model may have read that id
// off the plan the person trains today rather than the proposal it is
// revising; then the routine is the one proposed routine that holds the
// exercise being changed. Anything that cannot be placed exactly, or a
// change type that reaches past one exercise (a week move, a new routine),
// returns nil and the answer goes to the repair round as before.
package coach

import "strings"

var placeableChanges = map[string]bool{
	"swap-exercise": true, "remove-exercise": true, "add-exercise": true,
	"sets": true, "reps": true, "repsMin": true, "repsMax": true, "sec": true,
}

// IsChangeList: is this answer a review-style change list rather than a
// plan?
func IsChangeList(data any) bool {
	m := dmap(data)
	if m == nil {
		return false
	}
	changes := dlist(m["changes"])
	routines := dlist(m["routines"])
	return len(changes) > 0 && len(routines) == 0
}

func routineFor(routines []map[string]any, target map[string]any) map[string]any {
	rid := strOf(target["routineId"])
	if rid != "" {
		for _, r := range routines {
			if strOf(r["id"]) == rid {
				return r
			}
		}
	}
	exID, ok := target["exId"].(string)
	if !ok || exID == "" {
		return nil
	}
	var holding []map[string]any
	for _, r := range routines {
		for _, e := range dlist(r["ex"]) {
			if em := dmap(e); em != nil && strOf(em["id"]) == exID {
				holding = append(holding, r)
				break
			}
		}
	}
	if len(holding) == 1 {
		return holding[0]
	}
	return nil
}

// ChangesOntoPlan applies a change list to the plan being revised. It
// returns a plan answer for the plan validator, or nil when any change
// cannot be placed exactly. `previous` is the pending create bundle (a raw
// decoded document).
func ChangesOntoPlan(previous map[string]any, data any) map[string]any {
	if previous == nil {
		return nil
	}
	prevRoutines := dlist(previous["routines"])
	if len(prevRoutines) == 0 {
		return nil
	}
	if !IsChangeList(data) {
		return nil
	}
	dm := dmap(data)
	// Deep copy the routines (maps and slices).
	routines := make([]map[string]any, 0, len(prevRoutines))
	for _, r := range prevRoutines {
		rm := dmap(r)
		if rm == nil {
			continue
		}
		copyR := map[string]any{"id": rm["id"], "name": rm["name"], "emoji": rm["emoji"]}
		if rm["prog"] != nil {
			copyR["prog"] = rm["prog"]
		}
		var ex []any
		for _, e := range dlist(rm["ex"]) {
			if em := dmap(e); em != nil {
				ne := map[string]any{}
				for k, v := range em {
					ne[k] = v
				}
				ex = append(ex, ne)
			}
		}
		copyR["ex"] = ex
		routines = append(routines, copyR)
	}
	for _, c := range dlist(dm["changes"]) {
		cm := dmap(c)
		if cm == nil || !placeableChanges[strOf(cm["type"])] {
			return nil
		}
		ctype := strOf(cm["type"])
		target := dmap(cm["target"])
		if target == nil {
			target = map[string]any{}
		}
		routine := routineFor(routines, target)
		if routine == nil {
			return nil
		}
		exList, _ := routine["ex"].([]any)
		if exList == nil {
			exList = []any{}
		}
		switch ctype {
		case "add-exercise":
			{
				a := dmap(cm["after"])
				if a == nil {
					return nil
				}
				if _, ok := a["id"].(string); !ok {
					return nil
				}
				ne := map[string]any{"sets": 3}
				for k, v := range a {
					if k == "position" {
						continue
					}
					ne[k] = v
				}
				if why, ok := cm["why"].(string); ok && why != "" {
					ne["why"] = why
				}
				at := len(exList)
				if pos, ok := dfint(a["position"]); ok && pos >= 0 && pos <= len(exList) {
					at = pos
				}
				exList = append(exList, nil)
				copy(exList[at+1:], exList[at:])
				exList[at] = ne
				routine["ex"] = exList
				continue
			}
		}
		idx := -1
		exID := strOf(target["exId"])
		for i, e := range exList {
			if em := dmap(e); em != nil && strOf(em["id"]) == exID {
				idx = i
				break
			}
		}
		if idx < 0 {
			return nil
		}
		switch ctype {
		case "remove-exercise":
			exList = append(exList[:idx], exList[idx+1:]...)
			routine["ex"] = exList
		case "swap-exercise":
			{
				a := dmap(cm["after"])
				if a == nil {
					return nil
				}
				if _, ok := a["id"].(string); !ok {
					return nil
				}
				old := dmap(exList[idx])
				kept := map[string]any{}
				for k, v := range old {
					// The new exercise takes the old one's slot and
					// prescription, minus what only described the old one.
					switch k {
					case "id", "weight", "why", "bodyweight", "side":
						continue
					}
					kept[k] = v
				}
				kept["id"] = a["id"]
				if a["sets"] != nil {
					kept["sets"] = a["sets"]
				}
				if a["reps"] != nil {
					kept["reps"] = a["reps"]
				}
				if a["weight"] != nil {
					kept["weight"] = a["weight"]
				}
				if why, ok := cm["why"].(string); ok && why != "" {
					kept["why"] = why
				}
				exList[idx] = kept
				routine["ex"] = exList
			}
		default:
			{
				// A value of the wrong kind would be quietly defaulted by
				// the plan validator; refuse it here.
				if _, ok := dfint(cm["after"]); !ok {
					return nil
				}
				old := dmap(exList[idx])
				if old == nil {
					return nil
				}
				old[ctype] = cm["after"]
				exList[idx] = old
				routine["ex"] = exList
			}
		}
	}
	summary := strOf(previous["summary"])
	if s, ok := dm["summary"].(string); ok && strings.TrimSpace(s) != "" {
		summary = s
	}
	customEx := previous["customEx"]
	if customEx == nil {
		customEx = []any{}
	}
	// The laid plan is handed to the plan validator, which reads lists as
	// []any (the JSON shape): the typed routine slice goes out as one.
	routinesOut := make([]any, 0, len(routines))
	for _, r := range routines {
		routinesOut = append(routinesOut, r)
	}
	return map[string]any{
		"coach_contract": dm["coach_contract"],
		"name":           previous["name"],
		"summary":        summary,
		"basedOn":        previous["basedOn"],
		"week":           previous["week"],
		"routines":       routinesOut,
		"customEx":       customEx,
	}
}
