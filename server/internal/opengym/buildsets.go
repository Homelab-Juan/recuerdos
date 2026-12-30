// Building the rows a planned exercise starts a session with: warm-ups, work
// sets seeded from last time or the plan (cardio, distance, timed, reps,
// pyramid, per side), the bands they climb, and the planned intensifiers and
// sets to failure stamped on top (history/build-sets.ts).
package opengym

import (
	"math"
)

// maxPlannedWarmups is build-sets.ts MAX_PLANNED_WARMUPS: beyond this a
// "warm-up" is its own workout; the config stepper stops here too.
const maxPlannedWarmups = 5

// buildOptions is the BuildOptions type (types/history.ts): how buildSets
// builds an exercise's rows.
type buildOptions struct {
	// step is the exercise's loading step for warm-up rungs: a number, the
	// dumbbells owned, or a plate grid (a func).
	step any
	// rid is the routine the rows are for: its own last session comes first
	// (#216). Nil reads any workout.
	rid *string
	// preferLast: freestyle, keep reproducing what you did last time.
	preferLast bool
	// useTarget: a deload, the routine's own prescription, not history.
	useTarget bool
	// planReps: a planned session opens at the routine's own reps (#275).
	planReps bool
	// fromLast: a planned session set to start from your last one (#1581).
	fromLast bool
}

// buildSets is build-sets.ts buildSets: build the rows a planned exercise
// starts a session with — its work sets, preceded by however many warm-up sets
// the routine asks for (cfg.warmupSets, 0 by default so an existing plan
// behaves exactly as before).
//
// The warm-ups are stacked with insertWarmupRow, one call each, so the ramp is
// the same one the in-session "Add warm-up set" button produces: each row
// halves the gap left to the work weight, giving 50% / 75% / 87.5% for three,
// and never under the bar on a barbell lift (barFloor). options.step is the
// exercise's loading step, passed in by the caller (insertWarmupRow's module
// cannot read it itself).
func buildSets(S any, cfg any, options buildOptions) []any {
	cm := objOf(cfg)
	rows := seedBands(S, cfg, buildWorkSets(S, cm, options), options)
	warm := math.Max(0, math.Min(maxPlannedWarmups, jsRound(num0(cm["warmupSets"]))))
	if warm == 0 {
		return rows
	}
	mode := modeOf(cm)
	out := rows
	floor := barFloor(S, str(cm["id"]))
	for i := 0; i < int(warm); i++ {
		out = insertWarmupRow(out, mode, cm, options.step, floor)
	}
	return out
}

// bandSeedState is bandSeed's result: the bands each work row starts with and
// whether they climb.
type bandSeedState struct {
	plan     []string // the plan's bands (cfg.bands)
	lastWork []any    // last time's work rows, warm-ups out
	anyBands bool     // last time carried bands at all
	climb    bool     // every set reached the top: bands go up
	from     any      // the reps a session restarts at when they do
}

// bandSeed is build-sets.ts bandSeed: the bands each work row starts with
// (bands.js, Reddit): last time's, set by set, else the plan's (cfg.bands).
// Bands go up like double progression goes up in weight: once every work set
// last time reached the top of the reps (the range's top, else the plan's
// reps), each row moves to the next heavier band and starts again from the
// bottom of the range. An exercise that also carries weight, or whose
// progression is off, keeps last time's bands. Nil when there is nothing to
// seed.
func bandSeed(S any, cfg any, options buildOptions) *bandSeedState {
	cm := objOf(cfg)
	if cm == nil || modeOf(cm) != modeReps || !usesBands(S, str(cm["id"]), cm) {
		return nil
	}
	plan := setBandsOf(map[string]any{"bands": cm["bands"]})
	var last *lastEntry
	if !options.useTarget {
		last = lastEntryFor(S, str(cm["id"]), options.rid)
	}
	// Per-side sets keep one band choice for the pair (#1351), so they seed
	// like any work set.
	var lastWork []any
	if last != nil {
		for _, x := range last.sets {
			if !isWarmupRow(x) {
				lastWork = append(lastWork, x)
			}
		}
	}
	anyBands := false
	for _, x := range lastWork {
		if len(setBandsOf(x)) > 0 {
			anyBands = true
			break
		}
	}
	if !anyBands && len(plan) == 0 {
		return nil
	}
	top := num0(cm["repsMax"])
	if top <= 0 {
		top = num0(cm["reps"])
	}
	climb := anyBands && str(cm["prog"]) != "off" && !(num0(cm["weight"]) > 0) && top > 0
	if climb {
		for _, x := range lastWork {
			if isSideSet(x) || num0(objOf(x)["r"]) < top {
				climb = false
				break
			}
		}
	}
	from := cm["reps"]
	if num0(cm["repsMin"]) > 0 {
		from = cm["repsMin"]
	}
	return &bandSeedState{plan: plan, lastWork: lastWork, anyBands: anyBands, climb: climb, from: from}
}

