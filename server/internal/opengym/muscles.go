// Which muscles an exercise trains, and how hard — the data behind every
// muscle map (muscles.ts).
//
// The exercise dataset names muscles in free text and is not consistent about
// it: "quads" and "quadriceps" are the same thing, so are "lats" and
// "latissimus dorsi", "core" and "abdominals". Every spelling collapses onto
// the muscles the body map can draw, via muscleAlias below. Anything
// genuinely undrawable (hands, ankles, "cardiovascular system") maps to
// nothing and is dropped rather than guessed at.
//
// Since 1.4.5 the shoulder is three heads (front, side, rear delts) and the
// lats are their own muscle, apart from the upper back. The catalogue names
// the head of every exercise. A plain "shoulders" (a custom exercise, an
// older plan, a muscle snapshot from before) is still a shoulder: it is the
// generic `deltoids`, shown as "Shoulders" and credited to all three heads,
// the front most (genericMuscles). And "Lats & upper back" was one muscle
// before: a row saved before the split (no mv: 2) that names it gets both
// (legacyMuscles).
//
// The muscle layer reads whatever it is handed — a catalogue row, one of the
// profile's exercises, or a stored entry's snapshot — through muscleMeta, the
// flattened key/value view the upstream functions read.
package opengym

import (
	"math"
	"sort"
	"strings"
)

// muscles is the list a map can shade, in head-to-toe order — also the order
// of any list built from them, so "what am I neglecting" reads top-down like
// a body.
var muscles = []string{
	"trapezius", "front-delts", "side-delts", "rear-delts", "chest", "lats", "upper-back", "serratus",
	"biceps", "triceps", "forearm",
	"abs", "obliques", "lower-back",
	"gluteal", "quadriceps", "hamstring", "adductors", "hip-flexors",
	"calves", "tibialis",
}

// muscleOrderHeadToToe is the MCP contract's muscleOrder(): the same list,
// a copy per call.
func muscleOrderHeadToToe() []string {
	out := make([]string, len(muscles))
	copy(out, muscles)
	return out
}

// inMuscleOrder: a picked list in the map's own order rather than the order
// the chips were tapped in — two people building the same exercise get the
// same exercise. Unknown names keep their place at the end. A generic
// shoulder sorts where its first head does.
func inMuscleOrder(list []string) []string {
	at := func(m string) int {
		if heads, ok := genericMuscles[m]; ok && len(heads) > 0 {
			m = heads[0].slug
		}
		for i, name := range muscles {
			if name == m {
				return i
			}
		}
		return len(muscles)
	}
	out := make([]string, len(list))
	copy(out, list)
	sort.SliceStable(out, func(i, j int) bool { return at(out[i]) < at(out[j]) })
	return out
}

// genericHead is one head of a generic muscle, in credit order.
type genericHead struct {
	slug  string
	share float64
}

// genericMuscles: a muscle name that stands for several of the map's muscles,
// with each one's share. Only the shoulder: a generic shoulder exercise is
// mostly pressing, so the front head leads.
var genericMuscles = map[string][]genericHead{
	"deltoids": {
		{slug: "front-delts", share: 1},
		{slug: "side-delts", share: 0.6},
		{slug: "rear-delts", share: 0.4},
	},
}

// expandSlug: the map's muscles a slug stands for — itself, or a generic
// one's heads, in credit order.
func expandSlug(slug string) []string {
	if heads, ok := genericMuscles[slug]; ok {
		out := make([]string, 0, len(heads))
		for _, h := range heads {
			out = append(out, h.slug)
		}
		return out
	}
	if slug == "" {
		return nil
	}
	return []string{slug}
}

// legacyMuscles: what a slug meant before the 1.4.5 split, for data saved
// before it (no mv: 2).
var legacyMuscles = map[string][]string{
	"upper-back": {"lats", "upper-back"},
}

// muscleModel is the model version written on custom exercises and snapshots
// since the split.
const muscleModel = 2

