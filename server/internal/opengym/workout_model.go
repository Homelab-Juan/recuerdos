// Set-row semantics (workout-model.ts): the phase, shape, mode and per-side
// rules shared by the session builder, the history readers and the muscle
// map. A set row is the document's own map — no typed copy: the row keeps
// whatever it carries (drops, clusters, sides, effort, media) and these read
// the keys they know, the way the app's guards read them.
package opengym

import (
	"math"
	"strings"
)

// The four set modes.
const (
	modeReps     = "reps"
	modeTime     = "time"
	modeCardio   = "cardio"
	modeDistance = "distance"
)

// The two set phases and the three shapes.
const (
	phaseWarmup = "warmup"
	phaseWork   = "work"

	shapeStraight  = "straight"
	shapeDropset   = "dropset"
	shapeRestpause = "restpause"
)

func isMode(token string) bool {
	switch token {
	case modeReps, modeTime, modeCardio, modeDistance:
		return true
	}
	return false
}

func normalizedPhase(value any, fallback string) string {
	token := ""
	if s, ok := value.(string); ok {
		token = strings.ToLower(strings.TrimSpace(s))
	}
	if token == "warmup" || token == "warm-up" || token == "warm_up" {
		return phaseWarmup
	}
	if token == "work" {
		return phaseWork
	}
	if fallback == phaseWarmup {
		return phaseWarmup
	}
	return phaseWork
}

// phaseForSet resolves a row's phase. An explicit phase wins over the legacy
// warmup boolean.
func phaseForSet(set any, fallback string) string {
	if fallback == "" {
		fallback = phaseWork
	}
	source := objOf(set)
	if source == nil {
		return normalizedPhase(nil, fallback)
	}
	if v, ok := source["phase"]; ok && v != nil && v != "" {
		return normalizedPhase(v, fallback)
	}
	if b, ok := source["warmup"].(bool); ok && b {
		return phaseWarmup
	}
	return normalizedPhase(nil, fallback)
}

func isWarmupRow(set any) bool { return phaseForSet(set, phaseWork) == phaseWarmup }

// setType is a row's shape beyond warm-up/work. Both extras ride on the row
// itself — same card, not a new set in the array.
func setType(set any) string {
	source := objOf(set)
	if source == nil {
		return shapeStraight
	}
	if s, ok := source["type"].(string); ok && (s == shapeDropset || s == shapeRestpause) {
		return s
	}
	return shapeStraight
}

func isDropSet(set any) bool      { return setType(set) == shapeDropset }
func isRestPauseSet(set any) bool { return setType(set) == shapeRestpause }

// isClusterSet: a rest-pause row whose r is the total and whose clusters are
// the mini-sets, plus cluster: true for its name.
func isClusterSet(set any) bool {
	source := objOf(set)
	return isRestPauseSet(set) && source != nil && jsStrictBool(source["cluster"])
}

// jsStrictBool is the app's `=== true`.
func jsStrictBool(v any) bool {
	b, ok := v.(bool)
	return ok && b
}

// isFailureSet: a set taken to failure — its own optional failure: true on
// the row, never a warm-up whatever it carries.
func isFailureSet(set any) bool {
	source := objOf(set)
	if source == nil {
		return false
	}
	return jsStrictBool(source["failure"]) && !isWarmupRow(source)
}

// dropsOf: a drop-set's weight drops, oldest first; empty for anything else.
func dropsOf(set any) []any {
	source := objOf(set)
	if source == nil || !isDropSet(source) {
		return nil
	}
	return listOf(source["drops"])
}

// clustersOf: a rest-pause set's short-rest bursts, oldest first.
func clustersOf(set any) []any {
	source := objOf(set)
	if source == nil || !isRestPauseSet(source) {
		return nil
	}
	return listOf(source["clusters"])
}

// extraVolumeOf: weight x reps from a drop-set's drops, on top of its own
// main set. A rest-pause row's r IS the total — its clusters are the
// breakdown, not extra volume. A per-side set carries its drops on each
// side, so the extra volume is the sum of both sides' drops.
func extraVolumeOf(set any) float64 {
	source := objOf(set)
	if source == nil {
		return 0
	}
	if isSideSet(source) {
		sides := objOf(source["sides"])
		total := 0.0
		if sides != nil {
			total += sideDropsVolume(sides["L"])
			total += sideDropsVolume(sides["R"])
		}
		return total
	}
	return dropsVolume(source)
}

