// Dumbbells and kettlebells: what a logged weight means (issue #474), and the
// inventories — the bells and the machine stacks a profile owns.
//
// A dumbbell bench press logged at 20 kg can mean one 20 kg bell in each hand
// or two 10s. The app never asked, and everything that reads weights took the
// number at face value. So the default, 'as', is exactly that and nothing
// more: "as entered", counted once, the way every set logged before this file
// existed was counted. Nothing in history is reinterpreted.
//
// An exercise can say what it means instead:
//
//	'each'  — the weight of one bell. Volume counts both (× 2), unless the
//	          exercise is done one arm at a time.
//	'total' — both bells together. Counted once, as today; the label says so.
//
// The choice lives on the routine's exercise (cfg.dbLoad, routine-specific) or
// as the exercise's own default (S.dbLoad[exId] = { mode, _ts }, stamped like
// S.loadKind so a sync keeps the last choice). A session stamps the meaning it
// was logged with on the entry's target, so changing the setting later applies
// from then on and never rewrites what a past set meant.
//
// Records, the 1RM and progression compare like with like: a session logged as
// 'total' read by an exercise that is now 'each' is halved first (and the
// other way round). Sets logged as entered are never converted.
package opengym

import (
	"math"
	"regexp"
	"sort"
	"strings"
)

// dbLoad is the meaning of a logged dumbbell weight: "as" (as entered), "each"
// (one bell) or "total" (both together).
type dbLoad string

const (
	dbLoadAs    dbLoad = "as"
	dbLoadEach  dbLoad = "each"
	dbLoadTotal dbLoad = "total"
)

// dbUnitOf is dumbbells.ts unitOf: the profile's weight unit (measurements.go
// carries its own unitOf for a custom field's unit, so this one keeps its own
// name).
func dbUnitOf(S any) string {
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		return "lb"
	}
	return "kg"
}

// bellEq is dumbbells.ts BELL_EQ: equipment held one of in each hand.
var bellEq = map[string]bool{"dumbbell": true, "kettlebell": true}

// isBellEx is dumbbells.ts isBellEx: whether the meaning of the weight is
// worth asking about for this exercise.
func isBellEx(exOrID any) bool {
	ex, ok := exerciseOfID(exOrID)
	return ok && bellEq[ex.Equipment]
}

// dbLoadOf is dumbbells.ts dbLoadOf: a stored meaning ('as' | 'each' |
// 'total'), or "" when there is none. S.dbLoad holds `{ mode, _ts }`.
func dbLoadOf(value any) dbLoad {
	m := objOf(value)
	var v any
	if m != nil {
		v = m["mode"]
	} else {
		v = value
	}
	switch s, _ := v.(string); s {
	case "each":
		return dbLoadEach
	case "total":
		return dbLoadTotal
	case "as":
		return dbLoadAs
	}
	return ""
}

// dbLoadFor is dumbbells.ts dbLoadFor: what a weight means for this exercise
// right now: the routine's own choice (cfg.dbLoad), else the exercise's
// default (S.dbLoad), else 'as'.
func dbLoadFor(S any, cfgOrID any) dbLoad {
	cm := objOf(cfgOrID)
	if cm == nil {
		if s, ok := cfgOrID.(string); ok {
			cm = map[string]any{"id": s}
		} else {
			cm = map[string]any{}
		}
	}
	if m := dbLoadOf(cm["dbLoad"]); m != "" {
		return m
	}
	if m := dbLoadOf(objOf(objOf(S)["dbLoad"])[str(cm["id"])]); m != "" {
		return m
	}
	return dbLoadAs
}

// withDbLoad is dumbbells.ts withDbLoad: S.dbLoad with the exercise's default
// set to `mode`. Going back to "as entered" is a stamped null rather than a
// deleted key, so it wins a sync against the other device's older choice.
func withDbLoad(m map[string]any, exID string, mode any, now float64) map[string]any {
	out := map[string]any{}
	for k, v := range objOf(m) {
		out[k] = v
	}
	set := ""
	if s, _ := mode.(string); s == "each" || s == "total" {
		set = s
	}
	out[exID] = map[string]any{"mode": set, "_ts": now}
	return out
}

