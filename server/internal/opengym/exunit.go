// A weight unit per exercise (#657): lb dumbbells next to kg barbell plates in
// the same gym.
//
// Storage does not move. Every weight in state stays in the profile's unit
// (S.unit), so the workouts, the stats, the records, the sync, the API, the
// MCP server, the Coach and the CSV export read exactly the numbers they
// always read. An exercise can be pinned to the other unit (S.exUnit[id] = {
// unit, _ts }, a stamped map like S.dbLoad), and then it is shown and typed in
// that unit.
//
// The conversion sits at the edge. exView(S, id) is the state as that exercise
// sees it: the unit swapped and the exercise's own weights converted exactly
// (units.js convertExact), everything else untouched. The helpers that build,
// progress and plate-load a lift take any state, so they run on the view
// unchanged and land on the pinned unit's grid. What comes out goes back
// through the stored* helpers, in the profile's unit: 45 lb is stored as
// 20.4117 kg and shows 45 lb again. A number that was shown and not changed is
// kept as it was stored, so opening and saving never moves it by a rounding.
//
// An exercise that is not pinned, or pinned to the profile's own unit, gets
// the state itself back from every helper here: nothing changes for it.
//
// The state-walking family (mapSetWeights, mapTargetWeights, mapEntryWeights)
// is units.js's; ex-unit.js is the only caller, so it lives here.
package opengym

import "math"

// convFn converts one weight (and the stored value it came from, when the
// caller has one) between two units. A converter that has no "old" to keep
// ignores the second argument.
type convFn func(v, old any) any

// unitPair is the { from, to } ex-unit.js passes around.
type unitPair struct{ from, to string }

// numEq is JS === between two numbers (a non-number is never equal to one).
func numEq(a, b any) bool {
	fa, oka := num(a)
	fb, okb := num(b)
	return oka && okb && fa == fb
}

// isFiniteNum is JS Number.isFinite(Number(v)).
func isFiniteNum(v any) bool {
	f, ok := num(v)
	return ok && f == f && !math.IsInf(f, 0)
}

// profileUnit is ex-unit.js profileUnit: the profile's unit.
func profileUnit(S any) string {
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		return "lb"
	}
	return "kg"
}

// exUnitOf is ex-unit.js exUnitOf: the unit this exercise is shown and typed
// in: its pin, else the profile's.
func exUnitOf(S any, exId string) string {
	if u := exUnitPin(S, exId); u != "" {
		return u
	}
	return profileUnit(S)
}

// exConverted is ex-unit.js exConverted: whether this exercise reads its
// weights in a unit other than the profile's.
func exConverted(S any, exId string) bool {
	return exUnitOf(S, exId) != profileUnit(S)
}

// withExUnit is ex-unit.js withExUnit: the map with the exercise pinned to
// `unit`, or back on the profile's (nil unit). The way back is a stamped null
// rather than a deleted key, so it wins a sync against the other device's pin.
func withExUnit(m map[string]any, exId, unit string, now int64) map[string]any {
	out := copyMap(m)
	if out == nil {
		out = map[string]any{}
	}
	var u any
	if unit == "kg" || unit == "lb" {
		u = unit
	}
	out[exId] = map[string]any{"unit": u, "_ts": float64(now)}
	return out
}

// shownWeight is ex-unit.js shownWeight: a stored weight (profile unit) as
// the exercise shows it.
func shownWeight(S any, exId string, w any) any {
	if !exConverted(S, exId) {
		return w
	}
	return convertExact(w, profileUnit(S), exUnitOf(S, exId), exactViewPlaces)
}

// backOf is ex-unit.js backOf: back from the exercise's unit to the profile's.
// `old` is the stored number the shown one came from, when there is one:
// unchanged on screen, it is kept to the last place.
func backOf(from, to string) convFn {
	return func(v, old any) any {
		fv, ok := num(v)
		if v == nil || v == "" || !ok || !isFiniteNum(v) {
			return v
		}
		if old != nil && isFiniteNum(old) && numEq(convertExact(old, to, from, exactViewPlaces), fv) {
			return old
		}
		return convertExact(fv, from, to, exactStorePlaces)
	}
}

// backIncOf is ex-unit.js backIncOf: an increment back to the profile's unit,
// on the other unit's usual step rather than converted to the gram.
func backIncOf(from, to string) convFn {
	return func(v, old any) any {
		fv, ok := num(v)
		if !ok || !(fv > 0) {
			return v
		}
		if old != nil && numEq(convertStep(old, to, from, exactViewPlaces), fv) {
			return old
		}
		return convertStep(fv, from, to, exactStorePlaces)
	}
}

