// weigh-ins.js: several weigh-ins a day, each with its time (#859).
//
// S.bodyweight stays what it always was to everything that reads it: one
// entry per day, `{ d, w, t, src? }`, sorted by day, `w` that day's weight
// and `t` when the day was last edited. What is new rides inside the day,
// where an older app keeps it without knowing it:
//
//		{ d: '2026-10-28', w: 80.1, t: 1761630000000,
//		  ins: [ { id: 'k3x9a', at: '07:12', w: 80.1, t: 1761630000000 },
//		         { id: 'p0q2c', at: '21:40', w: 81.0, t: 1761675000000, src: 'health', sid: '…' } ],
//		  gone: { r8a1d: 1761650000000 } }
//
//	  - `ins`, the readings of the day: a stable id (unique within the day),
//	    `at` the local time of day ('HH:MM', nil when it is not known), the
//	    weight in the profile's unit, `t` when the reading was last edited,
//	    `src` when it was read from the health hub or a file, `sid` the hub's
//	    own id of the sample.
//	  - `gone`, the readings removed from a day that still has others: id →
//	    when. A reading edited after its removal comes back.
//	  - `w` is a mirror: the day's one value as the profile's "Daily value"
//	    setting (S.bwDaily: 'first', the default, since a morning weight is the
//	    one worth comparing, 'avg' or 'last') picks it from the readings.
//	  - `t` is the latest stamp of the day: of its readings and of its removals.
//
// A day with no `ins` is a weigh-in from before: one reading, no time, id '0'.
//
// Older apps (1.4.3 and before) merge whole days and edit a day in place, so
// a day they edited has a `t` its readings do not explain and a `w` that is
// not the daily value: that edit is taken as a correction of the reading the
// daily value came from (absorbLegacyEdit), the way that app's user saw it.
package opengym

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

// anySliceOfMaps boxes a list of document maps for the document itself.
func anySliceOfMaps(list []map[string]any) []any {
	out := make([]any, 0, len(list))
	for _, v := range list {
		out = append(out, v)
	}
	return out
}

// dailyModes is weigh-ins.js DAILY_MODES: the profile's "Daily value" choices.
var dailyModes = []string{"first", "avg", "last"}

// defaultTime is weigh-ins.js DEFAULT_TIME: the time a day with no first
// weigh-in starts on.
const defaultTime = "08:00"

// legacyID is weigh-ins.js LEGACY_ID: a day from before the readings ever
// had one reading, no time, this id.
const legacyID = "0"

func round2(v float64) float64 { return jsRound(v*100) / 100 }

// dailyModeOf is weigh-ins.js dailyModeOf: the profile's choice of daily
// value; anything unknown reads as 'first'.
func dailyModeOf(S map[string]any) string {
	sm := objOf(S)
	if sm != nil && containsString(dailyModes, str(sm["bwDaily"])) {
		return str(sm["bwDaily"])
	}
	return "first"
}

// dayOf is weigh-ins.js dayOf: the local calendar day of a time in ms.
func dayOf(ms int64) string { return localIso(time.UnixMilli(ms)) }

// timeOf is weigh-ins.js timeOf: the local time of day of a time in ms.
func timeOf(ms int64) string {
	x := time.UnixMilli(ms)
	return fmt.Sprintf("%02d:%02d", x.Hour(), x.Minute())
}

var cleanTimeRE = regexp.MustCompile(`^(\d{1,2}):(\d{2})`)

// cleanTimeVal is weigh-ins.js cleanTime: a clean 'HH:MM', or nil. A longer
// tail ("07:12:33") is cut, as the regex without an end anchor does.
func cleanTimeVal(v any) any {
	m := cleanTimeRE.FindStringSubmatch(strings.TrimSpace(str(v)))
	if m == nil {
		return nil
	}
	h, err1 := strconv.Atoi(m[1])
	mi, err2 := strconv.Atoi(m[2])
	if err1 != nil || err2 != nil || h > 23 || mi > 59 {
		return nil
	}
	return fmt.Sprintf("%02d:%s", h, m[2])
}