// One arm at a time means one bell, whatever the setting says. "Alternating"
// curls still hold two, so only the words that say a single arm or hand count.
var (
	oneArmRE = regexp.MustCompile(`(?i)\b(one|single)[- ]?(arm|hand|handed)\b`)
	gobletRE = regexp.MustCompile(`(?i)\bgoblet\b`)
)

// legBp is dumbbells.ts LEG_BP: per side means one bell for an arm (a
// concentration curl), not for a leg: a lunge, a split squat or a step-up done
// one leg at a time still has a bell in each hand (#1657).
var legBp = map[string]bool{"upper legs": true, "lower legs": true}

// isOneArm is dumbbells.ts isOneArm: whether this exercise uses a single bell:
// an arm logged per side, named one-arm, or goblet.
func isOneArm(cfg any) bool {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	ex, _ := exerciseOfID(cm["id"])
	n := ex.Name
	if jsTruth(cm["side"]) && !legBp[ex.BodyPart] {
		return true
	}
	return oneArmRE.MatchString(n) || gobletRE.MatchString(n)
}

// isGoblet is dumbbells.ts isGoblet: whether this is a goblet lift: one bell
// held at the chest in both hands.
func isGoblet(cfg any) bool {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	ex, _ := exerciseOfID(cm["id"])
	return gobletRE.MatchString(ex.Name)
}

// bellsIn is dumbbells.ts bellsIn: how many bells are lifted at once: 1 for
// one-arm work, else 2.
func bellsIn(cfg any) int {
	if isOneArm(cfg) {
		return 1
	}
	return 2
}

// withMeaning is dumbbells.ts withMeaning: a freestyle entry's target with the
// meaning it is logged in stamped on it, as buildPlannedEntry stamps a planned
// one: `cfg` as it is when the exercise is "as entered".
func withMeaning(S any, cfg map[string]any, id string) map[string]any {
	if id == "" && cfg != nil {
		id = str(cfg["id"])
	}
	m := dbLoadFor(S, cfg)
	out := map[string]any{}
	for k, v := range cfg {
		out[k] = v
	}
	out["id"] = id
	if m != dbLoadAs {
		out["dbLoad"] = string(m)
	}
	return out
}

// entryDbLoad is dumbbells.ts entryDbLoad: the meaning a logged entry was
// saved with: its target's stamp, 'as' when it has none.
func entryDbLoad(entry any) dbLoad {
	if m := dbLoadOf(objOf(objOf(entry)["target"])["dbLoad"]); m != "" {
		return m
	}
	return dbLoadAs
}

// cfgOfEntry is dumbbells.ts cfgOfEntry: an entry's target as a cfg, with the
// entry's id on it.
func cfgOfEntry(entry any) map[string]any {
	em := objOf(entry)
	out := map[string]any{}
	for k, v := range objOf(em["target"]) {
		out[k] = v
	}
	out["id"] = em["id"]
	return out
}

// volumeFactor is dumbbells.ts volumeFactor: what one logged kilo of this
// entry is worth in volume: 2 for "each" on two bells, else 1.
func volumeFactor(entry any) float64 {
	if entryDbLoad(entry) == dbLoadEach {
		return float64(bellsIn(cfgOfEntry(entry)))
	}
	return 1
}

// meaningFactor is dumbbells.ts meaningFactor: the factor that turns a weight
// meant as `from` into the same load meant as `to`. Only the two explicit
// meanings convert; "as entered" is taken at face value both ways, and a
// one-arm exercise has one bell, so each and total are the same number there.
func meaningFactor(from, to dbLoad, cfg any) float64 {
	if from == to || from == dbLoadAs || to == dbLoadAs || from == "" || to == "" {
		return 1
	}
	n := bellsIn(cfg)
	if n == 1 {
		return 1
	}
	if from == dbLoadEach {
		return float64(n)
	}
	return 1 / float64(n)
}

