// Resistance bands (bands.js, Reddit): the profile's band inventory, the
// bands a set was done with, and the rules that turn band combinations into a
// load, a rank and a next step up.
//
// The app keeps a module-level "known bands" list for readers that get a set
// but no state (the set line in history, the text export); on the server
// every reader carries S, so the list is a parameter here and the module
// global is not ported (setKnownBands/knownBands stay upstream's).
package opengym

import (
	"math"
	"regexp"
	"strings"
)

const (
	maxBands     = 12
	maxSetBands  = 4
	bandNameMax  = 24
	bandLevelMax = 16
)

// bandColors is bands.js BAND_COLORS, first is the fallback colour.
var bandColors = []string{"#f2c94c", "#f2994a", "#eb5757", "#27ae60", "#2f80ed", "#9b51e0", "#333333", "#8d8d8d"}

// band is one stored band.
type band struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Color string  `json:"color"`
	Kg    float64 `json:"kg,omitempty"`
	Level string  `json:"level,omitempty"`
}

var bandIDRE = regexp.MustCompile(`^[\w.-]{1,40}$`)
var bandColorRE = regexp.MustCompile(`^#[0-9a-f]{6}$`)

// objectProtoNames is bands.js `!(v in Object.prototype)`: an id that is a
// prototype name reads as no id at all.
var objectProtoNames = map[string]bool{
	"constructor": true, "hasOwnProperty": true, "isPrototypeOf": true,
	"propertyIsEnumerable": true, "toString": true, "toLocaleString": true,
	"valueOf": true, "__proto__": true, "__defineGetter__": true,
	"__defineSetter__": true, "__lookupGetter__": true, "__lookupSetter__": true,
}

// okBandID is bands.js okId.
func okBandID(v any) bool {
	s, ok := v.(string)
	return ok && bandIDRE.MatchString(s) && !objectProtoNames[s]
}

// cleanBand is bands.js cleanBand: one band as stored, or nil for something
// that is not one (a synced or imported list is data).
func cleanBand(b any) *band {
	bm := objOf(b)
	if bm == nil || !okBandID(bm["id"]) {
		return nil
	}
	id := str(bm["id"])
	name, _ := bm["name"].(string)
	name = strings.TrimSpace(name)
	name = truncRunes(name, bandNameMax)
	if name == "" {
		return nil
	}
	color, _ := bm["color"].(string)
	if !bandColorRE.MatchString(color) {
		color = bandColors[0]
	} else {
		color = strings.ToLower(color)
	}
	out := band{ID: id, Name: name, Color: color}
	kg := num0(bm["kg"])
	if kg == kg && !math.IsInf(kg, 0) && kg > 0 && kg <= 500 {
		out.Kg = jsRound(kg*100) / 100
	}
	level, _ := bm["level"].(string)
	level = strings.TrimSpace(level)
	level = truncRunes(level, bandLevelMax)
	if level != "" && !strings.EqualFold(level, name) {
		out.Level = level
	}
	return &out
}

// bandLabel is bands.js bandLabel: what a chip says for a band: "Red ·
// Heavy", or just the name.
func bandLabel(b *band) string {
	if b == nil {
		return ""
	}
	if b.Level != "" {
		return b.Name + " · " + b.Level
	}
	return b.Name
}

// cleanBands is bands.js cleanBands: a list of bands, each id once, at most
// MAX_BANDS.
func cleanBands(list any) []*band {
	seen := map[string]bool{}
	var out []*band
	for _, item := range listOf(list) {
		c := cleanBand(item)
		if c == nil || seen[c.ID] {
			continue
		}
		seen[c.ID] = true
		out = append(out, c)
		if len(out) >= maxBands {
			break
		}
	}
	return out
}

// bandsOf is bands.js bandsOf: the profile's bands, lightest first.
func bandsOf(S any) []*band { return cleanBands(objOf(S)["bands"]) }