// readingAt is weigh-ins.js readingAt: the moment a reading was taken, in
// local time — its day at its time (noon without one). A date the calendar
// does not have rolls over, as the app's own Date does; one that is not a
// date at all reads as 0.
func readingAt(d string, at any) int64 {
	parts := strings.Split(d, "-")
	numPart := func(i int) float64 {
		if i >= len(parts) {
			return math.NaN()
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(parts[i]), 64)
		if err != nil {
			return math.NaN()
		}
		return f
	}
	y, mo, da := numPart(0), numPart(1), numPart(2)
	if math.IsNaN(y) {
		return 0
	}
	orOne := func(v float64) float64 {
		if math.IsNaN(v) || v == 0 {
			return 1
		}
		return v
	}
	h, mi := 12.0, 0.0
	if tm, ok := cleanTimeVal(at).(string); ok {
		sp := strings.SplitN(tm, ":", 2)
		h, _ = strconv.ParseFloat(sp[0], 64)
		mi, _ = strconv.ParseFloat(sp[1], 64)
	}
	return time.Date(int(y), time.Month(orOne(mo)), int(orOne(da)), int(h), int(mi), 0, 0, time.Local).UnixMilli()
}

// hashId is weigh-ins.js hashId: a short id made from a string — the same on
// every device (an imported weigh-in's). FNV-1a over the string's UTF-16
// code units, in base 36.
func hashId(s string) string {
	h := uint32(0x811c9dc5)
	for _, unit := range utf16.Encode([]rune(s)) {
		h = (h ^ uint32(unit)) * 16777619
	}
	return strconv.FormatUint(uint64(h), 36)
}

// newReadingId is weigh-ins.js newReadingId: short, random, unique enough
// within a day — six random base-36 characters plus the last three of the
// clock's.
func newReadingId(now int64) string {
	b := base36Now(now)
	if len(b) > 3 {
		b = b[len(b)-3:]
	}
	return rand36(6) + b
}

// sortReadings is weigh-ins.js byTime: readings by time of day; one without
// a time first (an old weigh-in was nearly always the morning's), then by
// when it was entered.
func sortReadings(rs []map[string]any) {
	sort.SliceStable(rs, func(i, j int) bool {
		x, y := str(rs[i]["at"]), str(rs[j]["at"])
		if x != y {
			return x < y
		}
		return num0(rs[i]["t"]) < num0(rs[j]["t"])
	})
}

// cleanReading is weigh-ins.js cleanReading: one stored reading, or nil for
// something that is not one (a synced or imported list is data).
func cleanReading(v any) map[string]any {
	r := objOf(v)
	if r == nil || r["id"] == nil || !(num0(r["w"]) > 0) {
		return nil
	}
	out := copyMap(r)
	out["id"] = str(r["id"])
	out["at"] = cleanTimeVal(r["at"])
	out["w"] = num0(r["w"])
	if out["t"] != nil {
		out["t"] = num0(out["t"])
	}
	return out
}

// readingsOf is weigh-ins.js readingsOf: the readings of one day, sorted by
// time. A day from before (`ins` absent) is one reading with id '0', its
// time the moment it was typed when that was on its own day.
func readingsOf(e map[string]any) []map[string]any {
	if e == nil {
		return nil
	}
	if ins := listOf(e["ins"]); ins != nil {
		out := []map[string]any{}
		for _, item := range ins {
			if r := cleanReading(item); r != nil {
				out = append(out, r)
			}
		}
		sortReadings(out)
		return out
	}
	if !(num0(e["w"]) > 0) {
		return nil
	}
	t := num0(e["t"])
	var at any
	if t > 0 && dayOf(int64(t)) == str(e["d"]) {
		at = timeOf(int64(t))
	}
	r := map[string]any{"id": legacyID, "at": at, "w": num0(e["w"]), "t": t}
	if e["src"] != nil {
		r["src"] = e["src"]
	}
	return []map[string]any{r}
}

