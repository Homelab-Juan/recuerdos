// Calisthenics ladders (1.4.5, gm-builder): chains of bodyweight exercises
// from easier to harder, so "harder variation" (progression) has a name. The
// `ladder` progression rule climbs the reps of a rung to the top of its range,
// then names the next rung; the workout offers to swap it into the routine
// with one tap.
//
// The built-in chains are our own picks from our own catalogue, easiest first.
// Their names are English source strings looked up through t() in the UI; the
// server only ever names ids.
//
// Your own chains: S.ladders = [{ id, name, steps: [exerciseId, …] }], one
// whole setting (sync-merge: the last change wins whole), at most OWN_MAX
// chains of STEPS_MAX rungs. An exercise in one of your chains follows yours
// first, so you can reorder a built-in one by making your own copy.
package opengym

import (
	"regexp"
	"strings"
)

const (
	stepsMax = 12
	ownMax   = 24
	nameMax  = 40
)

// ladder is one chain: an id, a name and its rungs, easiest first.
type ladder struct {
	ID    string   `json:"id"`
	Name  string   `json:"name,omitempty"`
	Steps []string `json:"steps"`
	Own   bool     `json:"own,omitempty"`
}

var ladderIDRE = regexp.MustCompile(`^[a-z0-9_-]{1,40}$`)

// ladders is ladders.js LADDERS: the built-in chains, every rung a catalogue
// exercise (a rung the catalogue does not have is dropped, as upstream's map
// filter does).
var ladders = func() []ladder {
	raw := []ladder{
		// Wall, incline, knees, the floor, then narrow, archer and one arm.
		{ID: "push-up", Steps: []string{"0659", "0493", "3211", "0662", "0283", "3294", "0725"}},
		// Rows under a bar, help from a band, the slow way down, chin-up, pull-up, archer, one arm.
		{ID: "pull-up", Steps: []string{"0499", "0970", "4725", "1326", "0652", "3293", "0638"}},
		// Bench dips with bent knees, dips on bars, on rings, then the Korean dip.
		{ID: "dip", Steps: []string{"0129", "0814", "0251", "0677", "3288"}},
		// Squat, split squat, a pistol with support, to a box, the full pistol, the shrimp.
		{ID: "squat", Steps: []string{"1197", "0781", "1762", "2984", "1759", "3366"}},
		// Glute bridge to one leg, hip thrust to one leg, then the Nordic curl.
		{ID: "hinge", Steps: []string{"2471", "2475", "2072", "2071", "7746"}},
		// Plank, hollow hold, hanging knee raise, hanging leg raise, L-sit, dragon flag.
		{ID: "core", Steps: []string{"0463", "1246", "9819", "0472", "3419", "4058"}},
		// Pike push-up, feet up on a bench, wall walks, a handstand, handstand push-up.
		{ID: "handstand", Steps: []string{"2921", "2831", "5234", "3302", "0471"}},
	}
	out := make([]ladder, 0, len(raw))
	for _, l := range raw {
		var steps []string
		for _, id := range l.Steps {
			if _, ok := lookupExercise(id); ok {
				steps = append(steps, id)
			}
		}
		l.Steps = steps
		out = append(out, l)
	}
	return out
}()

var ladderCleanRE = regexp.MustCompile(`[\x00-\x1f\x7f]`)
var ladderSpaceRE = regexp.MustCompile(`\s+`)

// cleanLadderName is ladders.js clean: a typed name tidied — trimmed, single
// spaces, at most NAME_MAX; ” for none.
func cleanLadderName(v any) string {
	s := str(v)
	s = ladderCleanRE.ReplaceAllString(s, " ")
	s = ladderSpaceRE.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s) // the app's \s+ covers Unicode space; unicode.IsSpace is that set
	r := []rune(s)
	if len(r) > nameMax {
		s = string(r[:nameMax])
	}
	return s
}

// ownLadders is ladders.js ownLadders: your own chains, cleaned: a name, 2 to
// STEPS_MAX distinct steps, a usable id.
func ownLadders(S any) []ladder {
	var out []ladder
	seen := map[string]bool{}
	for _, item := range listOf(objOf(S)["ladders"]) {
		l := objOf(item)
		if l == nil {
			continue
		}
		id, ok := l["id"].(string)
		if !ok || !ladderIDRE.MatchString(id) {
			continue
		}
		uniq := map[string]bool{}
		var steps []string
		for _, s := range listOf(l["steps"]) {
			if v, ok := s.(string); ok && v != "" && !uniq[v] {
				uniq[v] = true
				steps = append(steps, v)
				if len(steps) >= stepsMax {
					break
				}
			}
		}
		if len(steps) < 2 || seen[id] {
			continue
		}
		seen[id] = true
		name := cleanLadderName(l["name"])
		if name == "" {
			name = "Ladder"
		}
		out = append(out, ladder{ID: id, Name: name, Steps: steps, Own: true})
		if len(out) >= ownMax {
			break
		}
	}
	return out
}