// storedWeight is ex-unit.js storedWeight: a weight typed or stepped in the
// exercise's unit, as it is stored (profile unit).
func storedWeight(S any, exId string, v, old any) any {
	if !exConverted(S, exId) {
		return v
	}
	return backOf(exUnitOf(S, exId), profileUnit(S))(v, old)
}

// viewFns is ex-unit.js viewFns: the exact converters into the exercise's
// unit, plus the pair they run on.
func viewFns(S any, exId string) (convFn, convFn, unitPair) {
	from, to := profileUnit(S), exUnitOf(S, exId)
	c := func(v, _ any) any { return convertExact(v, from, to, exactViewPlaces) }
	inc := func(v, _ any) any { return convertStep(v, from, to, exactViewPlaces) }
	return c, inc, unitPair{from: from, to: to}
}

// storeFns is ex-unit.js storeFns: the back converters, from the exercise's
// unit to the profile's.
func storeFns(S any, exId string) (convFn, convFn, unitPair) {
	from, to := exUnitOf(S, exId), profileUnit(S)
	return backOf(from, to), backIncOf(from, to), unitPair{from: from, to: to}
}

/* ---------- the units.js state-walking family ---------- */

// mapSetWeights is units.js mapSetWeights: one set row with every weight
// through `c` (its sides and drops too), `prev` the stored row a number was
// shown from so an untouched one is kept as it was.
func mapSetWeights(set any, c convFn, prev any) any {
	m := objOf(set)
	if m == nil {
		return set
	}
	p := objOf(prev)
	out := copyMap(m)
	if isSideSet(set) {
		sides := map[string]any{}
		for _, side := range []string{"L", "R"} {
			var sp any
			if p != nil {
				sp = objOf(p["sides"])[side]
			}
			sides[side] = mapSetWeights(objOf(m["sides"])[side], c, sp)
		}
		out["sides"] = sides
		return syncSideAggregate(out)
	}
	if m["w"] != nil {
		var pw any
		if p != nil {
			pw = p["w"]
		}
		out["w"] = c(m["w"], pw)
	}
	if drops, ok := m["drops"].([]any); ok {
		outDrops := make([]any, 0, len(drops))
		var prevDrops []any
		if p != nil {
			prevDrops, _ = p["drops"].([]any)
		}
		for i, d := range drops {
			dm := objOf(d)
			if dm == nil {
				outDrops = append(outDrops, d)
				continue
			}
			var pw any
			if i < len(prevDrops) {
				pw = objOf(prevDrops[i])["w"]
			}
			nd := copyMap(dm)
			nd["w"] = c(dm["w"], pw)
			outDrops = append(outDrops, nd)
		}
		out["drops"] = outDrops
	}
	return out
}

