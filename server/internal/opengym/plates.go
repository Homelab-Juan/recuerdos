// Plate loading for a set row (plates.ts): which plates go on for THIS weight,
// from the plates you own.
//
// bar.ts knows the bar and splits what is beyond it per side. This module
// turns that number into plates ("45 + 5"), and does the same for a single
// stack (a dip belt, a landmine, a plate-loaded machine, a sled). Both read
// the plate inventory in S.plates: pairs per denomination, kept per unit like
// the bar weight is — a 45 lb plate is a 45 lb plate, a unit switch does not
// turn it into a 20.4 kg one — so a profile with no inventory of its own gets
// the standard set for its unit, six pairs of each, which is a rack, not a
// home gym.
//
// Logged weights stay the total on the bar (or the added load). Everything
// here is display.
package opengym

import (
	"math"
	"sort"
)

// plateSizes is plates.ts PLATE_SIZES: the plate sizes the inventory editor
// lists, heaviest first, per unit. The kg list has the 2, 1.5 and 1 kg change
// plates of gyms that stock whole and half kilos (#510, Discord "1 kg / 2 kg
// discs"), and the lb list the 1 lb and 0.5 lb fractional plates.
var plateSizes = map[string][]float64{
	"kg": {25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5},
	"lb": {45, 35, 25, 15, 10, 5, 2.5, 1.25, 1, 0.5},
}

// uncommonPlateSizes is plates.ts UNCOMMON: sizes a gym without an inventory
// of its own is assumed NOT to have. The standard set, the one every profile
// had before, stays exactly what it was.
var uncommonPlateSizes = map[string]map[float64]bool{
	"kg": {2: true, 1.5: true, 1: true, 0.5: true},
	"lb": {15: true, 1.25: true, 1: true, 0.5: true},
}

// defaultPairs is plates.ts DEFAULT_PAIRS: pairs of each size the default
// inventory holds — plenty, the way a rack is.
const defaultPairs = 6

// singleEq is plates.ts SINGLE_EQ: equipment that loads a single stack rather
// than two sides of a bar.
var singleEq = map[string]bool{"weighted": true, "sled machine": true}

// plateUnitOf is plates.ts unitOf: the profile's weight unit.
func plateUnitOf(S any) string {
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		return "lb"
	}
	return "kg"
}

// platePair is one inventory entry: a size and how many pairs of it.
type platePair struct {
	W float64
	N int
}

// sizeKV is plates.ts sizesOf's [key, value] pair.
type sizeKV struct {
	k any
	v any
}