// bandClimbReps is build-sets.ts bandClimbReps: the reps a session restarts at
// because its bands go up (seedBands), else 0. The prescription that runs
// after the rows are built (progression.js applyPrescription) would otherwise
// hand out one rep more on top of the heavier band (night QA 146).
func bandClimbReps(S any, cfg any, options buildOptions) float64 {
	seed := bandSeed(S, cfg, options)
	if seed == nil || !seed.climb || !(num0(seed.from) > 0) {
		return 0
	}
	list := bandsOf(S)
	var first []string
	if len(seed.lastWork) > 0 {
		first = setBandsOf(seed.lastWork[0])
	}
	if len(first) > 0 && nextBandsUp(first, list) != nil {
		return num0(seed.from)
	}
	return 0
}

// seedBands is build-sets.ts seedBands: put each work row's bands on — last
// time's when there were any, the plan's otherwise; the next heavier band when
// they climb, restarting at the bottom of the range.
func seedBands(S any, cfg any, rows []any, options buildOptions) []any {
	seed := bandSeed(S, cfg, options)
	if seed == nil {
		return rows
	}
	list := bandsOf(S)
	wi := 0
	out := make([]any, len(rows))
	copy(out, rows)
	for i, r := range rows {
		if isWarmupRow(r) {
			continue
		}
		var prev any
		if wi < len(seed.lastWork) {
			prev = seed.lastWork[wi]
		} else if len(seed.lastWork) > 0 {
			prev = seed.lastWork[len(seed.lastWork)-1]
		}
		wi++
		ids := seed.plan
		if seed.anyBands {
			ids = setBandsOf(prev)
		}
		if len(ids) == 0 {
			ids = seed.plan
		}
		if len(ids) == 0 {
			continue
		}
		if seed.climb {
			if up := nextBandsUp(ids, list); up != nil {
				nr := objOf(withSetBands(r, up))
				if num0(seed.from) > 0 {
					nr["r"] = seed.from
				}
				out[i] = nr
				continue
			}
		}
		out[i] = withSetBands(r, ids)
	}
	return out
}

// barFloor is build-sets.ts barFloor: the lightest warm-up a lift can have —
// the bar it is done with (bar.ts barWeightFor, the athlete's own bar weight
// included), 0 for anything without one. Half of a 55 lb press is 25 lb, which
// no one can load onto a 45 lb bar, so a warm-up rung never goes under it.
func barFloor(S any, exID string) float64 {
	w, _ := barWeightFor(S, exID)
	return w
}

