// library.go — the exercise catalogue the coach reasons over (ADR 0026
// S4), ported from api/coach/core/library.js + glyphs.js against
// catalogue.json (generated from their library-data.js: 5,632 exercises in
// five fields the coach needs, plus the tier order the slice walks).
//
// The slice is capped and balanced on purpose: a weighted share of every
// body part, in catalogue order (deterministic, so repeated jobs keep the
// same prompt prefix), with the exercises already in the user's plan or
// history always included — a review has to be able to name what it is
// talking about.
package coach

import (
	"embed"
	"encoding/json"
	"regexp"
	"sort"
	"strings"
)

//go:embed catalogue.json
var catalogueFS embed.FS

// Exercise is one catalogue row: the five fields the coach reasons over
// (id, name, body part, target muscle, equipment) plus the exercise type
// (`c`) and the machine kind (`mk`) the filters read.
type Exercise struct {
	ID string `json:"id"`
	N  string `json:"n"`
	BP string `json:"bp"`
	TG string `json:"tg"`
	EQ string `json:"eq"`
	C  string `json:"c,omitempty"`
	MK string `json:"mk,omitempty"`
}

type catalogueFile struct {
	Exercises  []Exercise `json:"exercises"`
	TierStarts []int      `json:"tierStarts"`
}

var (
	library     []Exercise
	libByID     = map[string]Exercise{}
	tierOf      = map[string]int{}
	catalogueOK bool
)

func loadCatalogue() {
	if catalogueOK {
		return
	}
	catalogueOK = true
	raw, err := catalogueFS.ReadFile("catalogue.json")
	if err != nil {
		return
	}
	var cf catalogueFile
	if json.Unmarshal(raw, &cf) != nil {
		return
	}
	library = cf.Exercises
	tierStarts := cf.TierStarts
	first, second := len(library), len(library)
	if len(tierStarts) > 0 {
		first = tierStarts[0]
	}
	if len(tierStarts) > 1 {
		second = tierStarts[1]
	}
	for i, e := range library {
		libByID[e.ID] = e
		switch {
		case i < first:
			tierOf[e.ID] = 0
		case i < second:
			tierOf[e.ID] = 1
		default:
			tierOf[e.ID] = 2
		}
	}
}

// libraryHas / libraryName (library.js).
func libraryHas(id string) bool {
	loadCatalogue()
	_, ok := libByID[id]
	return ok
}

func libraryName(id string) string {
	loadCatalogue()
	if e, ok := libByID[id]; ok {
		return e.N
	}
	return ""
}

func libEntry(id string) (Exercise, bool) {
	loadCatalogue()
	e, ok := libByID[id]
	return e, ok
}

// equipmentAllows: body weight is never gated (the app's own equipment
// profile rule); an id the catalogue does not hold (one of their own) is
// theirs to judge; no equipment stated means the whole catalogue.
func equipmentAllows(equipment []string, id string) bool {
	loadCatalogue()
	wanted := lowerAll(equipment)
	if len(wanted) == 0 {
		return true
	}
	eq := strings.ToLower(libByID[id].EQ)
	return eq == "" || eq == "body weight" || containsStr(wanted, eq)
}

const alwaysAvailable = "body weight"

// gymMachines: the machines the gym has (#923) — the active equipment
// profile's machine-kind list, bounded like the rest (≤64 kinds, ≤40 chars).
func gymMachines(S map[string]any) []string {
	if on, _ := dboolOf(S, "equipFilterOn"); !on {
		return nil
	}
	profs := dlist(S["equipProfiles"])
	var prof map[string]any
	for _, p := range profs {
		if m := dmap(p); m != nil {
			if id, _ := m["id"].(string); id != "" && id == dstrOf(S, "activeEquipId") {
				prof = m
				break
			}
		}
	}
	if prof == nil {
		return nil
	}
	var kinds []string
	for _, k := range dlist(prof["machines"]) {
		if s, ok := k.(string); ok && s != "" && len(s) <= 40 {
			kinds = append(kinds, s)
			if len(kinds) >= 64 {
				break
			}
		}
	}
	if len(kinds) == 0 {
		return nil
	}
	return kinds
}