// muscleNames: the English display names; these strings are the contract's
// i18n keys. The cardio pseudo-muscle stays lowercase everywhere.
var muscleNames = map[string]string{
	"trapezius": "Traps", "deltoids": "Shoulders", "front-delts": "Front delts",
	"side-delts": "Side delts", "rear-delts": "Rear delts",
	"chest": "Chest", "lats": "Lats", "upper-back": "Upper back",
	"serratus": "Serratus", "biceps": "Biceps", "triceps": "Triceps", "forearm": "Forearms",
	"abs": "Abs", "obliques": "Obliques", "lower-back": "Lower back", "gluteal": "Glutes",
	"quadriceps": "Quads", "hamstring": "Hamstrings", "adductors": "Adductors",
	"hip-flexors": "Hip flexors", "calves": "Calves", "tibialis": "Shins",
	"cardiovascular system": "cardiovascular system",
}

// muscleName is the MCP label helper's resolution: the profile's dictionary
// (the EN contract carries none), then the built-in names, then the slug.
func muscleName(slug string) string {
	if name, ok := muscleNames[slug]; ok {
		return name
	}
	return slug
}

// muscleAlias: every spelling that occurs in the dataset's tg and sm fields.
// A nil value is "present but not drawable" — the same null the app reads.
var muscleAlias = map[string]any{
	// primaries
	"abs": "abs", "pectorals": "chest", "biceps": "biceps", "glutes": "gluteal", "delts": "deltoids",
	"front delts": "front-delts", "side delts": "side-delts", "rear delts": "rear-delts",
	"triceps": "triceps", "upper back": "upper-back", "lats": "lats", "calves": "calves",
	"quads": "quadriceps", "forearms": "forearm", "hamstrings": "hamstring", "spine": "lower-back",
	"traps": "trapezius", "adductors": "adductors", "serratus anterior": "serratus",
	"abductors": "gluteal", "levator scapulae": "trapezius", "cardiovascular system": "cardiovascular system",
	// secondaries
	"shoulders": "deltoids", "deltoids": "deltoids", "rear deltoids": "rear-delts",
	// The cuff's visible, trainable part is at the back of the shoulder.
	"rotator cuff": "rear-delts", "quadriceps": "quadriceps", "core": "abs", "abdominals": "abs",
	"lower abs": "abs", "chest": "chest", "upper chest": "chest", "hip flexors": "hip-flexors",
	"obliques": "obliques", "lower back": "lower-back", "rhomboids": "upper-back",
	"trapezius": "trapezius", "back": "upper-back", "latissimus dorsi": "lats",
	"brachialis": "biceps", "soleus": "calves", "shins": "tibialis", "wrists": "forearm",
	"wrist flexors": "forearm", "wrist extensors": "forearm", "grip muscles": "forearm",
	"groin": "adductors", "inner thighs": "adductors",
	"ankles": nil, "feet": nil, "hands": nil, "ankle stabilizers": nil,
	"sternocleidomastoid": nil,
}

// byBodyPart: custom exercises carry only a body part, so they fall back to
// it. Weights inside a group sum to 1 — "upper legs" spreads over three
// muscles rather than counting triple.
var byBodyPart = map[string]map[string]float64{
	"chest":      {"chest": 1},
	"back":       {"lats": 0.4, "upper-back": 0.4, "lower-back": 0.2},
	"shoulders":  {"front-delts": 0.4, "side-delts": 0.4, "rear-delts": 0.2},
	"upper arms": {"biceps": 0.5, "triceps": 0.5},
	"lower arms": {"forearm": 1},
	"waist":      {"abs": 0.7, "obliques": 0.3},
	"upper legs": {"quadriceps": 0.4, "hamstring": 0.35, "gluteal": 0.25},
	"lower legs": {"calves": 0.8, "tibialis": 0.2},
	"neck":       {"trapezius": 1},
	"full body":  {"chest": 0.2, "lats": 0.1, "upper-back": 0.1, "gluteal": 0.2, "quadriceps": 0.2, "hamstring": 0.1, "abs": 0.1},
	"cardio":     {},
}

// secondaryWeight: a supporting muscle counts this much against a primary.
const secondaryWeight = 0.4

/* ---------- the muscle meta view ---------- */