// setBandsOf is bands.js setBandsOf: the bands a set was done with, by id, in
// the order they were picked. Nil for a plain set.
func setBandsOf(set any) []string {
	v := objOf(set)["bands"]
	items := listOf(v)
	if items == nil {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	for _, item := range items {
		if okBandID(item) {
			s := str(item)
			if !seen[s] {
				seen[s] = true
				out = append(out, s)
			}
			if len(out) >= maxSetBands {
				break
			}
		}
	}
	return out
}

// withSetBands is bands.js withSetBands: the set with exactly these bands (a
// plan's or last time's). Never mutates.
func withSetBands(set any, ids []string) any {
	out := map[string]any{}
	for k, v := range objOf(set) {
		out[k] = v
	}
	seen := map[string]bool{}
	var list []string
	for _, id := range ids {
		if okBandID(id) && !seen[id] {
			seen[id] = true
			list = append(list, id)
			if len(list) >= maxSetBands {
				break
			}
		}
	}
	if len(list) > 0 {
		anyList := make([]any, len(list))
		for i, s := range list {
			anyList[i] = s
		}
		out["bands"] = anyList
	} else {
		delete(out, "bands")
	}
	return out
}

// bandsByID indexes a band list by id.
func bandsByID(list []*band) map[string]*band {
	m := make(map[string]*band, len(list))
	for _, b := range list {
		m[b.ID] = b
	}
	return m
}

// bandText is bands.js bandText: "Red + Yellow": the set's bands by name, a
// band since deleted as "band".
func bandText(ids []string, list []*band) string {
	m := bandsByID(list)
	parts := make([]string, 0, len(ids))
	for _, id := range ids {
		if b, ok := m[id]; ok {
			parts = append(parts, b.Name)
		} else {
			parts = append(parts, t("band"))
		}
	}
	return strings.Join(parts, " + ")
}

// bandResistanceKg is bands.js bandResistanceKg: the bands' resistance
// together, in kg, or nil when any of them has none set.
func bandResistanceKg(ids []string, list []*band) (float64, bool) {
	if len(ids) == 0 {
		return 0, false
	}
	m := bandsByID(list)
	sum := 0.0
	for _, id := range ids {
		b, ok := m[id]
		if !ok || !(b.Kg > 0) {
			return 0, false
		}
		sum += b.Kg
	}
	return jsRound(sum*100) / 100, true
}

// setBandLoad is bands.js setBandLoad: the load a set's bands add, in `unit`
// (the weight unit the set's numbers are in), for the set-trend arrows and
// the volume. Nil when the set has no bands, or when any of them has no
// resistance set: then nothing is guessed and the set counts as it always did.
func setBandLoad(set any, unit string, list []*band) (float64, bool) {
	kg, ok := bandResistanceKg(setBandsOf(set), list)
	if !ok {
		return 0, false
	}
	if unit == "lb" {
		return jsRound(kg*lbPerKgUnits*100) / 100, true
	}
	return kg, true
}

// bandLoadUnknown is bands.js bandLoadUnknown: whether a set names bands but
// at least one has no resistance, so its band load is unknown.
func bandLoadUnknown(set any, list []*band) bool {
	ids := setBandsOf(set)
	if len(ids) == 0 {
		return false
	}
	_, ok := bandResistanceKg(ids, list)
	return !ok
}

// assistedNameRE is bands.js bandsHelp's name test: an exercise named
// "assisted", like the catalogue's band assisted pull-up.
var assistedNameRE = regexp.MustCompile(`(?i)\bassist(ed)?\b`)

// bandsHelp is bands.js bandsHelp: whether the bands help on this exercise
// instead of resisting: an assistance machine (the bands then add to the
// machine's help), or an exercise named "assisted". `ex` is an entry, a slot
// or an id, as isAssisted reads it.
func bandsHelp(ex any) bool {
	if isAssistedOf(ex) {
		return true
	}
	id := ex
	if m := objOf(ex); m != nil {
		id = m["id"]
	}
	row, ok := exerciseOfID(id)
	return ok && assistedNameRE.MatchString(row.Name)
}

// bandRank is bands.js bandRank: how hard a combination of bands is, for
// comparing sets (records, progression): their summed resistance when every
// band has one, else their places in the list (lightest first, 1-based),
// summed, so red + yellow ranks above red alone. A band that is gone counts as
// the lightest.
func bandRank(ids []string, list []*band) float64 {
	if len(ids) == 0 {
		return 0
	}
	if kg, ok := bandResistanceKg(ids, list); ok {
		return kg
	}
	pos := map[string]int{}
	for i, b := range list {
		pos[b.ID] = i + 1
	}
	n := 0.0
	for _, id := range ids {
		if p, ok := pos[id]; ok {
			n += float64(p)
		} else {
			n += 1
		}
	}
	return n
}

// nextBandsUp is bands.js nextBandsUp: one step up from these bands: the
// lightest single band or pair of bands that ranks above them. Nil at the top.
// What progression offers a band exercise instead of more weight.
func nextBandsUp(ids []string, list []*band) []string {
	bands := cleanBands(bandsOfList(list))
	if len(bands) == 0 {
		return nil
	}
	cur := bandRank(ids, bands)
	type combo struct{ ids []string }
	var combos []combo
	for i, a := range bands {
		combos = append(combos, combo{[]string{a.ID}})
		for _, b := range bands[i+1:] {
			combos = append(combos, combo{[]string{b.ID, a.ID}})
		}
	}
	var best []string
	bestRank := math.Inf(1)
	for _, c := range combos {
		r := bandRank(c.ids, bands)
		// A single band beats a pair of the same rank: fewer bands to clip on.
		if r > cur && (r < bestRank || (r == bestRank && len(c.ids) < len(best))) {
			best, bestRank = c.ids, r
		}
	}
	return best
}

// bandsOfList is the identity over an already-cleaned list (nextBandsUp
// re-cleans upstream).
func bandsOfList(list []*band) any {
	out := make([]any, 0, len(list))
	for _, b := range list {
		out = append(out, map[string]any{"id": b.ID, "name": b.Name, "color": b.Color, "kg": b.Kg, "level": b.Level})
	}
	return out
}

// usesBands is bands.js usesBands: whether an exercise is logged with bands:
// the lifter's own say first, else its equipment.
func usesBands(S any, exID string, cfg any) bool {
	sm := objOf(S)
	own := objOf(objOf(sm["bandEx"]))[exID]
	if b, ok := own.(bool); ok {
		return b
	}
	if cm := objOf(cfg); cm != nil {
		if bands := listOf(cm["bands"]); len(bands) > 0 {
			return true
		}
	}
	row, _ := exerciseOfID(exID)
	eq := strings.ToLower(row.Equipment)
	return eq == "band" || eq == "resistance band"
}