// weighInSource is weigh-ins.js weighInSource: where a weigh-in came from
// (#1647), for the muted line under it in the weigh-ins list and the
// check-in. No `src` is a weigh-in typed in, or edited since (editing clears
// the mark). An older version's 'health' mark cannot tell the hubs apart, so
// it keeps the heart without a phrase.
func weighInSource(src any) map[string]any {
	s := str(src)
	switch s {
	case "ah":
		return map[string]any{"icon": "heart", "line": "From Apple Health"}
	case "hc":
		return map[string]any{"icon": "heart", "line": "From Health Connect"}
	case "import":
		return map[string]any{"icon": "download", "line": "From an import"}
	case "":
		return map[string]any{"icon": "pencil", "line": "Manual"}
	default:
		return map[string]any{"icon": "heart", "line": nil}
	}
}

// readingCount is weigh-ins.js readingCount: how many readings a day holds.
func readingCount(e map[string]any) int { return len(readingsOf(e)) }

// dailyValue is weigh-ins.js dailyValue: the one value of a day from its
// readings — the first, the average or the last. Nil with no reading.
func dailyValue(readings []map[string]any, mode string) *float64 {
	rs := []float64{}
	for _, r := range readings {
		if w := num0(r["w"]); w > 0 {
			rs = append(rs, w)
		}
	}
	if len(rs) == 0 {
		return nil
	}
	if mode == "last" {
		return &rs[len(rs)-1]
	}
	if mode == "avg" {
		sum := 0.0
		for _, w := range rs {
			sum += w
		}
		v := round2(sum / float64(len(rs)))
		return &v
	}
	return &rs[0]
}

// stampOf is weigh-ins.js stampOf: the latest stamp a day's readings and
// removals explain.
func stampOf(e map[string]any) int64 {
	m := 0.0
	for _, item := range listOf(e["ins"]) {
		if r := objOf(item); r != nil {
			m = math.Max(m, num0(r["t"]))
		}
	}
	for _, v := range objOf(e["gone"]) {
		m = math.Max(m, num0(v))
	}
	return int64(m)
}

// absorbLegacyEdit is weigh-ins.js absorbLegacyEdit: an older app's edit of
// a day that has readings — its `t` moved past what the readings explain and
// its `w` is not the daily value. The new weight goes to the reading the
// daily value is read from (the first, or the last for 'last'), as an edit
// made then. Mutates `e`.
func absorbLegacyEdit(e map[string]any, mode string) {
	if e == nil {
		return
	}
	ins := listOf(e["ins"])
	if ins == nil || len(ins) == 0 {
		return
	}
	st := stampOf(e)
	t := num0(e["t"])
	if t == float64(st) || !(num0(e["w"]) > 0) {
		return
	}
	rs := readingsOf(e)
	if len(rs) == 0 {
		return
	}
	dv := dailyValue(rs, mode)
	if dv != nil && num0(e["w"]) == *dv {
		return
	}
	pick := rs[0]
	if mode == "last" {
		pick = rs[len(rs)-1]
	}
	pickID := str(pick["id"])
	for _, item := range ins {
		r := objOf(item)
		if r == nil || str(r["id"]) != pickID {
			continue
		}
		r["w"] = round1(num0(e["w"]))
		r["t"] = math.Max(t, float64(st)+1)
		if e["src"] != nil {
			r["src"] = e["src"]
		} else {
			delete(r, "src")
		}
		e["t"] = r["t"]
		return
	}
}