// sizesOf is plates.ts sizesOf: the sizes of a stored plate list with their
// counts, `_ts` and junk keys left out.
func sizesOf(entry any) []sizeKV {
	m := objOf(entry)
	if m == nil {
		return nil
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var out []sizeKV
	for _, k := range keys {
		if num0(k) > 0 {
			out = append(out, sizeKV{k: k, v: m[k]})
		}
	}
	return out
}

// ownsPlates is plates.ts ownsPlates: whether this profile counts its own
// plates for its unit, rather than loading the standard set.
func ownsPlates(S any) bool {
	return len(sizesOf(objOf(objOf(S)["plates"])[plateUnitOf(S)])) > 0
}

// inventoryFor is plates.ts inventoryFor: the plates this profile can load,
// heaviest first. S.plates[unit] is { [size]: count, _ts }; absent or without
// any size → the default set.
func inventoryFor(S any) []platePair {
	unit := plateUnitOf(S)
	own := sizesOf(objOf(objOf(S)["plates"])[unit])
	var out []platePair
	if len(own) > 0 {
		for _, kv := range own {
			w := num0(kv.k)
			n := int(math.Floor(num0(kv.v)))
			if w > 0 && n > 0 {
				out = append(out, platePair{W: w, N: n})
			}
		}
	} else {
		for _, w := range plateSizes[unit] {
			if !uncommonPlateSizes[unit][w] {
				out = append(out, platePair{W: w, N: defaultPairs})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].W > out[j].W })
	return out
}

// plateListCopy is the inventory map withPlatePairs/withoutPlateSize start
// from: the profile's own sizes when it counts them, the standard set copied
// in otherwise — so the list the inventory sheet shows is always the one the
// rows load from.
func plateListCopy(S any) map[string]any {
	unit := plateUnitOf(S)
	if ownsPlates(S) {
		list := map[string]any{}
		for _, kv := range sizesOf(objOf(objOf(S)["plates"])[unit]) {
			list[str(kv.k)] = kv.v
		}
		return list
	}
	list := map[string]any{}
	for _, p := range inventoryFor(S) {
		list[numString(p.W)] = float64(p.N)
	}
	return list
}

// withPlatePairs is plates.ts withPlatePairs: S.plates with `n` pairs of size
// `w` for the profile's unit, stamped.
func withPlatePairs(S any, w float64, n any, now int64) map[string]any {
	unit := plateUnitOf(S)
	list := plateListCopy(S)
	nn := math.Max(0, jsRound(num0(n)))
	list[numString(w)] = nn
	out := copyMap(objOf(objOf(S)["plates"]))
	stamped := map[string]any{"_ts": float64(now)}
	for k, v := range list {
		stamped[k] = v
	}
	out[unit] = stamped
	return out
}

// plateSizesFor is plates.ts plateSizesFor: the sizes the inventory editor
// lists for this profile's unit, heaviest first: the usual ones, plus any size
// of its own (#886: a gym with 3 and 4 kg plates, 0.25 kg micro plates).
func plateSizesFor(S any) []float64 {
	unit := plateUnitOf(S)
	seen := map[float64]bool{}
	var out []float64
	for _, w := range plateSizes[unit] {
		if !seen[w] {
			seen[w] = true
			out = append(out, w)
		}
	}
	for _, kv := range sizesOf(objOf(objOf(S)["plates"])[unit]) {
		if w := num0(kv.k); !seen[w] {
			seen[w] = true
			out = append(out, w)
		}
	}
	sort.Sort(sort.Reverse(sort.Float64Slice(out)))
	return out
}

// isPlateSize is plates.ts isPlateSize: whether a size is one a plate can be —
// positive, under 100, on the quarter grid the loader counts in.
func isPlateSize(w any) bool {
	n := num0(w)
	return n > 0 && n < 100 && math.Abs(n*plateQ-math.Round(n*plateQ)) < 1e-9
}

// isStandardPlate is plates.ts isStandardPlate: whether `w` is one of the usual
// sizes for the profile's unit (a size of its own can be removed).
func isStandardPlate(S any, w any) bool {
	for _, v := range plateSizes[plateUnitOf(S)] {
		if v == num0(w) {
			return true
		}
	}
	return false
}

// withoutPlateSize is plates.ts withoutPlateSize: S.plates without the size `w`
// for the profile's unit, stamped (#886). A usual size stays in the editor at
// 0 pairs; a size of its own leaves the list. The rest of the list is kept as
// it was, the standard set copied in first like withPlatePairs.
func withoutPlateSize(S any, w any, now int64) map[string]any {
	unit := plateUnitOf(S)
	list := plateListCopy(S)
	if isStandardPlate(S, w) {
		list[numString(num0(w))] = float64(0)
	} else {
		for k := range list {
			if num0(k) == num0(w) {
				delete(list, k)
			}
		}
	}
	// Nothing left at all would read as "the standard set" again; keep one zero
	// so it stays "none".
	if len(list) == 0 {
		list[numString(plateSizes[unit][0])] = float64(0)
	}
	out := copyMap(objOf(objOf(S)["plates"]))
	stamped := map[string]any{"_ts": float64(now)}
	for k, v := range list {
		stamped[k] = v
	}
	out[unit] = stamped
	return out
}

// withStandardPlates is plates.ts withStandardPlates: S.plates with the
// profile's unit back on the standard set: a stamped list with no sizes.
func withStandardPlates(S any, now int64) map[string]any {
	out := copyMap(objOf(objOf(S)["plates"]))
	out[plateUnitOf(S)] = map[string]any{"_ts": float64(now)}
	return out
}

// loadKindOf is plates.ts loadKindOf: an exercise's own loading as S.loadKind
// stores it: 'pairs' | 'single' | 'none', or "" when the equipment decides. A
// bare string is how the first builds of plate loading stored it, and still
// reads as that kind.
func loadKindOf(value any) string {
	v := value
	if m := objOf(value); m != nil {
		v = m["kind"]
	}
	if s, _ := v.(string); s == "pairs" || s == "single" || s == "none" {
		return s
	}
	return ""
}

// withLoadKind is plates.ts withLoadKind: S.loadKind with the exercise's
// loading set to `kind`, or back on its equipment's for "".
func withLoadKind(m map[string]any, exID string, kind any, now int64) map[string]any {
	out := copyMap(m)
	out[exID] = map[string]any{"kind": loadKindOf(kind), "_ts": float64(now)}
	return out
}

// pairsOf is plates.ts pairsOf: the count of one size in this profile's
// inventory (0 when it has none).
func pairsOf(S any, w float64) int {
	for _, p := range inventoryFor(S) {
		if p.W == w {
			return p.N
		}
	}
	return 0
}

// plateQ is plates.ts Q: everything is done in quarter-units so 1.25 and 2.5
// stay exact integers.
const plateQ = 4

// plateUnit is plates.ts q.
func plateUnit(w float64) int { return int(jsRound(w * plateQ)) }

// plateStackOut is plates.ts PlateStack.
type plateStackOut struct {
	Plates  []float64
	Missing float64
}

// plateStack is plates.ts plateStack: plates for `weight`, from `inv`
// (heaviest first). Heaviest-first greedy when that lands exactly — the way a
// bar is loaded in practice. When greedy misses (a home gym with one pair of
// each size, an odd inventory) the fewest plates that hit the weight exactly,
// biased to heavier plates on ties. When nothing hits it, the closest load
// BELOW and what is missing. Missing 0 = exact.
func plateStack(weight any, inv []platePair) plateStackOut {
	requested := math.Max(0, num0(weight))
	target := math.Floor(requested * plateQ)
	if target == 0 {
		return plateStackOut{Missing: requested}
	}
	items := make([]platePair, 0, len(inv))
	for _, p := range inv {
		if p.W > 0 && p.N > 0 {
			items = append(items, p)
		}
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].W > items[j].W })
	// 1. greedy
	var greedy []float64
	left := target
	for _, p := range items {
		unit := plateUnit(p.W)
		k := math.Min(float64(p.N), math.Floor(left/float64(unit)))
		for ; k > 0; k-- {
			greedy = append(greedy, p.W)
			left -= float64(unit)
		}
	}
	// At or beyond everything you own, greedy has already put every plate on and
	// the rest is missing. The search below would only find that again, with a
	// table as long as the target: a typo like 9999 in a weight field built it
	// on every keystroke.
	all := 0.0
	for _, p := range items {
		all += float64(plateUnit(p.W)) * float64(p.N)
	}
	targetI := int(target)
	if left == 0 || target >= all {
		return plateStackOut{Plates: greedy, Missing: requested - (target-left)/plateQ}
	}
	// 2. exact fit with the fewest plates: f[i][s] = min plates using sizes i..
	// to make s.
	const inf = 1e9
	f := make([][]int, len(items)+1)
	for i := range f {
		f[i] = make([]int, targetI+1)
		for s := range f[i] {
			f[i][s] = inf
		}
	}
	f[len(items)][0] = 0
	for i := len(items) - 1; i >= 0; i-- {
		unit := plateUnit(items[i].W)
		cap := items[i].N
		for s := 0; s <= targetI; s++ {
			best := f[i+1][s]
			for k := 1; k <= cap && k*unit <= s; k++ {
				v := f[i+1][s-k*unit]
				if v+k < best {
					best = v + k
				}
			}
			f[i][s] = best
		}
	}
	// The heaviest reachable sum at or below the target (the target itself when
	// it fits).
	sum := targetI
	for sum > 0 && f[0][sum] >= inf {
		sum--
	}
	var plates []float64
	s := sum
	for i := 0; i < len(items); i++ {
		unit := plateUnit(items[i].W)
		cap := items[i].N
		// Largest k that still leaves an optimal remainder → heavier plates on
		// ties.
		for k := int(math.Min(float64(cap), math.Floor(float64(s)/float64(unit)))); k >= 0; k-- {
			if f[i+1][s-k*unit]+k == f[i][s] {
				for j := 0; j < k; j++ {
					plates = append(plates, items[i].W)
				}
				s -= k * unit
				break
			}
		}
	}
	return plateStackOut{Plates: plates, Missing: requested - float64(sum)/plateQ}
}