// muscleMeta is the flattened exercise a muscle function reads: the keys
// muscles.ts reads, whether the row is a catalogue Exercise, one of the
// profile's own exercises or a stored entry's snapshot.
type muscleMeta struct {
	id        string
	custom    bool
	mv        int // the muscle-model version written on the row (0 = none)
	name      string
	bp        string
	tg        string
	mg        string
	sm        []any
	weights   map[string]any // nil = absent
	snapshot  map[string]any // nil = absent
	groups    []any          // explicit muscle groups (first present); nil = absent
	primary   []any          // explicit primaries; nil = absent
	secondary []any          // explicit secondaries; nil = absent
	hasParts  bool
}

func anySliceOfStrings(list []string) []any {
	out := make([]any, 0, len(list))
	for _, s := range list {
		out = append(out, s)
	}
	return out
}

func anySliceOfWeights(w map[string]float64) map[string]any {
	if w == nil {
		return nil
	}
	out := make(map[string]any, len(w))
	for k, v := range w {
		out[k] = v
	}
	return out
}

// muscleMetaOfExercise: a typed catalogue or custom row.
func muscleMetaOfExercise(ex Exercise) muscleMeta {
	var groups []any
	if ex.MuscleGroups != nil {
		groups = anySliceOfStrings(ex.MuscleGroups)
	}
	var primary, secondary []any
	if ex.Primaries != nil {
		primary = anySliceOfStrings(ex.Primaries)
	}
	if ex.Secondaries != nil {
		secondary = anySliceOfStrings(ex.Secondaries)
	}
	return muscleMeta{
		id:        ex.ID,
		custom:    bool(ex.Custom),
		name:      ex.Name,
		bp:        ex.BodyPart,
		tg:        ex.Target,
		mg:        ex.MachineGroup,
		sm:        anySliceOfStrings(ex.Sm),
		weights:   anySliceOfWeights(ex.MuscleWeights),
		groups:    groups,
		primary:   primary,
		secondary: secondary,
		hasParts:  ex.Primaries != nil || ex.Secondaries != nil,
	}
}

// firstPresentMeta reads the app's firstPresent over the direct keys: the
// value of the first key the object carries, nil when it carries none (or
// carries it as null).
func firstPresentMeta(m map[string]any, keys ...string) (any, bool) {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			return v, true
		}
	}
	return nil, false
}

// muscleMetaOfDoc: a stored row — a custom exercise or an entry's snapshot —
// read with the app's own guards (arrayOf, firstPresent, hasOwnProperty).
func muscleMetaOfDoc(m map[string]any) muscleMeta {
	meta := muscleMeta{}
	if m == nil {
		return meta
	}
	meta.id = str(m["id"])
	meta.custom = jsStrictBool(m["custom"])
	meta.name = str(m["n"])
	if v, ok := m["bp"]; ok && v != nil {
		meta.bp = str(v)
	}
	if v, ok := m["mv"]; ok {
		if f, ok := num(v); ok {
			meta.mv = int(f)
		}
	}
	meta.tg = str(m["tg"])
	meta.mg = str(m["mg"])
	meta.sm = arrayOf(m["sm"])
	if w := objOf(m["muscleWeights"]); w != nil {
		meta.weights = w
	}
	if snap := objOf(m["muscleSnapshot"]); snap != nil {
		meta.snapshot = snap
	}
	if v, ok := firstPresentMeta(m, "muscleGroups", "muscles", "targetMuscles"); ok {
		if groups := arrayOf(v); len(groups) > 0 {
			meta.groups = groups
		}
	}
	primary, hasP := firstPresentMeta(m, "primaries", "primaryMuscles", "primary")
	secondary, hasS := firstPresentMeta(m, "secondaries", "secondaryMuscles", "secondary")
	if hasP || hasS {
		meta.hasParts = true
		meta.primary = arrayOf(primary)
		meta.secondary = arrayOf(secondary)
	}
	return meta
}

// muscleMetaOf normalises anything the muscle layer is handed.
func muscleMetaOf(v any) muscleMeta {
	switch row := v.(type) {
	case Exercise:
		return muscleMetaOfExercise(row)
	case map[string]any:
		return muscleMetaOfDoc(row)
	}
	return muscleMeta{}
}