// mapTargetWeights is units.js mapTargetWeights: a session target (a routine
// slot) with every weight through `c` and every increment through `cInc`.
// `units`, when the caller knows them, also carries a training max's unit
// (`tmU`) along, and first puts right a TM an older app left in the old unit.
func mapTargetWeights(cfg any, c, cInc convFn, prev any, units *unitPair) any {
	m := objOf(cfg)
	if m == nil {
		return cfg
	}
	p := objOf(prev)
	if p == nil {
		p = map[string]any{}
	}
	out := copyMap(m)
	if num0(m["tm"]) > 0 {
		stale := units != nil && (str(m["tmU"]) == "kg" || str(m["tmU"]) == "lb") && str(m["tmU"]) != units.from
		tmInc := m["tmInc"]
		if stale && num0(tmInc) > 0 {
			tmInc = convertStep(tmInc, str(m["tmU"]), units.from)
		}
		tmv := m["tm"]
		var ptm any
		if stale {
			tmv = convertWeight(tmv, str(m["tmU"]), units.from)
		} else {
			ptm = p["tm"]
		}
		out["tm"] = c(tmv, ptm)
		if num0(tmInc) > 0 {
			var pInc any
			if !stale {
				pInc = p["tmInc"]
			}
			out["tmInc"] = cInc(tmInc, pInc)
		}
		if units != nil && (str(m["tmU"]) == "kg" || str(m["tmU"]) == "lb") {
			out["tmU"] = units.to
		}
	} else if num0(m["tmInc"]) > 0 {
		out["tmInc"] = cInc(m["tmInc"], p["tmInc"])
	}
	// The weight each row of a training-max or % back-off session was planned at.
	if rw, ok := m["rowWeights"].([]any); ok {
		outRW := make([]any, 0, len(rw))
		var prevRW []any
		if p2, ok2 := p["rowWeights"].([]any); ok2 {
			prevRW = p2
		}
		for i, w := range rw {
			nw := w
			if num0(w) > 0 {
				var pw any
				if i < len(prevRW) {
					pw = prevRW[i]
				}
				nw = c(w, pw)
			}
			outRW = append(outRW, nw)
		}
		out["rowWeights"] = outRW
	}
	if m["weight"] != nil {
		out["weight"] = c(m["weight"], p["weight"])
	}
	// A per-exercise increment is a load too — 2.5 kg is 5 lb, not 2.5 lb.
	if num0(m["inc"]) > 0 && (m["mode"] == nil || str(m["mode"]) == "reps") {
		out["inc"] = cInc(m["inc"], p["inc"])
	}
	// The step a session's back-off sets were built with is that same increment.
	if num0(m["backoffStep"]) > 0 {
		out["backoffStep"] = cInc(m["backoffStep"], p["backoffStep"])
	}
	if warm, ok := m["warmup"].([]any); ok {
		outWarm := make([]any, 0, len(warm))
		var prevWarm []any
		if p2, ok2 := p["warmup"].([]any); ok2 {
			prevWarm = p2
		}
		for i, w := range warm {
			wm := objOf(w)
			if wm == nil || wm["weight"] == nil {
				outWarm = append(outWarm, w)
				continue
			}
			var pw any
			if i < len(prevWarm) {
				pw = objOf(prevWarm[i])["weight"]
			}
			nw := copyMap(wm)
			nw["weight"] = c(wm["weight"], pw)
			outWarm = append(outWarm, nw)
		}
		out["warmup"] = outWarm
	}
	// A pyramid's own weight per set; 0 ("no plan for this set") stays 0.
	if pwArr, ok := m["pyramidWeight"].([]any); ok {
		outPW := make([]any, 0, len(pwArr))
		var prevPW []any
		if p2, ok2 := p["pyramidWeight"].([]any); ok2 {
			prevPW = p2
		}
		for i, w := range pwArr {
			nw := w
			if num0(w) > 0 {
				var pw any
				if i < len(prevPW) {
					pw = prevPW[i]
				}
				nw = c(w, pw)
			}
			outPW = append(outPW, nw)
		}
		out["pyramidWeight"] = outPW
	}
	return out
}

// mapEntryWeights is units.js mapEntryWeights: a session entry with its top
// weight, target, plan and sets through `c`/`cInc`.
func mapEntryWeights(e any, c, cInc convFn, prev any, units *unitPair) any {
	m := objOf(e)
	if m == nil {
		return e
	}
	p := objOf(prev)
	if p == nil {
		p = map[string]any{}
	}
	out := copyMap(m)
	if m["topW"] != nil {
		out["topW"] = c(m["topW"], p["topW"])
	}
	if m["target"] != nil {
		out["target"] = mapTargetWeights(m["target"], c, cInc, p["target"], units)
	}
	// The plan the entry was built from (session-start.js) carries the routine's
	// weight too.
	if m["planned"] != nil {
		out["planned"] = mapTargetWeights(m["planned"], c, cInc, p["planned"], units)
	}
	if sets, ok := m["sets"].([]any); ok {
		outSets := make([]any, 0, len(sets))
		var prevSets []any
		if p2, ok2 := p["sets"].([]any); ok2 {
			prevSets = p2
		}
		for i, s := range sets {
			var sp any
			if i < len(prevSets) {
				sp = prevSets[i]
			}
			outSets = append(outSets, mapSetWeights(s, c, sp))
		}
		out["sets"] = outSets
	}
	return out
}

/* ---------- ex-unit.js ---------- */

// viewTarget is ex-unit.js viewTarget: an exercise's config (a routine slot, a
// session target) in the exercise's unit.
func viewTarget(S any, exId string, cfg any) any {
	if objOf(cfg) == nil || !exConverted(S, exId) {
		return cfg
	}
	c, inc, up := viewFns(S, exId)
	return mapTargetWeights(cfg, c, inc, nil, &up)
}