func dropsVolume(set any) float64 {
	total := 0.0
	for _, item := range dropsOf(set) {
		d := objOf(item)
		if d == nil {
			continue
		}
		total += num0(d["w"]) * num0(d["r"])
	}
	return total
}

func sideDropsVolume(side any) float64 { return dropsVolume(objOf(side)) }

/* ---------- one-sided (unilateral) sets ---------- */

// isSideSet: a per-side row logs each side on its own — weight, reps, effort
// and its own done tick, held in sides: { L, R }.
func isSideSet(set any) bool {
	s := objOf(set)
	if s == nil {
		return false
	}
	sides := objOf(s["sides"])
	if sides == nil {
		return false
	}
	return objOf(sides["L"]) != nil && objOf(sides["R"]) != nil
}

// sideDone is the app's `v.done === true` on a side.
func sideDone(side any) bool {
	s := objOf(side)
	return s != nil && jsStrictBool(s["done"])
}

// sideOf normalises one side row: the weight, reps and done tick it keeps,
// the effort tail and its own intensifier when it carries them.
func sideOf(value any) map[string]any {
	v := objOf(value)
	out := map[string]any{
		"w":    num0(v["w"]),
		"r":    num0(v["r"]),
		"done": v != nil && jsStrictBool(v["done"]),
	}
	if v == nil {
		return out
	}
	if rir, ok := v["rir"]; ok && rir != nil {
		out["rir"] = rir
	}
	if rpe, ok := v["rpe"]; ok && rpe != nil {
		out["rpe"] = rpe
	}
	if s, ok := v["weightOrigin"].(string); ok && s == weightOriginManual {
		out["weightOrigin"] = weightOriginManual
	}
	if t, ok := v["type"].(string); ok && (t == shapeDropset || t == shapeRestpause) {
		out["type"] = t
	}
	if jsStrictBool(v["cluster"]) && v["type"] == shapeRestpause {
		out["cluster"] = true
	}
	if jsStrictBool(v["act"]) && v["type"] == shapeRestpause {
		out["act"] = true
	}
	if drops := listOf(v["drops"]); drops != nil {
		out["drops"] = drops
	}
	if clusters := listOf(v["clusters"]); clusters != nil {
		out["clusters"] = clusters
	}
	return out
}

const weightOriginManual = "manual"

// makeSideSet builds a per-side row from a plain row: each side starts as
// half the row's total reps at the same weight, carrying nothing done yet.
func makeSideSet(row any) map[string]any {
	base := objOf(row)
	if base == nil {
		base = map[string]any{}
	}
	half := math.Round(num0(base["r"]) / 2)
	w := num0(base["w"])
	side := func() map[string]any { return map[string]any{"w": w, "r": half, "done": false} }
	next := make(map[string]any, len(base)+1)
	for k, v := range base {
		next[k] = v
	}
	next["sides"] = map[string]any{"L": side(), "R": side()}
	delete(next, "rir")
	delete(next, "rpe")
	return syncSideAggregate(next)
}

// syncSideAggregate recomputes the row's scalar mirror (r = the both-sides
// total, w = the heavier side, done = both sides) from its two sides, and the
// effort tail shows the harder side. A no-op copy for a row that is not
// per-side, so callers can pipe every edit through it unconditionally.
func syncSideAggregate(row any) map[string]any {
	base := objOf(row)
	if base == nil {
		return map[string]any{}
	}
	if !isSideSet(base) {
		out := make(map[string]any, len(base))
		for k, v := range base {
			out[k] = v
		}
		return out
	}
	sides := objOf(base["sides"])
	l := sideOf(sides["L"])
	r := sideOf(sides["R"])
	out := make(map[string]any, len(base)+1)
	for k, v := range base {
		out[k] = v
	}
	out["sides"] = map[string]any{"L": l, "R": r}
	out["r"] = num0(l["r"]) + num0(r["r"])
	out["w"] = max(num0(l["w"]), num0(r["w"]))
	out["done"] = sideDone(l) && sideDone(r)
	delete(out, "rir")
	delete(out, "rpe")
	var rirs []float64
	var rpes []float64
	if v, ok := num(l["rir"]); ok {
		rirs = append(rirs, v)
	}
	if v, ok := num(r["rir"]); ok {
		rirs = append(rirs, v)
	}
	if v, ok := num(l["rpe"]); ok {
		rpes = append(rpes, v)
	}
	if v, ok := num(r["rpe"]); ok {
		rpes = append(rpes, v)
	}
	if len(rirs) > 0 {
		best := rirs[0]
		for _, v := range rirs[1:] {
			if v < best {
				best = v
			}
		}
		out["rir"] = best
	} else if len(rpes) > 0 {
		best := rpes[0]
		for _, v := range rpes[1:] {
			if v > best {
				best = v
			}
		}
		out["rpe"] = best
	}
	// Drops/clusters live on the sides now, so the row itself never carries
	// them — only the shared type so the shape readers still classify it.
	delete(out, "drops")
	delete(out, "clusters")
	delete(out, "type")
	sideType := shapeStraight
	if setType(l) != shapeStraight {
		sideType = setType(l)
	} else if setType(r) != shapeStraight {
		sideType = setType(r)
	}
	if sideType != shapeStraight {
		out["type"] = sideType
	}
	return out
}