// machineAllows: a catalogue machine exercise of a kind the gym does not
// have is not proposed; a row without a kind is not a machine.
func machineAllows(machines []string, id string) bool {
	loadCatalogue()
	if len(machines) == 0 {
		return true
	}
	mk := libByID[id].MK
	return mk == "" || containsStr(machines, mk)
}

// ownsNoDumbbells: the app's switch under Settings → Equipment.
func ownsNoDumbbells(S map[string]any) bool {
	d := dmap(S["dumbbells"])
	if d == nil {
		return false
	}
	none := dmap(d["none"])
	if none == nil {
		return false
	}
	b, _ := none["on"].(bool)
	return b
}

func isDumbbellLift(id string) bool {
	loadCatalogue()
	return strings.ToLower(libByID[id].EQ) == "dumbbell"
}

// ---------- the bench (v1.4.5) ----------

var selfContained = map[string]bool{
	"leverage machine": true, "sled machine": true, "assisted": true,
}

var noTiltBench = regexp.MustCompile(`(?i)push[- ]?ups?\b|pushups?\b|plank|pushdown|push press|jump|against (the |a )?wall|on (a )?box|chair|smith bar|suspender|stability ball|step[- ]?up|treadmill|walk|run\b|sprint|bike|cycl`)

func benchNeedOf(id string) string {
	loadCatalogue()
	e, ok := libByID[id]
	if !ok || e.N == "" || selfContained[e.EQ] {
		return ""
	}
	n := strings.ToLower(e.N)
	if (regexp.MustCompile(`\bincline\b|\bdecline\b`).MatchString(n)) && !noTiltBench.MatchString(n) {
		return "adjustable"
	}
	if regexp.MustCompile(`\bbench\b`).MatchString(n) {
		return "flat"
	}
	return ""
}

func benchKind(S map[string]any) string {
	loadCatalogue()
	var prof map[string]any
	if on, _ := dboolOf(S, "equipFilterOn"); on {
		for _, p := range dlist(S["equipProfiles"]) {
			if m := dmap(p); m != nil {
				if id, _ := m["id"].(string); id != "" && id == dstrOf(S, "activeEquipId") {
					prof = m
					break
				}
			}
		}
	}
	if prof != nil {
		have := lowerAll(strListOf(prof["equipment"]))
		accV := int(dnumOr(prof["accV"], 0))
		if accV < 1 {
			return "adjustable"
		}
		if !containsStr(have, "bench") {
			return "none"
		}
		if containsStr(have, "adjustable bench") || accV < 3 {
			return "adjustable"
		}
		return "flat"
	}
	b, _ := S["bench"].(string)
	if b == "flat" || b == "none" {
		return b
	}
	return "adjustable"
}

func benchAllows(kind, id string) bool {
	if kind != "flat" && kind != "none" {
		return true
	}
	need := benchNeedOf(id)
	return need == "" || (kind == "flat" && need == "flat")
}

// ---------- the library slice ----------

// MaxLibrary is the slice ceiling (MAX_LIBRARY): the whole catalogue is
// 10k+ tokens on every job, and a model does not choose better from 5,632
// options than from 160.
const MaxLibrary = 160

var stretchRe = regexp.MustCompile(`(?i)\bstretch(es|ing)?\b`)

func isStretch(e Exercise) bool { return stretchRe.MatchString(e.N) }

var laneWeight = map[string]int{
	"back": 4, "chest": 4, "upper legs": 4,
	"shoulders":  3,
	"upper arms": 2, "waist": 2,
	"cardio": 1, "lower arms": 1, "lower legs": 1, "neck": 1,
}

func laneWeightOf(bp string) int {
	if w, ok := laneWeight[bp]; ok {
		return w
	}
	return 1
}

// ---------- what the person asked about (#829) ----------

const focusWeight = 8

type focusHit struct {
	bp string
	tg string
}