// scaleRow is dumbbells.ts scaleRow: one set row with its weights scaled by f,
// drops and both sides included.
func scaleRow(row any, f float64) any {
	rm := objOf(row)
	if rm == nil {
		return row
	}
	out := map[string]any{}
	for k, v := range rm {
		out[k] = v
	}
	if w, ok := num(rm["w"]); ok && rm["w"] != nil && w == w && !math.IsInf(w, 0) {
		out["w"] = tidyWeight(w * f)
	}
	if drops := listOf(rm["drops"]); drops != nil {
		out["drops"] = func() []any {
			scaled := make([]any, 0, len(drops))
			for _, d := range drops {
				dm := objOf(d)
				if dm == nil {
					scaled = append(scaled, d)
					continue
				}
				drop := map[string]any{}
				for k, v := range dm {
					drop[k] = v
				}
				drop["w"] = tidyWeight((num0(dm["w"])) * f)
				scaled = append(scaled, drop)
			}
			return scaled
		}()
	}
	if sides := objOf(rm["sides"]); sides != nil {
		outSides := map[string]any{}
		for k, v := range sides {
			outSides[k] = scaleRow(v, f)
		}
		out["sides"] = outSides
	}
	return out
}

// entryAs is dumbbells.ts entryAs: the entry with its weights read as `to`: a
// scaled copy when the meanings differ, the entry itself otherwise. For
// comparing, never for storing.
func entryAs(entry any, to dbLoad) any {
	from := entryDbLoad(entry)
	f := meaningFactor(from, to, cfgOfEntry(entry))
	if f == 1 {
		return entry
	}
	em := objOf(entry)
	out := map[string]any{}
	for k, v := range em {
		out[k] = v
	}
	target := map[string]any{}
	for k, v := range objOf(em["target"]) {
		target[k] = v
	}
	target["dbLoad"] = string(to)
	out["target"] = target
	if sets := listOf(em["sets"]); sets != nil {
		scaled := make([]any, len(sets))
		for i, s := range sets {
			scaled[i] = scaleRow(s, f)
		}
		out["sets"] = scaled
	}
	if num0(em["topW"]) > 0 {
		out["topW"] = tidyWeight(num0(em["topW"]) * f)
	}
	return out
}

// workoutAs is dumbbells.ts workoutAs: a workout with every entry of `exId`
// read as `to`; the workout itself when nothing changes.
func workoutAs(w any, exID string, to dbLoad) any {
	wm := objOf(w)
	if wm == nil || to == "" || to == dbLoadAs || listOf(wm["entries"]) == nil {
		return w
	}
	changed := false
	entries := make([]any, 0)
	for _, item := range listOf(wm["entries"]) {
		e := objOf(item)
		if e == nil || str(e["id"]) != exID {
			entries = append(entries, item)
			continue
		}
		next := entryAs(e, to)
		if next != item {
			changed = true
		}
		entries = append(entries, next)
	}
	if !changed {
		return w
	}
	out := map[string]any{}
	for k, v := range wm {
		out[k] = v
	}
	out["entries"] = entries
	return out
}

// historyAs is dumbbells.ts historyAs: the state with one exercise's history
// read as `to`, for the readers that compare it: records, the 1RM, the
// progression that builds today's rows. The state itself when nothing
// converts, which is always the case for an exercise that never chose a
// meaning.
func historyAs(S any, exID string, to dbLoad) any {
	sm := objOf(S)
	if sm == nil || to == "" || to == dbLoadAs || listOf(sm["workouts"]) == nil {
		return S
	}
	changed := false
	workouts := make([]any, 0)
	for _, item := range listOf(sm["workouts"]) {
		next := workoutAs(item, exID, to)
		if next != item {
			changed = true
		}
		workouts = append(workouts, next)
	}
	if !changed {
		return S
	}
	out := map[string]any{}
	for k, v := range sm {
		out[k] = v
	}
	out["workouts"] = workouts
	return out
}