// directKeysPresent: the app's hasDirect — the row carries muscle metadata
// of its own.
func (m muscleMeta) directKeysPresent() bool {
	if m.groups != nil || m.weights != nil || m.hasParts {
		return true
	}
	return m.tg != "" || m.mg != "" || len(m.sm) > 0
}

// metadataOf: completed history entries may retain a nested snapshot after
// their custom exercise is deleted from the profile catalogue. Prefer that
// snapshot when the outer entry has no muscle metadata of its own, while
// keeping direct/legacy entry fields authoritative when present.
func (m muscleMeta) metadataOf() muscleMeta {
	if m.snapshot == nil || m.directKeysPresent() {
		return m
	}
	return muscleMetaOfDoc(m.snapshot)
}

// isBuiltinExercise: the row is the catalogue's own (never a copy, a snapshot
// or a custom one).
func (m muscleMeta) isBuiltinExercise() bool {
	if m.custom || m.id == "" {
		return false
	}
	_, ok := lookupExercise(m.id)
	return ok
}

// isCatalogueCopy: a spread of a catalogue row — no customs, no weights of
// its own, an id the catalogue has.
func (m muscleMeta) isCatalogueCopy() bool {
	return !m.custom && m.weights == nil && m.id != "" && lookupExerciseID(m.id)
}

func lookupExerciseID(id string) bool {
	_, ok := lookupExercise(id)
	return ok
}

// isLegacy: the values come from before the split, so "Lats & upper back" is
// both again. A catalogue exercise is always the current model, also as a copy
// of its row; only a custom exercise, a plan file's or a history snapshot can
// be older.
func (m muscleMeta) isLegacy() bool {
	return m.mv != muscleModel && !m.isBuiltinExercise() && !m.isCatalogueCopy()
}

// canonicalMuscle: a spelling to the muscle the map can draw; false when the
// spelling is not drawable at all.
func canonicalMuscle(value any) (string, bool) {
	name := strings.ToLower(strings.TrimSpace(str(value)))
	if name == "" {
		return "", false
	}
	for _, m := range muscles {
		if m == name {
			return name, true
		}
	}
	if _, ok := genericMuscles[name]; ok {
		return name, true
	}
	if v, ok := muscleAlias[name]; ok {
		if s, ok := v.(string); ok {
			return s, true
		}
		return "", false
	}
	return "", false
}

// canonicalUnique: canonical muscle names, de-duplicated in order; legacy
// rows expand the pre-split muscles into both of their heads.
func canonicalUnique(values []any, legacy bool) []string {
	var out []string
	seen := map[string]bool{}
	for _, value := range values {
		slug, ok := canonicalMuscle(value)
		if !ok {
			continue
		}
		heads := []string{slug}
		if legacy {
			if legacyMuscles[slug] != nil {
				heads = legacyMuscles[slug]
			}
		}
		for _, s := range heads {
			if s != "" && !seen[s] {
				seen[s] = true
				out = append(out, s)
			}
		}
	}
	return out
}

// explicitParts: the app's explicitPartsOf.
func (m muscleMeta) explicitParts() (primary, secondary []any, ok bool) {
	if !m.hasParts {
		return nil, nil, false
	}
	return m.primary, m.secondary, true
}

// explicitGroups: the app's explicitGroupsOf — the explicit muscle groups
// when the row carries a non-empty list under one of the three keys.
func (m muscleMeta) explicitGroups() []any { return m.groups }

// smOfDoc: the secondary muscles with the conservative catalogue additions
// applied, for a meta (the additions are keyed by exercise id).
func (m muscleMeta) smOfDoc() []any {
	adds := secondaryAdds[m.id]
	if len(adds) == 0 {
		return m.sm
	}
	out := make([]any, 0, len(m.sm)+len(adds))
	out = append(out, m.sm...)
	for _, a := range adds {
		out = append(out, a)
	}
	return out
}

