// routine-write.ts + routine-tools.js + the lib pieces they own: a routine
// described rather than built in the editor ("squat 3 × 8 at 60 kg, plank
// 3 × 45 s, Mondays and Thursdays"), for the MCP server's create_routine,
// update_routine and delete_routine tools. Pure and beside the writer that
// files it, like logworkout.go, because it decides what lands in the plan.
//
// It builds what the routine editor would have built: an exercise starts the
// way picking it in the editor starts it (pickedExerciseConfig: the profile's
// own defaults, a hold as a hold, per side for a one-arm lift), and only what
// the description says is set on top. An edit keeps everything a slot already
// had that the description does not mention (rest, warm-ups, progression,
// notes), slot by slot, and a routine's place on the weekdays is changed only
// when weekdays are given. Names resolve like log_workout's
// (resolveExercise): a name the library spells twice, or one it does not have,
// comes back as a problem with candidates instead of a guess, unless the
// description says create_custom — then it becomes one of the profile's own
// exercises, as log_workout makes it.
package opengym

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// mustCompile is the package's regexp.MustCompile (the patterns here are
// literals that never fail).
func mustCompile(re string) *regexp.Regexp {
	r, err := regexp.Compile(re)
	if err != nil {
		panic(err)
	}
	return r
}

/* ---------- limits and the app's own vocabularies ---------- */

// ROUTINE_LIMITS: the bounds the editor's own forms carry.
const (
	routineMaxExercises = 40
	routineMaxSets      = 20
	routineMaxReps      = 100
	routineMaxSec       = 3600.0
	routineMaxRestSec   = 900.0
	routineMaxKg        = 2000.0
	routineMaxName      = 80
	routineMaxNote      = 280
	routineMaxIncKg     = 50.0
	routineMaxIncSec    = 600.0
)

// sgLabelMax is routine-write.ts SG_LABEL_MAX: the longest a superset label
// runs. sgNameMax/sgGapMax are superset-meta.js SG_NAME_MAX/SG_GAP_MAX: the
// group's own name and the longest gap between its members (the rest
// picker's own ceiling, lib/duration.js REST_MAX).
const (
	sgLabelMax = 20
	sgNameMax  = 40
	sgGapMax   = 15 * 60.0
)

// WARMUP_LIMITS (warmup-ramp.js): a slot's own warm-up block — at most
// MAX_OWN_WARMUPS rows, each a whole count of reps and a load between
// OWN_PCT_MIN% and OWN_PCT_MAX% of the work weight (0: the body alone).
const (
	maxOwnWarmups = 5
	ownPctMin     = 5.0
	ownPctMax     = 95.0
	ownRepsMax    = 30.0
)

// TM_LIMITS (training-max.ts): the training-max rules' numbers — the
// accumulation share and the intensification numbers, as the editor stores
// them.
var tmLimits = struct {
	pctLo, pctHi         float64
	intSetsLo, intSetsHi float64
	intRepsLo, intRepsHi float64
	intWinsLo, intWinsHi float64
}{30, 100, 1, 10, 1, 30, 1, 20}

// weekdays is routine-write.ts WEEKDAYS: JS getDay() order, the state's own
// (S.week is keyed 0 Sunday … 6 Saturday).
var weekdays = []string{"sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"}

// rangePolicies is routine-write.ts RANGE_POLICIES: the rules whose reps
// climb a range (repsMin .. reps), the ones the editor shows "Reps from" and
// "Reps up to" for. Accumulation climbs one too, from the bottom of the
// range to its top (lib/training-max.ts).
var rangePolicies = []string{"double", "steady", "triple", "accumulation"}

// policyInputs is routine-write.ts POLICY_INPUTS: a rule given as `policy` —
// one of the app's, or 'default' to take the override away.
var policyInputs = func() []string {
	out := append([]string{}, policiesFor["reps"]...)
	return append(out, "time", "default")
}()

/* ---------- types ---------- */

// routineProblem is routine-write.ts RoutineProblem: one thing to settle with
// the user. Input is present (possibly null) where the app echoes the value
// it refused; Candidates only when there are any to offer.
type routineProblem struct {
	Field      string `json:"field"`
	Problem    string `json:"problem"`
	Input      *any   `json:"input,omitempty"`
	Candidates []any  `json:"candidates,omitempty"`
}

// routineWriteOut is createRoutine/updateRoutine's filed result.
type routineWriteOut struct {
	routine map[string]any
	created []map[string]any
}

// deleteRoutineOut is removeRoutine's filed result: the routine that went and
// the dates it was cleared from (iso → id).
type deleteRoutineOut struct {
	routine map[string]any
	dropped map[string]any
}

// exerciseWriteOut is createCustomExercise's filed result.
type exerciseWriteOut struct {
	exercise     map[string]any
	closeMatches []any
}

// weekdaysOut is routine-write.ts Weekdays: the weekday indexes a description
// names ('monday' or 1), or a problem.
type weekdaysOut struct {
	problem string
	days    []int
}

// cleanSlotText is routine-write.ts clean: a string cleaned to n characters
// (control characters to spaces, trimmed), ” for anything that is not one.
func cleanSlotText(v any, n int) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = controlCharRE.ReplaceAllString(s, " ")
	return sliceUTF16(strings.TrimSpace(s), n)
}

var controlCharRE = mustCompile(`[\x00-\x1f\x7f]`)

/* ---------- weekdaysOf ---------- */

// weekdaysOf is routine-write.ts weekdaysOf: the weekday indexes a
// description names ('monday' or 1), or a problem.
func weekdaysOf(list any) weekdaysOut {
	l := listOf(list)
	if l == nil {
		return weekdaysOut{problem: "weekdays must be a list"}
	}
	seen := map[int]bool{}
	var days []int
	for _, item := range l {
		var iF float64 = -1
		if f, ok := num(item); ok {
			iF = f
		} else {
			iF = float64(indexOfString(weekdays, strings.ToLower(strings.TrimSpace(str(item)))))
		}
		if iF != math.Trunc(iF) || iF < 0 || iF > 6 {
			return weekdaysOut{problem: fmt.Sprintf("not a weekday: %s", jsonTextOf(item))}
		}
		i := int(iF)
		if !seen[i] {
			seen[i] = true
			days = append(days, i)
		}
	}
	sort.Ints(days)
	return weekdaysOut{days: days}
}

func indexOfString(list []string, v string) int {
	for i, s := range list {
		if s == v {
			return i
		}
	}
	return -1
}

// jsonTextOf is JSON.stringify of one value — the problem text's own rendering
// of what the caller sent.
func jsonTextOf(v any) string {
	raw, err := marshalDoc(v)
	if err != nil {
		return "null"
	}
	return string(raw)
}

/* ---------- the exercise defaults (history/new-exercise.ts) ---------- */

// nameKindRules is cardio-kind.js NAME_KIND: a name to a kind, first match
// wins (lowercase, the catalogue's English plus the big European languages,
// since people name their own exercises in theirs). Machines before what you
// do on them: "elliptical machine walk" is the elliptical, "walking on
// stepmill" the stairs.
type nameKindRule struct {
	re   string
	kind string
}

var nameKindRules = []nameKindRule{
	{`swim|schwimm|natation|nata[cç]|nuoto|p[lł]ywan`, "swim"},
	{`elliptic|cross.?trainer|wave machine|ellittic|el[ií]ptic`, "elliptical"},
	{`stair|step.?mill|stepper|treppe|escalier|escada|escalera`, "stairs"},
	{`jump.?rope|skip.?rope|skipping|seilspring|springseil|corde [aà] sauter|comba|corda`, "rope"},
	{`ski.?erg|\bski(ing|en)?\b|langlauf|skifahr`, "ski"},
	{`\brow(ing|er)?\b|rudern|ruder|aviron|remo\b|vogatore`, "row"},
	{`aquabike|bike|bicycl|cycl|\bspin|ergometer|velo|v[ée]lo|\brad(fahren)?\b|hometrainer|bici|cicl`, "ride"},
	{`hike|hiking|wander|randonn|trekking|senderismo|escursion`, "hike"},
	{`walk|gehen|spazier|\bmarche\b|caminhada|caminar|camminat`, "walk"},
	{`treadmill|\brun\b|runn|\bjog|sprint|trot|laufen|laufband|joggen|course|corrida|correr|corsa|\bbieg`, "run"},
}

var nameKindREs = func() []*regexp2 {
	out := make([]*regexp2, 0, len(nameKindRules))
	for _, r := range nameKindRules {
		out = append(out, &regexp2{regexp: mustCompile(r.re), kind: r.kind})
	}
	return out
}()

type regexp2 struct {
	regexp interface{ MatchString(string) bool }
	kind   string
}

// drillRE is cardio-kind.js DRILL: drills done on the spot — cardio, but no
// run or walk.
var drillRE = mustCompile(`high knee|butt kick|in place|on spot|on the spot|place jog|quick feet|against wall|wheel run|push to run|run and |shuffle|ski step|wind sprint`)

// drillKinds is cardio-kind.js DRILL_KINDS: the kinds a drill cancels.
var drillKinds = map[string]bool{"run": true, "walk": true, "ski": true}

// eqKinds is cardio-kind.js EQ_KIND: when the name says nothing, the machine.
var eqKinds = map[string]string{
	"stationary bike":      "ride",
	"elliptical machine":   "elliptical",
	"stepmill machine":     "stairs",
	"skierg machine":       "ski",
	"upper body ergometer": "ride",
}

