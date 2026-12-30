// What a date was given by hand (day-pick.ts): the day sheet's per-date
// override, one routine or several.
//
//	S.dayPlan[iso]:    string     a routine id (or a pinned queue session), or 'rest'. Every
//	                              app version reads this, so its shape never changes: with
//	                              several routines picked it holds the first one.
//	S.dayPlanIds[iso]: string[]   optional, 1.4.7 on: the whole pick, written only when it
//	                              holds two or more routines. Its first id is always
//	                              dayPlan[iso].
//
// The list counts only while its first id is still the date's dayPlan value. An older app knows
// nothing of the list and rewrites dayPlan[iso] alone (or clears it): the first id no longer
// matches, so the list is stale and ignored, and the next write here drops it. Both fields sync
// per date, and one pick writes both at once, so they carry the same stamp.
package opengym

import "sort"

// dayPickList is day-pick.ts dayPickList: the date's combined list when it
// still holds (its first id is dayPlan[iso]), else nil.
func dayPickList(S any, iso string) []string {
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	ov, _ := objOf(sm["dayPlan"])[iso].(string)
	if ov == "" || ov == "rest" {
		return nil
	}
	raw := listOf(objOf(sm["dayPlanIds"])[iso])
	if raw == nil {
		return nil
	}
	first, _ := raw[0].(string)
	if first != ov {
		return nil
	}
	var ids []string
	seen := map[string]bool{}
	for _, item := range raw {
		if s, ok := item.(string); ok && s != "" && s != "rest" && !seen[s] {
			seen[s] = true
			ids = append(ids, s)
		}
	}
	if len(ids) > 1 {
		return ids
	}
	return nil
}

// dayPick is day-pick.ts dayPick: the routine ids picked by hand for a date,
// in pick order — the combined list when it holds, else the one dayPlan id.
// Empty for no override and for 'rest' (ask dayPlan for the rest marker).
func dayPick(S any, iso string) []string {
	if list := dayPickList(S, iso); list != nil {
		return list
	}
	sm := objOf(S)
	if sm == nil {
		return nil
	}
	if ov, ok := objOf(sm["dayPlan"])[iso].(string); ok && ov != "" && ov != "rest" {
		return []string{ov}
	}
	return nil
}

// dayPickPair is one dated pick: [iso, ids] upstream.
type dayPickPair struct {
	iso string
	ids []string
}

// dayPicks is day-pick.ts dayPicks: every dated pick in the plan, rest days
// and empty dates left out. (Upstream keeps the plan's key order; the server
// sorts by date so the answer is deterministic across runs.)
func dayPicks(S any) []dayPickPair {
	sm := objOf(S)
	plan := objOf(sm["dayPlan"])
	if plan == nil {
		return nil
	}
	isos := make([]string, 0, len(plan))
	for iso := range plan {
		isos = append(isos, iso)
	}
	sort.Strings(isos)
	var out []dayPickPair
	for _, iso := range isos {
		if ids := dayPick(sm, iso); len(ids) > 0 {
			out = append(out, dayPickPair{iso: iso, ids: ids})
		}
	}
	return out
}

// tidyDayPlanIds is day-pick.ts tidyDayPlanIds: drops every list that no
// longer holds. Mutates `s`.
func tidyDayPlanIds(s map[string]any) {
	ids := objOf(s["dayPlanIds"])
	if ids == nil {
		delete(s, "dayPlanIds")
		return
	}
	for iso := range ids {
		if dayPickList(s, iso) == nil {
			delete(ids, iso)
		}
	}
	if len(ids) == 0 {
		delete(s, "dayPlanIds")
	}
}

// setDayPick is day-pick.ts setDayPick: writes a date's pick, in place on a
// store draft — a list of routine ids (the first goes in dayPlan, the whole
// list in dayPlanIds when there are two or more), "rest", or nil / [] to go
// back to the weekly plan (both cleared). Stale lists are dropped on the way.
func setDayPick(s map[string]any, iso string, pick any) {
	var ids []string
	rest := false
	if pick == "rest" {
		rest = true
	} else {
		seen := map[string]bool{}
		for _, item := range listOf(pick) {
			if str, ok := item.(string); ok && str != "" && str != "rest" && !seen[str] {
				seen[str] = true
				ids = append(ids, str)
			}
		}
	}
	plan := objOf(s["dayPlan"])
	if plan == nil {
		plan = map[string]any{}
		s["dayPlan"] = plan
	}
	if rest {
		plan[iso] = "rest"
	} else if len(ids) > 0 {
		plan[iso] = ids[0]
	} else {
		delete(plan, iso)
	}
	if len(ids) > 1 {
		lists := objOf(s["dayPlanIds"])
		if lists == nil {
			lists = map[string]any{}
			s["dayPlanIds"] = lists
		}
		raw := make([]any, len(ids))
		for i, id := range ids {
			raw[i] = id
		}
		lists[iso] = raw
	} else if lm := objOf(s["dayPlanIds"]); lm != nil {
		delete(lm, iso)
	}
	tidyDayPlanIds(s)
}