// settleDay is weigh-ins.js settleDay: brings a day's mirror up to date with
// its readings — `w` the daily value, `t` the latest stamp, `src` only when
// every reading was read in. Readings removed after their last edit are
// dropped. A day with readings stays in the readings form. Returns the day,
// or nil when nothing is left. Mutates `e`.
func settleDay(e map[string]any, mode string, absorb bool) map[string]any {
	if e == nil {
		return nil
	}
	ins := listOf(e["ins"])
	if ins == nil {
		if num0(e["w"]) > 0 {
			return e
		}
		return nil
	}
	if absorb {
		absorbLegacyEdit(e, mode)
	}
	gone := objOf(e["gone"])
	rs := []map[string]any{}
	for _, item := range ins {
		r := cleanReading(item)
		if r == nil {
			continue
		}
		if g := num0(gone[r["id"].(string)]); g > 0 && g >= num0(r["t"]) {
			continue
		}
		rs = append(rs, r)
	}
	sortReadings(rs)
	// One id once: the later edit of it.
	type group struct {
		latest map[string]any
	}
	seen := map[string]*group{}
	order := []string{}
	for _, r := range rs {
		id := r["id"].(string)
		g, ok := seen[id]
		if !ok {
			seen[id] = &group{latest: r}
			order = append(order, id)
			continue
		}
		if num0(r["t"]) > num0(g.latest["t"]) {
			g.latest = r
		}
	}
	final := make([]map[string]any, 0, len(order))
	for _, id := range order {
		final = append(final, seen[id].latest)
	}
	sortReadings(final)
	e["ins"] = anySliceOfMaps(final)
	if len(final) == 0 {
		return nil
	}
	if g := objOf(e["gone"]); g != nil {
		for k := range g {
			if !(num0(g[k]) > 0) {
				delete(g, k)
			}
		}
		if len(g) == 0 {
			delete(e, "gone")
		}
	}
	dv := dailyValue(final, mode)
	if dv != nil {
		e["w"] = *dv
	}
	anyNilT := false
	for _, r := range final {
		if r["t"] == nil {
			anyNilT = true
			break
		}
	}
	carry := 0.0
	if anyNilT {
		carry = num0(e["t"])
	}
	e["t"] = math.Max(float64(stampOf(e)), carry)
	allSrc := true
	for _, r := range final {
		if r["src"] == nil {
			allSrc = false
			break
		}
	}
	if allSrc {
		e["src"] = final[0]["src"]
	} else {
		delete(e, "src")
	}
	return e
}

// settleAll is weigh-ins.js settleAll: settleDay on every day of
// S.bodyweight (S mutated), for a change of S.bwDaily and after merges.
func settleAll(S map[string]any, mode string) {
	if mode == "" {
		mode = dailyModeOf(S)
	}
	bw := listOf(S["bodyweight"])
	if bw == nil {
		return
	}
	out := []any{}
	for _, item := range bw {
		if e := objOf(item); e != nil && listOf(e["ins"]) != nil {
			if d := settleDay(e, mode, true); d != nil {
				out = append(out, d)
			}
		} else if item != nil {
			out = append(out, item)
		}
	}
	S["bodyweight"] = out
}

// toReadings is weigh-ins.js toReadings: a day turned into the readings
// form, keeping what it had as reading '0'; a day an older app edited takes
// that edit in first. The writers below change a day only after this, and
// settle it without looking for such an edit again: their own change is not
// one. Mutates `e`.
func toReadings(e map[string]any, mode string) {
	absorbLegacyEdit(e, mode)
	if listOf(e["ins"]) == nil {
		e["ins"] = anySliceOfMaps(readingsOf(e))
		delete(e, "src")
	}
}

// sortDays is weigh-ins.js sortDays: S.bodyweight by day.
func sortDays(S map[string]any) {
	bw := listOf(S["bodyweight"])
	sort.SliceStable(bw, func(i, j int) bool {
		return str(objOf(bw[i])["d"]) < str(objOf(bw[j])["d"])
	})
}

// weighInAdd is addWeighIn's option bag: the reading's day, time, weight,
// the stamp it was entered at, and its id/src/sid when a caller carries
// them (an undo, an import).
type weighInAdd struct {
	d   string
	at  any
	w   float64
	t   int64
	id  string
	src string
	sid string
}