// kindOfName is cardio-kind.js kindOfName: the kind an exercise name (and its
// equipment) says, or "" for cardio of no kind ("burpee").
func kindOfName(name, eq string) string {
	s := strings.ToLower(name)
	for _, r := range nameKindREs {
		if !r.regexp.MatchString(s) {
			continue
		}
		if drillKinds[r.kind] && drillRE.MatchString(s) {
			return ""
		}
		return r.kind
	}
	return eqKinds[strings.ToLower(eq)]
}

// kindSpeed is cardio-kind.js KIND_SPEED: what a new cardio exercise of this
// kind opens at, in the unit it will be read in — a round number on the
// machine's display. Only the kinds where 8 km/h is plainly wrong have a pace
// of their own; a run stays at 8, and a rower, a cross trainer or a stepper
// keep it too.
var kindSpeed = map[string][2]float64{
	"walk": {5, 3},
	"hike": {5, 3},
	"ride": {20, 12},
	"swim": {3, 2},
}

// noPaceRE is cardio-kind.js NO_PACE: a bike in a pool goes nowhere fast.
var noPaceRE = mustCompile(`(?i)aqua`)

// cardioStartSpeed is cardio-kind.js cardioStartSpeed: the speed a new cardio
// slot of this exercise starts at, in km/h as speeds are stored. `unit` is
// the profile's speed unit, so an mph profile reads a round "3 mph" and not
// "3.11".
func cardioStartSpeed(name, eq, unit string) float64 {
	var own [2]float64
	has := false
	if !noPaceRE.MatchString(name) {
		own, has = kindSpeed[kindOfName(name, eq)]
	}
	if !has {
		return 8
	}
	if unit == "mph" {
		return jsRound(own[1]*kmhPerMph*100) / 100
	}
	return own[0]
}

// newExDefaults is history/new-exercise.ts NEW_EX_DEFAULTS/NEW_EX_LIMITS:
// what a newly added exercise starts with, the profile's own pick (Settings →
// Workout → New exercises start with): S.newExDefaults = { sets, reps, sec },
// each optional, clamped. Not cardio, which starts as one block of time.
// Without a pick it is 3 × 10 and 3 × 0:45.
var newExDefaults = map[string]float64{"sets": 3, "reps": 10, "sec": 45}

var newExLimits = map[string][2]float64{"sets": {1, 10}, "reps": {1, 50}, "sec": {5, 600}}

type exDefaults struct {
	sets float64
	reps float64
	sec  float64
}

func newExDefaultsOf(S map[string]any) exDefaults {
	own := objOf(objOf(S)["newExDefaults"])
	pick := func(k string) float64 {
		lo, hi := newExLimits[k][0], newExLimits[k][1]
		v := math.Round(num0(own[k]))
		if !math.IsNaN(v) && !math.IsInf(v, 0) && v >= lo {
			return math.Min(hi, v)
		}
		return newExDefaults[k]
	}
	return exDefaults{sets: pick("sets"), reps: pick("reps"), sec: pick("sec")}
}

// ownStart is history/new-exercise.ts ownStart: the profile's own pick over a
// freshly added exercise's default — never a distance plan (its "m" is not a
// reps target), never a config without a mode (a cardio block is not the
// profile's).
func ownStartGo(cfg map[string]any, S map[string]any) map[string]any {
	if objOf(S)["newExDefaults"] == nil {
		return cfg
	}
	m, hasMode := cfg["mode"]
	if !hasMode {
		return cfg
	}
	if str(m) == "distance" {
		return cfg
	}
	d := newExDefaultsOf(S)
	out := copyMap(cfg)
	out["sets"] = d.sets
	if str(m) == "time" {
		out["sec"] = d.sec
	} else {
		out["reps"] = d.reps
	}
	return out
}

// defaultConfig is history/new-exercise.ts defaultConfig: the default plan for
// a freshly added exercise. A catalogue hold starts timed; `modeOf` itself is
// left alone, so an entry saved without a mode (a plank logged as reps) still
// reads as it did. Cardio starts at a pace that fits what it is
// (cardio-kind.js): a walk at 5 km/h, a run at 8. With the profile's state it
// is a round number in the unit that profile reads.
func defaultConfigGo(id string, mode any, S map[string]any) map[string]any {
	m := str(mode)
	if m == "" {
		switch {
		case isHoldOf(id):
			m = "time"
		case isDistanceExOf(id):
			m = "distance"
		default:
			m = modeOf(map[string]any{"id": id})
		}
	}
	if m == "cardio" {
		ex, _ := exerciseOfID(id)
		return map[string]any{"sets": 1.0, "min": 20.0, "speed": cardioStartSpeed(ex.Name, ex.Equipment, speedUnitOf(S))}
	}
	// Written only when it is true, so a barbell config is byte-for-byte what
	// it was before the flag existed and a plan file gains nothing it does not need.
	bw := map[string]any{}
	if isBodyweightEqOf(id) {
		bw["bodyweight"] = true
	}
	out := map[string]any{"sets": 3.0, "weight": 0.0}
	switch m {
	case "time":
		out["sec"] = 45.0
		out["mode"] = "time"
	case "distance":
		out["m"] = 20.0
		out["mode"] = "distance"
	default:
		out["reps"] = 10.0
		out["mode"] = "reps"
	}
	for k, v := range bw {
		out[k] = v
	}
	return out
}

// lastLoggedShape is history/new-exercise.ts lastLoggedShape: how `id` was
// logged last time, for the next time it is picked — `time` when its work
// sets were all timed holds (no reps, a time), `side` when they were all per
// side. Read from the sets, not the settings, so an imported history counts
// too. Both false with no history, or for cardio.
func lastLoggedShape(S map[string]any, id string) (timed, side bool) {
	var work []any
	if S != nil && id != "" && !isCardioOf(id) {
		// lastEntryFor keeps the done work sets only.
		if le := lastEntryFor(S, id, nil); le != nil {
			work = le.sets
		}
	}
	if len(work) == 0 {
		return false, false
	}
	allNoReps, someSec := true, false
	for _, sItem := range work {
		s := objOf(sItem)
		if s == nil {
			continue
		}
		if num0(s["r"]) > 0 {
			allNoReps = false
		}
		if num0(s["sec"]) > 0 {
			someSec = true
		}
	}
	allSide := true
	for _, sItem := range work {
		if s := objOf(sItem); s == nil || !isSideSet(s) {
			allSide = false
			break
		}
	}
	return allNoReps && someSec, allSide
}

// pickedExerciseConfig is history/new-exercise.ts pickedExerciseConfig: what
// an exercise picked from the library starts with — defaultConfig, and per
// side for a one-arm or one-leg exercise, at ten reps a side (per-side reps
// are both sides' total). Kept out of defaultConfig itself, which is also
// spread under saved targets: a lift switched off per side is stored without
// the flag, and must not get it back. With the profile's state, an exercise
// also starts the way it was logged last time (lastLoggedShape): a timed
// hold, per side, or both, unless `mode` names the mode.
func pickedExerciseConfig(id string, mode any, S map[string]any) map[string]any {
	lastTime, lastSide := lastLoggedShape(S, id)
	m := mode
	if m == nil || str(m) == "" {
		if lastTime {
			m = "time"
		}
	}
	cfg := ownStartGo(defaultConfigGo(id, m, S), S)
	if !(isOneLimbOf(id) || lastSide) {
		return cfg
	}
	if _, hasMode := cfg["mode"]; !hasMode {
		return cfg
	}
	out := copyMap(cfg)
	out["side"] = true
	if str(out["mode"]) == "reps" {
		out["reps"] = num0(out["reps"]) * 2
	}
	return out
}

/* ---------- the superset meta (superset-meta.js) ---------- */

// cleanSgGap is superset-meta.js cleanSgGap: a stored or imported gap as
// whole seconds, 0 (off) for anything that is not a positive number.
func cleanSgGap(v any) float64 {
	var f float64
	switch t := v.(type) {
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		if err != nil {
			return 0
		}
		f = parsed
	default:
		n, ok := num(v)
		if !ok {
			return 0
		}
		f = n
	}
	n := jsRound(f)
	if math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 {
		return 0
	}
	return math.Min(sgGapMax, n)
}

// setSupersetMeta is superset-meta.js setSupersetMeta: writes name, rest and
// gap onto every member of group `sg` in a routine's `ex`; empty clears.
func setSupersetMeta(ex []map[string]any, sg, name string, rest, gap float64) {
	cleanName := sliceUTF16(strings.TrimSpace(str(name)), sgNameMax)
	sec := 0.0
	if num0(rest) > 0 {
		sec = jsRound(num0(rest))
	}
	between := cleanSgGap(gap)
	for _, e := range ex {
		if e == nil || sg == "" || str(e["sg"]) != sg {
			continue
		}
		if cleanName != "" {
			e["sgName"] = cleanName
		} else {
			delete(e, "sgName")
		}
		if sec > 0 {
			e["sgRest"] = sec
		} else {
			delete(e, "sgRest")
		}
		if between > 0 {
			e["sgGap"] = between
		} else {
			delete(e, "sgGap")
		}
	}
}

