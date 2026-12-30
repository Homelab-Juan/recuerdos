// Favourite exercises (issue #6): a personal shortlist that floats to the top
// of the picker, the Library and the muscle explorer so building a routine
// takes fewer scrolls.
//
// Stored as a flat id list in synced state (S.favEx) — catalogue or custom ids
// alike. It is personal, so it stays out of shared plan bundles on purpose.
// Profiles written before the field existed simply have no list, hence every
// reader tolerates undefined.
package opengym

// favIds is favourites.js favIds: the profile's favourite ids, in stored
// order; nil for a profile that has never set one.
func favIds(S any) []string {
	var out []string
	for _, item := range listOf(objOf(S)["favEx"]) {
		if s, ok := item.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

// isFav is favourites.js isFav.
func isFav(S any, id string) bool {
	for _, f := range favIds(S) {
		if f == id {
			return true
		}
	}
	return false
}

// sortFavouritesFirst is favourites.js sortFavouritesFirst: favourites first,
// everything else after — both halves keep the order they came in, so a list
// that is already sorted by name (or by usage) stays that way within each
// half. Not imported by the tools (the picker sorts client-side); ported with
// the module because list_favourites' order contract mirrors it.
func sortFavouritesFirst(list []string, S any) []string {
	fav := map[string]bool{}
	for _, f := range favIds(S) {
		fav[f] = true
	}
	if len(fav) == 0 {
		return list
	}
	var out []string
	for _, id := range list {
		if fav[id] {
			out = append(out, id)
		}
	}
	for _, id := range list {
		if !fav[id] {
			out = append(out, id)
		}
	}
	return out
}

// usageOf is favourites.js usageOf: how often each exercise sits in a routine
// or a logged workout: id -> count.
func usageOf(S any) map[string]int {
	u := map[string]int{}
	sm := objOf(S)
	for _, r := range listOf(sm["routines"]) {
		for _, e := range listOf(objOf(r)["ex"]) {
			if id := str(objOf(e)["id"]); id != "" {
				u[id]++
			}
		}
	}
	for _, w := range listOf(sm["workouts"]) {
		for _, e := range listOf(objOf(w)["entries"]) {
			if id := str(objOf(e)["id"]); id != "" {
				u[id]++
			}
		}
	}
	return u
}