// addWeighIn is weigh-ins.js addWeighIn: adds a reading to S.bodyweight
// (mutated) — on day `d` at time `at` ('HH:MM'). A reading at the same time
// on that day is corrected instead (a second save of the same weigh-in),
// unless one of them was read in from elsewhere. Returns the reading, or nil
// when the weight is no weight.
func addWeighIn(S map[string]any, in weighInAdd, mode string) map[string]any {
	if mode == "" {
		mode = dailyModeOf(S)
	}
	n := round1(in.w)
	if !(n > 0) || !isoDayRE.MatchString(in.d) {
		return nil
	}
	bw := listOf(S["bodyweight"])
	if bw == nil {
		bw = []any{}
		S["bodyweight"] = bw
	}
	tm := cleanTimeVal(in.at)
	id := in.id
	if id == "" {
		id = newReadingId(in.t)
	}
	r := map[string]any{"id": id, "at": tm, "w": n, "t": float64(in.t)}
	if in.src != "" {
		r["src"] = in.src
	}
	if in.sid != "" {
		r["sid"] = in.sid
	}
	var day map[string]any
	for _, item := range bw {
		if b := objOf(item); b != nil && str(b["d"]) == in.d {
			day = b
			break
		}
	}
	kept := id
	if day == nil {
		day = map[string]any{"d": in.d, "w": n, "t": float64(in.t), "ins": []any{r}}
		S["bodyweight"] = append(bw, day)
	} else {
		toReadings(day, mode)
		ins := listOf(day["ins"])
		var same map[string]any
		for _, item := range ins {
			x := objOf(item)
			if x == nil {
				continue
			}
			if str(x["id"]) == id || (in.src == "" && x["src"] == nil && tm != nil && cleanTimeVal(x["at"]) == tm) {
				same = x
				break
			}
		}
		if same != nil {
			kept = str(same["id"])
			for k, v := range r {
				same[k] = v
			}
			same["id"] = kept
			if in.src == "" {
				delete(same, "src")
				delete(same, "sid")
			}
		} else {
			day["ins"] = append(ins, r)
		}
		if g := objOf(day["gone"]); g != nil {
			delete(g, id)
		}
		day["t"] = math.Max(num0(day["t"]), float64(in.t))
	}
	settleDay(day, mode, false)
	sortDays(S)
	for _, item := range listOf(day["ins"]) {
		if x := objOf(item); x != nil && str(x["id"]) == kept {
			return x
		}
	}
	return r
}

// removeWeighIn is weigh-ins.js removeWeighIn: removes one reading (S
// mutated). The last reading of a day takes the whole day with it, which the
// store records as a removed day. Returns what Undo needs to put it back:
// { d, reading, day } (`day` the whole day when it went), or nil.
func removeWeighIn(S map[string]any, d, id string, now int64, mode string) map[string]any {
	if mode == "" {
		mode = dailyModeOf(S)
	}
	bw := listOf(S["bodyweight"])
	i := -1
	for k, item := range bw {
		if b := objOf(item); b != nil && str(b["d"]) == d {
			i = k
			break
		}
	}
	if i < 0 {
		return nil
	}
	day := objOf(bw[i])
	rs := readingsOf(day)
	var reading map[string]any
	for _, r := range rs {
		if r["id"].(string) == id {
			reading = r
			break
		}
	}
	if reading == nil {
		return nil
	}
	if len(rs) <= 1 {
		S["bodyweight"] = append(bw[:i], bw[i+1:]...)
		return map[string]any{"d": d, "reading": reading, "day": cloneDoc(day)}
	}
	toReadings(day, mode)
	at := math.Max(float64(now), float64(stampOf(day))+1)
	at = math.Max(at, num0(day["t"])+1)
	kept := []any{}
	for _, item := range listOf(day["ins"]) {
		if x := objOf(item); x != nil && str(x["id"]) == id {
			continue
		}
		kept = append(kept, item)
	}
	day["ins"] = kept
	gone := copyMap(objOf(day["gone"]))
	if gone == nil {
		gone = map[string]any{}
	}
	gone[id] = at
	day["gone"] = gone
	settleDay(day, mode, false)
	day["t"] = at
	return map[string]any{"d": d, "reading": reading, "day": nil}
}