// syncSupersetMeta is superset-meta.js syncSupersetMeta: a member that joined
// or left a group takes the group's meta, or drops what it carried. The first
// member that has a value speaks for the group; a circuit (lib/circuit.js)
// follows its members the same way.
func syncSupersetMeta(ex []map[string]any) {
	type group struct {
		name    string
		rest    float64
		gap     float64
		circuit map[string]any
	}
	var order []string
	groups := map[string]*group{}
	for _, e := range ex {
		if e == nil {
			continue
		}
		sg := str(e["sg"])
		if sg == "" {
			delete(e, "sgName")
			delete(e, "sgRest")
			delete(e, "sgGap")
			delete(e, "sgCircuit")
			continue
		}
		g, ok := groups[sg]
		if !ok {
			g = &group{}
			groups[sg] = g
			order = append(order, sg)
		}
		if g.name == "" {
			if n := str(e["sgName"]); n != "" {
				g.name = n
			}
		}
		if g.rest == 0 {
			if v := num0(e["sgRest"]); v > 0 {
				g.rest = v
			}
		}
		if g.gap == 0 {
			g.gap = cleanSgGap(e["sgGap"])
		}
		if g.circuit == nil {
			if c := objOf(e["sgCircuit"]); c != nil {
				g.circuit = c
			}
		}
	}
	for _, sg := range order {
		g := groups[sg]
		setSupersetMeta(ex, sg, g.name, g.rest, g.gap)
		for _, e := range ex {
			if e == nil || str(e["sg"]) != sg {
				continue
			}
			if g.circuit != nil {
				e["sgCircuit"] = cloneDoc(g.circuit)
			} else {
				delete(e, "sgCircuit")
			}
		}
	}
}

// cleanupSg is history/supersets.ts cleanupSg: drop superset ids that no
// longer have an adjacent partner (after unlink/reorder/remove). A circuit
// may be one exercise (a one-movement EMOM, lib/circuit.js): its tag stays.
// A superset's name and rest follow its members in and out of the group
// (syncSupersetMeta). Mutates `ex`.
func cleanupSg(ex []map[string]any) {
	sgOf := func(i int) string {
		if i < 0 || i >= len(ex) {
			return ""
		}
		if e := ex[i]; e != nil {
			return str(e["sg"])
		}
		return ""
	}
	for i, e := range ex {
		if e == nil {
			continue
		}
		sg := str(e["sg"])
		if sg == "" {
			continue
		}
		if sgOf(i-1) != sg && sgOf(i+1) != sg && !jsTruth(e["sgCircuit"]) {
			delete(e, "sg")
		}
	}
	syncSupersetMeta(ex)
}

/* ---------- slotOf: one described exercise as a slot ---------- */