// muscleGroupsOf: canonical unique muscle groups, accepting new
// primary/secondary arrays and legacy fields, falling back to the body part
// when nothing else says anything.
func muscleGroupsOf(v any) []string {
	m := muscleMetaOf(v).metadataOf()
	primary, secondary, _ := m.explicitParts()
	useParts := false
	for _, value := range append(append([]any{}, primary...), secondary...) {
		if _, ok := canonicalMuscle(value); ok {
			useParts = true
			break
		}
	}
	var source []any
	if useParts {
		source = append(append([]any{}, primary...), secondary...)
	} else if groups := m.explicitGroups(); groups != nil {
		source = groups
	} else {
		source = append([]any{m.tg, m.mg}, m.smOfDoc()...)
	}
	out := canonicalUnique(source, m.isLegacy())
	if len(out) == 0 && !useParts {
		if group := byBodyPart[m.bp]; group != nil {
			keys := make([]any, 0, len(group))
			for k := range group {
				keys = append(keys, k)
			}
			out = append(out, canonicalUnique(keys, m.isLegacy())...)
		}
	}
	return out
}

// hasExplicitMuscleMetadata: true only when the catalogue explicitly supplied
// muscle groups, not a body-part fallback.
func hasExplicitMuscleMetadata(v any) bool {
	m := muscleMetaOf(v).metadataOf()
	primary, secondary, _ := m.explicitParts()
	for _, value := range append(append([]any{}, primary...), secondary...) {
		if _, ok := canonicalMuscle(value); ok {
			return true
		}
	}
	for _, value := range m.explicitGroups() {
		if _, ok := canonicalMuscle(value); ok {
			return true
		}
	}
	for _, value := range append([]any{m.tg, m.mg}, m.smOfDoc()...) {
		if _, ok := canonicalMuscle(value); ok {
			return true
		}
	}
	return false
}

func roundTo2(x float64) float64 { return math.Round(x*100) / 100 }

// muscleWeightsOf: the complete muscle-weight metadata, including explicit
// zero-credit associations.
func muscleWeightsOf(v any) map[string]float64 {
	m := muscleMetaOf(v)
	source := m.metadataOf()
	legacy := m.isLegacy()
	if source.snapshot != nil && !source.directKeysPresent() {
		// metadataOf switched rows: the snapshot answers for itself.
		return muscleWeightsOfDoc(source)
	}
	if source.weights != nil {
		snapshot := map[string]float64{}
		put := func(slug string, weight float64) {
			if weight > snapshot[slug] {
				snapshot[slug] = weight
			}
		}
		for key, value := range source.weights {
			weight, ok := num(value)
			if !ok || weight != weight || weight < 0 || weight > 1 {
				continue
			}
			if heads, isGeneric := genericMuscles[key]; isGeneric {
				for _, h := range heads {
					put(h.slug, roundTo2(weight*h.share))
				}
			} else if legacy && legacyMuscles[key] != nil {
				for _, slug := range legacyMuscles[key] {
					put(slug, weight)
				}
			} else if containsString(muscles, key) {
				put(key, weight)
			}
		}
		if len(snapshot) > 0 {
			return snapshot
		}
	}
	return weightsFromBody(source, legacy)
}

func muscleWeightsOfDoc(m muscleMeta) map[string]float64 {
	if m.weights != nil {
		snapshot := map[string]float64{}
		put := func(slug string, weight float64) {
			if weight > snapshot[slug] {
				snapshot[slug] = weight
			}
		}
		for key, value := range m.weights {
			weight, ok := num(value)
			if !ok || weight != weight || weight < 0 || weight > 1 {
				continue
			}
			if heads, isGeneric := genericMuscles[key]; isGeneric {
				for _, h := range heads {
					put(h.slug, roundTo2(weight*h.share))
				}
			} else if m.isLegacy() && legacyMuscles[key] != nil {
				for _, slug := range legacyMuscles[key] {
					put(slug, weight)
				}
			} else if containsString(muscles, key) {
				put(key, weight)
			}
		}
		if len(snapshot) > 0 {
			return snapshot
		}
	}
	return weightsFromBody(m, m.isLegacy())
}