// restoreWeighIn is weigh-ins.js restoreWeighIn: the Undo of removeWeighIn —
// the reading back on its day, stamped as edited now so a device that synced
// the removal keeps it too. Mutates S.
func restoreWeighIn(S map[string]any, undo map[string]any, now int64, mode string) bool {
	if mode == "" {
		mode = dailyModeOf(S)
	}
	reading := objOf(undo["reading"])
	if reading == nil {
		return false
	}
	d := str(undo["d"])
	bw := listOf(S["bodyweight"])
	if bw == nil {
		bw = []any{}
		S["bodyweight"] = bw
	}
	var day map[string]any
	for _, item := range bw {
		if b := objOf(item); b != nil && str(b["d"]) == d {
			day = b
			break
		}
	}
	if day == nil {
		if whole := objOf(undo["day"]); whole != nil {
			S["bodyweight"] = append(bw, cloneDoc(whole))
			sortDays(S)
			return true
		}
		addWeighIn(S, weighInAdd{
			d: d, at: reading["at"], w: num0(reading["w"]),
			t:  max(now, int64(num0(reading["t"])+1)),
			id: str(reading["id"]), src: str(reading["src"]), sid: str(reading["sid"]),
		}, mode)
		return true
	}
	for _, r := range readingsOf(day) {
		if r["id"].(string) == str(reading["id"]) {
			return false
		}
	}
	toReadings(day, mode)
	t := math.Max(float64(now), float64(stampOf(day))+1)
	t = math.Max(t, num0(day["t"])+1)
	restored := copyMap(reading)
	restored["t"] = t
	day["ins"] = append(listOf(day["ins"]), restored)
	if g := objOf(day["gone"]); g != nil {
		delete(g, str(reading["id"]))
	}
	settleDay(day, mode, false)
	sortDays(S)
	return true
}

// editWeighIn is weigh-ins.js editWeighIn: changes one reading — its
// weight, its time, its day. Moving it to another day takes it off the first
// (as removeWeighIn) and adds it there under the same id. Returns the
// reading's day and id, or nil. Mutates S.
func editWeighIn(S map[string]any, d, id string, to string, at any, w *float64, now int64, mode string) map[string]any {
	if mode == "" {
		mode = dailyModeOf(S)
	}
	if to == "" {
		to = d
	}
	var day map[string]any
	for _, item := range listOf(S["bodyweight"]) {
		if b := objOf(item); b != nil && str(b["d"]) == d {
			day = b
			break
		}
	}
	var old map[string]any
	if day != nil {
		for _, r := range readingsOf(day) {
			if r["id"].(string) == id {
				old = r
				break
			}
		}
	}
	if old == nil {
		return nil
	}
	nextW := num0(old["w"])
	if w != nil {
		nextW = *w
	}
	nextAt := old["at"]
	if at != nil {
		nextAt = at
	}
	if to != d {
		removeWeighIn(S, d, id, now, mode)
		r := addWeighIn(S, weighInAdd{
			d: to, at: nextAt, w: nextW, t: now, id: id,
			src: str(old["src"]), sid: str(old["sid"]),
		}, mode)
		if r == nil {
			return nil
		}
		return map[string]any{"d": to, "id": r["id"]}
	}
	toReadings(day, mode)
	var r map[string]any
	for _, item := range listOf(day["ins"]) {
		if x := objOf(item); x != nil && str(x["id"]) == id {
			r = x
			break
		}
	}
	r["w"] = round1(nextW)
	r["at"] = cleanTimeVal(nextAt)
	r["t"] = math.Max(float64(now), float64(stampOf(day))+1)
	delete(r, "src")
	delete(r, "sid")
	settleDay(day, mode, false)
	return map[string]any{"d": d, "id": r["id"]}
}