// hasCompletedWork includes a completed limb even when its partner is still
// unchecked.
func hasCompletedWork(set any) bool {
	if isSideSet(set) {
		sides := objOf(set)["sides"]
		return sideDone(sides.(map[string]any)["L"]) || sideDone(sides.(map[string]any)["R"])
	}
	s := objOf(set)
	return s != nil && jsStrictBool(s["done"])
}

// completedVolumeOf: actual completed load x reps; the scalar maximum weight
// is only a summary.
func completedVolumeOf(set any) float64 {
	if isSideSet(set) {
		sides := objOf(set)["sides"].(map[string]any)
		return completedVolumeOf(sides["L"]) + completedVolumeOf(sides["R"])
	}
	s := objOf(set)
	if s == nil || !jsTruth(s["done"]) {
		return 0
	}
	return num0(s["w"])*num0(s["r"]) + extraVolumeOf(s)
}

// warmupSetupFields: a warm-up you set up yourself — its load, reps or length
// typed or stepped, or the row added by hand.
var warmupSetupFields = []string{"w", "r", "sec", "min", "speed", "incline", "level"}

// markWarmupEdited marks a warm-up row as set up by hand ("Planned sessions
// start from: Your last session" carries only these rows). Work rows never
// get it; effort and ticks are not setup.
func markWarmupEdited(row map[string]any, field string) map[string]any {
	if !isWarmupRow(row) {
		return row
	}
	if field != "" && !containsString(warmupSetupFields, field) {
		return row
	}
	if jsTruth(row["edited"]) {
		return row
	}
	out := make(map[string]any, len(row)+1)
	for k, v := range row {
		out[k] = v
	}
	out["edited"] = true
	return out
}

/* ---------- modes ---------- */

func normalizeMode(value any, fallback any) string {
	token := ""
	if s, ok := value.(string); ok {
		token = strings.ToLower(strings.TrimSpace(s))
	}
	if isMode(token) {
		return token
	}
	if isMode(str(fallback)) {
		return strings.ToLower(strings.TrimSpace(str(fallback)))
	}
	return modeReps
}

func modeFromUnit(value any) string {
	token := strings.ToLower(strings.TrimSpace(str(value)))
	switch token {
	case "rep", "reps", "repetition", "repetitions":
		return modeReps
	case "sec", "secs", "second", "seconds":
		return modeTime
	case "min", "mins", "minute", "minutes":
		return modeCardio
	}
	return ""
}

func explicitMode(source any) string {
	s := objOf(source)
	if s == nil {
		return ""
	}
	token := strings.ToLower(strings.TrimSpace(str(s["mode"])))
	if isMode(token) {
		return token
	}
	return modeFromUnit(s["unit"])
}

// inferredMode reads the legacy result fields: the fields a row carries say
// what the set measured.
func inferredMode(source any) string {
	s := objOf(source)
	if s == nil {
		return ""
	}
	if m := explicitMode(s); m != "" {
		return m
	}
	if strings.ToLower(strings.TrimSpace(str(s["mode"]))) == "amrap" {
		return modeReps
	}
	if s["min"] != nil || s["speed"] != nil {
		return modeCardio
	}
	if s["sec"] != nil || s["seconds"] != nil || s["durationSec"] != nil {
		return modeTime
	}
	if s["m"] != nil && s["r"] == nil {
		return modeDistance
	}
	if s["r"] != nil || s["reps"] != nil || s["actualReps"] != nil {
		return modeReps
	}
	return ""
}

// modeForSet resolves one row's mode: explicit row, parent target, then
// legacy result fields.
func modeForSet(set any, target any) string {
	if m := explicitMode(set); m != "" {
		return m
	}
	if m := inferredMode(target); m != "" {
		return m
	}
	if m := inferredMode(set); m != "" {
		return m
	}
	return modeReps
}