// slotOf is routine-write.ts slotOf: one described exercise as a slot. `base`
// is the slot it edits (its settings stay), else a fresh pick. Weight is in
// `unit` and stored in the profile's. `routine` is the routine whose rule the
// exercise follows (nil for a new one); `made` collects the custom exercises
// the call makes, so a name twice is one exercise. Nil when a problem was
// said about this exercise.
func slotOf(S map[string]any, ex map[string]any, base map[string]any, unit, speedUnit, at string, problems *[]routineProblem, routine map[string]any, now int64, made *[]map[string]any) *map[string]any {
	push := func(fld, prob string) {
		*problems = append(*problems, routineProblem{Field: fld, Problem: prob})
	}
	want := ex["exercise"]
	var hit exerciseHit
	if base != nil && (want == nil || str(want) == str(base["id"])) {
		hit = exerciseHit{id: str(base["id"])}
	} else {
		// One made earlier in the same call counts as the profile's: a name
		// twice is one exercise.
		s2 := copyMap(S)
		merged := append(listOf(S["customEx"]), anySliceOfMaps(*made)...)
		s2["customEx"] = merged
		found := resolveExercise(s2, want)
		hit = found
		// The tool's own spelling first, the lib's after: the description
		// carries create_custom/body_part, a built exercise createCustom/
		// bodyPart.
		createCustom := ex["create_custom"]
		if createCustom == nil {
			createCustom = ex["createCustom"]
		}
		bodyPart := ex["body_part"]
		if bodyPart == nil {
			bodyPart = ex["bodyPart"]
		}
		if found.problem != "" && !found.ambiguous && jsStrictBool(createCustom) && strings.TrimSpace(str(want)) != "" {
			custom, madeProblem := newCustomExercise(want, bodyPart)
			if madeProblem != "" {
				push(at+".body_part", madeProblem)
				return nil
			}
			// A cardio slot is planned from the catalogue's speeds, which an
			// exercise made in this call has none of: it would be planned as
			// sets of reps.
			if str(custom["bp"]) == "cardio" {
				push(at+".body_part", "a new cardio exercise cannot be planned in the call that makes it: make it with create_exercise first, then pass its id")
				return nil
			}
			*made = append(*made, custom)
			hit = exerciseHit{id: str(custom["id"])}
		}
		if hit.problem != "" {
			w := want
			p := routineProblem{Field: at + ".exercise", Problem: hit.problem, Candidates: hit.candidates}
			p.Input = &w
			*problems = append(*problems, p)
			return nil
		}
	}
	// (hit.problem is never "": past it, hit is an exercise)
	var cardioEx Exercise
	foundCustom := false
	for _, item := range listOf(S["customEx"]) {
		if c := objOf(item); c != nil && str(c["id"]) == hit.id {
			cardioEx, _ = exerciseFromDoc(c)
			foundCustom = true
			break
		}
	}
	if !foundCustom {
		cardioEx, _ = exerciseOfID(hit.id)
	}
	cardio := isCardio(cardioEx)
	timed := ex["seconds"] != nil
	if timed && ex["reps"] != nil {
		push(at, "give reps or seconds, not both")
		return nil
	}
	if cardio && (ex["reps"] != nil || timed) {
		push(at, "a cardio exercise is planned in minutes in the app; leave reps and seconds out")
		return nil
	}
	if !cardio {
		anyCardioField := false
		for _, k := range []string{"minutes", "speed", "incline"} {
			if ex[k] != nil {
				anyCardioField = true
				push(at+"."+k, "cardio targets can only be set on a cardio exercise")
			}
		}
		if anyCardioField {
			return nil
		}
	}
	if cardio && base != nil && str(base["mode"]) == "distance" {
		for _, k := range []string{"minutes", "speed", "incline"} {
			if ex[k] != nil {
				push(at, "this cardio exercise is configured in distance mode; change it to cardio mode in the app before setting minutes, speed, or incline")
				return nil
			}
		}
	}
	// The slot: the one it edits (a copy), else a fresh pick the way the
	// editor picks it.
	var slot map[string]any
	if base != nil && str(base["id"]) == hit.id {
		slot = copyMap(base)
	} else {
		var modeArg any
		if timed {
			modeArg = "time"
		}
		slot = map[string]any{"id": hit.id}
		for k, v := range pickedExerciseConfig(hit.id, modeArg, S) {
			slot[k] = v
		}
	}
	if timed && str(slot["mode"]) != "time" {
		slot["mode"] = "time"
		delete(slot, "reps")
		delete(slot, "repsMin")
	}
	if ex["reps"] != nil && str(slot["mode"]) == "time" {
		slot["mode"] = "reps"
		delete(slot, "sec")
	}
	// check: routine-write.ts slotOf's check — a number in range, or the
	// problem said and undefined answered.
	check := func(k string, v any, lo, hi float64) (float64, bool) {
		if v == nil {
			return 0, false
		}
		n, ok := num(v)
		if !ok || n < lo || n > hi {
			push(fmt.Sprintf("%s.%s", at, k), fmt.Sprintf("must be %s to %s", numText(lo), numText(hi)))
			return 0, false
		}
		return n, true
	}
	sets, okSets := check("sets", ex["sets"], 1, routineMaxSets)
	if okSets {
		slot["sets"] = jsRound(sets)
	}
	reps, okReps := check("reps", ex["reps"], 1, routineMaxReps)
	if okReps {
		slot["reps"] = jsRound(reps)
		if rm, okRM := num(slot["repsMin"]); okRM && rm >= jsRound(reps) {
			delete(slot, "repsMin")
		}
	}
	sec, okSec := check("seconds", ex["seconds"], 1, routineMaxSec)
	if okSec {
		slot["sec"] = jsRound(sec)
	}
	// Per side and bodyweight, the editor's two switches (#1614). Per side
	// keeps `reps` the total of both sides, as the app logs it, rounded up to
	// even the way the switch rounds it: half of an odd total is a rep one
	// side does not get. On a hold it means the whole hold once per side.
	if ex["side"] != nil || ex["bodyweight"] != nil {
		if cardio || str(slot["mode"]) == "distance" {
			for _, k := range []string{"side", "bodyweight"} {
				if ex[k] != nil {
					push(at+"."+k, "not for a cardio exercise")
				}
			}
		} else {
			if ex["side"] != nil {
				if jsStrictBool(ex["side"]) {
					slot["side"] = true
				} else {
					delete(slot, "side")
				}
			}
			if ex["bodyweight"] != nil {
				bw := jsStrictBool(ex["bodyweight"])
				// Written only when it differs from what the library says, as
				// the editor writes it.
				if bw == isBodyweightEqOf(hit.id) {
					delete(slot, "bodyweight")
				} else {
					slot["bodyweight"] = bw
				}
				// Switched on, the weight starts at nothing, as the switch
				// does; a weight given in the same call is then the load added
				// (a dip belt).
				if bw && ex["weight"] == nil {
					slot["weight"] = 0.0
				}
			}
		}
	}
	if jsTruth(slot["side"]) && str(slot["mode"]) != "time" && !cardio && (ex["side"] != nil || okReps) && num0(slot["reps"]) > 0 {
		slot["reps"] = math.Ceil(num0(slot["reps"])/2) * 2
		if ex["reps_min"] == nil {
			if rm := num0(slot["repsMin"]); rm > 0 {
				rng := normalizeRepRange(slot["reps"], slot["repsMin"], 2)
				slot["reps"] = rng.reps
				slot["repsMin"] = rng.repsMin
			}
		}
	}
	// The slot's own weight step (the editor's "Step"): in `unit` for a
	// weight, seconds for a hold.
	if ex["increment"] != nil {
		v, okV := num(ex["increment"])
		profileUnit := "kg"
		if str(S["unit"]) == "lb" {
			profileUnit = "lb"
		}
		switch {
		case cardio:
			push(at+".increment", "not for a cardio exercise")
		case str(slot["mode"]) == "time":
			if !okV || v != math.Trunc(v) || v < 1 || v > routineMaxIncSec {
				push(at+".increment", fmt.Sprintf("whole seconds, 1 to %s, for a hold", numText(routineMaxIncSec)))
			} else {
				slot["inc"] = v
			}
		default:
			kg := 0.0
			if okV {
				kg = v
				if unit == "lb" {
					kg = v * lbToKg
				}
			}
			if !okV || v <= 0 || kg > routineMaxIncKg {
				push(at+".increment", fmt.Sprintf("more than 0 and at most %s kg", numText(routineMaxIncKg)))
			} else if unit == profileUnit {
				slot["inc"] = v
			} else {
				divided := v / lbToKg
				if unit == "lb" {
					divided = v * lbToKg
				}
				slot["inc"] = jsRound(divided*100) / 100
			}
		}
	}
	// The slot's own rule (#1258), what get_routine reads back as
	// policy_override.
	mode := modeOf(slot)
	if ex["policy"] != nil {
		policy := str(ex["policy"])
		allowed, okAllowed := policiesFor[mode]
		if !okAllowed {
			allowed = []string{"off"}
		}
		if policy == "default" {
			slot["prog"] = ""
		} else if !containsString(allowed, policy) {
			push(at+".policy", fmt.Sprintf("not a rule for a %s exercise; one of %s, or default", mode, strings.Join(allowed, ", ")))
		} else {
			slot["prog"] = policy
		}
	}
	// A rep range, the editor's "Reps from" (reps is "Reps up to"): only
	// where the rule climbs one.
	if ex["repsMin"] != nil || ex["reps_min"] != nil {
		rawMin := ex["reps_min"]
		if rawMin == nil {
			rawMin = ex["repsMin"]
		}
		low, okLow := check("reps_min", rawMin, 1, routineMaxReps)
		rule := policyFor(slot, routine, mode, profileRule(S))
		switch {
		case !okLow:
			// said above
		case mode != "reps":
			push(at+".reps_min", "a rep range is for an exercise done in reps")
		case !containsString(rangePolicies, rule):
			push(at+".reps_min", fmt.Sprintf("a rep range only climbs under double, steady, triple or accumulation progression and this exercise follows %s; pass policy (on the exercise or the routine) as well", rule))
		case !(jsRound(low) < num0(slot["reps"])):
			push(at+".reps_min", "must be below reps, which is the top of the range")
		default:
			stride := 1.0
			if jsTruth(slot["side"]) {
				stride = 2
			}
			rng := normalizeRepRange(slot["reps"], jsRound(low), stride)
			slot["reps"] = rng.reps
			slot["repsMin"] = rng.repsMin
		}
	}
	// The bands each set starts with (#1371, lib/bands.js), by id or by name
	// from the profile's own.
	if ex["bands"] != nil {
		list := bandsOf(S)
		var ids []string
		items := listOf(ex["bands"])
		if items == nil {
			items = []any{ex["bands"]}
		}
		for k, item := range items {
			key := strings.ToLower(strings.TrimSpace(str(item)))
			var hitBand *band
			for _, b := range list {
				if strings.ToLower(b.ID) == key {
					hitBand = b
					break
				}
			}
			if hitBand == nil {
				for _, b := range list {
					if strings.ToLower(b.Name) == key {
						hitBand = b
						break
					}
				}
			}
			if hitBand == nil {
				prob := "this profile has no bands yet; add them in the app (Settings, Bands) first"
				var cands []any
				if len(list) > 0 {
					prob = "not one of the profile's bands"
					cands = []any{}
					for _, b := range list {
						c := map[string]any{"id": b.ID, "name": b.Name}
						if b.Kg > 0 {
							c["kg"] = b.Kg
						}
						cands = append(cands, c)
					}
				}
				w := item
				p := routineProblem{Field: fmt.Sprintf("%s.bands[%d]", at, k), Problem: prob, Candidates: cands}
				p.Input = &w
				*problems = append(*problems, p)
				continue
			}
			if !containsString(ids, hitBand.ID) {
				ids = append(ids, hitBand.ID)
			}
		}
		switch {
		case mode != "reps":
			push(at+".bands", "bands are for an exercise done in reps")
		default:
			bx := objOf(S["bandEx"])
			off := false
			if bx != nil {
				if b, ok := bx[hit.id].(bool); ok && !b {
					off = true
				}
			}
			switch {
			case off:
				push(at+".bands", "bands are switched off for this exercise in the app")
			case len(ids) > maxSetBands:
				push(at+".bands", fmt.Sprintf("at most %d bands on one set", maxSetBands))
			case len(ids) > 0:
				slot["bands"] = anySliceOfStrings(ids)
			case listOf(ex["bands"]) != nil && len(listOf(ex["bands"])) > 0:
				// A non-empty list said its own problems; the slot keeps what it had.
			default:
				slot["bands"] = []any{}
			}
		}
	}
	rest, okRest := check("rest_sec", ex["rest_sec"], 0, routineMaxRestSec)
	if okRest {
		if rest > 0 {
			slot["restSec"] = jsRound(rest)
		} else {
			delete(slot, "restSec")
		}
	}
	// Hold each rep (lib/rep-hold.ts), the exercise sheet's stepper: seconds,
	// 0 takes it away.
	hold, okHold := check("hold_sec", ex["hold_sec"], 0, repHoldMax)
	if okHold {
		if hold > 0 && mode != "reps" {
			push(at+".hold_sec", "a hold on every rep is for an exercise done in reps")
		} else if c := cleanRepHold(hold); c != 0 {
			slot["repHold"] = c
		} else {
			delete(slot, "repHold")
		}
	}
	if cardio {
		minutes, okMin := check("minutes", ex["minutes"], 1, 360)
		if okMin {
			if minutes != math.Trunc(minutes) {
				push(at+".minutes", "must be a whole number of minutes")
			} else {
				slot["min"] = minutes
			}
		}
		if ex["speed"] != nil {
			value, okV := num(ex["speed"])
			kmh := 0.0
			okKmh := false
			if okV && value >= 0 {
				kmh = fromSpeedVal(value, speedUnit)
				okKmh = true
			}
			if !okKmh || kmh <= 0 || kmh > 60 {
				push(at+".speed", "must be more than 0 and at most 60 km/h after converting speed_unit; omit it to keep the existing/default speed")
			} else {
				slot["speed"] = kmh
			}
		}
		if ex["incline"] != nil {
			g, fits := clampIncline(ex["incline"])
			v, okV := num(ex["incline"])
			switch {
			case !inclineFits(cardioEx):
				push(at+".incline", "this cardio exercise has no incline")
			case !okV || v < 0 || v > 40:
				push(at+".incline", "percent, 0–40")
			default:
				slot["incline"] = g
				_ = fits
			}
		}
	}
	// A weight on a band-loaded slot stops its bands from ever moving up
	// (history.js bandSeed): a band's resistance is not a load to add. Said,
	// instead of the slot quietly losing its climb.
	wGiven := ex["weight"] != nil
	wNum, wOK := num(ex["weight"])
	if (!wGiven || !wOK || wNum <= 0) && wGiven {
		// num(ex.weight) ?? 0 — a non-number reads as 0: no weight said.
		wNum = 0
	}
	if wNum > 0 && mode == "reps" && usesBands(S, hit.id, slot) {
		push(at+".weight", "this exercise is loaded with bands: a weight here would stop its bands from moving up. Leave weight out and set bands; an exercise with both bands and a weight is set up in the app")
	} else if wGiven {
		profileUnit := "kg"
		if str(S["unit"]) == "lb" {
			profileUnit = "lb"
		}
		kg := 0.0
		if wOK {
			kg = wNum
			if unit == "lb" {
				kg = wNum * lbToKg
			}
		}
		if !wOK || wNum < 0 || kg > routineMaxKg {
			push(at+".weight", fmt.Sprintf("must be 0 to %s kg", numText(routineMaxKg)))
		} else if unit == profileUnit {
			slot["weight"] = wNum
		} else {
			divided := wNum / lbToKg
			if unit == "lb" {
				divided = wNum * lbToKg
			}
			slot["weight"] = jsRound(divided*10) / 10
		}
	}
	applyRuleFields(S, ex, slot, routine, unit, at, problems)
	if ex["note"] != nil {
		if n := cleanSlotText(ex["note"], routineMaxNote); n != "" {
			slot["note"] = n
		} else {
			delete(slot, "note")
		}
	}
	if ex["warmups"] != nil {
		typedWork := 0.0
		hasTyped := false
		if w, ok := num(ex["weight"]); ok {
			typedWork, hasTyped = w, true
		}
		applyWarmups(S, slot, ex["warmups"], unit, at+".warmups", problems, typedWork, hasTyped)
	}
	return &slot
}