// currentDbLoad is dumbbells.ts currentDbLoad: the meaning an exercise's
// history is read in when no session is asking: the exercise's own default,
// else the meaning it was last logged with, else 'as'.
func currentDbLoad(S any, exID string) dbLoad {
	sm := objOf(S)
	if own := dbLoadOf(objOf(objOf(sm)["dbLoad"])[exID]); own != "" {
		return own
	}
	workouts := listOf(sm["workouts"])
	for i := len(workouts) - 1; i >= 0; i-- {
		wm := objOf(workouts[i])
		if wm == nil {
			continue
		}
		entries := listOf(wm["entries"])
		for j := len(entries) - 1; j >= 0; j-- {
			e := objOf(entries[j])
			if e == nil || str(e["id"]) != exID {
				continue
			}
			if objOf(e["target"])["dbLoad"] != nil {
				return entryDbLoad(e)
			}
		}
	}
	return dbLoadAs
}

/* ---------------------------------------------------------------- inventory -- */

// cleanWeights is dumbbells.ts cleanWeights: sorted, de-duplicated, positive
// weights out of anything list-shaped.
func cleanWeights(list any) []float64 {
	seen := map[float64]bool{}
	var out []float64
	for _, item := range listOf(list) {
		w, ok := num(item)
		if !ok || w != w || math.IsInf(w, 0) || !(w > 0) || w >= 10000 {
			continue
		}
		w = tidyWeight(w)
		if seen[w] {
			continue
		}
		seen[w] = true
		out = append(out, w)
	}
	sort.Float64s(out)
	return out
}

// dumbbellsOf is dumbbells.ts dumbbellsOf: the dumbbells this profile owns for
// its unit, lightest first; nil when it has not said.
func dumbbellsOf(S any) []float64 {
	return cleanWeights(objOf(objOf(objOf(S)["dumbbells"])[dbUnitOf(S)])["weights"])
}

// ownsDumbbells is dumbbells.ts ownsDumbbells.
func ownsDumbbells(S any) bool { return len(dumbbellsOf(S)) > 0 }

// ownsNoDumbbells is dumbbells.ts ownsNoDumbbells: whether this profile said it
// owns no dumbbells at all.
func ownsNoDumbbells(S any) bool {
	n, _ := objOf(objOf(objOf(S)["dumbbells"])["none"])["on"].(bool)
	return n
}

// stackEq is dumbbells.ts STACK_EQ: equipment with a pin-selected stack of its
// own. Your own exercises can have one too.
var stackEq = map[string]bool{"leverage machine": true, "cable": true, "sled machine": true}

// canHaveStack is dumbbells.ts canHaveStack: whether the exercise gets the
// stack editor: a machine or cable, not assistance.
func canHaveStack(exOrID any) bool {
	ex, ok := exerciseOfID(exOrID)
	if !ok || isAssisted(ex) {
		return false
	}
	return stackEq[ex.Equipment] || bool(ex.Custom)
}

// stackOf is dumbbells.ts stackOf: the weights this exercise's machine has,
// lightest first, in the profile's unit; nil when none are listed. Kept in the
// unit they were typed in, so a stack entered in kg and read by a profile now
// in lb is converted (to the tenth), not reinterpreted: the plates on the
// machine stay put.
func stackOf(S any, exID string) []float64 {
	e := objOf(objOf(S)["stackWeights"])[exID]
	em := objOf(e)
	if em == nil {
		return nil
	}
	ws := cleanWeights(em["weights"])
	from, to := "kg", dbUnitOf(S)
	if u, _ := em["unit"].(string); u == "lb" {
		from = "lb"
	}
	if from == to {
		return ws
	}
	conv := make([]any, len(ws))
	for i, w := range ws {
		v := w
		if to == "lb" {
			v = w / lbToKg
		} else {
			v = w * lbToKg
		}
		conv[i] = jsRound(v*10) / 10
	}
	return cleanWeights(conv)
}

