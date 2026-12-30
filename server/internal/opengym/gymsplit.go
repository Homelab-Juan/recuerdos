// Numbers per gym and per machine brand (gym-split.js, #988, idea by
// RobinRHL, the brand-as-label design from lodepav's write-up in that issue).
//
// The same cable row is 15 kg in one gym and 10 in the other: different
// pulleys, different brands. With one history for both, "last time" and the
// next weight are wrong in one of the two gyms every single time. An exercise
// can therefore be split (Exercise → Per gym):
//
//	S.exGym = { [exId]: { split: true, brands: { [gymId]: 'Life Fitness' }, _ts } }
//
// a stamped map (sync-merge STAMPED_MAPS), so each exercise's choice syncs on
// its own. A gym is an equipment profile, the one a session runs at is
// `active.gym` and every saved workout keeps it (`w.gym`, #808). A split
// exercise also keeps the brand it was done on with each logged entry
// (`entry.brand`).
//
// Reading back, for a split exercise, only the sessions that match where you
// are now count, so "last time", the rows a session opens with and the
// progression all follow the gym:
//   - an entry with a brand matches the same brand, at any gym (same brand,
//     same machine);
//   - an entry without one matches the same gym;
//   - an entry with a brand but none set now matches the same gym (the brand
//     went, the gym stayed).
//
// When nothing matches yet, the sessions with no gym at all (logged before any
// gym existed) stand in, so a split does not throw away the history from
// before it. Another gym's or another brand's sessions never do: a first visit
// starts from the plan, as a new exercise would.
//
// An exercise that is not split reads everything, exactly as before; nothing
// here runs for it.
//
// The per-(workouts, exercise, place) cache is upstream's WeakMap for a long
// render; the server recomputes — one request never asks twice.
package opengym

import (
	"regexp"
	"strings"
)

// brandMax is gym-split.js BRAND_MAX.
const brandMax = 40

var brandSpaceRE = regexp.MustCompile(`\s+`)

// cleanBrand is gym-split.js cleanBrand: the brand as typed, tidied: trimmed,
// inner spaces folded, at most BRAND_MAX characters.
func cleanBrand(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = brandSpaceRE.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > brandMax {
		s = string(r[:brandMax])
	}
	return s
}

// sameBrand is gym-split.js sameBrand: compared without case: "life fitness"
// and "Life Fitness" are one machine.
func sameBrand(a, b any) bool {
	return strings.ToLower(cleanBrand(a)) == strings.ToLower(cleanBrand(b))
}

// exGymEntry is gym-split.js entryOf: one exercise's split choice, or nil.
func exGymEntry(S any, exID string) map[string]any {
	return objOf(objOf(objOf(S)["exGym"])[exID])
}

// isGymSplit is gym-split.js isGymSplit: whether this exercise keeps its
// numbers per gym.
func isGymSplit(S any, exID string) bool {
	e := exGymEntry(S, exID)
	return e != nil && jsStrictBool(e["split"])
}

// brandAt is gym-split.js brandAt: the brand this exercise is done on at gym
// `gymId`, or "" when it has none.
func brandAt(S any, exID string, gymID any) string {
	if gymID == nil {
		return ""
	}
	e := exGymEntry(S, exID)
	if e == nil {
		return ""
	}
	b := objOf(e["brands"])
	if b == nil {
		return ""
	}
	return cleanBrand(b[gymKey(gymID)])
}

// gymKey is the map-key form of a gym id (numbers and strings both key the
// same gym).
func gymKey(gymID any) string {
	if s, ok := gymID.(string); ok {
		return s
	}
	return str(gymID)
}

// currentGymId is gym-split.js currentGymId: the gym the numbers are read for:
// the running session's, else the active profile. nil for neither.
func currentGymId(S any) any {
	sm := objOf(S)
	if active := objOf(sm["active"]); active != nil {
		if gym := objOf(active["gym"]); gym != nil && gym["id"] != nil {
			return gym["id"]
		}
	}
	if v := sm["activeEquipId"]; v != nil {
		return v
	}
	return nil
}

