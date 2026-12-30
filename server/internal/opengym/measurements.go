// The body measurements module (measurements.js): the built-in fields, the
// custom fields a profile defines, and the read-normalizing pass that rows
// and backups go through before any reader sees them.
//
// Canonical storage: lengths in cm, masses in kg, percentages and plain
// numbers as-is. A custom field's unit selects its display unit ('none' is a
// score or a count with no unit at all). Legacy fields without one still
// follow the profile's cm/in choice.
//
// Not ported (UI/chart/CSV only, nothing in the tools' import list reads
// them): measurementSeries, latestMeasurement, measurementEntryHasValues,
// bpOf/bpText/bpSeries/bpProblem, customMeasurementUnits and the CSV column
// family.
package opengym

import (
	"math"
	"regexp"
	"sort"
	"strings"
)

// measurementField is one built-in measurement field.
type measurementField struct {
	Key      string
	Label    string
	Group    string
	Kind     string // "percent", "mmHg", "bpm", or "" for a length
	Optional bool
	Pair     string // "bp" for the blood-pressure trio
	CSV      string
}

// measurementFields is measurements.js MEASUREMENT_FIELDS, in order.
var measurementFields = []measurementField{
	{Key: "neck", Label: "Neck", Group: "Torso"},
	{Key: "shoulders", Label: "Shoulders", Group: "Torso"},
	{Key: "chest", Label: "Chest", Group: "Torso"},
	{Key: "waist", Label: "Waist", Group: "Torso"},
	{Key: "hips", Label: "Hips", Group: "Torso"},
	{Key: "abdomen", Label: "Abdomen", Group: "Torso", Optional: true},
	{Key: "upperArmLeft", Label: "Left upper arm", Group: "Arms"},
	{Key: "upperArmRight", Label: "Right upper arm", Group: "Arms"},
	{Key: "forearmLeft", Label: "Left forearm", Group: "Arms"},
	{Key: "forearmRight", Label: "Right forearm", Group: "Arms"},
	{Key: "wristLeft", Label: "Left wrist", Group: "Arms", Optional: true},
	{Key: "wristRight", Label: "Right wrist", Group: "Arms", Optional: true},
	{Key: "thighLeft", Label: "Left thigh", Group: "Legs"},
	{Key: "thighRight", Label: "Right thigh", Group: "Legs"},
	{Key: "calfLeft", Label: "Left calf", Group: "Legs"},
	{Key: "calfRight", Label: "Right calf", Group: "Legs"},
	{Key: "ankleLeft", Label: "Left ankle", Group: "Legs", Optional: true},
	{Key: "ankleRight", Label: "Right ankle", Group: "Legs", Optional: true},
	{Key: "bodyFat", Label: "Body fat", Group: "Other", Kind: "percent", Optional: true},
	// Blood pressure (#313): a pair, systolic over diastolic in mmHg, logged
	// and charted as one reading, with the pulse beside it. Three stored keys,
	// one switch (`pair`), never converted.
	{Key: "bpSys", Label: "Systolic", Group: "Health", Kind: "mmHg", Optional: true, Pair: "bp", CSV: "bp_systolic_mmhg"},
	{Key: "bpDia", Label: "Diastolic", Group: "Health", Kind: "mmHg", Optional: true, Pair: "bp", CSV: "bp_diastolic_mmhg"},
	{Key: "pulse", Label: "Resting pulse", Group: "Health", Kind: "bpm", Optional: true, Pair: "bp", CSV: "pulse_bpm"},
}

// measurementKeys is measurements.js MEASUREMENT_KEYS.
var measurementKeys = func() []string {
	out := make([]string, len(measurementFields))
	for i, f := range measurementFields {
		out[i] = f.Key
	}
	return out
}()

var builtinMeasurement = func() map[string]measurementField {
	m := make(map[string]measurementField, len(measurementFields))
	for _, f := range measurementFields {
		m[f.Key] = f
	}
	return m
}()

// defaultMeasurementKeys is measurements.js DEFAULT_MEASUREMENT_KEYS: the
// keys of every built-in that is not optional.
var defaultMeasurementKeys = func() []string {
	var out []string
	for _, f := range measurementFields {
		if !f.Optional {
			out = append(out, f.Key)
		}
	}
	return out
}()

// measurementNoteMax is measurements.js MEASUREMENT_NOTE_MAX.
const measurementNoteMax = 500

// customMeasurementUnits is measurements.js CUSTOM_MEASUREMENT_UNITS.
var customMeasurementUnits = []string{"cm", "in", "%", "kg", "lb", "none"}

// builtinUnit is measurements.js builtinUnit: the fixed unit of a built-in
// that is not a length: body fat's %, blood pressure's mmHg, pulse's bpm; ""
// (upstream null) for a length and for a custom key.
func builtinUnit(key string) string {
	switch builtinMeasurement[key].Kind {
	case "percent":
		return "%"
	case "mmHg", "bpm":
		return builtinMeasurement[key].Kind
	}
	return ""
}