// weightsFromBody: the derived weights — explicit parts at 1/SECONDARY,
// explicit groups at 1, else target 1, machine group and secondaries at
// SECONDARY. Nothing recognised (custom exercises, or a target we don't
// draw) — use the body part.
func weightsFromBody(m muscleMeta, legacy bool) map[string]float64 {
	out := map[string]float64{}
	put := func(slug string, w float64) {
		if w > out[slug] {
			out[slug] = w
		}
	}
	add := func(name any, w float64) {
		slug, ok := canonicalMuscle(name)
		if !ok {
			return
		}
		if heads, isGeneric := genericMuscles[slug]; isGeneric {
			for _, h := range heads {
				put(h.slug, roundTo2(w*h.share))
			}
		} else if legacy && legacyMuscles[slug] != nil {
			for _, s := range legacyMuscles[slug] {
				put(s, w)
			}
		} else {
			put(slug, w)
		}
	}
	primary, secondary, hasParts := m.explicitParts()
	useParts := false
	if hasParts {
		for _, value := range append(append([]any{}, primary...), secondary...) {
			if _, ok := canonicalMuscle(value); ok {
				useParts = true
				break
			}
		}
	}
	switch {
	case useParts:
		for _, p := range primary {
			add(p, 1)
		}
		for _, s := range secondary {
			add(s, secondaryWeight)
		}
	case m.explicitGroups() != nil:
		for _, g := range m.explicitGroups() {
			add(g, 1)
		}
	default:
		add(m.tg, 1)
		add(m.mg, secondaryWeight)
		for _, s := range m.smOfDoc() {
			add(s, secondaryWeight)
		}
	}
	if len(out) == 0 {
		for slug, w := range byBodyPart[m.bp] {
			out[slug] = w
		}
	}
	return out
}

// musclesOf: the muscles one exercise trains — positive effective stimulus
// only.
func musclesOf(v any) map[string]float64 {
	weights := muscleWeightsOf(v)
	out := map[string]float64{}
	for slug, w := range weights {
		if w > 0 {
			out[slug] = w
		}
	}
	return out
}

// exerciseMuscleSnapshot: the display and weighted muscle metadata a
// completed history entry carries (log_workout stamps it; an entry with
// nothing to say carries none).
func exerciseMuscleSnapshot(v any) map[string]any {
	m := muscleMetaOf(v)
	if v == nil {
		return nil
	}
	legacy := m.isLegacy()
	out := map[string]any{"mv": muscleModel}
	if m.name != "" {
		out["n"] = m.name
	}
	if m.bp != "" {
		out["bp"] = m.bp
	}
	weights := muscleWeightsOf(v)
	if len(weights) > 0 {
		out["muscleWeights"] = weights
	}
	primary, secondary, hasParts := m.explicitParts()
	if hasParts {
		primaries := canonicalUnique(primary, legacy)
		seen := map[string]bool{}
		for _, p := range primaries {
			seen[p] = true
		}
		var secondaries []string
		for _, s := range canonicalUnique(secondary, legacy) {
			if !seen[s] {
				secondaries = append(secondaries, s)
			}
		}
		if len(primaries) > 0 {
			out["primaries"] = primaries
		}
		if len(secondaries) > 0 {
			out["secondaries"] = secondaries
		}
	}
	if hasExplicitMuscleMetadata(v) {
		out["muscleGroups"] = muscleGroupsOf(v)
	}
	// The model version only says something next to something it describes.
	if len(out) <= 1 {
		return nil
	}
	return out
}

/* ---------- load ---------- */

// muscleLoadItem is one entry's contribution to a muscle load: the exercise
// id, the exercise row attached to it (a logged entry's snapshot or a custom
// exercise, as loadOfWorkouts builds them), and the set count.
type muscleLoadItem struct {
	ID   string
	Ex   any
	Sets float64
}

// loadOf: training load per muscle, in "effective sets". A set is a count, so
// a 4x8 bench press weighs four times a single set. Volume in kg is
// deliberately not used: 100 kg of leg press against 12 kg of lateral raise
// says nothing about which muscle worked harder.
func loadOf(items []muscleLoadItem) map[string]float64 {
	load := map[string]float64{}
	for _, item := range items {
		if item.Sets == 0 {
			continue
		}
		var source any
		if item.Ex != nil {
			m := muscleMetaOf(item.Ex)
			if m.weights != nil {
				// The attached row carries its own weights: it answers.
				source = item.Ex
			}
		}
		if source == nil {
			if ex, ok := lookupExercise(item.ID); ok {
				source = ex
			} else if item.Ex != nil {
				source = item.Ex
			}
		}
		m := musclesOf(source)
		for slug, w := range m {
			load[slug] += w * item.Sets
		}
	}
	return load
}