// plateDeltaOut is plates.ts plateDelta's result.
type plateDeltaOut struct {
	Strip []float64
	Add   []float64
}

// plateDelta is plates.ts plateDelta: going from one stack to the next — what
// comes off and what goes on (multiset difference), each heaviest first. Both
// empty when nothing changes.
func plateDelta(prev, next []float64) plateDeltaOut {
	count := func(arr []float64) map[float64]int {
		m := map[float64]int{}
		for _, w := range arr {
			m[w]++
		}
		return m
	}
	a, b := count(prev), count(next)
	var strip, add []float64
	for w, n := range a {
		for i := 0; i < n-b[w]; i++ {
			strip = append(strip, w)
		}
	}
	for w, n := range b {
		for i := 0; i < n-a[w]; i++ {
			add = append(add, w)
		}
	}
	sort.Sort(sort.Reverse(sort.Float64Slice(strip)))
	sort.Sort(sort.Reverse(sort.Float64Slice(add)))
	return plateDeltaOut{Strip: strip, Add: add}
}

// loadKindFor is plates.ts loadKindFor: how an exercise's weight is loaded —
// 'pairs' (a bar or a two-post machine — plates split per side beyond the
// bar), 'single' (one stack: dip belt, landmine, plate-loaded machine, sled —
// all of it beyond the base weight), 'none' (dumbbells, kettlebells, cables,
// pin machines, bands). The user's own choice in S.loadKind wins; otherwise bar
// equipment → pairs, body-weight and "weighted" exercises and sleds → single
// (the added load is what you hang on), the rest → none. A band's "weight" is
// its tension, not plates, so bands are none even though isBw counts them.
func loadKindFor(S any, cfgOrID any) string {
	var cfg map[string]any
	if s, ok := cfgOrID.(string); ok {
		cfg = map[string]any{"id": s}
	} else if cm := objOf(cfgOrID); cm != nil {
		cfg = cm
	} else {
		cfg = map[string]any{}
	}
	ex, _ := exerciseOfID(cfg["id"])
	if own := loadKindOf(objOf(objOf(S)["loadKind"])[str(cfg["id"])]); own != "" {
		return own
	}
	if usesBar(ex) {
		return "pairs"
	}
	if ex.Equipment == "band" || ex.Equipment == "resistance band" {
		return "none"
	}
	if singleEq[ex.Equipment] || isBw(cfg) {
		return "single"
	}
	return "none"
}