// modeForLoggedSet: a logged row can outlive an edit to its target. Use that
// target only if the row has no mode evidence.
func modeForLoggedSet(set any, target any) string {
	if m := inferredMode(set); m != "" {
		return m
	}
	if m := inferredMode(target); m != "" {
		return m
	}
	return modeReps
}

// modeForEntry resolves a single mode for an entry; mixed work-row modes
// intentionally return false (the app's null).
func modeForEntry(entry any, fallback any) (string, bool) {
	source := objOf(entry)
	if source == nil {
		return modeReps, true
	}
	target := objOf(source["target"])
	if target == nil {
		target = source
	}
	sets := listOf(source["sets"])
	var work []any
	for _, s := range sets {
		if !isWarmupRow(s) {
			work = append(work, s)
		}
	}
	observed := work
	if len(observed) == 0 {
		observed = sets
	}
	seen := map[string]bool{}
	var modes []string
	for _, s := range observed {
		m := modeForSet(s, target)
		if !seen[m] {
			seen[m] = true
			modes = append(modes, m)
		}
	}
	if len(modes) > 1 {
		return "", false
	}
	if len(modes) == 1 {
		return modes[0], true
	}
	if m := inferredMode(target); m != "" {
		return m, true
	}
	if fallback == nil {
		return modeForSet(source, target), true
	}
	return normalizeMode(fallback, nil), true
}

/* ------------------------------------------------------------- drop sets and bursts -- */

// nextDropWeight is workout-model.ts nextDropWeight: the suggested weight for
// the next drop: pct% lighter than the previous weight, on a weight you can
// actually load. `grid` is the exercise's weight step (5 → 80 kg, not 80.5) or
// a func that snaps a weight onto the plates you own (plates.js dropGrid);
// without one it rounds to .5, the way it always did. A drop never comes out
// at or above the weight it drops from.
func nextDropWeight(prevWeight any, pct any, grid any) float64 {
	p := num0(pct)
	if p == 0 || p != p {
		p = 20
	}
	p = math.Min(90, math.Max(1, p))
	prev := math.Max(0, num0(prevWeight))
	raw := prev * (1 - p/100)
	tidy := func(w float64) float64 { return jsRound(w*1000) / 1000 }
	if fn, ok := grid.(func(float64) float64); ok {
		w := fn(raw)
		if w == w && !math.IsInf(w, 0) && w >= 0 {
			return tidy(w)
		}
	} else if step := num0(grid); step > 0 {
		w := math.Round(raw/step) * step
		if prev > 0 && w >= prev {
			w = prev - step
		}
		return tidy(math.Max(0, w))
	}
	return jsRound(raw*2) / 2
}

// nextBurstReps is workout-model.ts nextBurstReps: the suggested reps for the
// next rest-pause burst: roughly half the previous rep count.
func nextBurstReps(prevReps any) float64 {
	return math.Max(1, math.Round(num0(prevReps)/2))
}

// splitClusterReps is workout-model.ts splitClusterReps: a cluster set's
// mini-sets: `total` reps cut into chunks of `size`. 9 by 3 is [3, 3, 3]. A
// remainder of at least half a chunk is a mini-set of its own (11 by 3 is
// [3, 3, 3, 2]); a smaller one goes onto the last chunk, since a lone single
// is not a mini-set anyone does (10 by 3 is [3, 3, 4]).
func splitClusterReps(total, size any) []float64 {
	n := math.Max(0, math.Round(num0(total)))
	k := math.Max(1, math.Round(num0(size)))
	if n == 0 {
		return nil
	}
	count := int(math.Floor(n / k))
	out := make([]float64, count)
	for i := range out {
		out[i] = k
	}
	rest := n - float64(count)*k
	if rest != 0 {
		if count > 0 && rest < k/2 {
			out[count-1] += rest
		} else {
			out = append(out, rest)
		}
	}
	if len(out) == 0 {
		return []float64{n}
	}
	return out
}

// splitBurstReps is workout-model.ts splitBurstReps: a rest-pause total (the
// extra reps you want past the activation set) into a descending,
// roughly-halving sequence of bursts that adds back up to it — e.g. 12 →
// [6, 3, 2, 1].
func splitBurstReps(total any) []float64 {
	var bursts []float64
	remaining := math.Max(0, math.Round(num0(total)))
	for remaining > 0 {
		burst := math.Min(remaining, nextBurstReps(remaining))
		bursts = append(bursts, burst)
		remaining -= burst
	}
	return bursts
}