// storedTarget is ex-unit.js storedTarget: a config edited in the exercise's
// unit, back in the profile's. `prev` is the stored one it was opened from.
func storedTarget(S any, exId string, cfg, prev any) any {
	if objOf(cfg) == nil || !exConverted(S, exId) {
		return cfg
	}
	c, inc, up := storeFns(S, exId)
	return mapTargetWeights(cfg, c, inc, prev, &up)
}

// viewRow is ex-unit.js viewRow: one set row (with its sides and drops) in
// the exercise's unit.
func viewRow(S any, exId string, row any) any {
	if objOf(row) == nil || !exConverted(S, exId) {
		return row
	}
	c, _, _ := viewFns(S, exId)
	return mapSetWeights(row, c, nil)
}

// knownOf is ex-unit.js knownOf: every stored weight of `prev` by the number
// it shows, so a value shown and not changed is found again even when its row
// moved (a set added above it, a warm-up inserted), and keeps its stored value
// to the last place. `walk` visits every number of `prev` through the given
// converter (mapSetWeights for a row, mapEntryWeights for an entry).
func knownOf(S any, exId string, prev any, walk func(x any, cb convFn) any) map[float64]any {
	known := map[float64]any{}
	if objOf(prev) == nil {
		return known
	}
	c, _, _ := viewFns(S, exId)
	collect := func(v, _ any) any {
		if f, ok := num(v); ok && f == f && !math.IsInf(f, 0) {
			if shown, ok2 := num(c(v, nil)); ok2 {
				known[shown] = v
			}
		}
		return v
	}
	walk(prev, collect)
	return known
}

// backKnown is ex-unit.js backKnown: `back`, with a shown number that was not
// changed found again in `known` and kept as it was stored.
func backKnown(back convFn, known map[float64]any) convFn {
	return func(v, old any) any {
		kept := back(v, old)
		if old != nil && numEq(kept, old) {
			return kept
		}
		if f, ok := num(v); ok {
			if got, has := known[f]; has {
				return got
			}
		}
		return kept
	}
}

// storedRow is ex-unit.js storedRow: a row changed in the exercise's unit,
// back in the profile's; `prev` is the stored row.
func storedRow(S any, exId string, row, prev any) any {
	if objOf(row) == nil || !exConverted(S, exId) {
		return row
	}
	known := knownOf(S, exId, prev, func(x any, cb convFn) any {
		return mapSetWeights(x, cb, nil)
	})
	c, _, _ := storeFns(S, exId)
	return mapSetWeights(row, backKnown(c, known), prev)
}

// viewEntry is ex-unit.js viewEntry: a session entry in the exercise's unit.
func viewEntry(S any, entry any) any {
	e := objOf(entry)
	if e == nil {
		return entry
	}
	exId := str(e["id"])
	if !exConverted(S, exId) {
		return entry
	}
	c, inc, up := viewFns(S, exId)
	return mapEntryWeights(entry, c, inc, nil, &up)
}

// storedEntry is ex-unit.js storedEntry: an entry built or changed in the
// exercise's unit, back in the profile's; `prev` is the stored one, if any.
func storedEntry(S any, entry, prev any) any {
	e := objOf(entry)
	if e == nil {
		return entry
	}
	exId := str(e["id"])
	if !exConverted(S, exId) {
		return entry
	}
	known := knownOf(S, exId, prev, func(x any, cb convFn) any {
		ident := func(v, _ any) any { return v }
		return mapEntryWeights(x, cb, ident, nil, nil)
	})
	c, inc, up := storeFns(S, exId)
	return mapEntryWeights(entry, backKnown(c, known), inc, prev, &up)
}