// baseWeightFor is plates.ts baseWeightFor: the weight that is there before
// any plate goes on, in the profile unit: the bar for bar exercises (S.barWeights
// override, 0 = "no bar", else your bar for the type in S.barDefaults, else the
// built-in), the explicit override for anything else (a sled's own weight), 0
// otherwise.
func baseWeightFor(S any, exOrID any) float64 {
	ex, ok := exerciseOfID(exOrID)
	if !ok {
		return 0
	}
	own := objOf(objOf(S)["barWeights"])[ex.ID]
	if f, ok := num(own); ok && f >= 0 {
		return f
	}
	v, _ := barTypeWeight(S, ex.Equipment)
	return v
}

// rowLoadOut is plates.ts RowLoad: the load line for one set row.
type rowLoadOut struct {
	Kind     string
	PerSide  float64
	Plates   []float64
	Missing  float64
	BarOnly  bool
	UnderBar bool
	Bar      float64
}

// rowLoad is plates.ts rowLoad: the load line for one set row: nil when there
// is nothing to load (kind none, no weight); { barOnly: true } when the weight
// is at or below the base; otherwise the stack for the per-side (pairs) or
// total (single) load plus what is missing from the inventory.
func rowLoad(kind string, weight, base any, inv []platePair) *rowLoadOut {
	if kind != "pairs" && kind != "single" {
		return nil
	}
	w := num0(weight)
	if !(w > 0) {
		return nil
	}
	b := math.Max(0, num0(base))
	out := &rowLoadOut{Kind: kind}
	// Under the bar is not "bar only": a weight no bar this heavy can show,
	// which usually means the log counts the plates without the bar (Discord,
	// 2026-11-04). `bar` names it for the line.
	if w <= b {
		out.BarOnly = true
		if w < b {
			out.UnderBar = true
			out.Bar = b
		}
		return out
	}
	div := 1.0
	if kind == "pairs" {
		div = 2
	}
	out.PerSide = jsRound((w-b)/div*100) / 100
	// The inventory counts pairs. A bar takes one plate of a pair per side; a
	// single stack can take both, so one pair of 20s is two 20s on a sled, not
	// one.
	stock := inv
	if kind == "single" {
		stock = make([]platePair, len(inv))
		for i, p := range inv {
			stock[i] = platePair{W: p.W, N: p.N * 2}
		}
	}
	st := plateStack(out.PerSide, stock)
	out.Plates = st.Plates
	out.Missing = st.Missing
	return out
}