// unitOf is measurements.js unitOf: a custom field's unit when it is one of
// the six, else "" (upstream null).
func unitOf(field any) string {
	u, _ := objOf(field)["unit"].(string)
	for _, ok := range customMeasurementUnits {
		if u == ok {
			return u
		}
	}
	return ""
}

// withUnit is measurements.js withUnit: the field's unit as a stored fragment
// ({unit: u}), empty when it has none to carry.
func withUnit(field any) map[string]any {
	if u := unitOf(field); u != "" {
		return map[string]any{"unit": u}
	}
	return map[string]any{}
}

// unitKind is measurements.js unitKind: percent, none, mass or length.
func unitKind(unit string) string {
	switch unit {
	case "%":
		return "percent"
	case "none":
		return "none"
	case "kg", "lb":
		return "mass"
	}
	return "length"
}

// sameMeasurementKind is measurements.js sameMeasurementKind: two units'
// kinds agree (an absent unit reads as a length, like upstream's null).
func sameMeasurementKind(a, b any) bool {
	return unitKind(unitOf(map[string]any{"unit": a})) == unitKind(unitOf(map[string]any{"unit": b}))
}

// measurementUnitLabel is measurements.js measurementUnitLabel: nothing for a
// unitless field.
func measurementUnitLabel(unit string) string {
	if unit == "none" {
		return ""
	}
	return unit
}

// zeroIsReading is measurements.js zeroIsReading: a unit where 0 is a reading,
// not an empty field: 0 % or a score of 0.
func zeroIsReading(unit string) bool { return unit == "%" || unit == "none" }

// lbPerKg is measurements.js LB_PER_KG.
const lbPerKg = 2.2046226218

// lengthUnitOf is measurements.js lengthUnitOf: the unit lengths are shown
// in: the body-measurement sheet's own choice (#932), else the one that goes
// with the weight unit (lb → in). Readings are stored in cm either way.
func lengthUnitOf(S any) string {
	sm := objOf(S)
	if u, _ := sm["measureUnit"].(string); u == "cm" || u == "in" {
		return u
	}
	if u, _ := sm["unit"].(string); u == "lb" {
		return "in"
	}
	return "cm"
}

// measurementUnit is measurements.js measurementUnit: `unit` is a length unit
// (lengthUnitOf), or the profile's kg/lb as older callers pass it.
func measurementUnit(unit string, field any) string {
	if u := builtinUnit(str(objOf(field)["key"])); u != "" {
		return u
	}
	if u := unitOf(field); u != "" {
		return u
	}
	if unit == "lb" || unit == "in" {
		return "in"
	}
	return "cm"
}

// toMeasurementDisplay is measurements.js toMeasurementDisplay: a stored
// value as it is shown, in the field's display unit, rounded to the tenth.
func toMeasurementDisplay(value any, unit string, field any) (float64, bool) {
	if value == nil {
		return 0, false
	}
	display := measurementUnit(unit, field)
	v := num0(value)
	switch display {
	case "in":
		v /= 2.54
	case "lb":
		v *= lbPerKg
	}
	return roundTenth(v), true
}

// fromMeasurementDisplay is measurements.js fromMeasurementDisplay: a shown
// value back to storage, cleaned like any reading.
func fromMeasurementDisplay(value any, unit string, field any) any {
	display := measurementUnit(unit, field)
	if value != nil {
		if display == "in" {
			value = num0(value) * 2.54
		} else if display == "lb" {
			value = num0(value) / lbPerKg
		}
	}
	return measurementValid(value, display)
}

// roundTenth is measurements.js round.
func roundTenth(n float64) float64 { return jsRound(n*10) / 10 }

// measurementValid is measurements.js valid: a reading as it is stored —
// null for anything that is not a plausible number of its unit, rounded per
// the unit (mass to the gram, mmHg/bpm whole, everything else to the tenth).
func measurementValid(v any, unit string) any {
	if v == nil || v == "" {
		return nil
	}
	n, ok := num(v)
	if !ok || n != n || math.IsInf(n, 0) {
		return nil
	}
	switch unit {
	case "%":
		if !(n >= 0 && n <= 100) {
			return nil
		}
	case "none":
		if !(n >= 0) {
			return nil
		}
	default:
		if !(n > 0) {
			return nil
		}
	}
	switch unit {
	case "kg", "lb":
		return jsRound(n*1000) / 1000
	case "mmHg", "bpm":
		return jsRound(n)
	}
	return roundTenth(n)
}

