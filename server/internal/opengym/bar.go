// Per-exercise bar weight (bar.ts, issue: plate math for barbell work).
// Logged weights stay the TOTAL on the bar — history, progression and 1RM keep
// meaning exactly what they always did. The bar weight is display metadata: it
// feeds the "X per side" plate math and nothing else.
//
// Unit: stored in the profile unit (S.unit), like every other weight in state.
// A canonical-kg bar would be the one number that shifts under the user on a
// unit switch while the totals around it stay put, so the override follows the
// same rule. The equipment *defaults* therefore exist per unit too: a kg
// profile gets the 20 kg olympic bar, a lb profile the 45 lb bar its gym
// actually racks — not a 44.1 lb conversion no bar is stamped with.
//
// Not ported (editor/CSV only): BAR_PICKS/barPicks, withBarDefault,
// withStandardBars and plateSplit.
package opengym

// barEq is bar.ts BAR_EQ: equipment values that put a bar in your hands.
var barEq = map[string]bool{
	"barbell": true, "olympic barbell": true, "ez barbell": true,
	"smith machine": true, "trap bar": true,
}

// defaultBarKg / defaultBarLb are bar.ts DEFAULT_BAR_KG / DEFAULT_BAR_LB: the
// same bars as each unit's profile knows them — real markings, not converted kg.
var defaultBarKg = map[string]float64{"barbell": 20, "olympic barbell": 20, "ez barbell": 10, "smith machine": 9, "trap bar": 25}
var defaultBarLb = map[string]float64{"barbell": 45, "olympic barbell": 45, "ez barbell": 25, "smith machine": 20, "trap bar": 55}

// usesBar is bar.ts usesBar: whether this exercise (object or id) is done
// with a bar.
func usesBar(exOrID any) bool {
	ex, ok := exerciseOfID(exOrID)
	return ok && barEq[ex.Equipment]
}

// defaultBarWeight is bar.ts defaultBarWeight: the default bar weight for an
// equipment type, in the given unit; false off the list.
func defaultBarWeight(eq, unit string) (float64, bool) {
	if unit == "lb" {
		v, ok := defaultBarLb[eq]
		return v, ok
	}
	v, ok := defaultBarKg[eq]
	return v, ok
}

// ownBarDefault is bar.ts ownBarDefault: your own weight for a bar type, set
// once for the whole profile (Discord: the 15 kg short olympic bar).
// S.barDefaults = { kg: { 'olympic barbell': 15 }, lb: { … } }: kept per unit
// like the plate inventory. false when you kept the built-in weight.
func ownBarDefault(S any, eq string) (float64, bool) {
	if !barEq[eq] {
		return 0, false
	}
	unit := "kg"
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		unit = "lb"
	}
	v := num0(objOf(objOf(objOf(S)["barDefaults"])[unit])[eq])
	if v > 0 && v == v {
		return v, true
	}
	return 0, false
}

// barTypeWeight is bar.ts barTypeWeight: the bar an exercise of this type
// starts from: yours for the type, else the built-in.
func barTypeWeight(S any, eq string) (float64, bool) {
	if v, ok := ownBarDefault(S, eq); ok {
		return v, true
	}
	unit := "kg"
	if u, _ := objOf(S)["unit"].(string); u == "lb" {
		unit = "lb"
	}
	return defaultBarWeight(eq, unit)
}

// isNoBar is bar.ts isNoBar: a stored 0 is "no bar", not "unset" (issue
// #138). Smith machines that counterbalance their carriage put nothing in your
// hands, so the plate math and the drop-set steps have to start from the
// weight you logged, not from a 9 kg bar that is not there.
func isNoBar(S any, exID string) bool {
	v := objOf(objOf(S)["barWeights"])[exID]
	return v == float64(0) || v == 0
}

// hasBarOverride is bar.ts hasBarOverride: true when the user has set their
// own bar weight for this exercise — including "no bar".
func hasBarOverride(S any, exID string) bool {
	v := objOf(objOf(S)["barWeights"])[exID]
	if v == float64(0) || v == 0 {
		return true
	}
	return num0(v) > 0
}

// barWeightFor is bar.ts barWeightFor: the effective bar weight for one
// exercise, in the profile unit: the explicit S.barWeights[exId] if set — an
// explicit 0 is "no bar" and stays 0 — else your bar for the type, else the
// built-in default. false for anything that is not a bar exercise.
func barWeightFor(S any, exOrID any) (float64, bool) {
	ex, ok := exerciseOfID(exOrID)
	if !ok || !barEq[ex.Equipment] {
		return 0, false
	}
	own := objOf(objOf(S)["barWeights"])[ex.ID]
	if own == float64(0) || own == 0 {
		return 0, true
	}
	if n := num0(own); n > 0 {
		return n, true
	}
	return barTypeWeight(S, ex.Equipment)
}