// focusWords: [body part, target muscle, whole words in the languages the
// app speaks most]. Ported verbatim from library.js FOCUS_WORDS.
var focusWords = [][3]string{
	{"waist", "", "core abs abdominal abdominals abdomen sixpack midsection trunk plank planks bauch bauchmuskeln rumpf abdos abdominaux gainage abdominales abdominali addominali abdominais buik buikspieren brzuch"},
	{"waist", "obliques", "oblique obliques oblicuos obliqui obliquos"},
	{"back", "", "back rucken espalda schiena costas dorsais rug plecy"},
	{"back", "lats", "lat lats latissimus"},
	{"back", "traps", "trap traps trapezius trapez"},
	{"chest", "", "chest pec pecs pectoral pectorals brust brustmuskel pectoraux pecho pectorales petto pettorali peito peitoral borst klatka"},
	{"upper legs", "", "leg legs thigh thighs beine bein oberschenkel jambes cuisses piernas gambe pernas benen nogi"},
	{"upper legs", "quads", "quad quads quadriceps quadrizeps"},
	{"upper legs", "hamstrings", "hamstring hamstrings beinbeuger ischios isquiotibiales femorais"},
	{"upper legs", "glutes", "glute glutes butt booty gesass glutaeus fessiers gluteos glutei gluteo billen"},
	{"lower legs", "", "calf calves wade waden mollets gemelos polpacci panturrilha panturrilhas kuiten łydki"},
	{"upper arms", "", "arm arms arme bras brazos braccia bracos armen ramiona"},
	{"upper arms", "biceps", "bicep biceps bizeps"},
	{"upper arms", "triceps", "tricep triceps trizeps"},
	{"shoulders", "", "shoulder shoulders delt delts deltoid deltoids schulter schultern epaules hombros spalle ombros schouders barki"},
	{"lower arms", "forearms", "forearm forearms grip unterarm unterarme antebrazo antebrazos avambracci antebraco onderarm onderarmen przedramiona"},
	{"cardio", "", "cardio conditioning endurance ausdauer kondition resistencia"},
	{"neck", "", "neck nacken cuello collo pescoco nek szyja"},
}

var focusByWord = map[string]focusHit{}

func init() {
	for _, row := range focusWords {
		for _, w := range strings.Fields(row[2]) {
			focusByWord[w] = focusHit{bp: row[0], tg: row[1]}
		}
	}
}

// kindWords: the exercise types the person asked about (#1737).
var kindWords = [][2]string{
	{"yoga", "yoga asana asanas vinyasa"},
	{"pilates", "pilates"},
	{"mobility", "mobility mobilitat mobilite movilidad mobilita mobilidade mobiliteit mobilnosc"},
	{"stretching", "stretch stretches stretching dehnen dehnung dehnubungen etirement etirements estiramiento estiramientos allungamento alongamentos rekken"},
	{"calisthenics", "calisthenics"},
	{"plyometrics", "plyometric plyometrics plyo"},
	{"olympic", "olympic"},
	{"isometric", "isometric isometrics isometrisch isometrique"},
	{"combat", "boxing kickboxing"},
	{"rehab", "rehab rehabilitation physio physiotherapy"},
}

var kindByWord = map[string]string{}

func init() {
	for _, row := range kindWords {
		for _, w := range strings.Fields(row[1]) {
			kindByWord[w] = row[0]
		}
	}
}

const kindShare = 0.5

type focus struct {
	parts   map[string]bool
	muscles map[string]bool
	kinds   map[string]bool
}

var wordRe = regexp.MustCompile(`\p{L}+`)

// focusOf: the body parts, muscles and exercise types a piece of text
// names (NFD accent-fold + lower-case + whole-word match, as the JS does).
func focusOf(texts ...string) focus {
	f := focus{parts: map[string]bool{}, muscles: map[string]bool{}, kinds: map[string]bool{}}
	for _, t := range texts {
		if t == "" {
			continue
		}
		t = cutRunes(t, 4000)
		t = foldAccents(t)
		t = strings.ToLower(t)
		t = strings.ReplaceAll(t, "six-pack", "sixpack")
		t = strings.ReplaceAll(t, "six pack", "sixpack")
		for _, w := range wordRe.FindAllString(t, -1) {
			if kind, ok := kindByWord[w]; ok {
				f.kinds[kind] = true
			}
			hit, ok := focusByWord[w]
			if !ok {
				continue
			}
			f.parts[hit.bp] = true
			if hit.tg != "" {
				f.muscles[hit.tg] = true
			}
		}
	}
	return f
}