// ownedWeightsFor is dumbbells.ts ownedWeightsFor: the loads this exercise can
// be done at with the bells you own, lightest first, in the unit and meaning
// the sets are logged in; nil when the inventory does not apply and the
// increment's grid stays in charge. Only dumbbell exercises with a load of
// their own: an added-weight (bodyweight) entry or a kettlebell keeps its
// grid. An exercise logged as both bells together on two bells moves in pairs
// (2 × each weight); every other meaning moves one bell at a time.
func ownedWeightsFor(S any, cfg any) []float64 {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	var bw bool
	if cm["bodyweight"] != nil {
		bw = jsTruth(cm["bodyweight"])
	} else {
		bw = isBodyweightEqOf(cm["id"])
	}
	if bw {
		return nil
	}
	// An assistance machine's stack is help, not load, and its progression runs
	// the other way.
	var stack []float64
	if isAssistedOf(cm) {
		stack = []float64{}
	} else {
		stack = stackOf(S, str(cm["id"]))
	}
	if len(stack) > 0 {
		return stack
	}
	ex, _ := exerciseOfID(cm["id"])
	if ex.Equipment != "dumbbell" {
		return nil
	}
	ws := dumbbellsOf(S)
	if len(ws) == 0 {
		return nil
	}
	if dbLoadFor(S, cm) == dbLoadTotal && bellsIn(cm) == 2 {
		paired := make([]float64, len(ws))
		for i, w := range ws {
			paired[i] = tidyWeight(w * 2)
		}
		return paired
	}
	return ws
}

// ownedKindFor is dumbbells.ts ownedKindFor: which list ownedWeightsFor answers
// from: "stack", "dumbbells", or "" for the increment.
func ownedKindFor(S any, cfg any) string {
	if ownedWeightsFor(S, cfg) == nil {
		return ""
	}
	if len(stackOf(S, str(objOf(cfg)["id"]))) > 0 {
		return "stack"
	}
	return "dumbbells"
}

const ownedEPS = 1e-6

// ownedUp is dumbbells.ts ownedUp: the n-th owned weight above w (the nearest
// one for an off-list weight); nil past the heaviest.
func ownedUp(ws []float64, w any, n int) (float64, bool) {
	if n < 1 {
		n = 1
	}
	var above []float64
	for _, x := range ws {
		if x > num0(w)+ownedEPS {
			above = append(above, x)
		}
	}
	if len(above) == 0 {
		return 0, false
	}
	if n > len(above) {
		n = len(above)
	}
	return above[n-1], true
}

// ownedDown is dumbbells.ts ownedDown: the nearest owned weight below w; nil
// under the lightest.
func ownedDown(ws []float64, w any) (float64, bool) {
	var below []float64
	for _, x := range ws {
		if x < num0(w)-ownedEPS {
			below = append(below, x)
		}
	}
	if len(below) == 0 {
		return 0, false
	}
	return below[len(below)-1], true
}

// ownedFloor is dumbbells.ts ownedFloor: the heaviest owned weight at or under
// x, else the lightest you have.
func ownedFloor(ws []float64, x float64) float64 {
	var under []float64
	for _, v := range ws {
		if v <= x+ownedEPS {
			under = append(under, v)
		}
	}
	if len(under) > 0 {
		return under[len(under)-1]
	}
	if len(ws) > 0 {
		return ws[0]
	}
	return 0
}

// ownedDeload is dumbbells.ts ownedDeload: a deload over owned weights: the
// owned weight nearest w × factor that is lighter than w, the heavier of two
// equally near. With nothing lighter it holds w.
func ownedDeload(ws []float64, w, factor float64) float64 {
	var below []float64
	for _, x := range ws {
		if x < w-ownedEPS {
			below = append(below, x)
		}
	}
	if len(below) == 0 {
		return w
	}
	ideal := w * factor
	best := below[0]
	bestD := math.Abs(best - ideal)
	for _, x := range below[1:] {
		d := math.Abs(x - ideal)
		if d < bestD-ownedEPS || (d <= bestD+ownedEPS && x > best) {
			best, bestD = x, d
		}
	}
	return best
}

