// Warm-ups that build themselves (#156) and warm-ups you keep in a routine
// (#525) (warmup-ramp.js).
//
// Three places decide an exercise's warm-up block, the most specific first:
//
//	cfg.warmup        the routine slot's own choice: 'auto' (the generator
//	                  below), 'own' (the rows in cfg.warmupRows) or 'none'.
//	                  Written only when chosen.
//	cfg.warmupSets    the older "number of ramp sets" (buildSets halves the
//	                  gap per set). A slot that has one keeps it as before.
//	S.warmupAuto      Settings → Workout: 'off' (the default), 'compounds'
//	                  or 'all'. What every slot without a choice follows.
//	S.warmupRamp      Settings → Your warm-up ramp (#1423): rows like a
//	                  slot's own, used wherever Auto would build the block.
//
// The generator ramps by load, the way a coach would write it on a
// whiteboard. Every rung is rounded DOWN to something the active gym can
// actually load (its plates, its dumbbells, the machine's stack, else the
// exercise's step: plates.js dropGrid), never under the bar and never as
// heavy as the work set. cleanOwnRow and the own-row ceilings live in
// routinewrite.go (the same port); this file is the read half.
package opengym

import (
	"regexp"
	"strings"
)

// warmupModes is warmup-ramp.js WARMUP_MODES.
var warmupModes = []string{"auto", "own", "none"}

// warmupAutoOf is warmup-ramp.js warmupAutoOf: Settings → Workout → Warm-ups,
// read safely: anything unknown is off, and Modules' Plates switch decides
// whether generated warm-ups exist at all.
func warmupAutoOf(S any) string {
	if !isOn(S, "plates") {
		return "off"
	}
	v, _ := objOf(S)["warmupAuto"].(string)
	if v == "compounds" || v == "all" {
		return v
	}
	return "off"
}

// warmupModeOf is warmup-ramp.js warmupModeOf: the slot's own choice, or ""
// (JS null) when it follows the setting.
func warmupModeOf(cfg any) string {
	v, _ := objOf(cfg)["warmup"].(string)
	for _, m := range warmupModes {
		if v == m {
			return v
		}
	}
	return ""
}

// compoundRE / isolationRE are warmup-ramp.js COMPOUND and ISOLATION: lifts
// that move several joints under load, read off the name because the
// catalogue has no such field. The isolation words win, so a "leg extension"
// or a "calf press" is not a squat.
var compoundRE = regexp.MustCompile(`squat|deadlift|\bpress\b|\brow\b|rowing|pull-?up|chin-?up|\bdips?\b|lunge|clean|snatch|jerk|thrust|good ?morning|step-?up|push-?up|leg press|hack|rack pull|pulldown|pull-down|swing|carry|floor press|landmine`)
var isolationRE = regexp.MustCompile(`curl|extension|raise|\bfly\b|flye|kickback|shrug|calf|crunch|pullover|pushdown|push-down|face pull|wrist|adduct|abduct|lateral|stretch|twist|\bsit-?up`)

// softCats is warmup-ramp.js SOFT_CATS: categories a compound lift is never
// read from.
var softCats = map[string]bool{"stretching": true, "mobility": true, "yoga": true, "pilates": true, "cardio": true, "rehab": true}

// isCompoundEx is warmup-ramp.js isCompoundEx: whether an exercise is a
// compound lift, for "Auto for compounds".
func isCompoundEx(idOrCfg any) bool {
	var id string
	switch v := idOrCfg.(type) {
	case string:
		id = v
	case Exercise:
		id = v.ID
	default:
		if cm := objOf(idOrCfg); cm != nil {
			id = str(cm["id"])
		}
	}
	ex, ok := exerciseOfID(id)
	if !ok {
		return false
	}
	if softCats[ex.Category] || ex.BodyPart == "cardio" {
		return false
	}
	return compoundRE.MatchString(ex.Name) && !isolationRE.MatchString(ex.Name)
}

// ownRowsOf is warmup-ramp.js ownRowsOf: a slot's saved block, cleaned and in
// order, at most MAX_OWN_WARMUPS rows.
func ownRowsOf(cfg any) []map[string]any {
	cm := objOf(cfg)
	if cm == nil {
		return nil
	}
	var out []map[string]any
	for _, item := range listOf(cm["warmupRows"]) {
		if c := cleanOwnRow(objOf(item)); c != nil {
			out = append(out, c)
		}
	}
	if len(out) > maxOwnWarmups {
		out = out[:maxOwnWarmups]
	}
	return out
}

// rampOf is warmup-ramp.js rampOf: your own ramp from Settings (#1423),
// cleaned; nil for the built-in one.
func rampOf(S any) []map[string]any {
	return ownRowsOf(map[string]any{"warmupRows": objOf(S)["warmupRamp"]})
}

// warmupSourceOut is warmup-ramp.js warmupSource's answer:
// { kind: 'auto' | 'own' | 'count' | 'none', rows? }. 'count' is the older
// ramp-set number (buildSets builds it as it always has). Cardio and a timed
// hold have no generated block.
type warmupSourceOut struct {
	Kind string
	Rows []map[string]any // only when Kind == "own"
}

