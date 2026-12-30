// equipment.js + the machine-kinds half of machine-kinds.js: the kit side of
// the profile. The accessories the catalogue never names as an exercise's
// equipment ("dumbbell bench press" is tagged `dumbbell`, yet it needs a
// bench; "chin-up" is tagged `body weight`, yet it needs a bar) — read off
// the exercise name, plus the catalogue's "needs" where the name does not
// give it away. The checklist Settings shows (every equipment value the
// catalogue uses, most common first, then the accessories), the bench and
// dumbbell switches that stand in as the active profile, the profile's own
// kit ("sandbag", "rings"), and the availability tests the library reads
// through them.
//
// The machine kinds (#923) ride here because eqAvailable is their only
// consumer in this slice: "leverage machine" is one equipment value for 279
// exercises, and a profile that lists machine kinds refines which of them it
// has. The picker's own screens — groups, icons, labels, summaries — are UI
// and stay out.
package opengym

import (
	"regexp"
	"sort"
	"strings"
	"sync"
)

/* ---------- accessories ---------- */

// accessories is equipment.js ACCESSORIES: kit the catalogue never names as
// an exercise's equipment, sitting in the profile checklist beside the real
// equipment values. "adjustable bench" (1.4.5): one that tilts, for the
// incline and decline work a flat bench can't do.
var accessories = []string{"bench", "adjustable bench", "pull-up bar"}

// selfContainedEquipment: machines that carry their own seat, bar or bench —
// "lever incline chest press" needs no bench.
var selfContainedEquipment = map[string]bool{
	"leverage machine": true,
	"sled machine":     true,
	"assisted":         true,
}

// noTiltBenchRE: "incline" and "decline" in a name that is not about lying or
// sitting on a bench — a push-up with the hands up on something, a plank, a
// pushdown, a push press, a jump. A flat bench or any step does those, or
// nothing at all does.
var noTiltBenchRE = regexp.MustCompile(`push[- ]?ups?\b|pushups?\b|plank|pushdown|push press|jump|against (the |a )?wall|on (a )?box|chair|smith bar|suspender|stability ball|step[- ]?up|treadmill|walk|run\b|sprint|bike|cycl`)

var tiltBenchRE = regexp.MustCompile(`\bincline\b|\bdecline\b`)
var benchNameRE = regexp.MustCompile(`\bbench\b`)
var barNameRE = regexp.MustCompile(`pull-up|pull up|chin-up|\bchin\b|hanging|dead hang|muscle-up|muscle up`)

// accessoriesOf is equipment.js accessoriesOf: which accessories an exercise
// needs, e.g. ["bench", "adjustable bench"] for "dumbbell incline bench
// press" and ["bench"] for "dumbbell bench press". Incline and decline work
// on a bench needs one that tilts (#1.4.5), so a flat-bench gym is not
// offered it.
func accessoriesOf(ex Exercise) []string {
	if ex.Name == "" || selfContainedEquipment[ex.Equipment] {
		return nil
	}
	n := strings.ToLower(ex.Name)
	need := []string{}
	tilt := tiltBenchRE.MatchString(n) && !noTiltBenchRE.MatchString(n)
	if benchNameRE.MatchString(n) || tilt {
		need = append(need, "bench")
	}
	if tilt {
		need = append(need, "adjustable bench")
	}
	if barNameRE.MatchString(n) {
		need = append(need, "pull-up bar")
	}
	for _, a := range ex.Needs {
		if containsString(accessories, a) && !containsString(need, a) {
			need = append(need, a)
		}
	}
	return need
}

/* ---------- the checklist (ALL_EQUIPMENT) ---------- */

// allEquipmentOnce guards the checklist computation: every equipment value
// present in the catalogue, most common first, then the accessories — what
// Settings shows when you build a profile, and what create_exercise's
// equipment field answers with.
var (
	allEquipmentOnce  sync.Once
	allEquipmentValue []string
)