// buildWorkSets is build-sets.ts buildWorkSets: the work rows alone, seeded
// from last time or the plan.
func buildWorkSets(S any, cm map[string]any, options buildOptions) []any {
	if cm == nil {
		cm = map[string]any{}
	}
	preferLast := options.preferLast
	useTarget := options.useTarget
	// lastEntryFor skips any entry that does not count — a planned deload, or
	// a rehab block merged into a real session (entryExcluded) — so the rows
	// seed from the last *counting* session. options.rid is the routine the
	// rows are for: its own last session of the exercise comes first (#216).
	last := lastEntryFor(S, str(cm["id"]), options.rid)
	// `Math.max(1, cfg.sets || 1)` — and a fractional count iterates `i < n`,
	// so 2.5 sets is three rows.
	nF := num0(cm["sets"])
	if nF < 1 {
		nF = 1
	}
	n := int(nF)
	if float64(n) != nF {
		n++
	}
	mode := modeOf(cm)
	var sets []any
	// lastAt is `last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null` —
	// the same set position last time, however useTarget reads it.
	lastAt := func(i int) any {
		if last == nil || len(last.sets) == 0 {
			return nil
		}
		if i < len(last.sets) {
			return last.sets[i]
		}
		return last.sets[len(last.sets)-1]
	}
	// prevAt is `!useTarget && last ? lastAt(i) : null`.
	prevAt := func(i int) any {
		if useTarget {
			return nil
		}
		return lastAt(i)
	}
	// options.planReps: a planned session opens at the routine's own reps, and
	// history only decides the weight (Settings → "Planned sessions start
	// from"). Without it every row copied last session's reps, so a plan edited
	// from 15 to 10 — or trained at 15 once — kept opening at 15 while the
	// routine still read "2 × 10" (#275). Freestyle has no plan to own anything
	// and keeps reproducing what you did (preferLast).
	planReps := options.planReps && !preferLast && num0(cm["reps"]) > 0

	if mode == modeCardio {
		for i := 0; i < n; i++ {
			prev := objOf(prevAt(i))
			row := map[string]any{"done": false}
			// The grade is last time's when it had one, else the routine's own
			// (set in the exercise's settings): a flat walk last time never
			// hides it. A key last time did not carry is no key at all.
			if prev != nil {
				if prev["min"] != nil {
					row["min"] = prev["min"]
				}
				if prev["speed"] != nil {
					row["speed"] = prev["speed"]
				}
			} else {
				row["min"] = jsOr(num0(cm["min"]), 20)
				row["speed"] = jsOr(num0(cm["speed"]), 8)
			}
			incSrc := cm
			if prev != nil && hasIncline(prev) {
				incSrc = prev
			}
			lvlSrc := cm
			if prev != nil && hasLevel(prev) {
				lvlSrc = prev
			}
			for k, v := range inclineFrom(incSrc) {
				row[k] = v
			}
			for k, v := range levelFrom(lvlSrc) {
				row[k] = v
			}
			sets = append(sets, row)
		}
		return sets
	}
	if mode == modeDistance {
		// A carry or a sled (Reddit, #1011): a load over a distance. Last time's
		// metres and load carry over when that was a distance set, else the
		// plan's; no progression of its own yet.
		for i := 0; i < n; i++ {
			prev := objOf(prevAt(i))
			carried := prev
			if prev == nil || !(num0(prev["m"]) > 0) {
				carried = nil
			}
			row := map[string]any{"done": false}
			if carried != nil {
				row["m"] = carried["m"]
				row["w"] = jsOr(num0(carried["w"]), 0)
			} else {
				row["m"] = jsOr(num0(cm["m"]), 20)
				row["w"] = jsOr(num0(cm["weight"]), 0)
			}
			sets = append(sets, row)
		}
		return sets
	}
	if mode == modeTime {
		// A timed hold has no rep count to split in half, so "per side" here
		// means the whole hold happens once per side rather than once total:
		// the planned sets double (2 sets of 30s becomes 2 left + 2 right, each
		// still 30s) instead of the duration being divided. Plain rows tagged
		// with `side`, not the L/R sub-row pair reps uses.
		count := n
		if isPerSide(cm) {
			count = n * 2
		}
		for i := 0; i < count; i++ {
			// Only carry a previous value over when it came from a timed set —
			// switching an exercise from reps to time must not seed the duration
			// from a rep count.
			prev := objOf(prevAt(i))
			carried := prev
			if prev == nil || !(num0(prev["sec"]) > 0) {
				carried = nil
			}
			row := map[string]any{"done": false}
			if carried != nil {
				row["sec"] = carried["sec"]
				row["w"] = jsOr(num0(carried["w"]), 0)
			} else {
				row["sec"] = jsOr(num0(cm["sec"]), 45)
				row["w"] = jsOr(num0(cm["weight"]), 0)
			}
			if isPerSide(cm) && i%2 == 0 {
				row["side"] = "L"
			} else if isPerSide(cm) {
				row["side"] = "R"
			}
			sets = append(sets, row)
		}
		return sets
	}
	confObj := objOf(objOf(objOf(S)["exWeights"])[str(cm["id"])])
	for i := 0; i < n; i++ {
		prev := objOf(prevAt(i))
		usable := prev
		if prev == nil || !(num0(prev["r"]) > 0) {
			usable = nil
		}
		// The weight comes from the last session this routine trained (or any,
		// for a routine that never has). The confirmed working weight is keyed by
		// exercise alone, so it is only the fallback once there is no session to
		// read. A progression policy overwrites this anyway (applyPrescription).
		// A deload uses the routine's target weight; a routine that never set one
		// (weight 0) falls back to the last regular load. A weight no branch has
		// is no key at all (JS `w: undefined` drops it).
		lastRegular := lastAt(i)
		var w any
		rawW := cm["weight"]
		if useTarget {
			if num0(rawW) > 0 {
				w = rawW
			} else if lr := objOf(lastRegular); lr != nil && num0(lr["r"]) > 0 {
				w = lr["w"]
			} else {
				w = rawW
			}
		} else if usable != nil {
			w = usable["w"]
		} else if confObj != nil && num0(confObj["w"]) > 0 {
			w = confObj["w"]
		} else {
			w = rawW
		}
		var r any
		if planReps || usable == nil {
			r = cm["reps"]
		} else {
			r = usable["r"]
		}
		row := map[string]any{"done": false}
		if w != nil {
			row["w"] = w
		}
		if r != nil {
			row["r"] = r
		}
		// Pyramid sets: the plan owns each set's own target; a max set opens at
		// what you managed in that same set last time, so the number to beat is
		// already there.
		if isPyramid(cm) {
			target := pyramidTargetAt(listOf(cm["pyramid"]), i)
			// A pyramid is never progressed, so a planned session builds it with
			// useTarget and usable is null there: the max set reads the same set
			// last time directly.
			seed := usable
			if seed == nil {
				if lr := objOf(lastRegular); lr != nil && num0(lr["r"]) > 0 {
					seed = lr
				}
			}
			if ts, ok := target.(string); ok && ts == pyramidMax {
				if seed != nil {
					row["r"] = seed["r"]
				} else {
					row["r"] = float64(0)
				}
				row["max"] = true
			} else if target != nil {
				row["r"] = target
			}
			// Each set's weight is the plan's own for that set, else what that
			// same set lifted last time. The flat `weight` is no pyramid field
			// the editor shows, so it is only the first session's fallback.
			// Freestyle keeps reproducing what you did (preferLast) once there
			// is something to copy, and so does a planned session set to start
			// from your last one (#1581).
			planned := pyramidWeightAt(cm, i)
			if planned > 0 && !((preferLast || options.fromLast) && usable != nil) {
				row["w"] = planned
			} else if useTarget && seed != nil {
				row["w"] = seed["w"]
			}
		}
		// A unilateral exercise logs each side on its own (issue #60): the row
		// splits into L/R, each seeded with half the total reps at the same
		// weight. When "last time" was itself a per-side set, carry its two sides
		// over so an asymmetry you logged persists.
		if isPerSide(cm) {
			if usable != nil && isSideSet(usable) {
				sets = append(sets, seedSideFromLast(row, usable, planReps))
			} else {
				sets = append(sets, makeSideSet(row))
			}
		} else {
			sets = append(sets, row)
		}
	}
	return sets
}