// autoSource is warmup-ramp.js autoSource: auto, with your ramp in place of
// the built-in one when you set one. An assistance machine keeps the
// built-in answer (none): a share of the help is not a lighter set.
func autoSource(S any, cfg any) warmupSourceOut {
	rows := rampOf(S)
	if len(rows) > 0 && !isAssistedOf(cfg) {
		return warmupSourceOut{Kind: "own", Rows: rows}
	}
	return warmupSourceOut{Kind: "auto"}
}

// warmupSource is warmup-ramp.js warmupSource: where an exercise's warm-ups
// come from. Rest-pause has one like any lift: since #1252 (1.4.6) its
// activation set is the start of the work row, not a warm-up row of its own.
func warmupSource(S any, cfg any) warmupSourceOut {
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	mode := modeOf(cm)
	if mode == "cardio" {
		return warmupSourceOut{Kind: "none"}
	}
	own := warmupModeOf(cm)
	if own == "none" {
		return warmupSourceOut{Kind: "none"}
	}
	if own == "own" {
		rows := ownRowsOf(cm)
		if len(rows) > 0 {
			return warmupSourceOut{Kind: "own", Rows: rows}
		}
		return warmupSourceOut{Kind: "none"}
	}
	if own == "auto" {
		if mode == "reps" {
			return autoSource(S, cm)
		}
		return warmupSourceOut{Kind: "none"}
	}
	if jsRound(num0(cm["warmupSets"])) > 0 {
		return warmupSourceOut{Kind: "count"}
	}
	if mode != "reps" {
		return warmupSourceOut{Kind: "none"}
	}
	setting := warmupAutoOf(S)
	if setting == "all" || (setting == "compounds" && isCompoundEx(cm)) {
		return autoSource(S, cm)
	}
	return warmupSourceOut{Kind: "none"}
}

// autoRungs is warmup-ramp.js autoRungs: the generator's rungs for a work
// weight — [{ wp | wb, r }], lightest first, before rounding. `kg` is the work
// weight in kilograms (the thresholds are a lifter's, not a unit's), `bar` the
// bar's weight in the same unit as the work weight (0 without one).
//
//	compound, 60 kg and up     bar × 10, 40% × 5, 60% × 3, 80% × 1   (no bar: 40% × 8, 60% × 4, 80% × 1)
//	compound, 30 to 60 kg      bar × 10, 70% × 3                       (no bar: 50% × 8, 75% × 3)
//	compound, under 30 kg      bar × 10, or 50% × 8
//	isolation, 40 kg and up    50% × 10, 75% × 4
//	isolation, 10 to 40 kg     50% × 10
//	isolation, under 10 kg     nothing
//	weighted bodyweight        the body alone × 5, then 60% × 3 from 10 kg added
//	bodyweight, assisted, 0    nothing
type autoRungOpts struct {
	Work     float64
	Kg       float64
	Bar      float64
	Compound bool
	Bw       bool
	Assisted bool
}

func autoRungs(o autoRungOpts) []map[string]any {
	if !(o.Work > 0) || o.Assisted {
		return nil
	}
	if o.Bw {
		if o.Kg >= 10 {
			return []map[string]any{{"wp": 0.0, "r": 5.0}, {"wp": 60.0, "r": 3.0}}
		}
		return []map[string]any{{"wp": 0.0, "r": 5.0}}
	}
	hasBar := o.Bar > 0 && o.Bar < o.Work
	if o.Compound {
		if o.Kg >= 60 {
			if hasBar {
				return []map[string]any{{"wb": true, "r": 10.0}, {"wp": 40.0, "r": 5.0}, {"wp": 60.0, "r": 3.0}, {"wp": 80.0, "r": 1.0}}
			}
			return []map[string]any{{"wp": 40.0, "r": 8.0}, {"wp": 60.0, "r": 4.0}, {"wp": 80.0, "r": 1.0}}
		}
		if o.Kg >= 30 {
			if hasBar {
				return []map[string]any{{"wb": true, "r": 10.0}, {"wp": 70.0, "r": 3.0}}
			}
			return []map[string]any{{"wp": 50.0, "r": 8.0}, {"wp": 75.0, "r": 3.0}}
		}
		if hasBar {
			return []map[string]any{{"wb": true, "r": 10.0}}
		}
		return []map[string]any{{"wp": 50.0, "r": 8.0}}
	}
	if o.Kg >= 40 {
		return []map[string]any{{"wp": 50.0, "r": 10.0}, {"wp": 75.0, "r": 4.0}}
	}
	if o.Kg >= 10 {
		return []map[string]any{{"wp": 50.0, "r": 10.0}}
	}
	return nil
}

// rungRowsOpts is warmup-ramp.js rungRows' options.
type rungRowsOpts struct {
	Work    float64
	Grid    any
	Floor   float64
	PerSide bool
}