// exView is ex-unit.js exView: the state as this exercise sees it — `unit` is
// the exercise's, and its entries in every workout and in the running session,
// its slots in every routine, its kept working weight and its bar are converted
// to it. A session that holds the exercise has its body weight converted too,
// for the lifts that add it. The state itself for an exercise in the profile's
// unit. For reading only: write through the stored* helpers.
//
// (The upstream caches one view per state and exercise in a WeakMap; the tools
// build a view once per call, so there is nothing to cache here.)
func exView(S any, exId string) any {
	full := objOf(S)
	if full == nil || !exConverted(S, exId) {
		return S
	}
	from, to := profileUnit(S), exUnitOf(S, exId)
	c, _, _ := viewFns(S, exId)
	session := func(w any) any {
		wm := objOf(w)
		entries := listOf(wm["entries"])
		holds := false
		for _, item := range entries {
			if e := objOf(item); e != nil && str(e["id"]) == exId {
				holds = true
				break
			}
		}
		if wm == nil || !holds {
			return w
		}
		out := copyMap(wm)
		outEntries := make([]any, 0, len(entries))
		for _, item := range entries {
			e := objOf(item)
			if e != nil && str(e["id"]) == exId {
				outEntries = append(outEntries, viewEntry(S, item))
			} else {
				outEntries = append(outEntries, item)
			}
		}
		out["entries"] = outEntries
		if wm["bw"] != nil && isFiniteNum(wm["bw"]) {
			out["bw"] = convertExact(wm["bw"], from, to, exactViewPlaces)
		}
		return out
	}
	V := copyMap(full)
	V["unit"] = to
	if workouts, ok := full["workouts"].([]any); ok {
		outW := make([]any, 0, len(workouts))
		for _, w := range workouts {
			outW = append(outW, session(w))
		}
		V["workouts"] = outW
	}
	if full["active"] != nil {
		V["active"] = session(full["active"])
	}
	if routines, ok := full["routines"].([]any); ok {
		outR := make([]any, 0, len(routines))
		for _, r := range routines {
			rm := objOf(r)
			exs := listOf(rm["ex"])
			holds := false
			for _, item := range exs {
				if x := objOf(item); x != nil && str(x["id"]) == exId {
					holds = true
					break
				}
			}
			if rm == nil || !holds {
				outR = append(outR, r)
				continue
			}
			nr := copyMap(rm)
			outEx := make([]any, 0, len(exs))
			for _, item := range exs {
				x := objOf(item)
				if x != nil && str(x["id"]) == exId {
					outEx = append(outEx, viewTarget(S, exId, item))
				} else {
					outEx = append(outEx, item)
				}
			}
			nr["ex"] = outEx
			outR = append(outR, nr)
		}
		V["routines"] = outR
	}
	if bws, ok := full["bodyweight"].([]any); ok {
		cw := func(v any) any { return convertExact(v, from, to, exactViewPlaces) }
		outB := make([]any, 0, len(bws))
		for _, b := range bws {
			bm := objOf(b)
			if bm == nil || bm["w"] == nil {
				outB = append(outB, b)
				continue
			}
			nb := copyMap(bm)
			nb["w"] = cw(bm["w"])
			if ins, ok2 := bm["ins"].([]any); ok2 {
				outIns := make([]any, 0, len(ins))
				for _, r := range ins {
					rm := objOf(r)
					if rm == nil || rm["w"] == nil {
						outIns = append(outIns, r)
						continue
					}
					nr := copyMap(rm)
					nr["w"] = cw(rm["w"])
					outIns = append(outIns, nr)
				}
				nb["ins"] = outIns
			}
			outB = append(outB, nb)
		}
		V["bodyweight"] = outB
	}
	kept := objOf(full["exWeights"])[exId]
	if kept != nil {
		exW := copyMap(objOf(full["exWeights"]))
		if km := objOf(kept); km != nil {
			nk := copyMap(km)
			nk["w"] = c(km["w"], nil)
			exW[exId] = nk
		} else {
			exW[exId] = c(kept, nil)
		}
		V["exWeights"] = exW
	}
	// A bar of the exercise's own: 0 is "no bar" in both units. Without one the
	// bar type's default for the exercise's unit applies (bar.go reads `unit`),
	// so a pinned barbell gets 45 lb.
	if bwMap := objOf(full["barWeights"]); bwMap != nil {
		if bar, ok := num(bwMap[exId]); ok && bar > 0 {
			nb := copyMap(bwMap)
			nb[exId] = c(bar, nil)
			V["barWeights"] = nb
		}
	}
	return V
}

// storedBar is ex-unit.js storedBar: a bar weight for the exercise typed in
// its unit, as S.barWeights stores it.
func storedBar(S any, exId string, v any) any {
	if f, ok := num(v); ok && f > 0 {
		return storedWeight(S, exId, v, objOf(objOf(S)["barWeights"])[exId])
	}
	return v
}

// exUnitTag is ex-unit.js exUnitTag: " (lb)" after a line of sets of an
// exercise shown in a unit other than the profile's, else "".
func exUnitTag(S any, exId string) string {
	if exConverted(S, exId) {
		return " (" + exUnitOf(S, exId) + ")"
	}
	return ""
}