// foldAccents strips the combining marks NFD leaves behind (a small
// Latin diacritic map stands in for x/text's NFD: the word lists it folds
// are unaccented on purpose, and the user text it must match is what
// carries the accents).
func foldAccents(s string) string {
	var b strings.Builder
	for _, r := range s {
		if folded, ok := accentBase[r]; ok {
			b.WriteRune(folded)
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

var accentBase = map[rune]rune{
	'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a',
	'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e',
	'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i',
	'ñ': 'n', 'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
	'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u',
	'ç': 'c', 'ý': 'y', 'ÿ': 'y', 'ł': 'l', 'š': 's', 'ž': 'z',
	'ż': 'z', 'ź': 'z', 'ą': 'a', 'ę': 'e',
}

// strided: a lane's entries in the order the slice takes them. A plain
// catalogue prefix always gave the same handful, so each tier is walked
// with a stride of about 0.618 of its length instead — spread over the
// whole tier, still the same order every time.
func strided(list []Exercise) []Exercise {
	l := len(list)
	if l < 3 {
		return list
	}
	step := maxInt(1, roundFloat(float64(l)*0.618))
	for gcd(step, l) != 1 {
		step++
	}
	out := make([]Exercise, 0, l)
	for j := 0; j < l; j++ {
		out = append(out, list[(j*step)%l])
	}
	return out
}

func gcd(a, b int) int {
	for b != 0 {
		a, b = b, a%b
	}
	return a
}

func roundFloat(f float64) int {
	if f >= 0 {
		return int(f + 0.5)
	}
	return int(f - 0.5)
}

func laneOrder(entries []Exercise, muscles map[string]bool) []Exercise {
	tiers := [3][]Exercise{{}, {}, {}}
	for _, e := range entries {
		t := tierOf[e.ID]
		tiers[t] = append(tiers[t], e)
	}
	var out []Exercise
	for _, tier := range tiers {
		if len(muscles) == 0 {
			out = append(out, strided(tier)...)
			continue
		}
		var withMuscle, without []Exercise
		for _, e := range tier {
			if muscles[e.TG] {
				withMuscle = append(withMuscle, e)
			} else {
				without = append(without, e)
			}
		}
		out = append(out, strided(withMuscle)...)
		out = append(out, strided(without)...)
	}
	return out
}

// librarySliceOptions mirrors the JS options object.
type librarySliceOptions struct {
	Keep  []string
	Max   int
	Focus []string
	Fresh int
}

// slimEntry is one library entry as the model reads it: enough to pick it,
// nothing more.
type slimEntry struct {
	ID     string `json:"id"`
	N      string `json:"n"`
	BP     string `json:"bp"`
	C      string `json:"c,omitempty"`
	Custom bool   `json:"custom,omitempty"`
}

func slim(e Exercise) slimEntry {
	return slimEntry{ID: e.ID, N: e.N, BP: e.BP, C: e.C}
}

// LibrarySlice builds the bounded, balanced slice the model gets to choose
// from (library.js librarySlice): equipment-filtered, bench-aware,
// dumbbell-excluded when the owner says so, pinned with what the person
// already trains, weighted round-robin across body parts with the named
// parts weighing focusWeight, and the person's own exercises first.
func LibrarySlice(S map[string]any, equipment []string, opts librarySliceOptions) []slimEntry {
	loadCatalogue()
	wanted := lowerAll(equipment)
	max := opts.Max
	if max <= 0 {
		max = MaxLibrary
	}
	customs := customLibraryEntries(S)
	noDumbbells := ownsNoDumbbells(S)
	machines := gymMachines(S)
	bench := benchKind(S)

	filtered := make([]Exercise, 0, len(library))
	for _, e := range library {
		if len(wanted) > 0 && !equipmentAllows(wanted, e.ID) {
			continue
		}
		if noDumbbells && isDumbbellLift(e.ID) {
			continue
		}
		if !machineAllows(machines, e.ID) {
			continue
		}
		if !benchAllows(bench, e.ID) {
			continue
		}
		filtered = append(filtered, e)
	}
	equipped := filtered
	if len(equipped) == 0 {
		equipped = library // a filter that removed everything is not worth honouring
	}
	var lifts []Exercise
	for _, e := range equipped {
		if !isStretch(e) {
			lifts = append(lifts, e)
		}
	}
	base := lifts
	if len(base) == 0 {
		base = equipped // someone whose only kit reaches nothing but stretches gets the stretches
	}

	pinned := map[string]bool{}
	var out []slimEntry
	taken := map[string]bool{}
	addEntry := func(e slimEntry) {
		if !taken[e.ID] {
			taken[e.ID] = true
			out = append(out, e)
		}
	}
	add := func(e Exercise) { addEntry(slim(e)) }
	for _, id := range opts.Keep {
		if e, ok := libByID[id]; ok && !pinned[id] {
			pinned[id] = true
			add(e)
		}
	}
	limit := max
	if lim := len(out) + maxInt(0, opts.Fresh); lim > limit {
		limit = min(lim, MaxLibrary)
	}
	named := focusOf(opts.Focus...)

	// A type the person named comes next, up to its share, spread over
	// each type's exercises. From `equipped`, not `base`: a yoga pose
	// called a stretch is still yoga.
	if len(named.kinds) > 0 {
		share := len(out) + int(mathCeil(float64(limit-len(out))*kindShare))
		var kinds []string
		for k := range named.kinds {
			kinds = append(kinds, k)
		}
		sort.Strings(kinds)
		var lanes [][]slimEntry
		for _, c := range kinds {
			var pool []Exercise
			for _, e := range equipped {
				if e.C == c {
					pool = append(pool, e)
				}
			}
			var lane []slimEntry
			for _, e := range strided(pool) {
				lane = append(lane, slim(e))
			}
			lanes = append(lanes, lane)
		}
		for i := 0; len(out) < share && anyLaneHas(lanes, i); i++ {
			for _, lane := range lanes {
				if i < len(lane) && len(out) < share {
					addEntry(lane[i])
				}
			}
		}
	}

	if len(base)+len(out) <= limit {
		for _, e := range base {
			add(e)
		}
	} else {
		// Weighted round-robin across body parts, named parts first and
		// heavier; lanes walked in laneOrder. Deterministic.
		groups := map[string][]Exercise{}
		var keys []string
		for _, e := range base {
			if _, seen := groups[e.BP]; !seen {
				keys = append(keys, e.BP)
			}
			groups[e.BP] = append(groups[e.BP], e)
		}
		sort.Slice(keys, func(i, j int) bool {
			ni, nj := named.parts[keys[i]], named.parts[keys[j]]
			if ni != nj {
				if nj {
					return true // named first
				}
				return false
			}
			return keys[i] < keys[j]
		})
		var lanes [][]slimEntry
		weights := make([]int, len(keys))
		for idx, k := range keys {
			lanes = append(lanes, laneOrderEntries(groups[k], named.muscles))
			weights[idx] = laneWeightOf(k)
			if named.parts[k] && weights[idx] < focusWeight {
				weights[idx] = focusWeight
			}
		}
		cursors := make([]int, len(lanes))
		progressed := true
		for len(out) < limit && progressed {
			progressed = false
			for i := 0; i < len(lanes) && len(out) < limit; i++ {
				for n := 0; n < weights[i] && len(out) < limit; n++ {
					for cursors[i] < len(lanes[i]) && taken[lanes[i][cursors[i]].ID] {
						cursors[i]++
					}
					if cursors[i] >= len(lanes[i]) {
						break // lane spent; its share flows to the rest
					}
					addEntry(lanes[i][cursors[i]])
					cursors[i]++
					progressed = true
				}
			}
		}
	}

	result := append(append([]slimEntry{}, customs...), out...)
	// The type travels only on the exercises of a type the person asked
	// about, so the Coach can tell the yoga from the rest.
	for i := range result {
		if !named.kinds[result[i].C] {
			result[i].C = ""
		}
	}
	return result
}

func laneOrderEntries(entries []Exercise, muscles map[string]bool) []slimEntry {
	var out []slimEntry
	for _, e := range laneOrder(entries, muscles) {
		out = append(out, slim(e))
	}
	return out
}

func anyLaneHas(lanes [][]slimEntry, i int) bool {
	for _, l := range lanes {
		if i < len(l) {
			return true
		}
	}
	return false
}

// customLibraryEntries: the person's own exercises ride first in every
// slice (their names and body parts are whatever they typed, bounded like
// every other field).
func customLibraryEntries(S map[string]any) []slimEntry {
	var out []slimEntry
	for _, c := range dlist(S["customEx"]) {
		m := dmap(c)
		if m == nil {
			continue
		}
		id, ok := m["id"].(string)
		if id == "" || !ok {
			continue
		}
		n, _ := m["n"].(string)
		bp, _ := m["bp"].(string)
		out = append(out, slimEntry{ID: cutRunes(id, 64), N: cutRunes(n, 80), BP: cutRunes(bp, 40), Custom: true})
	}
	return out
}

// SwapSlice: candidates for a swap in the middle of a workout (the adapt
// job). Built around the exercise asked about: the same target muscle
// first, then the same body part, spread over the kinds of equipment the
// person has, then the exercises already in the session. Small on purpose.
func SwapSlice(S map[string]any, equipment []string, exID string, keep []string, maxEntries int) []slimEntry {
	loadCatalogue()
	if maxEntries <= 0 {
		maxEntries = 36
	}
	focusEx, hasFocus := libByID[exID]
	wanted := lowerAll(equipment)
	noDumbbells := ownsNoDumbbells(S)
	machines := gymMachines(S)
	bench := benchKind(S)
	fits := func(e Exercise) bool {
		return equipmentAllows(wanted, e.ID) && !(noDumbbells && isDumbbellLift(e.ID)) &&
			machineAllows(machines, e.ID) && benchAllows(bench, e.ID) && !isStretch(e) && e.ID != exID
	}
	var out []slimEntry
	taken := map[string]bool{}
	add := func(e Exercise) {
		if e.ID != "" && !taken[e.ID] && len(out) < maxEntries {
			taken[e.ID] = true
			out = append(out, slim(e))
		}
	}
	for _, id := range keep {
		if e, ok := libByID[id]; ok {
			add(e)
		}
	}
	if hasFocus {
		var same []Exercise
		for _, e := range library {
			if e.TG == focusEx.TG && fits(e) {
				same = append(same, e)
			}
		}
		byEq := map[string][]Exercise{}
		var eqKeys []string
		for _, e := range laneOrder(same, nil) {
			if _, seen := byEq[e.EQ]; !seen {
				eqKeys = append(eqKeys, e.EQ)
			}
			byEq[e.EQ] = append(byEq[e.EQ], e)
		}
		sort.Strings(eqKeys)
		var lanes [][]Exercise
		for _, k := range eqKeys {
			lanes = append(lanes, byEq[k])
		}
		room := maxInt(0, int(mathFloor(float64(maxEntries)*0.7))-len(out))
		added := 0
		for i := 0; added < room && anyLaneLen(lanes) > i; i++ {
			for _, lane := range lanes {
				if i < len(lane) && added < room {
					before := len(out)
					add(lane[i])
					added += len(out) - before
				}
			}
		}
		var sameBP []Exercise
		for _, e := range library {
			if e.BP == focusEx.BP && e.TG != focusEx.TG && fits(e) {
				sameBP = append(sameBP, e)
			}
		}
		for _, e := range laneOrder(sameBP, nil) {
			add(e)
		}
	}
	customs := customLibraryEntries(S)
	if len(customs) > 10 {
		customs = customs[:10]
	}
	return append(customs, out...)
}

func anyLaneLen(lanes [][]Exercise) int {
	n := 0
	for _, l := range lanes {
		if len(l) > n {
			n = len(l)
		}
	}
	return n
}

// ---------- glyphs (a routine's icon, #311) ----------

var routineGlyphs = []string{
	"figureStrength", "arm", "abs", "legs", "pullup",
	"dumbbell", "barbell", "kettlebell", "plate", "machine",
	"figureRun", "bike", "swim", "boxing", "timer",
	"stretch", "moon", "heart", "flame", "bolt",
}

var legacyRoutineGlyphs = []string{"trophy", "medal", "crown", "flag", "star", "target", "shield"}

const defaultGlyph = "figureStrength"

var knownGlyphs = func() map[string]bool {
	m := map[string]bool{}
	for _, g := range append(append([]string{}, routineGlyphs...), legacyRoutineGlyphs...) {
		m[g] = true
	}
	return m
}()

// pictographRanges stands in for \p{Extended_Pictographic} — this
// toolchain's regexp tables do not carry the property — with the emoji
// and symbol blocks the property is made of: the typographic symbols,
// the misc-symbols and dingbats ranges, the geometric-shapes and
// transport blocks, and the whole supplementary emoji planes. Regional
// indicators are left out (flagRe owns those pairs), so a lone flag
// half is not a pictograph.
var pictographRanges = [][2]rune{
	{0x00A9, 0x00A9}, {0x00AE, 0x00AE},
	{0x203C, 0x203C}, {0x2049, 0x2049},
	{0x2122, 0x2122}, {0x2139, 0x2139},
	{0x2194, 0x2199}, {0x21A9, 0x21AA},
	{0x231A, 0x231B}, {0x2328, 0x2328}, {0x23CF, 0x23CF},
	{0x23E9, 0x23F3}, {0x23F8, 0x23FA},
	{0x24C2, 0x24C2},
	{0x25AA, 0x25AB}, {0x25B6, 0x25B6}, {0x25C0, 0x25C0}, {0x25FB, 0x25FE},
	{0x2600, 0x26FF},
	{0x2700, 0x27BF},
	{0x2B00, 0x2BFF},
	{0x1F000, 0x1F1E5},
	{0x1F200, 0x1FAFF},
	{0x1FC00, 0x1FFFD},
}

var flagRe = regexp.MustCompile(`^[\x{1F1E6}-\x{1F1FF}]{2}$`)

// isPictographJoiner: the zero-width joiner, the variation selector and
// the skin-tone modifiers ride with a pictograph without being one.
func isPictographJoiner(r rune) bool {
	return r == 0x200D || r == 0xFE0F || (r >= 0x1F3FB && r <= 0x1F3FF)
}

func isPictograph(r rune) bool {
	if isPictographJoiner(r) {
		return true
	}
	for _, rg := range pictographRanges {
		if r >= rg[0] && r <= rg[1] {
			return true
		}
	}
	return false
}

// allPictographs: every rune of s is a pictograph or a joiner — the
// glyphs.js PICTOGRAPHS regex, rune by rune.
func allPictographs(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !isPictograph(r) {
			return false
		}
	}
	return true
}

// GlyphStr: an icon key the app knows, or a legacy emoji made of
// pictographs and their joiners only — no letter, digit or tag character
// in any script, so no words fit through. Anything else becomes the
// default icon.
func GlyphStr(v any) string {
	s, ok := v.(string)
	if !ok || s == "" {
		return defaultGlyph
	}
	if knownGlyphs[s] {
		return s
	}
	if len(s) <= 16 && (allPictographs(s) || flagRe.MatchString(s)) {
		return s
	}
	return defaultGlyph
}

// ---------- small shared helpers ----------

func lowerAll(values []string) []string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		if v != "" {
			out = append(out, strings.ToLower(v))
		}
	}
	return out
}

func containsStr(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func strListOf(v any) []string {
	var out []string
	for _, x := range dlist(v) {
		if s, ok := x.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

func dboolOf(m map[string]any, key string) (bool, bool) {
	if m == nil {
		return false, false
	}
	b, ok := m[key].(bool)
	return b, ok
}

func dstrOf(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	s, _ := m[key].(string)
	return s
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func mathCeil(f float64) float64 {
	r := float64(int(f))
	if f > float64(r) {
		return float64(r + 1)
	}
	return float64(r)
}

func mathFloor(f float64) float64 {
	r := float64(int(f))
	if f < float64(r) {
		return float64(r - 1)
	}
	return float64(r)
}

var _ = strings.Contains