// ownedAround is dumbbells.ts ownedAround: the owned weights either side of an
// ideal load, for the Epley deload (progression.js selectDeloadCandidate): the
// nearest at or under it and the nearest at or over it, never above max (or at
// it, when strict).
func ownedAround(ideal float64, ws []float64, max float64, strict bool) []float64 {
	if !(ideal > 0) || !(max > 0) {
		return nil
	}
	var ok []float64
	for _, x := range ws {
		if x > 0 && x <= max+1e-9 && (!strict || x < max-1e-9) {
			ok = append(ok, x)
		}
	}
	low, hasLow := 0.0, false
	for _, x := range ok {
		if x <= ideal+ownedEPS {
			low, hasLow = x, true
		}
	}
	high, hasHigh := 0.0, false
	for _, x := range ok {
		if x >= ideal-ownedEPS {
			high, hasHigh = x, true
			break
		}
	}
	seen := map[float64]bool{}
	var out []float64
	for _, v := range []struct {
		v   float64
		yes bool
	}{{low, hasLow}, {high, hasHigh}} {
		if v.yes && !seen[v.v] {
			seen[v.v] = true
			out = append(out, v.v)
		}
	}
	sort.Float64s(out)
	return out
}

// rowsOnOwned is dumbbells.ts rowsOnOwned: a freshly built exercise's open work
// rows put on what the gym holds: each weight the heaviest owned load at or
// under it. Warm-ups, done rows and rows without a load stay untouched; a
// per-side row moves both sides. Nil `owned` leaves the rows as they are.
func rowsOnOwned(rows, owned []any) []any {
	if len(owned) == 0 || rows == nil {
		return rows
	}
	snap := func(w any) any {
		if num0(w) > 0 {
			return ownedFloor(toFloats(owned), num0(w))
		}
		return w
	}
	out := make([]any, 0, len(rows))
	for _, item := range rows {
		sm := objOf(item)
		if sm == nil || jsTruth(sm["done"]) {
			out = append(out, item)
			continue
		}
		warm := str(sm["phase"]) == "warmup" || (sm["phase"] == nil && jsStrictBool(sm["warmup"]))
		if warm {
			out = append(out, item)
			continue
		}
		row := map[string]any{}
		for k, v := range sm {
			row[k] = v
		}
		row["w"] = snap(sm["w"])
		if sides := objOf(sm["sides"]); sides != nil && objOf(sides["L"]) != nil && objOf(sides["R"]) != nil {
			newSides := map[string]any{}
			for k, v := range sides {
				newSides[k] = v
			}
			for _, side := range []string{"L", "R"} {
				lm := objOf(newSides[side])
				if lm == nil {
					continue
				}
				nm := map[string]any{}
				for k, v := range lm {
					nm[k] = v
				}
				nm["w"] = snap(lm["w"])
				newSides[side] = nm
			}
			row["sides"] = newSides
		}
		out = append(out, row)
	}
	return out
}

func toFloats(list []any) []float64 {
	out := make([]float64, 0, len(list))
	for _, v := range list {
		out = append(out, num0(v))
	}
	return out
}

// parseWeightList is dumbbells.ts parseWeightList: several weights typed or
// pasted at once (#926): one per line, or separated by commas, semicolons or
// spaces. `decimalComma` is whether this language writes 2,5 for two and a
// half. Units typed along ("20 kg") are ignored.
func parseWeightList(text any, decimalComma bool) []float64 {
	s := str(text)
	unitRE := regexp.MustCompile(`(?i)(kg|lbs?)\b`)
	s = unitRE.ReplaceAllString(s, " ")
	s = strings.NewReplacer("،", " ", "，", " ", "、", " ", "；", " ").Replace(s)
	if decimalComma {
		s = regexp.MustCompile(`,(?=\s|$)`).ReplaceAllString(s, " ")
	} else {
		s = strings.ReplaceAll(s, ",", " ")
	}
	var toks []string
	for _, tok := range strings.FieldsFunc(s, func(r rune) bool { return r == ' ' || r == '\t' || r == '\n' || r == ';' || r == '\r' }) {
		if tok == "" {
			continue
		}
		n := strings.ReplaceAll(tok, ",", ".")
		if numRE.MatchString(n) {
			toks = append(toks, n)
		}
	}
	return cleanWeights(strListAny(toks))
}

var numRE = regexp.MustCompile(`^\d*\.?\d+$`)

func strListAny(vs []string) []any {
	out := make([]any, len(vs))
	for i, s := range vs {
		out[i] = s
	}
	return out
}