// mergeDay is weigh-ins.js mergeDay: two copies of one day, merged. Two days
// from before (no readings) keep the old rule: the one edited later, a typed
// one over one read in. Otherwise the readings of both, by id, each as
// edited last; the removals of both; nothing removed after its last edit.
func mergeDay(a, b map[string]any, mode string) map[string]any {
	if mode == "" {
		mode = "first"
	}
	if listOf(a["ins"]) == nil && listOf(b["ins"]) == nil {
		aSrc, bSrc := a["src"] != nil, b["src"] != nil
		if aSrc != bSrc {
			if aSrc {
				return b
			}
			return a
		}
		if num0(b["t"]) > num0(a["t"]) {
			return b
		}
		return a
	}
	A := objOf(cloneDoc(a))
	B := objOf(cloneDoc(b))
	absorbLegacyEdit(A, mode)
	absorbLegacyEdit(B, mode)
	gone := map[string]float64{}
	for _, g := range []map[string]any{objOf(A["gone"]), objOf(B["gone"])} {
		for k, v := range g {
			if num0(v) > gone[k] {
				gone[k] = num0(v)
			}
		}
	}
	type entry struct {
		latest map[string]any
	}
	by := map[string]*entry{}
	order := []string{}
	for _, r := range append(readingsOf(A), readingsOf(B)...) {
		id := r["id"].(string)
		e, ok := by[id]
		if !ok {
			by[id] = &entry{latest: r}
			order = append(order, id)
			continue
		}
		if num0(r["t"]) > num0(e.latest["t"]) {
			e.latest = r
		}
	}
	base := A
	if num0(B["t"]) > num0(A["t"]) {
		base = B
	}
	out := copyMap(base)
	merged := make([]map[string]any, 0, len(order))
	for _, id := range order {
		merged = append(merged, by[id].latest)
	}
	out["ins"] = anySliceOfMaps(merged)
	out["t"] = math.Max(num0(A["t"]), num0(B["t"]))
	delete(out, "gone")
	if len(gone) > 0 {
		g := map[string]any{}
		for k, v := range gone {
			g[k] = v
		}
		out["gone"] = g
	}
	return settleDay(out, mode, true)
}

// readingTime is weigh-ins.js readingTime: the date and time to show for a
// reading — "07:12", or ” without a time.
func readingTime(r map[string]any) string {
	if tm, ok := cleanTimeVal(r["at"]).(string); ok {
		return tm
	}
	return ""
}

// allReadings is weigh-ins.js allReadings: every reading of S.bodyweight as
// one flat list, oldest first.
func allReadings(bodyweight any) []map[string]any {
	out := []map[string]any{}
	for _, item := range listOf(bodyweight) {
		e := objOf(item)
		if e == nil || str(e["d"]) == "" {
			continue
		}
		for _, r := range readingsOf(e) {
			withDay := copyMap(r)
			withDay["d"] = e["d"]
			out = append(out, withDay)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		x, y := out[i], out[j]
		if str(x["d"]) != str(y["d"]) {
			return str(x["d"]) < str(y["d"])
		}
		xs, ys := str(x["at"]), str(y["at"])
		if xs != ys {
			return xs < ys
		}
		return num0(x["t"]) < num0(y["t"])
	})
	return out
}

// defaultTimeFor is weigh-ins.js defaultTimeFor: the time the weigh-in sheet
// starts on — now for today; for an earlier day the time of that day's first
// reading, or 08:00.
func defaultTimeFor(S map[string]any, d, today string, now int64) string {
	if d == today {
		return timeOf(now)
	}
	for _, item := range listOf(objOf(S)["bodyweight"]) {
		b := objOf(item)
		if b != nil && str(b["d"]) == d {
			if rs := readingsOf(b); len(rs) > 0 {
				if at := str(rs[0]["at"]); at != "" {
					return at
				}
			}
			break
		}
	}
	return defaultTime
}