func allEquipment() []string {
	allEquipmentOnce.Do(func() {
		counts := map[string]int{}
		for _, ex := range catalogueRows {
			if ex.Equipment != "" {
				counts[ex.Equipment]++
			}
		}
		ranked := make([]string, 0, len(counts))
		for k := range counts {
			ranked = append(ranked, k)
		}
		// Count-descending, then alphabetical — the same total order the
		// JS sort's (c[b] - c[a] || (a < b ? -1 : 1)) gives.
		sort.Slice(ranked, func(i, j int) bool {
			a, b := ranked[i], ranked[j]
			if counts[a] != counts[b] {
				return counts[a] > counts[b]
			}
			return a < b
		})
		// Clubbell and macebell have no catalogue entries yet (issue #393).
		// They still belong on the profile checklist and the custom-exercise
		// chips, after everything the catalogue already uses.
		for _, extra := range []string{"clubbell", "macebell"} {
			if !containsString(ranked, extra) {
				ranked = append(ranked, extra)
			}
		}
		list := make([]string, 0, len(ranked)+len(accessories))
		list = append(list, ranked...)
		list = append(list, accessories...)
		allEquipmentValue = list
	})
	return allEquipmentValue
}

// alwaysAvailableEquipment: body weight is never gated by a profile — no gym
// or home setup can take it away from you. Only the accessory an exercise
// needs (a bar, a bench) can still gate it.
const alwaysAvailableEquipment = "body weight"

/* ---------- the bench switch ---------- */

// benchKinds is equipment.js BENCH_KINDS: 'adjustable' (the default, so
// nothing changes for anyone who never says), 'flat' or 'none'.
var benchKinds = []string{"adjustable", "flat", "none"}

const accV = 3

// benchSetting is equipment.js benchSetting: the bench without a profile of
// its own (Settings → Equipment → Bench, `S.bench`). Like the dumbbell
// switch it stands in as the active profile when no profile filters,
// everything but what it rules out.
func benchSetting(S map[string]any) string {
	if sm := objOf(S); sm != nil {
		if b := str(sm["bench"]); b == "flat" || b == "none" {
			return b
		}
	}
	return "adjustable"
}

// benchIn is equipment.js benchIn: the bench an equipment list has.
func benchIn(equipment []string) string {
	if !containsString(equipment, "bench") {
		return "none"
	}
	if containsString(equipment, "adjustable bench") {
		return "adjustable"
	}
	return "flat"
}

// withBench is equipment.js withBench: an equipment list with its bench set
// to `kind`.
func withBench(equipment []string, kind string) []string {
	rest := make([]string, 0, len(equipment))
	for _, e := range equipment {
		if e != "bench" && e != "adjustable bench" {
			rest = append(rest, e)
		}
	}
	if kind == "none" {
		return rest
	}
	rest = append(rest, "bench")
	if kind != "flat" {
		rest = append(rest, "adjustable bench")
	}
	return rest
}

// benchKindOf is equipment.js benchKindOf: what the Bench row shows and
// edits — the profile that filters, else the profile-free setting.
func benchKindOf(S map[string]any) string {
	if p := filteringProfile(S); p != nil {
		return benchIn(profileEquipment(p))
	}
	return benchSetting(S)
}

/* ---------- the active profile ---------- */

// filteringProfile is equipment.js filteringProfile: the saved equipment
// profile that filters the library, or nil when filtering is off or nothing
// is selected.
func filteringProfile(S map[string]any) map[string]any {
	sm := objOf(S)
	if sm == nil || !jsTruth(sm["equipFilterOn"]) {
		return nil
	}
	active := str(sm["activeEquipId"])
	for _, item := range listOf(sm["equipProfiles"]) {
		if p := objOf(item); p != nil && str(p["id"]) == active {
			return p
		}
	}
	return nil
}

// homeKitProfile is equipment.js homeKitProfile: "I own no dumbbells" and
// the bench switch, without a profile of its own, stand in as the active
// profile — everything but what they rule out.
func homeKitProfile(S map[string]any) map[string]any {
	noBells := ownsNoDumbbells(S)
	bench := benchSetting(S)
	name := t("Your equipment")
	switch {
	case noBells && bench == "adjustable":
		name = t("Everything but dumbbells")
	case !noBells && bench == "flat":
		name = t("Everything, flat bench only")
	case !noBells && bench == "none":
		name = t("Everything but a bench")
	}
	kept := make([]string, 0, len(allEquipment()))
	for _, e := range allEquipment() {
		if !(noBells && e == "dumbbell") {
			kept = append(kept, e)
		}
	}
	out := map[string]any{
		"id":        "",
		"name":      name,
		"equipment": anySliceOfStrings(withBench(kept, bench)),
		"accV":      accV,
	}
	if noBells {
		out["noDumbbells"] = true
	}
	if bench != "adjustable" {
		out["bench"] = bench
	}
	return out
}