// emptyMeasurement is measurements.js emptyMeasurement: a date with every
// field null and the profile's custom fields empty.
func emptyMeasurement(date string, custom []any) map[string]any {
	entry := map[string]any{"d": date, "t": float64(msOf(date))}
	for _, key := range measurementKeys {
		entry[key] = nil
	}
	other := make([]any, 0, len(custom))
	for _, c := range custom {
		row := map[string]any{"id": str(objOf(c)["id"]), "name": str(objOf(c)["name"]), "value": nil}
		for k, v := range withUnit(c) {
			row[k] = v
		}
		other = append(other, row)
	}
	entry["other"] = other
	return entry
}

var measNoteCtrlRE = regexp.MustCompile("[\x00-\x09\x0b-\x1f\x7f]")

// normalizeMeasurementEntry is measurements.js normalizeMeasurementEntry:
// completes an old or partial entry into the stable schema. Unknown custom
// values are preserved: a backup must not lose history merely because its
// custom-field definition is absent.
func normalizeMeasurementEntry(raw any, custom []any) map[string]any {
	rm := objOf(raw)
	if rm == nil {
		rm = map[string]any{}
	}
	date := str(rm["d"])
	entry := emptyMeasurement(date, custom)
	if f, ok := num(rm["t"]); ok && f == f && !math.IsInf(f, 0) {
		entry["t"] = f
	}
	for _, key := range measurementKeys {
		entry[key] = measurementValid(rm[key], builtinUnit(key))
	}
	if note, ok := rm["note"].(string); ok {
		note = measNoteCtrlRE.ReplaceAllString(note, " ")
		note = strings.TrimSpace(note)
		if r := []rune(note); len(r) > measurementNoteMax {
			note = string(r[:measurementNoteMax])
		}
		if note != "" {
			entry["note"] = note
		}
	}

	known := map[string]any{}
	for _, c := range custom {
		known[str(objOf(c)["id"])] = c
	}
	var other []any
	seen := map[string]bool{}
	for _, item := range listOf(rm["other"]) {
		o := objOf(item)
		if o == nil || str(o["id"]) == "" || seen[str(o["id"])] {
			continue
		}
		seen[str(o["id"])] = true
		field := known[str(o["id"])]
		unit := unitOf(o)
		if unit == "" {
			unit = unitOf(field)
		}
		name := str(objOf(field)["name"])
		if name == "" {
			name = str(o["name"])
		}
		if name == "" {
			name = "Other"
		}
		row := map[string]any{"id": str(o["id"]), "name": name, "value": measurementValid(o["value"], unit)}
		if unit != "" {
			row["unit"] = unit
		}
		other = append(other, row)
	}
	for _, c := range custom {
		if !seen[str(objOf(c)["id"])] {
			row := map[string]any{"id": str(objOf(c)["id"]), "name": str(objOf(c)["name"]), "value": nil}
			for k, v := range withUnit(c) {
				row[k] = v
			}
			other = append(other, row)
		}
	}
	entry["other"] = other
	return entry
}

// mergeMeasurementEntries is measurements.js mergeMeasurementEntries: folds
// a second entry for a date into the first. The later reading wins per field,
// but a field it left empty keeps the earlier value — two partial rows on one
// date are two halves of the same check-in, not a reason to throw one away.
func mergeMeasurementEntries(a, b map[string]any) map[string]any {
	entry := map[string]any{}
	for k, v := range a {
		entry[k] = v
	}
	entry["t"] = b["t"]
	for _, key := range measurementKeys {
		if b[key] != nil {
			entry[key] = b[key]
		}
	}
	if str(b["note"]) != "" || str(a["note"]) != "" {
		if n := str(b["note"]); n != "" {
			entry["note"] = n
		} else {
			entry["note"] = a["note"]
		}
	}
	prev := map[string]any{}
	for _, item := range listOf(a["other"]) {
		if o := objOf(item); o != nil {
			prev[str(o["id"])] = o
		}
	}
	var other []any
	for _, item := range listOf(b["other"]) {
		o := objOf(item)
		if o == nil {
			continue
		}
		if p, ok := prev[str(o["id"])]; ok && o["value"] == nil {
			// An empty later reading must not replace the unit attached to
			// the value we keep.
			merged := map[string]any{}
			for k, v := range objOf(p) {
				merged[k] = v
			}
			merged["name"] = o["name"]
			other = append(other, merged)
		} else {
			other = append(other, o)
		}
	}
	entry["other"] = other
	return entry
}