/* ---------- log_bodyweight's write (bodyweight-tools.js addBodyweight) ---------- */

// bwMax is bodyweight-tools.js BW_MAX: the heaviest body weight the app takes
// (sheets.jsx bwMax) — past any person, a slip of a finger.
var bwMax = map[string]float64{"kg": 700, "lb": 1500}

// bwOut is addBodyweight's filed result: the reading it added (or
// corrected), the day it landed on, the profile's unit and whether it was a
// correction of a reading already there.
type bwOut struct {
	reading   map[string]any
	d         string
	unit      string
	corrected bool
}

// addBodyweight is bodyweight-tools.js addBodyweight: the weigh-in into S
// (mutated), or its problems. `p`: { weight, unit?, date?, time?, confirmed? }.
// `now` is the clock of the call, the same on a retry.
func addBodyweight(S map[string]any, p map[string]any, now int64) (bwOut, []map[string]any) {
	profileUnit := "kg"
	if str(S["unit"]) == "lb" {
		profileUnit = "lb"
	}
	unit := profileUnit
	if u := str(p["unit"]); u == "lb" || u == "kg" {
		unit = u
	}
	w := num0(p["weight"])
	if !(w > 0) {
		return bwOut{}, []map[string]any{{"field": "weight", "problem": "must be more than 0"}}
	}
	n := round1(w)
	if unit != profileUnit {
		if unit == "lb" {
			n = round1(w * lbToKg)
		} else {
			n = round1(w / lbToKg)
		}
	}
	if n > bwMax[profileUnit] {
		return bwOut{}, []map[string]any{{"field": "weight", "problem": fmt.Sprintf("that looks too heavy for a body weight: at most %s %s", numText(bwMax[profileUnit]), profileUnit)}}
	}
	today := localIso(time.UnixMilli(now))
	d := str(p["date"])
	if d == "" {
		d = today
	}
	if d > today {
		return bwOut{}, []map[string]any{{"field": "date", "problem": "not in the future"}}
	}
	if p["time"] != nil && cleanTimeVal(p["time"]) == nil {
		return bwOut{}, []map[string]any{{"field": "time", "problem": "HH:MM, 24 h"}}
	}
	// Now for today; another day the time of its first weigh-in, or 08:00,
	// as the sheet starts.
	at := cleanTimeVal(p["time"])
	if at == nil {
		at = defaultTimeFor(S, d, today, now)
	}
	days := listOf(S["bodyweight"])
	var last map[string]any
	if len(days) > 0 {
		last = objOf(days[len(days)-1])
	}
	if !jsStrictBool(p["confirmed"]) && last != nil && weighInOff(n, num0(last["w"])) {
		return bwOut{}, []map[string]any{{"field": "weight", "problem": fmt.Sprintf("%s %s is more than %d%% off the last weigh-in, %s %s on %s. Ask the user whether that is right (a slip like 7.8 for 78?), then call again with confirmed: true, or with the right weight.", numText(n), profileUnit, int(math.Round(weighInOffLimit*100)), str(last["w"]), profileUnit, str(last["d"]))}}
	}
	var beforeDay map[string]any
	for _, item := range days {
		if b := objOf(item); b != nil && str(b["d"]) == d {
			beforeDay = b
			break
		}
	}
	corrected := false
	if beforeDay != nil {
		for _, r := range readingsOf(beforeDay) {
			if r["at"] == at && r["src"] == nil {
				corrected = true
				break
			}
		}
	}
	reading := addWeighIn(S, weighInAdd{d: d, at: at, w: n, t: now}, "")
	if reading == nil {
		return bwOut{}, []map[string]any{{"field": "weight", "problem": "not a weight the log takes"}}
	}
	return bwOut{reading: reading, d: d, unit: profileUnit, corrected: corrected}, nil
}