// seedSideFromLast is build-sets.ts seedSideFromLast: seed a fresh per-side
// row from a previous per-side set — same reps/weight each side, nothing done,
// no effort carried. Falls back to an even split if the previous row was not
// actually per-side. With planReps the reps are the row's own — the plan's
// total, split the way makeSideSet splits it — and only the weights carry over.
func seedSideFromLast(row, prev any, planReps bool) any {
	base := makeSideSet(row)
	if !isSideSet(prev) {
		return base
	}
	sides := objOf(objOf(prev)["sides"])
	baseSides := objOf(base["sides"])
	carry := func(key string) map[string]any {
		sm := objOf(sides[key])
		out := map[string]any{"w": num0(sm["w"]), "r": num0(sm["r"]), "done": false}
		if planReps {
			out["r"] = num0(objOf(baseSides[key])["r"])
		}
		return out
	}
	next := map[string]any{}
	for k, v := range base {
		next[k] = v
	}
	next["sides"] = map[string]any{"L": carry("L"), "R": carry("R")}
	return syncSideAggregate(next)
}

// dropsOnLast is build-sets.ts dropsOnLast: whether a planned drop-set drops
// on the last work set only (`on: 'last'`) rather than on every one.
func dropsOnLast(x any) bool {
	xm := objOf(x)
	return xm != nil && str(xm["type"]) == shapeDropset && str(xm["on"]) == "last"
}