/* ---------- applyRuleFields (routine-write.ts) ---------- */

type accField struct {
	key   string
	field string
	lo    float64
	hi    float64
	whole bool
}

// accFields is routine-write.ts ACC_FIELDS: the accumulation /
// intensification numbers, as the editor stores them.
var accFields = []accField{
	{"accumulation_percent", "accPct", tmLimits.pctLo, tmLimits.pctHi, false},
	{"intensification_sets", "intSets", tmLimits.intSetsLo, tmLimits.intSetsHi, true},
	{"intensification_reps", "intReps", tmLimits.intRepsLo, tmLimits.intRepsHi, true},
	{"intensification_percent", "intPct", tmLimits.pctLo, tmLimits.pctHi, false},
	{"intensification_sessions", "intWins", tmLimits.intWinsLo, tmLimits.intWinsHi, true},
}

// applyRuleFields is routine-write.ts applyRuleFields: the training-max rules'
// numbers, % back-off and sets to failure (giulioleuci's engine v2,
// #823-#825), as the editor stores them. Each is only taken under the rule
// that reads it, so nothing lands on a slot that would quietly ignore it. A
// cleared one is written as its empty value, never deleted: like `folder`,
// these are keys a v1.3.9 app does not drop, so the server would put a
// deleted one back (api/sync-stamps.js keepKeys).
func applyRuleFields(S map[string]any, ex map[string]any, slot map[string]any, routine map[string]any, unit string, at string, problems *[]routineProblem) {
	if ex == nil {
		return
	}
	push := func(fld, prob string) {
		*problems = append(*problems, routineProblem{Field: fld, Problem: prob})
	}
	mode := modeOf(slot)
	rule := "off"
	if mode == "reps" {
		rule = policyFor(slot, routine, mode, profileRule(S))
	}
	profileUnit := "kg"
	if str(S["unit"]) == "lb" {
		profileUnit = "lb"
	}
	toKg := func(v float64) float64 {
		if unit == "lb" {
			return v * lbToKg
		}
		return v
	}
	own := func(v, per float64) float64 {
		if unit == profileUnit {
			return v
		}
		divided := v / lbToKg
		if unit == "lb" {
			divided = v * lbToKg
		}
		return jsRound(divided*per) / per
	}
	tmRule := "a training max is for 5/3/1 (wendler) or accumulation, on an exercise done in reps; pass policy on the exercise as well"
	if ex["trainingMax"] != nil || ex["training_max"] != nil {
		raw := ex["training_max"]
		if raw == nil {
			raw = ex["trainingMax"]
		}
		v, ok := num(raw)
		switch {
		case !isTmPolicy(rule):
			push(at+".training_max", tmRule)
		case !ok || v <= 0 || toKg(v) > routineMaxKg:
			push(at+".training_max", fmt.Sprintf("more than 0 and at most %s kg", numText(routineMaxKg)))
		default:
			// A step stored in the TM's old unit moves with it, so `tmU` says
			// the truth for both.
			was := profileUnit
			if tu := str(slot["tmU"]); tu == "kg" || tu == "lb" {
				was = tu
			}
			if was != profileUnit && num0(slot["tmInc"]) > 0 {
				slot["tmInc"] = num0(convertStep(num0(slot["tmInc"]), was, profileUnit))
			}
			slot["tm"] = own(v, 10)
			slot["tmU"] = profileUnit
		}
	}
	if ex["training_max_increment"] != nil {
		v, ok := num(ex["training_max_increment"])
		switch {
		case !isTmPolicy(rule):
			push(at+".training_max_increment", tmRule)
		case !ok || v <= 0 || toKg(v) > routineMaxIncKg:
			push(at+".training_max_increment", fmt.Sprintf("more than 0 and at most %s kg", numText(routineMaxIncKg)))
		default:
			// In the unit the slot's TM is kept in, so the two never disagree.
			tmU := profileUnit
			if tu := str(slot["tmU"]); tu == "kg" || tu == "lb" {
				tmU = tu
			}
			inProfile := own(v, 100)
			if tmU == profileUnit {
				slot["tmInc"] = inProfile
			} else {
				slot["tmInc"] = num0(convertStep(inProfile, profileUnit, tmU))
			}
			if !jsTruth(slot["tmU"]) {
				slot["tmU"] = tmU
			}
		}
	}
	for _, f := range accFields {
		if ex[f.key] == nil {
			continue
		}
		v, ok := num(ex[f.key])
		switch {
		case rule != "accumulation":
			push(at+"."+f.key, "only for accumulation / intensification; pass policy: \"accumulation\" on the exercise as well")
		case !ok || v < f.lo || v > f.hi || (f.whole && v != math.Trunc(v)):
			whole := ""
			if f.whole {
				whole = "whole numbers, "
			}
			push(at+"."+f.key, fmt.Sprintf("%s%s to %s", whole, numText(f.lo), numText(f.hi)))
		default:
			slot[f.field] = v
		}
	}
	// Top set, then every back-off set at a share of it. 0 goes back to
	// stepping down by the weight step.
	if ex["back_off_percent"] != nil {
		v, ok := num(ex["back_off_percent"])
		bc := copyMap(slot)
		bc["backoff"] = true
		could := isBackoff(bc)
		switch {
		case !could:
			push(at+".back_off_percent", "back-off sets are for an exercise done in reps, without pyramid sets or rest-pause")
		case !ok || (v != 0 && (v < backoffPctMin || v > backoffPctMax)):
			push(at+".back_off_percent", fmt.Sprintf("%s to %s percent of the top set, or 0 to step down by the weight step", numText(backoffPctMin), numText(backoffPctMax)))
		case v == 0:
			if hasKey(slot, "backoffPct") {
				slot["backoffPct"] = 0.0
			}
			if hasKey(slot, "backoffReps") {
				slot["backoffReps"] = 0.0
			}
		default:
			slot["backoff"] = true
			slot["backoffPct"] = v
		}
	}
	if ex["back_off_reps"] != nil {
		v, ok := num(ex["back_off_reps"])
		switch {
		case backoffPctOf(slot) == 0:
			push(at+".back_off_reps", "back-off reps go with back_off_percent")
		case !ok || v != math.Trunc(v) || v < 0 || v > routineMaxReps:
			push(at+".back_off_reps", fmt.Sprintf("whole reps, 1 to %s, or 0 for the top set's reps", numText(routineMaxReps)))
		case v > 0:
			slot["backoffReps"] = v
		case hasKey(slot, "backoffReps"):
			slot["backoffReps"] = 0.0
		}
	}
	if ex["sets_to_failure"] != nil {
		want := ex["sets_to_failure"]
		sets := math.Max(1, num0(slot["sets"]))
		if sets == 0 {
			sets = 1
		}
		sel := any(nil)
		hasSel := false
		switch {
		case mode == "cardio" || mode == "distance":
			push(at+".sets_to_failure", "not for a cardio exercise")
		default:
			if s, _ := want.(string); s == "last" || s == "all" {
				sel, hasSel = want, true
			} else if l := listOf(want); l != nil {
				allOK := true
				seen := map[float64]bool{}
				var uniq []any
				for _, item := range l {
					f, ok := num(item)
					if !ok || f != math.Trunc(f) || f < 1 || f > sets {
						allOK = false
						break
					}
					if !seen[f] {
						seen[f] = true
						uniq = append(uniq, item)
					}
				}
				if allOK {
					sort.SliceStable(uniq, func(i, j int) bool { return num0(uniq[i]) < num0(uniq[j]) })
					sel, hasSel = uniq, true
				}
			}
			if !hasSel {
				push(at+".sets_to_failure", fmt.Sprintf("\"last\", \"all\", or a list of set numbers from 1 to %s ([] for none)", numText(sets)))
			}
		}
		if hasSel {
			fields := failureFieldsOf(sel, int(sets))
			// The flag and the list never ride together; the one not written is
			// emptied, not deleted (null: failureSetsOf then reads the flag).
			if f, ok := fields["lastToFailure"]; ok && jsTruth(f) {
				slot["lastToFailure"] = true
			} else if hasKey(slot, "lastToFailure") {
				slot["lastToFailure"] = false
			}
			if fs, ok := fields["failureSets"]; ok && fs != nil {
				slot["failureSets"] = fs
			} else if hasKey(slot, "failureSets") {
				slot["failureSets"] = nil
			}
		}
	}
}

/* ---------- applyWarmups (routine-write.ts) ---------- */

// clampIntGo is warmup-ramp.js clampInt: a whole count clamped to [lo, hi],
// nil for junk.
func clampIntGo(v any, lo, hi float64) *float64 {
	var n float64
	if v == nil {
		n = 0
	} else {
		f, ok := num(v)
		if !ok {
			return nil
		}
		n = f
	}
	n = jsRound(n)
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	n = math.Min(hi, math.Max(lo, n))
	return &n
}

