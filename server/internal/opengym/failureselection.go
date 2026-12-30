// Which of an exercise's sets are planned to failure (failure-selection.ts).
// A slot says it two ways: the flag `lastToFailure: true` ("Last set to
// failure", v1.4.2) and `failureSets`, which names more than the last set:
// 'all', or the 1-based numbers of the sets to take there. They never ride
// together: the sheet writes the flag for "last" and `failureSets` for
// everything else, and a plan that says neither plans none. Reading is
// tolerant: data from an import is cleaned, never thrown at.
package opengym

import (
	"math"
	"sort"
)

// failureMaxRows is the most rows one exercise can plan; a set number above
// it is junk from a hand-edited file.
const failureMaxRows = 50

// failureSelection is the plan's selection, cleaned: kind "all" or "last",
// or the ascending set numbers (an empty selection is none).
type failureSelection struct {
	kind string
	sets []int
}

// failureSetsOf is failure-selection.ts failureSetsOf: `failureSets` wins
// over a `lastToFailure` left beside it.
func failureSetsOf(cfg any) failureSelection {
	sm := objOf(cfg)
	var value any
	if sm != nil {
		if v, ok := sm["failureSets"]; ok && v != nil {
			value = v
		} else if jsStrictBool(sm["lastToFailure"]) {
			value = "last"
		}
	}
	switch v := value.(type) {
	case string:
		if v == "all" || v == "last" {
			return failureSelection{kind: v}
		}
	case []any:
		var sets []int
		seen := map[int]bool{}
		for _, item := range v {
			if f, ok := numStrict(item); ok && f == math.Trunc(f) && f >= 1 && f <= failureMaxRows {
				if n := int(f); !seen[n] {
					seen[n] = true
					sets = append(sets, n)
				}
			}
		}
		sort.Ints(sets)
		return failureSelection{sets: sets}
	}
	return failureSelection{}
}

// hasFailurePlan is failure-selection.ts hasFailurePlan: true when the plan
// takes at least one set to failure.
func hasFailurePlan(cfg any) bool {
	s := failureSetsOf(cfg)
	return s.kind != "" || len(s.sets) > 0
}

// failureSetSelected is failure-selection.ts failureSetSelected: is set
// `index` (0-based) of `count` planned to failure? "Last" follows the count
// as it is.
func failureSetSelected(cfg any, index, count int) bool {
	if index < 0 || index >= count {
		return false
	}
	s := failureSetsOf(cfg)
	if s.kind == "all" {
		return true
	}
	if s.kind == "last" {
		return index == count-1
	}
	for _, n := range s.sets {
		if n == index+1 {
			return true
		}
	}
	return false
}

// failureSuffix is failure-selection.ts failureSuffix: "+" when every one of
// `count` sets goes to failure, "(+)" when only some do, "" when none.
func failureSuffix(cfg any, count int) string {
	if count <= 0 {
		return ""
	}
	some, all := false, true
	for i := 0; i < count; i++ {
		if failureSetSelected(cfg, i, count) {
			some = true
		} else {
			all = false
		}
	}
	if !some {
		return ""
	}
	if all {
		return "+"
	}
	return "(+)"
}

// failureFieldsOf is failure-selection.ts failureFieldsOf: the fields a slot
// stores for a selection — the flag for "last", `failureSets` for the rest,
// nothing for none.
func failureFieldsOf(selection any, count int) map[string]any {
	if count <= 0 {
		count = failureMaxRows
	}
	out := map[string]any{}
	if s, ok := selection.(string); ok {
		switch s {
		case "last":
			out["lastToFailure"] = true
			return out
		case "all":
			out["failureSets"] = "all"
			return out
		}
		return out
	}
	var sets []any
	for _, item := range listOf(selection) {
		if f, ok := numStrict(item); ok && f == math.Trunc(f) && f >= 1 && f <= float64(count) {
			sets = append(sets, item)
		}
	}
	if len(sets) > 0 {
		out["failureSets"] = sets
	}
	return out
}