// applyIntensifierPlan is build-sets.ts applyIntensifierPlan: stamp every work
// row with the exercise's planned intensifier and pre-fill its drops/clusters,
// already computed and editable — the plan designs the set, not a button
// pressed mid-workout.
//
// Must run AFTER applyPrescription: a drop-set's chain of drops is a percentage
// of each row's own `w`, so it has to be computed from the final prescribed
// weight, not the pre-progression one buildSets started from — otherwise a
// bumped working weight would leave stale, cheaper drops sitting underneath it.
// `grid` puts each drop on a loadable weight (nextDropWeight).
func applyIntensifierPlan(sets []any, cfg any, grid any) []any {
	return applyFailurePlan(shapeRows(sets, cfg, grid), cfg)
}

// applyFailurePlan is build-sets.ts applyFailurePlan: sets planned to failure
// (cfg.lastToFailure for the last one, cfg.failureSets for 'all' or the 1-based
// numbers of the sets; each written only when on): the chosen work rows of a
// freshly built exercise are marked as taken to failure, the way Greyskull's
// final set is an AMRAP. Only rows not logged yet; every other row keeps what
// it had, so a plan without either builds exactly the rows it always did.
func applyFailurePlan(sets []any, cfg any) []any {
	cm := objOf(cfg)
	if cm == nil || !hasFailurePlan(cm) || modeOf(cm) == modeCardio {
		return sets
	}
	// A set is a work row, or a timed per-side hold's L row and R row together:
	// both halves are the set.
	var groups [][]int
	for i := 0; i < len(sets); i++ {
		if isWarmupRow(sets[i]) {
			continue
		}
		pair := false
		if sm := objOf(sets[i]); sm != nil && str(sm["side"]) == "L" && i+1 < len(sets) {
			if nm := objOf(sets[i+1]); nm != nil && str(nm["side"]) == "R" && !isWarmupRow(sets[i+1]) {
				pair = true
			}
		}
		if pair {
			groups = append(groups, []int{i, i + 1})
			i++
		} else {
			groups = append(groups, []int{i})
		}
	}
	marked := map[int]bool{}
	for gi, g := range groups {
		if failureSetSelected(cm, gi, len(groups)) {
			for _, idx := range g {
				marked[idx] = true
			}
		}
	}
	if len(marked) == 0 {
		return sets
	}
	out := make([]any, len(sets))
	copy(out, sets)
	for i, s := range sets {
		if !marked[i] {
			continue
		}
		sm := objOf(s)
		if sm == nil || jsTruth(sm["done"]) {
			continue
		}
		ns := map[string]any{}
		for k, v := range sm {
			ns[k] = v
		}
		ns["failure"] = true
		out[i] = ns
	}
	return out
}