// cleanOwnRow is warmup-ramp.js cleanOwnRow: one saved row, cleaned —
// { wb: true, r } for the bare bar, else { wp, r }. Nil for junk. A row
// without reps is junk (Number(undefined) is NaN); a percent that is not
// there is junk too, while null is the body alone.
func cleanOwnRow(row map[string]any) map[string]any {
	if row == nil {
		return nil
	}
	if !hasKey(row, "r") {
		return nil
	}
	r := clampIntGo(row["r"], 1, ownRepsMax)
	if r == nil {
		return nil
	}
	out := map[string]any{"r": *r}
	if jsStrictBool(row["wb"]) {
		out["wb"] = true
		return out
	}
	if !hasKey(row, "wp") {
		return nil
	}
	var wp float64
	if row["wp"] != nil {
		f, ok := num(row["wp"])
		if !ok {
			return nil
		}
		wp = f
	}
	// 0 is the body alone on a weighted bodyweight lift; anything else sits
	// in the usual range.
	if wp == 0 {
		out["wp"] = 0.0
		return out
	}
	pct := math.Min(ownPctMax, math.Max(ownPctMin, jsRound(wp)))
	out["wp"] = pct
	return out
}

// applyWarmups is routine-write.ts applyWarmups: a slot's warm-ups (#1631),
// stored the way "Keep these warm-ups" stores them (routines.js
// keepOwnWarmups): `warmup: 'own'` and each row a percent of the work weight,
// so the block climbs with progression. 'auto' is the generator, 'none' (or
// []) no warm-ups. A load in `unit` becomes a percent of the work weight: the
// one this same call typed (typedWork, before it was converted and rounded),
// else the slot's planned one. Problems go to `problems` and leave the slot
// as it was.
func applyWarmups(S map[string]any, slot map[string]any, want any, unit, at string, problems *[]routineProblem, typedWork float64, hasTyped bool) {
	push := func(fld, prob string) {
		*problems = append(*problems, routineProblem{Field: fld, Problem: prob})
	}
	if modeOf(slot) != "reps" {
		push(at, "warm-up sets are for an exercise done in reps (not a hold or cardio)")
		return
	}
	if it := objOf(slot["intensifier"]); it != nil && str(it["type"]) == "restpause" {
		push(at, "a rest-pause exercise builds its own warm-up set")
		return
	}
	if s, _ := want.(string); s == "auto" || s == "none" || (listOf(want) != nil && len(listOf(want)) == 0) {
		if s, _ := want.(string); s == "auto" {
			slot["warmup"] = "auto"
		} else {
			slot["warmup"] = "none"
		}
		// Emptied, not taken away: the server puts a missing key back for a
		// writer without stamps (api/sync-stamps.js keepKeys), and
		// `warmupRows` is no key a v1.3.9 app drops. Rows are only read under
		// 'own', so [] and an absent list read the same. `warmupSets` is one
		// it drops.
		if hasKey(slot, "warmupRows") {
			slot["warmupRows"] = []any{}
		}
		delete(slot, "warmupSets")
		return
	}
	wl := listOf(want)
	if wl == nil {
		push(at, "a list of warm-up sets, \"auto\" or \"none\"")
		return
	}
	if len(wl) > maxOwnWarmups {
		push(at, fmt.Sprintf("at most %d warm-up sets", maxOwnWarmups))
		return
	}
	work := num0(slot["weight"])
	profileUnit := "kg"
	if str(S["unit"]) == "lb" {
		profileUnit = "lb"
	}
	rows := []map[string]any{}
	for j, item := range wl {
		here := fmt.Sprintf("%s[%d]", at, j)
		row := objOf(item)
		if row == nil {
			row = map[string]any{}
		}
		reps, okR := num(row["reps"])
		if !okR || reps != math.Trunc(reps) || reps < 1 || reps > ownRepsMax {
			push(here+".reps", fmt.Sprintf("whole reps, 1 to %s", numText(ownRepsMax)))
			continue
		}
		var given []string
		for _, k := range []string{"percent", "weight", "bar"} {
			if row[k] != nil {
				given = append(given, k)
			}
		}
		if len(given) != 1 {
			push(here, "give exactly one of percent, weight or bar")
			continue
		}
		var out map[string]any
		if given[0] == "bar" {
			if !jsStrictBool(row["bar"]) {
				push(here+".bar", "bar: true, or leave it out")
				continue
			}
			out = map[string]any{"wb": true, "r": reps}
		} else {
			pct, hasPct := num(row["percent"])
			if given[0] == "weight" {
				w, okW := num(row["weight"])
				if !okW || w < 0 {
					push(here+".weight", "must be 0 or more")
					continue
				}
				ownW := w
				if unit != profileUnit {
					ownW = w / lbToKg
					if unit == "lb" {
						ownW = w * lbToKg
					}
				}
				switch {
				case ownW == 0:
					pct, hasPct = 0, true
				case hasTyped && typedWork > 0:
					pct, hasPct = (w/typedWork)*100, true
				case !(work > 0):
					push(here+".weight", "this exercise has no planned weight to measure the load against: give percent, or a weight for the exercise")
					continue
				default:
					pct, hasPct = (ownW/work)*100, true
				}
			}
			// Checked before rounding, to a millionth first so float error does
			// not refuse an exact 5 %: a load just above zero is not the body
			// alone, nor 95.4 % a 95 % row.
			if hasPct {
				pct = jsRound(pct*1e6) / 1e6
			}
			if !hasPct || (pct != 0 && (pct < ownPctMin || pct > ownPctMax)) {
				shown := "?"
				if hasPct {
					shown = numText(jsRound(pct*10) / 10)
				}
				push(here, fmt.Sprintf("the load is %s%% of the work weight; a warm-up sits between %s%% and %s%% (0: the body alone)", shown, numText(ownPctMin), numText(ownPctMax)))
				continue
			}
			out = map[string]any{"wp": jsRound(pct), "r": reps}
		}
		kept := cleanOwnRow(out)
		if kept != nil {
			rows = append(rows, kept)
		} else {
			push(here, "not a warm-up set")
		}
	}
	if len(rows) != len(wl) {
		return
	}
	slot["warmup"] = "own"
	slot["warmupRows"] = anySliceOfMaps(rows)
	delete(slot, "warmupSets")
}

/* ---------- slotsOf + the superset grouping ---------- */

// slotsOf is routine-write.ts slotsOf: the slots a list of described
// exercises stands for. With `old` (an edit), each exercise named again takes
// the next unused slot of that exercise, so repeated slots keep their own
// settings.
func slotsOf(S map[string]any, list any, old []map[string]any, unit, speedUnit, field string, problems *[]routineProblem, routine map[string]any, now int64, made *[]map[string]any) []map[string]any {
	l := listOf(list)
	if l == nil || len(l) == 0 {
		*problems = append(*problems, routineProblem{Field: field, Problem: "at least one exercise"})
		return nil
	}
	if len(l) > routineMaxExercises {
		*problems = append(*problems, routineProblem{Field: field, Problem: fmt.Sprintf("at most %d", routineMaxExercises)})
		return nil
	}
	used := map[int]bool{}
	slots := make([]*map[string]any, 0, len(l))
	for i, item := range l {
		ex := objOf(item)
		if ex == nil {
			ex = map[string]any{}
		}
		var base map[string]any
		if old != nil {
			ref := ex["exercise"]
			id := ""
			if ref != nil {
				refS := str(ref)
				foundUnused := false
				for j, s := range old {
					if !used[j] && str(s["id"]) == refS {
						foundUnused = true
						break
					}
				}
				if foundUnused {
					id = refS
				} else {
					id = resolveExercise(S, ref).id
				}
			}
			for j, s := range old {
				if !used[j] && str(s["id"]) == id {
					used[j] = true
					base = s
					break
				}
			}
		}
		slots = append(slots, slotOf(S, ex, base, unit, speedUnit, fmt.Sprintf("%s[%d]", field, i), problems, routine, now, made))
	}
	groupSupersets(l, slots, field, problems, now)
	out := []map[string]any{}
	for _, s := range slots {
		if s != nil {
			out = append(out, *s)
		}
	}
	return out
}

// groupSupersets is routine-write.ts groupSupersets: superset labels (#1257) —
// consecutive exercises with the same `superset` ("A", "B") are one group, a
// pair, a tri-set or a whole circuit. An empty label takes the exercise out
// of its group; no label at all keeps whatever group the slot had. A group
// whose members already shared one group keeps it, its name and its rest
// between rounds; a new one gets a fresh id (the routine editor's
// 'sg' + id) and none of the meta its members brought from elsewhere.
func groupSupersets(list []any, slots []*map[string]any, field string, problems *[]routineProblem, now int64) {
	labels := make([]*string, 0, len(list))
	allNil := true
	for _, item := range list {
		ex := objOf(item)
		if ex == nil || ex["superset"] == nil {
			labels = append(labels, nil)
			continue
		}
		allNil = false
		l := strings.ToLower(cleanSlotText(ex["superset"], sgLabelMax))
		labels = append(labels, &l)
	}
	if allNil {
		return
	}
	type run struct {
		idx []int
	}
	var order []string
	runs := map[string]*run{}
	for i, l := range labels {
		if l == nil || *l == "" {
			continue
		}
		r, ok := runs[*l]
		if ok && r.idx[len(r.idx)-1] != i-1 {
			ex := objOf(list[i])
			w := any(nil)
			if ex != nil {
				w = ex["superset"]
			}
			p := routineProblem{Field: fmt.Sprintf("%s[%d].superset", field, i), Problem: "the exercises of one superset go next to each other"}
			p.Input = &w
			*problems = append(*problems, p)
			continue
		}
		if ok {
			r.idx = append(r.idx, i)
		} else {
			runs[*l] = &run{idx: []int{i}}
			order = append(order, *l)
		}
	}
	if len(*problems) > 0 {
		return
	}
	sgOf := func(s *map[string]any) string {
		if s == nil || *s == nil {
			return ""
		}
		return str((*s)["sg"])
	}
	taken := map[string]bool{}
	for _, s := range slots {
		if sg := sgOf(s); sg != "" {
			taken[sg] = true
		}
	}
	for i, l := range labels {
		if l != nil && *l == "" && slots[i] != nil {
			clearGroupMeta(*slots[i])
		}
	}
	for _, l := range order {
		members := make([]map[string]any, 0, len(runs[l].idx))
		for _, i := range runs[l].idx {
			if slots[i] != nil {
				members = append(members, *slots[i])
			}
		}
		// (no problem said: every member's slot is there)
		kept := ""
		if len(members) > 0 {
			kept = str(members[0]["sg"])
		}
		if kept != "" {
			same := true
			count := 0
			for _, s := range slots {
				if sgOf(s) == kept {
					count++
				}
			}
			for _, m := range members {
				if str(m["sg"]) != kept {
					same = false
				}
			}
			if same && count == len(members) {
				continue
			}
		}
		var sg string
		for {
			sg = "sg" + base36Now(now) + rand36(5)
			if !taken[sg] {
				break
			}
		}
		taken[sg] = true
		for _, m := range members {
			clearGroupMeta(m)
			m["sg"] = sg
		}
	}
}