// activeProfile is equipment.js activeProfile: the profile that filters the
// library right now — the saved one, else the home-kit stand-in, else nil
// (everything is available).
func activeProfile(S map[string]any) map[string]any {
	if p := filteringProfile(S); p != nil {
		return p
	}
	if ownsNoDumbbells(S) || benchSetting(S) != "adjustable" {
		return homeKitProfile(S)
	}
	return nil
}

// exAvailable is equipment.js exAvailable: whether an exercise is usable
// under the active profile. With filtering off, or no profile selected,
// everything is available — this is purely additive, never a trap that hides
// your whole library. Owning no dumbbells holds under any profile, even one
// that has them ticked. `kit` is the exercise's own kit list (kitOf of its
// row): the typed Exercise carries no kit, so a caller holding the document
// row passes it, and a catalogue row passes nil.
func exAvailable(S map[string]any, ex Exercise, kit []string) bool {
	p := activeProfile(S)
	if p == nil {
		return true
	}
	if ownsNoDumbbells(S) && ex.Equipment == "dumbbell" {
		return false
	}
	// Your own kit (1.4.5, #323): one of your exercises that needs a sandbag
	// or rings shows only where the gym's profile has it.
	if str(p["id"]) != "" && !kitAvailable(p, kit) {
		return false
	}
	return eqAvailable(profileEquipment(p), ex, profileMachines(p))
}

/* ---------- your own kit ---------- */

// Kit the catalogue has no word for ("sandbag", "gymnastic rings", "the red
// band"), as tags: equipProfile.kit is what that gym or home has,
// customEx.kit is what one of your exercises needs. Names match without case
// or extra spaces.
const (
	kitMax     = 24
	kitNameMax = 30
)

// cleanKitName is equipment.js cleanKitName.
func cleanKitName(v any) string {
	return sliceUTF16(tidyText(str(v)), kitNameMax)
}

// cleanKit is equipment.js cleanKit: a kit list cleaned — names, no repeats
// (by key), at most KIT_MAX.
func cleanKit(v any) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, item := range listOf(v) {
		n := cleanKitName(item)
		k := strings.ToLower(n)
		if n == "" || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, n)
		if len(out) >= kitMax {
			break
		}
	}
	return out
}

// kitOf is equipment.js kitOf.
func kitOf(x map[string]any) []string {
	if x == nil {
		return nil
	}
	return cleanKit(x["kit"])
}

// kitAvailable is equipment.js kitAvailable: whether profile `p` has every
// piece of your own kit `need` needs.
func kitAvailable(p map[string]any, need []string) bool {
	if len(need) == 0 {
		return true
	}
	have := map[string]bool{}
	for _, k := range kitOf(p) {
		have[strings.ToLower(k)] = true
	}
	for _, n := range need {
		if !have[strings.ToLower(n)] {
			return false
		}
	}
	return true
}

// knownKit is equipment.js knownKit: every kit name in use, on any profile
// or exercise, in the order first seen.
func knownKit(S map[string]any) []string {
	sm := objOf(S)
	var all []any
	if sm != nil {
		for _, item := range listOf(sm["equipProfiles"]) {
			if p := objOf(item); p != nil {
				all = append(all, anySliceOfStrings(kitOf(p))...)
			}
		}
		for _, item := range listOf(sm["customEx"]) {
			if x := objOf(item); x != nil {
				all = append(all, anySliceOfStrings(kitOf(x))...)
			}
		}
	}
	if len(all) > 200 {
		all = all[:200]
	}
	return cleanKit(all)
}

// profileEquipment is equipment.js profileEquipment: a profile's equipment,
// with the accessories a pre-checklist profile (#464) never had the chance
// to tick read as ticked until it is saved again. Version 2 split the
// massage ball off the foam roller; version 3 split the adjustable bench off
// the bench (1.4.5).
func profileEquipment(p map[string]any) []string {
	have := strList(objOf(p)["equipment"])
	if p == nil || num0(p["accV"]) == accV {
		return have
	}
	version := num0(p["accV"])
	add := []string{}
	if version < 1 {
		add = append(add, accessories...)
	}
	if version < 2 && containsString(have, "roller") {
		add = append(add, "massage ball")
	}
	if version < 3 && (containsString(have, "bench") || containsString(add, "bench")) {
		add = append(add, "adjustable bench")
	}
	out := make([]string, 0, len(have)+len(add))
	seen := map[string]bool{}
	for _, e := range append(append([]string{}, have...), add...) {
		if !seen[e] {
			seen[e] = true
			out = append(out, e)
		}
	}
	return out
}