// allLadders is ladders.js allLadders: every chain: yours first, then the
// built-in ones.
func allLadders(S any) []ladder {
	out := ownLadders(S)
	return append(out, ladders...)
}

// ladderAt is one chain an exercise is a rung of, and where.
type ladderAt struct {
	Ladder ladder
	Index  int
}

// ladderOf is ladders.js ladderOf: the chain an exercise is a rung of (yours
// first) and where; nil when it is in none.
func ladderOf(S any, exID string) *ladderAt {
	for _, l := range allLadders(S) {
		for i, id := range l.Steps {
			if id == exID {
				return &ladderAt{Ladder: l, Index: i}
			}
		}
	}
	return nil
}

// nextRung is ladders.js nextRung: the next rung up from `exId`, or "" at the
// top or outside any chain.
func nextRung(S any, exID string) string {
	at := ladderOf(S, exID)
	if at == nil || at.Index >= len(at.Ladder.Steps)-1 {
		return ""
	}
	return at.Ladder.Steps[at.Index+1]
}

// prevRung is ladders.js prevRung: the rung below, or "".
func prevRung(S any, exID string) string {
	at := ladderOf(S, exID)
	if at == nil || at.Index <= 0 {
		return ""
	}
	return at.Ladder.Steps[at.Index-1]
}

// reachedRung is ladders.js reachedRung: the highest rung of `ladder` you
// logged a done set of: its index, or -1 for none yet.
func reachedRung(S any, l ladder) int {
	sm := objOf(S)
	done := map[string]bool{}
	if sm != nil {
		for _, w := range listOf(sm["workouts"]) {
			for _, e := range listOf(objOf(w)["entries"]) {
				em := objOf(e)
				if em == nil || str(em["id"]) == "" {
					continue
				}
				for _, s := range listOf(em["sets"]) {
					if jsTruth(objOf(s)["done"]) {
						done[str(em["id"])] = true
						break
					}
				}
			}
		}
	}
	top := -1
	for i, id := range l.Steps {
		if done[id] {
			top = i
		}
	}
	return top
}

// saveLadder is ladders.js saveLadder: saves (adds or replaces by id) one of
// your chains in a state draft; false for a chain that does not hold (fewer
// than two steps, or the list full). The saved chain is returned.
func saveLadder(s map[string]any, id any, name any, steps any, now int64) (ladder, bool) {
	lid, ok := id.(string)
	if !ok || !ladderIDRE.MatchString(lid) {
		lid = "l" + base36Now(now) + rand36(4)
	}
	list := ownLadders(s)
	uniq := map[string]bool{}
	var clean []string
	for _, st := range listOf(steps) {
		if v, ok := st.(string); ok && v != "" && !uniq[v] {
			uniq[v] = true
			clean = append(clean, v)
			if len(clean) >= stepsMax {
				break
			}
		}
	}
	if len(clean) < 2 {
		return ladder{}, false
	}
	next := ladder{ID: lid, Name: orLadder(cleanLadderName(name)), Steps: clean}
	at := -1
	for i, l := range list {
		if l.ID == lid {
			at = i
			break
		}
	}
	if at >= 0 {
		list[at] = next
	} else if len(list) < ownMax {
		list = append(list, next)
	} else {
		return ladder{}, false
	}
	out := make([]any, 0, len(list))
	for _, l := range list {
		out = append(out, map[string]any{"id": l.ID, "name": l.Name, "steps": strListSteps(l.Steps)})
	}
	s["ladders"] = out
	return next, true
}

// orLadder is the app's `|| 'Ladder'`.
func orLadder(name string) string {
	if name == "" {
		return "Ladder"
	}
	return name
}

func strListSteps(vs []string) []any {
	out := make([]any, len(vs))
	for i, s := range vs {
		out[i] = s
	}
	return out
}

// deleteLadder is ladders.js deleteLadder: removes one of your chains; the key
// goes with it when the last one left.
func deleteLadder(s map[string]any, id string) {
	var out []any
	had := false
	for _, item := range listOf(s["ladders"]) {
		l := objOf(item)
		if l == nil || str(l["id"]) == id {
			continue
		}
		had = true
		out = append(out, item)
	}
	if len(out) > 0 {
		s["ladders"] = out
	} else if had {
		delete(s, "ladders")
	}
}