// clearGroupMeta is routine-write.ts clearGroupMeta: what this file writes
// instead of taking a key away — a slot out of its group is one every older
// app reads the same way (`sg` is dropped; the meta rides as its empty value,
// which every reader already takes as "not set", the way routine-folders.js
// stores `folder: ”`).
func clearGroupMeta(e map[string]any) {
	delete(e, "sg")
	e["sgName"] = ""
	e["sgRest"] = 0.0
	e["sgGap"] = 0.0
	e["sgCircuit"] = nil
}

// keepCleared is routine-write.ts keepCleared: the meta `cleanupSg` took away
// from a slot that had it, back as the empty value.
func keepCleared(before, ex []map[string]any) {
	for i, s := range ex {
		if i >= len(before) || before[i] == nil || s == nil {
			continue
		}
		for k, v := range map[string]any{"sgName": "", "sgRest": 0.0, "sgGap": 0.0, "sgCircuit": nil} {
			if hasKey(before[i], k) && !hasKey(s, k) {
				s[k] = v
			}
		}
	}
}

// keepMade is routine-write.ts keepMade: the exercises a call made, into the
// profile, once nothing in the call has a problem.
func keepMade(S map[string]any, made []map[string]any) {
	if len(made) > 0 {
		S["customEx"] = append(listOf(S["customEx"]), anySliceOfMaps(made)...)
	}
}

// placeOnWeekdays is routine-write.ts placeOnWeekdays: the routine's place on
// the weekdays — added to, or taken off, exactly the days named.
func placeOnWeekdays(S map[string]any, id string, days []int) {
	week := objOf(S["week"])
	if week == nil {
		week = map[string]any{}
		S["week"] = week
	}
	want := map[int]bool{}
	for _, d := range days {
		want[d] = true
	}
	for d := 0; d < 7; d++ {
		ids := idListOf(week[strconv.Itoa(d)])
		has := containsString(ids, id)
		wanted := want[d]
		if has == wanted {
			continue
		}
		var next []string
		if wanted {
			next = append(append([]string{}, ids...), id)
		} else {
			for _, x := range ids {
				if x != id {
					next = append(next, x)
				}
			}
		}
		if len(next) > 0 {
			week[strconv.Itoa(d)] = anySliceOfStrings(next)
		} else {
			delete(week, strconv.Itoa(d))
		}
	}
}

/* ---------- folder / note / policy inputs ---------- */

// routineFolder is routine-write.ts routineFolder: the folder a routine is
// filed in (#1740, lib/routine-folders.js), as Plan stores it: the name
// tidied, a longer one than Plan takes said rather than cut, and in the
// spelling of a folder already in use when one matches without case, so "abf"
// joins "ABF" the way Plan groups them. `others`: the routines to match
// against (not the one being changed). Returns the name (” for none), or ""
// after a problem was said.
func routineFolder(v any, others []map[string]any, problems *[]routineProblem) (string, bool) {
	if _, ok := v.(string); !ok {
		*problems = append(*problems, routineProblem{Field: "folder", Problem: "a folder is a name, or \"\" for no folder"})
		return "", false
	}
	name := tidyFolder(v)
	if utf16Len(name) > folderMax {
		*problems = append(*problems, routineProblem{Field: "folder", Problem: fmt.Sprintf("at most %d characters", folderMax)})
		return "", false
	}
	for _, r := range others {
		if f := folderOf(r); strings.ToLower(f) == strings.ToLower(name) {
			return f, true
		}
	}
	return cleanFolder(name), true
}

// routineNoteInput is routine-write.ts routineNoteInput: the note for the
// whole routine (#1742, lib/routine-note.ts), cleaned the way the editor
// cleans it. Returns the note (” for none), or "" after a problem was said.
func routineNoteInput(v any, problems *[]routineProblem) (string, bool) {
	if v == nil {
		return "", true
	}
	if _, ok := v.(string); !ok {
		*problems = append(*problems, routineProblem{Field: "note", Problem: "a note is text, or \"\" for none"})
		return "", false
	}
	if utf16Len(strings.TrimSpace(str(v))) > routineNoteMax {
		*problems = append(*problems, routineProblem{Field: "note", Problem: fmt.Sprintf("at most %d characters", routineNoteMax)})
		return "", false
	}
	return cleanRoutineNote(v), true
}

// routinePolicy is routine-write.ts routinePolicy: the routine's own rule
// (#1258): one of the reps rules, or 'default' for the profile's. Returns the
// rule to store, or "" (none given, 'default', or a problem said).
func routinePolicy(v any, problems *[]routineProblem) (string, bool) {
	if v == nil || str(v) == "default" {
		return "", true
	}
	p := str(v)
	if !containsString(routinePolicies, p) {
		*problems = append(*problems, routineProblem{Field: "policy", Problem: "one of " + strings.Join(routinePolicies, ", ") + ", or default"})
		return "", false
	}
	return p, true
}

/* ---------- createRoutine / updateRoutine / removeRoutine ---------- */

// createRoutine is routine-write.ts createRoutine: a new routine into `S`
// (mutated), and the exercises it made (`created`, create_custom). `input`:
// the normalized tool arguments. `id` names the routine when a caller pins it
// (normally empty: the id is the clock's). Returns the routine, the made
// customs, or the problems (S untouched).
func createRoutine(S map[string]any, input map[string]any, id string, now int64) (map[string]any, []map[string]any, []routineProblem) {
	problems := []routineProblem{}
	name := cleanSlotText(input["name"], routineMaxName)
	if name == "" {
		problems = append(problems, routineProblem{Field: "name", Problem: "a routine needs a name"})
	}
	for _, item := range listOf(S["routines"]) {
		r := objOf(item)
		if r != nil && strings.ToLower(str(r["name"])) == strings.ToLower(name) {
			problems = append(problems, routineProblem{Field: "name", Problem: "a routine with this name exists already; update it, or pick another name"})
			break
		}
	}
	unit := "kg"
	if str(S["unit"]) == "lb" {
		unit = "lb"
	}
	if u := str(input["unit"]); u == "lb" || u == "kg" {
		unit = u
	}
	speedUnit := speedUnitOf(S)
	if su := str(input["speed_unit"]); su == "kmh" || su == "mph" {
		speedUnit = su
	}
	prog, _ := routinePolicy(input["policy"], &problems)
	made := []map[string]any{}
	var progRoutine map[string]any
	if prog != "" {
		progRoutine = map[string]any{"prog": prog}
	}
	ex := slotsOf(S, input["exercises"], nil, unit, speedUnit, "exercises", &problems, progRoutine, now, &made)
	var days []int
	daysGiven := false
	if input["weekdays"] != nil {
		wo := weekdaysOf(input["weekdays"])
		if wo.problem != "" {
			problems = append(problems, routineProblem{Field: "weekdays", Problem: wo.problem})
		} else {
			days, daysGiven = wo.days, true
		}
	}
	var folder string
	folderGiven := false
	if input["folder"] != nil {
		var ok bool
		folder, ok = routineFolder(input["folder"], routinesOf(S), &problems)
		folderGiven = ok
	}
	note, noteOK := routineNoteInput(input["note"], &problems)
	if len(problems) > 0 {
		return nil, nil, problems
	}
	if id == "" {
		id = "mr" + base36Now(now) + rand36(4)
	}
	routine := map[string]any{"id": id, "name": name, "emoji": "figureStrength", "ex": anySliceOfMaps(ex)}
	if prog != "" {
		routine["prog"] = prog
	}
	if folder != "" {
		routine["folder"] = folder
	}
	if note != "" {
		routine["note"] = note
	}
	cleanupSgSlots(routine)
	keepMade(S, made)
	S["routines"] = append(listOf(S["routines"]), routine)
	if daysGiven {
		placeOnWeekdays(S, id, days)
	}
	_ = folderGiven
	_ = noteOK
	return routine, made, nil
}