// gymCtx is gym-split.js contextOf's answer: where a split exercise is being
// done now.
type gymCtx struct {
	Gym   any
	Brand string
}

// contextOf is gym-split.js contextOf: where a split exercise is being done
// now.
func contextOf(S any, exID string) gymCtx {
	gym := currentGymId(S)
	return gymCtx{Gym: gym, Brand: brandAt(S, exID, gym)}
}

// withExGym is gym-split.js withExGym: S.exGym with `patch` ({split, brand,
// gymId}) applied to one exercise, stamped. A brand is set for `gymId`; an
// empty one is removed. Never mutates `map`. `split`/`brand` are nil for
// "not in the patch".
func withExGym(m map[string]any, exID string, split any, brand any, gymID any, now int64) map[string]any {
	all := map[string]any{}
	for k, v := range objOf(m) {
		all[k] = v
	}
	cur := objOf(all[exID])
	if cur == nil {
		cur = map[string]any{}
	}
	brands := map[string]any{}
	for k, v := range objOf(cur["brands"]) {
		brands[k] = v
	}
	if brand != nil && gymID != nil {
		b := cleanBrand(brand)
		if b != "" {
			brands[gymKey(gymID)] = b
		} else {
			delete(brands, gymKey(gymID))
		}
	}
	splitOut := cur["split"] == true
	if split != nil {
		splitOut = split == true
	}
	next := map[string]any{"split": splitOut, "_ts": float64(now)}
	if len(brands) > 0 {
		next["brands"] = brands
	}
	all[exID] = next
	return all
}

// entryCtx is gym-split.js entryContext: where a saved entry was done; either
// may be nil/”.
type entryCtx struct {
	Gym   any
	Brand string
}

func entryContext(w, en any) entryCtx {
	wm := objOf(w)
	gym := any(nil)
	if wm != nil {
		if g := objOf(wm["gym"]); g != nil && g["id"] != nil {
			gym = g["id"]
		}
	}
	return entryCtx{Gym: gym, Brand: cleanBrand(objOf(en)["brand"])}
}

// matchesContext is gym-split.js matchesContext: whether a saved entry counts
// for a split exercise done at `ctx` (see the rules above).
func matchesContext(ec entryCtx, ctx gymCtx) bool {
	if ec.Brand != "" && ctx.Brand != "" {
		return sameBrand(ec.Brand, ctx.Brand)
	}
	return ec.Gym != nil && gymKey(ec.Gym) == gymKey(ctx.Gym)
}

// unlabelled is gym-split.js unlabelled: an entry from before any gym
// existed.
func unlabelled(c entryCtx) bool { return c.Gym == nil && c.Brand == "" }

// gymSplitView is gym-split.js gymSplitView: S as a split exercise sees it
// from where it is done now: the workouts with that exercise's entries from
// other gyms or brands taken out (the workouts themselves and every other
// exercise left as they are). S itself for an exercise that is not split, or
// when there are no workouts.
func gymSplitView(S any, exID string) any {
	sm := objOf(S)
	if !isGymSplit(S, exID) || listOf(sm["workouts"]) == nil || len(listOf(sm["workouts"])) == 0 {
		return S
	}
	ctx := contextOf(S, exID)
	workouts := listOf(sm["workouts"])
	has := func(w any) bool {
		for _, e := range listOf(objOf(w)["entries"]) {
			if em := objOf(e); em != nil && str(em["id"]) == exID {
				return true
			}
		}
		return false
	}
	anyMatch := false
	for _, w := range workouts {
		if !has(w) {
			continue
		}
		for _, e := range listOf(objOf(w)["entries"]) {
			em := objOf(e)
			if em != nil && str(em["id"]) == exID && matchesContext(entryContext(w, em), ctx) {
				anyMatch = true
				break
			}
		}
		if anyMatch {
			break
		}
	}
	keep := func(w, e any) bool {
		c := entryContext(w, e)
		if anyMatch {
			return matchesContext(c, ctx)
		}
		return unlabelled(c)
	}
	outWorkouts := make([]any, 0, len(workouts))
	changed := false
	for _, w := range workouts {
		wm := objOf(w)
		entries := listOf(wm["entries"])
		if !has(w) {
			outWorkouts = append(outWorkouts, w)
			continue
		}
		var kept []any
		for _, e := range entries {
			if em := objOf(e); em != nil && str(em["id"]) == exID && !keep(w, e) {
				changed = true
				continue
			}
			kept = append(kept, e)
		}
		if len(kept) == len(entries) {
			outWorkouts = append(outWorkouts, w)
			continue
		}
		nw := map[string]any{}
		for k, v := range wm {
			nw[k] = v
		}
		nw["entries"] = kept
		outWorkouts = append(outWorkouts, nw)
	}
	if !changed {
		return S
	}
	out := map[string]any{}
	for k, v := range sm {
		out[k] = v
	}
	out["workouts"] = outWorkouts
	return out
}