// shapeRows is build-sets.ts shapeRows: turn the built rows into the planned
// intensifier's shape — drop sets, rest-pause, clusters.
func shapeRows(sets []any, cfg any, grid any) []any {
	cm := objOf(cfg)
	kind := ""
	if im := objOf(cm)["intensifier"]; im != nil {
		kind = str(objOf(im)["type"])
	}
	if kind != shapeDropset && kind != shapeRestpause && kind != "cluster" {
		return sets
	}
	intf := objOf(objOf(cm)["intensifier"])
	if kind == "cluster" {
		// Every work set becomes a cluster set: its own reps cut into mini-sets
		// of `size` at the same weight, `restSec` between them. The sets, the
		// warm-ups and the progression stay what they were; only how each set is
		// done changes.
		size := jsRound(num0(intf["size"]))
		if size == 0 {
			size = 3
		}
		size = math.Max(1, size)
		restSec := jsRound(num0(intf["restSec"]))
		if restSec == 0 {
			restSec = 20
		}
		restSec = math.Max(5, restSec)
		cut := func(row any) any {
			rm := objOf(row)
			if rm == nil {
				rm = map[string]any{}
			}
			nr := map[string]any{}
			for k, v := range rm {
				nr[k] = v
			}
			nr["type"] = shapeRestpause
			nr["cluster"] = true
			clusters := splitClusterReps(rm["r"], size)
			cl := make([]any, len(clusters))
			for i, c := range clusters {
				cl[i] = map[string]any{"r": c, "restSec": restSec}
			}
			nr["clusters"] = cl
			return nr
		}
		out := make([]any, len(sets))
		copy(out, sets)
		for i, s := range sets {
			if isWarmupRow(s) || modeForSet(s, nil) == modeTime {
				continue
			}
			if isSideSet(s) {
				sm := objOf(s)
				nr := map[string]any{}
				for k, v := range sm {
					nr[k] = v
				}
				nr["type"] = shapeRestpause
				nr["cluster"] = true
				sides := objOf(sm["sides"])
				nr["sides"] = map[string]any{"L": cut(sides["L"]), "R": cut(sides["R"])}
				out[i] = syncSideAggregate(nr)
				continue
			}
			out[i] = cut(s)
		}
		return out
	}
	if kind == shapeDropset {
		count := math.Max(1, jsRound(num0(intf["count"])))
		if count == 0 {
			count = 1
		}
		pct := intf["pct"]
		// Stamp a descending chain of drops onto a row (or one side of a per-side
		// row): each drop is pct% lighter than the last, at that row/side's own
		// rep count.
		withDrops := func(row any) any {
			rm := objOf(row)
			if rm == nil {
				rm = map[string]any{}
			}
			var drops []any
			w := num0(rm["w"])
			for k := 0; k < int(count); k++ {
				w = nextDropWeight(w, pct, grid)
				drops = append(drops, map[string]any{"w": w, "r": rm["r"]})
			}
			nr := map[string]any{}
			for k, v := range rm {
				nr[k] = v
			}
			nr["type"] = shapeDropset
			nr["drops"] = drops
			return nr
		}
		// Reddit: "drop sets only on the last set, in the plan". `on: 'last'`
		// stamps the last work row only; without it every work row drops, as
		// plans always did.
		lastWork := -1
		for i, s := range sets {
			if !isWarmupRow(s) {
				lastWork = i
			}
		}
		onlyLast := dropsOnLast(intf)
		out := make([]any, len(sets))
		copy(out, sets)
		for i, s := range sets {
			if isWarmupRow(s) || (onlyLast && i != lastWork) {
				continue
			}
			// A unilateral set drops per side (issue #60): stamp each side, then
			// resync the aggregate.
			if isSideSet(s) {
				sm := objOf(s)
				nr := map[string]any{}
				for k, v := range sm {
					nr[k] = v
				}
				sides := objOf(sm["sides"])
				nr["sides"] = map[string]any{"L": withDrops(sides["L"]), "R": withDrops(sides["R"])}
				out[i] = syncSideAggregate(nr)
				continue
			}
			out[i] = withDrops(s)
		}
		return out
	}
	// Rest-pause trains as exactly two sets, not one per configured `sets`
	// count: a warm-up at the exercise's own configured reps, then a single
	// rest-pause work set. Planning it replaces whatever buildSets built rather
	// than stamping each of those rows. The work row's own reps are the total —
	// not "the total minus what the bursts carry" — and the bursts are the full
	// breakdown of that same total, down to the last one.
	//
	// #1252: the activation set is the start of the one work row now: `r` is the
	// activation set plus the bursts, `clusters` the bursts alone, and `act` says
	// the leftover in front of the bursts is that activation set. Warm-ups the
	// plan asks for stay in front of it.
	restSec := num0(intf["restSec"])
	if restSec == 0 {
		restSec = 15
	}
	restSec = math.Max(5, restSec)
	burstReps := math.Max(1, jsRound(num0(intf["totalReps"])))
	if burstReps == 0 {
		burstReps = 1
	}
	activation := math.Max(1, jsRound(num0(cm["reps"])))
	if activation == 0 {
		activation = 1
	}
	var warm []any
	var source any
	for _, s := range sets {
		if isWarmupRow(s) {
			warm = append(warm, s)
		} else if source == nil {
			source = s
		}
	}
	w := float64(0)
	if src := objOf(source); src != nil {
		w = num0(src["w"])
	} else if len(sets) > 0 {
		if fm := objOf(sets[0]); fm != nil {
			w = num0(fm["w"])
		}
	}
	rowOf := func(weight float64, a, b float64) any {
		bursts := splitBurstReps(b)
		cl := make([]any, len(bursts))
		for i, br := range bursts {
			cl[i] = map[string]any{"r": br, "restSec": restSec}
		}
		return map[string]any{
			"w": weight, "r": a + b, "done": false,
			"type": shapeRestpause, "act": true, "clusters": cl,
		}
	}
	if isPerSide(cm) {
		// Both numbers cover both limbs (issue #60), split the way makeSideSet
		// splits a row's reps.
		sideW := func(key string) float64 {
			if src := objOf(source); src != nil {
				if sides := objOf(src["sides"]); sides != nil {
					if sm := objOf(sides[key]); sm != nil && sm["w"] != nil {
						return num0(sm["w"])
					}
				}
			}
			return w
		}
		row := rowOf(w, activation, burstReps)
		sided := map[string]any{}
		for k, v := range objOf(row) {
			sided[k] = v
		}
		sided["sides"] = map[string]any{
			"L": rowOf(sideW("L"), math.Ceil(activation/2), math.Ceil(burstReps/2)),
			"R": rowOf(sideW("R"), math.Floor(activation/2), math.Floor(burstReps/2)),
		}
		out := make([]any, 0, len(warm)+1)
		out = append(out, warm...)
		out = append(out, syncSideAggregate(sided))
		return out
	}
	out := make([]any, 0, len(warm)+1)
	out = append(out, warm...)
	out = append(out, rowOf(w, activation, burstReps))
	return out
}

// restPauseGoal is build-sets.ts restPauseGoal: the reps a rest-pause row asks
// for (#1252) — its activation set and its bursts. A row planned since 1.4.6
// carries both in `r` (act); an older one was the bursts alone, behind a
// warm-up.
func restPauseGoal(target any, row any) float64 {
	tm := objOf(target)
	bursts := jsRound(num0(objOf(objOf(tm)["intensifier"])["totalReps"]))
	if bursts == 0 {
		bursts = 1
	}
	bursts = math.Max(1, bursts)
	activation := jsRound(num0(tm["reps"]))
	if activation == 0 {
		activation = 1
	}
	activation = math.Max(1, activation)
	rm := objOf(row)
	if rm == nil {
		rm = map[string]any{}
	}
	if isSideSet(row) {
		act := jsStrictBool(objOf(objOf(rm["sides"])["L"])["act"]) || jsStrictBool(rm["act"])
		if act {
			return activation + bursts
		}
		return bursts
	}
	if jsStrictBool(rm["act"]) {
		return activation + bursts
	}
	return bursts
}