// setShare: the share of one set that counts. A side set counts half a set
// per completed limb; a timed unilateral row logs one flat row per side, so
// its share is plannedShare.
func setShare(s map[string]any, target any, share float64, hasShare bool) float64 {
	if isSideSet(s) {
		sides := objOf(s["sides"])
		done := 0
		if sideDone(sides["L"]) {
			done++
		}
		if sideDone(sides["R"]) {
			done++
		}
		return float64(done) / 2
	}
	if !jsTruth(s["done"]) {
		return 0
	}
	if hasShare {
		return share
	}
	return plannedShare(s, target)
}

func plannedShare(s map[string]any, target any) float64 {
	side, _ := s["side"].(string)
	if !isSideSet(s) && (side == "L" || side == "R") && modeForLoggedSet(s, target) == modeTime {
		return 0.5
	}
	return 1
}

// loadOfWorkouts: the load for finished workouts — only sets actually ticked
// off count. pick narrows that further (the map can then answer "where did
// the hard sets go").
func loadOfWorkouts(workouts []any, pick func(map[string]any) bool) map[string]float64 {
	var items []muscleLoadItem
	for _, wItem := range workouts {
		w := objOf(wItem)
		if w == nil {
			continue
		}
		for _, eItem := range listOf(w["entries"]) {
			e := objOf(eItem)
			if e == nil {
				continue
			}
			sets := 0.0
			for _, sItem := range listOf(e["sets"]) {
				s := objOf(sItem)
				if s == nil || isWarmupRow(s) {
					continue
				}
				if pick != nil && !pick(s) {
					continue
				}
				sets += setShare(s, e["target"], 0, false)
			}
			ex := e["exercise"]
			if ex == nil {
				ex = e
			}
			items = append(items, muscleLoadItem{ID: str(e["id"]), Ex: ex, Sets: sets})
		}
	}
	return loadOf(items)
}

// levelRule is one absolute shade band (the recovery views' fixed semantic
// bands); without rules the levels stay relative to the hardest-worked muscle
// in the same window.
type levelRule struct {
	at        float64
	level     int
	exclusive bool
}

// levelsOf: shade buckets 0-4 per muscle.
func levelsOf(load map[string]float64, thresholds []levelRule) map[string]int {
	lv := map[string]int{}
	if thresholds != nil {
		for _, m := range muscles {
			value := load[m]
			level := 0
			for _, rule := range thresholds {
				matches := value >= rule.at
				if rule.exclusive {
					matches = value > rule.at
				}
				if matches {
					level = max(0, min(4, rule.level))
				}
			}
			lv[m] = level
		}
		return lv
	}
	maxLoad := 0.0
	for _, m := range muscles {
		if load[m] > maxLoad {
			maxLoad = load[m]
		}
	}
	for _, m := range muscles {
		v := load[m]
		switch {
		case v == 0:
			lv[m] = 0
		case maxLoad <= 0:
			lv[m] = 0
		default:
			lv[m] = max(1, min(4, int(math.Ceil(v/maxLoad*4))))
		}
	}
	return lv
}

// rankOf: muscles sorted hardest-worked first; untrained ones last, in body
// order.
func rankOf(load map[string]float64) (worked, missed []string) {
	worked = []string{}
	missed = []string{}
	for _, m := range muscles {
		if load[m] > 0 {
			worked = append(worked, m)
		} else {
			missed = append(missed, m)
		}
	}
	sort.SliceStable(worked, func(i, j int) bool {
		a, b := worked[i], worked[j]
		if load[b] != load[a] {
			return load[b] > load[a]
		}
		return indexOfMuscle(a) < indexOfMuscle(b)
	})
	return worked, missed
}

func indexOfMuscle(slug string) int {
	for i, m := range muscles {
		if m == slug {
			return i
		}
	}
	return len(muscles)
}