// splitLabel is gym-split.js splitLabel: the line a split exercise shows in a
// workout: "Big gym · Life Fitness", or "" when not split.
func splitLabel(S any, exID, gymName string) string {
	if !isGymSplit(S, exID) {
		return ""
	}
	ctx := contextOf(S, exID)
	var parts []string
	if gymName != "" {
		parts = append(parts, gymName)
	}
	if ctx.Brand != "" {
		parts = append(parts, ctx.Brand)
	}
	return strings.Join(parts, " · ")
}

// placeKey is gym-split.js placeKey: the key a saved entry's place goes by in
// a chooser: its brand, else its gym, or "" for none.
func placeKey(w, en any) string {
	c := entryContext(w, en)
	if c.Brand != "" {
		return "b:" + strings.ToLower(c.Brand)
	}
	if c.Gym != nil {
		return "g:" + gymKey(c.Gym)
	}
	return ""
}

// placesOf is gym-split.js placesOf: every place an exercise was done at,
// newest first: [{key, label, n}], a brand by its name and a gym by the name
// the workout saved. For the "All gyms" chooser of an exercise's history.
func placesOf(S any, exID string) []map[string]any {
	var order []string
	byKey := map[string]map[string]any{}
	workouts := listOf(objOf(S)["workouts"])
	for i := len(workouts) - 1; i >= 0; i-- {
		w := workouts[i]
		wm := objOf(w)
		for _, en := range listOf(wm["entries"]) {
			em := objOf(en)
			if em == nil || str(em["id"]) != exID {
				continue
			}
			key := placeKey(w, en)
			if key == "" {
				continue
			}
			if got, ok := byKey[key]; ok {
				got["n"] = num0(got["n"]) + 1
				continue
			}
			label := cleanBrand(em["brand"])
			if label == "" {
				label = strings.TrimSpace(str(objOf(wm["gym"])["name"]))
			}
			byKey[key] = map[string]any{"key": key, "label": label, "n": float64(1)}
			order = append(order, key)
		}
	}
	out := make([]map[string]any, 0, len(order))
	for _, key := range order {
		out = append(out, byKey[key])
	}
	return out
}

// onlyPlace is gym-split.js onlyPlace: S with only the entries of `exId` done
// at place `key` (placesOf); S itself for no key.
func onlyPlace(S any, exID, key string) any {
	sm := objOf(S)
	if key == "" || listOf(sm["workouts"]) == nil {
		return S
	}
	workouts := make([]any, 0)
	for _, w := range listOf(sm["workouts"]) {
		wm := objOf(w)
		entries := listOf(wm["entries"])
		if !hasEntryOf(entries, exID) {
			workouts = append(workouts, w)
			continue
		}
		var kept []any
		for _, e := range entries {
			if em := objOf(e); em != nil && str(em["id"]) == exID && placeKey(w, e) != key {
				continue
			}
			kept = append(kept, e)
		}
		nw := map[string]any{}
		for k, v := range wm {
			nw[k] = v
		}
		nw["entries"] = kept
		workouts = append(workouts, nw)
	}
	out := map[string]any{}
	for k, v := range sm {
		out[k] = v
	}
	out["workouts"] = workouts
	return out
}

func hasEntryOf(entries []any, exID string) bool {
	for _, e := range entries {
		if em := objOf(e); em != nil && str(em["id"]) == exID {
			return true
		}
	}
	return false
}