// rungRows is warmup-ramp.js rungRows: the rungs turned into set rows on real
// weights, for a work weight of `work`. A rung that rounds onto the one before
// it, or up to the work weight, is left out: two identical warm-ups are one
// warm-up, and a warm-up at the work weight is a work set. A per-side lift
// gets L/R rows with the rung's reps on each side. `grid` and `floor` as
// warmup-snap.js reads them.
func rungRows(rungs []map[string]any, o rungRowsOpts) []any {
	out := []any{}
	last := -1.0
	for _, rung := range rungs {
		w := rungWeight(rung, o.Work, o.Grid, o.Floor)
		wp, hasWp := num(rung["wp"])
		_, hasWb := rung["wb"].(bool)
		body := hasWp && wp == 0 && !hasWb
		if !body && (!(w > 0) || w >= o.Work) {
			continue
		}
		if w <= last {
			continue
		}
		last = w
		row := map[string]any{"w": w, "r": num0(rung["r"]), "done": false, "phase": "warmup", "warmup": true}
		if hasWb {
			row["wb"] = true
		} else {
			row["wp"] = num0(rung["wp"])
		}
		if o.PerSide {
			doubled := copyMap(row)
			doubled["r"] = num0(rung["r"]) * 2
			out = append(out, makeSideSet(doubled))
		} else {
			out = append(out, row)
		}
	}
	return out
}

// workLoadOf is warmup-ramp.js workLoadOf: the first work row's load: the
// heavier side on a per-side row.
func workLoadOf(rows []any) float64 {
	for _, item := range rows {
		if !isWarmupRow(item) {
			return num0(objOf(item)["w"])
		}
	}
	return 0
}

// warmupBlockOpts is warmup-ramp.js warmupBlock's options: `grid` and `floor`
// the active gym's loading (plates.js dropGrid, barFloor), `unit` the unit the
// rows are in.
type warmupBlockOpts struct {
	Grid  any
	Floor float64
	Unit  string
}

// warmupBlock is warmup-ramp.js warmupBlock: the generated (or saved) warm-up
// block for one exercise, ready to put in front of its work rows. The second
// result is false for null — the source is 'count' or 'none' and buildSets
// builds those as before; an empty block with true means a work weight of
// nothing to warm up for.
func warmupBlock(S any, cfg any, rows []any, o warmupBlockOpts) ([]any, bool) {
	source := warmupSource(S, cfg)
	if source.Kind != "auto" && source.Kind != "own" {
		return nil, false
	}
	work := workLoadOf(rows)
	if !(work > 0) {
		return []any{}, true
	}
	perSide := isPerSide(cfg)
	if source.Kind == "own" {
		return rungRows(source.Rows, rungRowsOpts{Work: work, Grid: o.Grid, Floor: o.Floor, PerSide: perSide}), true
	}
	kg := work
	if o.Unit == "lb" {
		kg = work * lbToKg
	}
	cm := objOf(cfg)
	if cm == nil {
		cm = map[string]any{}
	}
	// A dip belt or a vest ("weighted" equipment) adds load to the body, so it
	// warms up like a loaded bodyweight lift: the body alone first.
	bw := isBw(cm)
	if ex, ok := exerciseOfID(cm["id"]); ok && ex.Equipment == "weighted" {
		bw = true
	}
	rungs := autoRungs(autoRungOpts{
		Work: work, Kg: kg, Bar: o.Floor,
		Compound: isCompoundEx(cm), Bw: bw, Assisted: isAssistedOf(cm),
	})
	return rungRows(rungs, rungRowsOpts{Work: work, Grid: o.Grid, Floor: o.Floor, PerSide: perSide}), true
}

// withWarmupBlock is warmup-ramp.js withWarmupBlock: `rows` with the warm-up
// block a generated or saved source asks for in front of the work rows,
// replacing whatever warm-ups they had. Unchanged for every other source.
func withWarmupBlock(S any, cfg any, rows []any, o warmupBlockOpts) []any {
	block, ok := warmupBlock(S, cfg, rows, o)
	if !ok {
		return rows
	}
	out := make([]any, 0, len(block)+len(rows))
	out = append(out, block...)
	for _, item := range rows {
		if !isWarmupRow(item) {
			out = append(out, item)
		}
	}
	return out
}

// ownRowsLine is warmup-ramp.js ownRowsLine: a block as one short line:
// "Bar × 10 · 40% × 5 · 60% × 3". `bar` is the translated word.
func ownRowsLine(rows []map[string]any, bar ...string) string {
	word := "Bar"
	if len(bar) > 0 {
		word = bar[0]
	}
	parts := make([]string, 0, len(rows))
	for _, r := range rows {
		var left string
		if jsStrictBool(r["wb"]) {
			left = word
		} else if wp := num0(r["wp"]); wp == 0 {
			left = "0"
		} else {
			left = numText(r["wp"]) + "%"
		}
		parts = append(parts, isoRun(left+" × "+numText(num0(r["r"]))))
	}
	return strings.Join(parts, " · ")
}