// normalizeMeasurementsState is measurements.js normalizeMeasurementsState:
// the pass the screen runs first — rows completed, readings checked and
// rounded, custom field definitions cleaned and two rows for one date folded
// into one, so a backup's duplicate day is not read as a change. Mutates and
// returns `state`.
func normalizeMeasurementsState(state any) map[string]any {
	sm := objOf(state)
	if sm == nil {
		sm = map[string]any{}
	}
	// Custom field definitions: an id, a trimmed name of at most 60, the
	// enabled flag (on unless switched off), and the unit when it carries one.
	var customs []any
	ids := map[string]bool{}
	for _, item := range listOf(sm["customMeasurements"]) {
		c := objOf(item)
		if c == nil {
			continue
		}
		id := str(c["id"])
		name := strings.TrimSpace(str(c["name"]))
		if id == "" || name == "" || ids[id] {
			continue
		}
		ids[id] = true
		row := map[string]any{"id": id, "name": truncRunes(name, 60), "enabled": !jsStrictFalse(c["enabled"])}
		for k, v := range withUnit(c) {
			row[k] = v
		}
		customs = append(customs, row)
	}
	sm["customMeasurements"] = customs

	enabledRaw := listOf(sm["measurementEnabled"])
	if enabledRaw == nil {
		enabledRaw = make([]any, len(defaultMeasurementKeys))
		for i, k := range defaultMeasurementKeys {
			enabledRaw[i] = k
		}
	}
	knownKey := map[string]bool{}
	for _, k := range measurementKeys {
		knownKey[k] = true
	}
	var enabled []string
	seen := map[string]bool{}
	for _, item := range enabledRaw {
		if s, ok := item.(string); ok && knownKey[s] && !seen[s] {
			seen[s] = true
			enabled = append(enabled, s)
		}
	}
	sm["measurementEnabled"] = enabled

	// Rows: only dated ones, each completed, oldest first; then folded per
	// date in that order (the fold keeps the first-seen insertion order, which
	// is the date order).
	type dated struct {
		d     string
		entry map[string]any
	}
	var entries []dated
	dateRE := regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	for _, item := range listOf(sm["measurements"]) {
		e := objOf(item)
		if e == nil || !dateRE.MatchString(str(e["d"])) {
			continue
		}
		entries = append(entries, dated{d: str(e["d"]), entry: normalizeMeasurementEntry(e, customs)})
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].d != entries[j].d {
			return entries[i].d < entries[j].d
		}
		return num0(entries[i].entry["t"]) < num0(entries[j].entry["t"])
	})
	var byDate []dated
	byDateIdx := map[string]int{}
	for _, e := range entries {
		if at, ok := byDateIdx[e.d]; ok {
			byDate[at].entry = mergeMeasurementEntries(byDate[at].entry, e.entry)
			continue
		}
		byDateIdx[e.d] = len(byDate)
		byDate = append(byDate, e)
	}
	rows := make([]any, 0, len(byDate))
	for _, e := range byDate {
		rows = append(rows, e.entry)
	}
	sm["measurements"] = rows
	return sm
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func jsStrictFalse(v any) bool { b, _ := v.(bool); return b }

// measurementValue is measurements.js measurementValue: one entry's reading
// for a built-in key or an "other:<id>" custom key, cleaned.
func measurementValue(entry any, key string) any {
	em := objOf(entry)
	if em == nil {
		return nil
	}
	if !strings.HasPrefix(key, "other:") {
		return measurementValid(em[key], builtinUnit(key))
	}
	id := key[len("other:"):]
	for _, item := range listOf(em["other"]) {
		if o := objOf(item); o != nil && str(o["id"]) == id {
			return measurementValid(o["value"], unitOf(o))
		}
	}
	return nil
}

// enabledMeasurementKeys is measurements.js enabledMeasurementKeys: the
// built-in keys switched on: the profile's own list, or the defaults while it
// has none (a profile that never chose).
func enabledMeasurementKeys(state any) []string {
	if list := listOf(objOf(state)["measurementEnabled"]); list != nil {
		var out []string
		for _, item := range list {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return defaultMeasurementKeys
}

// enabledMeasurementFields is measurements.js enabledMeasurementFields: the
// fields the logging form and the screens show, built-ins in MEASUREMENT_FIELDS
// order and then the profile's own enabled customs. Order comes from
// MEASUREMENT_FIELDS, not from measurementEnabled: that array is a set the
// toggles append to.
func enabledMeasurementFields(state any) []map[string]any {
	sm := objOf(state)
	on := map[string]bool{}
	for _, k := range enabledMeasurementKeys(sm) {
		on[k] = true
	}
	var out []map[string]any
	for _, f := range measurementFields {
		if on[f.Key] {
			out = append(out, map[string]any{"key": f.Key, "label": f.Label, "group": f.Group})
		}
	}
	for _, item := range listOf(sm["customMeasurements"]) {
		c := objOf(item)
		if c == nil || jsStrictFalse(c["enabled"]) {
			continue
		}
		row := map[string]any{"key": "other:" + str(c["id"]), "label": str(c["name"]), "group": "Other", "custom": true}
		for k, v := range withUnit(c) {
			row[k] = v
		}
		out = append(out, row)
	}
	return out
}