// sameLoad is plates.ts sameLoad: two rows load the same when their stacks
// match, both are (or are not) bar-only, and the same amount is missing.
func sameLoad(a, b *rowLoadOut) bool {
	if a == nil || b == nil {
		return false
	}
	if a.BarOnly != b.BarOnly || a.UnderBar != b.UnderBar || a.Missing != b.Missing {
		return false
	}
	if len(a.Plates) != len(b.Plates) {
		return false
	}
	for i := range a.Plates {
		if a.Plates[i] != b.Plates[i] {
			return false
		}
	}
	return true
}

// dropGrid is plates.ts dropGrid: where a drop-set's next weight may land
// (workout-model.ts nextDropWeight): on the dumbbells this profile owns for a
// dumbbell lift, on the plates this profile owns when it has counted them and
// the exercise is plate-loaded — the heaviest load at or below the drop that
// those plates make — else on the exercise's own weight step. A drop rounded
// to .5 read 48.5 kg on a bar that loads in 2.5s (QA 1.3.9).
func dropGrid(S any, cfg any) any {
	// A dumbbell lift with the bells you own listed (issue #376) drops to the
	// heaviest one at or under the drop: a 20% drop from 21 kg is 16.8, and the
	// rack holds a 15.
	owned := ownedWeightsFor(S, cfg)
	if owned != nil {
		return func(w float64) float64 { return ownedFloor(owned, w) }
	}
	kind := loadKindFor(S, cfg)
	if ownsPlates(S) && (kind == "pairs" || kind == "single") {
		cm := objOf(cfg)
		var id any
		if cm != nil {
			id = cm["id"]
		}
		base := baseWeightFor(S, id)
		inv := inventoryFor(S)
		per := 1.0
		if kind == "pairs" {
			per = 2
		}
		return func(w float64) float64 {
			if w <= base {
				if base > 0 {
					return base
				}
				return w
			}
			rl := rowLoad(kind, w, base, inv)
			if rl == nil {
				return w
			}
			return base + per*math.Max(0, rl.PerSide-rl.Missing)
		}
	}
	unit := "kg"
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		unit = "lb"
	}
	return weightIncrement(cfg, unit)
}