// eqAvailable is equipment.js eqAvailable: the same test against a bare
// equipment list, for callers that hold a profile rather than S. `machines`
// is the profile's machine kinds: empty or left out, the four machine
// equipment values decide as they always did; with kinds, they decide every
// catalogue machine exercise instead, whatever its equipment value, and an
// "assisted" row that needs no machine at all stays like body weight.
func eqAvailable(equipment []string, ex Exercise, machines []string) bool {
	have := equipment
	kind := ""
	if len(machines) > 0 {
		kind = machineKindOf(ex)
	}
	if kind != "" {
		if kind != noMachine && !containsString(machines, kind) {
			return false
		}
	} else if ex.Equipment != "" && ex.Equipment != alwaysAvailableEquipment {
		// Equipment no profile can tick (an imported exercise's "custom")
		// would hide the user's own exercise under every profile, with no
		// way to bring it back. It stays, like body weight.
		if !containsString(allEquipment(), ex.Equipment) {
			return true
		}
		if !containsString(have, ex.Equipment) {
			return false
		}
	}
	for _, a := range accessoriesOf(ex) {
		if !containsString(have, a) {
			return false
		}
	}
	return true
}

// newProfile is equipment.js newProfile: a fresh equipment profile.
func newProfile(name string, now int64) map[string]any {
	return map[string]any{
		"id":        "eq" + base36Now(now) + rand36(4),
		"name":      name,
		"equipment": []any{},
		"accV":      accV,
	}
}

/* ---------- machine kinds (machine-kinds.js) ---------- */

// machineEquipment is machine-kinds.js MACHINE_EQ: the equipment values that
// are machines.
var machineEquipment = []string{"leverage machine", "sled machine", "smith machine", "assisted"}

// noMachine is machine-kinds.js NO_MACHINE: an "assisted" row that needs no
// machine at all (a partner, a band, a towel) — it stays available under a
// refined profile, the way body weight does.
const noMachine = "none"

// kindIDs is machine-kinds.js KIND_IDS, in the picker's order: the machine
// kinds a profile may list. The groups, icons, labels and aliases around
// them are UI and stay out.
var kindIDs = []string{
	"leg-press", "hack-squat", "squat-machine", "belt-squat", "leg-extension",
	"leg-curl", "calf-raise", "hip-thrust", "hip-abduction", "glute-machine",
	"chest-press", "pec-deck", "shoulder-press", "lateral-raise", "triceps-machine",
	"lat-pulldown", "seated-row", "t-bar-row", "biceps-curl", "back-extension",
	"smith", "assisted-pullup", "ab-machine", "push-sled", "cardio", "pilates", "other",
}

var knownKindIDs = func() map[string]bool {
	m := make(map[string]bool, len(kindIDs))
	for _, id := range kindIDs {
		m[id] = true
	}
	return m
}()

// machineKindOf is machine-kinds.js machineKindOf: the machine a catalogue
// exercise needs — a kind id, "none", or "" (not a machine, or a custom
// one).
func machineKindOf(ex Exercise) string {
	if ex.Equipment == "" || !containsString(machineEquipment, ex.Equipment) {
		return ""
	}
	if ex.MachineKind == noMachine || knownKindIDs[ex.MachineKind] {
		return ex.MachineKind
	}
	return ""
}

// profileMachines is machine-kinds.js profileMachines: a profile's machine
// kinds, cleaned (a backup or another device may hold anything): known ids,
// each once, in the picker's order.
func profileMachines(p map[string]any) []string {
	have := map[string]bool{}
	for _, item := range listOf(objOf(p)["machines"]) {
		if s, ok := item.(string); ok {
			have[s] = true
		}
	}
	out := []string{}
	for _, id := range kindIDs {
		if have[id] {
			out = append(out, id)
		}
	}
	return out
}