// cleanupSgSlots is createRoutine's cleanupSg(routine.ex): the routine's own
// slots, cleaned of superset ids that no longer have an adjacent partner.
func cleanupSgSlots(routine map[string]any) {
	var slots []map[string]any
	for _, item := range listOf(routine["ex"]) {
		if s := objOf(item); s != nil {
			slots = append(slots, s)
		}
	}
	cleanupSg(slots)
	routine["ex"] = anySliceOfMaps(slots)
}

// routinesOf is the routines list as maps, skipping rows without one.
func routinesOf(S map[string]any) []map[string]any {
	var out []map[string]any
	for _, item := range listOf(S["routines"]) {
		if r := objOf(item); r != nil {
			out = append(out, r)
		}
	}
	return out
}

// updateRoutine is routine-write.ts updateRoutine: an existing routine changed
// in `S` (mutated). `patch`: the normalized tool arguments — { name?,
// exercises? (the whole new list), add_exercises? (appended), policy?,
// folder? (” takes it out of its folder), note? (” clears it), weekdays?
// (the days it is on, all of them), unit?, speed_unit? }. Returns the
// routine, the made customs, or the problems (S untouched).
func updateRoutine(S map[string]any, routineID string, patch map[string]any, now int64) (map[string]any, []map[string]any, []routineProblem) {
	routines := routinesOf(S)
	i := -1
	for j, r := range routines {
		if str(r["id"]) == routineID {
			i = j
			break
		}
	}
	if i < 0 {
		return nil, nil, []routineProblem{{Field: "routine_id", Problem: "no routine with this id; list_routines has them"}}
	}
	old := routines[i]
	problems := []routineProblem{}
	next := copyMap(old)
	if patch["name"] != nil {
		name := cleanSlotText(patch["name"], routineMaxName)
		if name == "" {
			problems = append(problems, routineProblem{Field: "name", Problem: "a routine needs a name"})
		} else {
			dup := false
			for j, r := range routines {
				if j != i && strings.ToLower(str(r["name"])) == strings.ToLower(name) {
					dup = true
					break
				}
			}
			if dup {
				problems = append(problems, routineProblem{Field: "name", Problem: "another routine has this name"})
			} else {
				next["name"] = name
			}
		}
	}
	unit := "kg"
	if str(S["unit"]) == "lb" {
		unit = "lb"
	}
	if u := str(patch["unit"]); u == "lb" || u == "kg" {
		unit = u
	}
	speedUnit := speedUnitOf(S)
	if su := str(patch["speed_unit"]); su == "kmh" || su == "mph" {
		speedUnit = su
	}
	if patch["policy"] != nil {
		prog, _ := routinePolicy(patch["policy"], &problems)
		if prog != "" {
			next["prog"] = prog
		} else if str(patch["policy"]) == "default" {
			next["prog"] = ""
		}
	}
	oldEx := routinesOfSlots(old)
	made := []map[string]any{}
	exChanged := false
	if patch["exercises"] != nil {
		next["ex"] = anySliceOfMaps(slotsOf(S, patch["exercises"], oldEx, unit, speedUnit, "exercises", &problems, next, now, &made))
		exChanged = true
	}
	if patch["add_exercises"] != nil {
		base := listOf(next["ex"])
		if base == nil {
			base = anySliceOfMaps(oldEx)
		}
		added := slotsOf(S, patch["add_exercises"], nil, unit, speedUnit, "add_exercises", &problems, next, now, &made)
		next["ex"] = append(base, anySliceOfMaps(added)...)
		exChanged = true
	}
	if len(listOf(next["ex"])) > routineMaxExercises {
		problems = append(problems, routineProblem{Field: "exercises", Problem: fmt.Sprintf("at most %d", routineMaxExercises)})
	}
	var days []int
	daysGiven := false
	if patch["weekdays"] != nil {
		wo := weekdaysOf(patch["weekdays"])
		if wo.problem != "" {
			problems = append(problems, routineProblem{Field: "weekdays", Problem: wo.problem})
		} else {
			days, daysGiven = wo.days, true
		}
	}
	if patch["folder"] != nil {
		var others []map[string]any
		for j, r := range routines {
			if j != i {
				others = append(others, r)
			}
		}
		folder, ok := routineFolder(patch["folder"], others, &problems)
		// Out of its folder is the name emptied, never the key taken away: the
		// MCP writes without stamps, and for such a writer the server puts back
		// a key the stored copy has and the sent one lacks (api/sync-stamps.js
		// keepKeys; `folder` is no key a v1.3.9 app drops, #1746), so the
		// folder would come back. Every reader takes '' as no folder
		// (folderOf). A routine that never had one gets no key at all.
		if ok && (folder != "" || hasKey(old, "folder")) {
			next["folder"] = folder
		}
	}
	if patch["note"] != nil {
		note, ok := routineNoteInput(patch["note"], &problems)
		// Cleared by value for the same reason: `note: ''`, which routineNoteOf
		// reads as none.
		if ok && (note != "" || hasKey(old, "note")) {
			next["note"] = note
		}
	}
	if len(problems) > 0 {
		return nil, nil, problems
	}
	if exChanged {
		var ex []map[string]any
		for _, item := range listOf(next["ex"]) {
			if s := objOf(item); s != nil {
				ex = append(ex, s)
			}
		}
		copies := make([]map[string]any, 0, len(ex))
		for _, s := range ex {
			copies = append(copies, copyMap(s))
		}
		before := make([]map[string]any, 0, len(copies))
		for _, s := range copies {
			before = append(before, copyMap(s))
		}
		cleanupSg(copies)
		keepCleared(before, copies)
		next["ex"] = anySliceOfMaps(copies)
	}
	newRoutines := append([]any{}, anySliceOfMaps(routines[:i])...)
	newRoutines = append(newRoutines, next)
	newRoutines = append(newRoutines, anySliceOfMaps(routines[i+1:])...)
	S["routines"] = newRoutines
	keepMade(S, made)
	if daysGiven {
		placeOnWeekdays(S, routineID, days)
	}
	return next, made, nil
}

// routinesOfSlots is a routine's exercise list as slot maps.
func routinesOfSlots(r map[string]any) []map[string]any {
	var out []map[string]any
	for _, item := range listOf(r["ex"]) {
		if s := objOf(item); s != nil {
			out = append(out, s)
		}
	}
	return out
}

// removeRoutine is routine-write.ts removeRoutine: a routine gone from `S`
// (mutated), off every weekday and date it was planned on.
func removeRoutine(S map[string]any, routineID string) (map[string]any, map[string]any, []routineProblem) {
	var found map[string]any
	for _, item := range listOf(S["routines"]) {
		if r := objOf(item); r != nil && str(r["id"]) == routineID {
			found = r
			break
		}
	}
	if found == nil {
		return nil, nil, []routineProblem{{Field: "routine_id", Problem: "no routine with this id; list_routines has them"}}
	}
	kept := []any{}
	for _, item := range listOf(S["routines"]) {
		if r := objOf(item); r != nil && str(r["id"]) == routineID {
			continue
		}
		kept = append(kept, item)
	}
	S["routines"] = kept
	week := objOf(S["week"])
	if week == nil {
		week = map[string]any{}
		S["week"] = week
	} else {
		S["week"] = copyMap(week)
	}
	dayPlan := objOf(S["dayPlan"])
	if dayPlan == nil {
		dayPlan = map[string]any{}
	}
	S["dayPlan"] = copyMap(dayPlan)
	if dpl := objOf(S["dayPlanIds"]); dpl != nil {
		S["dayPlanIds"] = copyMap(dpl)
	}
	dropped := deleteRoutine(S, routineID)
	return found, dropped, nil
}

// deleteRoutine is routines.ts deleteRoutine: the routine off every weekday
// and date it was planned on — a date given several routines (lib/day-pick.ts)
// keeps the others. Returns the dates it cleared (iso → id). Mutates `s`.
func deleteRoutine(s map[string]any, id string) map[string]any {
	if week := objOf(s["week"]); week != nil {
		for _, k := range sortedKeys(objOf(s["week"])) {
			ids := idListOf(week[k])
			if !containsString(ids, id) {
				continue
			}
			var next []string
			for _, x := range ids {
				if x != id {
					next = append(next, x)
				}
			}
			if len(next) > 0 {
				week[k] = anySliceOfStrings(next)
			} else {
				delete(week, k)
			}
		}
	}
	dropped := map[string]any{}
	dayPlan := objOf(s["dayPlan"])
	if dayPlan != nil {
		for _, iso := range sortedKeys(dayPlan) {
			// A date given several routines keeps the others.
			pick := dayPickList(s, iso)
			if containsString(pick, id) {
				var rest []string
				for _, x := range pick {
					if x != id {
						rest = append(rest, x)
					}
				}
				setDayPick(s, iso, rest)
				continue
			}
			if str(dayPlan[iso]) == id {
				dropped[iso] = id
				delete(dayPlan, iso)
			}
		}
	}
	tidyDayPlanIds(s)
	return dropped
}

// sortedKeys is Object.keys of a document map, in a stable order (the app's
// insertion order is not the document's; the answer lists the dates, so a
// sorted list is the honest one).
func sortedKeys(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// routineWeekdays is routine-write.ts routineWeekdays: the weekdays a routine
// is planned on, as names.
func routineWeekdays(S map[string]any, id any) []string {
	week := objOf(objOf(S)["week"])
	var out []string
	for d, name := range weekdays {
		if week != nil && containsString(idListOf(week[strconv.Itoa(d)]), str(id)) {
			out = append(out, name)
		}
	}
	return out
}
