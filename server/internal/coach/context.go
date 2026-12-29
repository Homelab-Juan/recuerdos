// context.go — what the coach knows beyond the plan and the log (ported
// from api/coach/core/context.js): weekly sets and recovery per muscle,
// the active gym's loading, this month's challenges, strength records,
// body measurements, health check-ins and the routine loop. Each block is
// an allowlist, bounded field by field, and small on purpose. No clock is
// read here: `now` is handed in.
package coach

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"time"
)

const dayMS = int64(86_400_000)

func msAt(t time.Time) int64 { return t.UnixMilli() }

func isWarmWork(s map[string]any) bool { return isWarmupSet(s) }

func doneWork(s map[string]any) bool {
	if s == nil || isWarmWork(s) {
		return false
	}
	if d, ok := s["done"].(bool); ok && d {
		return true
	}
	if sides := dmap(s["sides"]); sides != nil {
		if l := dmap(sides["L"]); l != nil {
			if d, ok := l["done"].(bool); ok && d {
				return true
			}
		}
		if r := dmap(sides["R"]); r != nil {
			if d, ok := r["done"].(bool); ok && d {
				return true
			}
		}
	}
	return false
}

// MaxMuscles bounds the muscle list (MAX_MUSCLES).
const MaxMuscles = 24

// MuscleLoad: work sets per target muscle (the catalogue's `tg`) over the
// last four weeks — {muscle, sets7d, weeklyAvg, sets72h, daysSince}, the
// most trained first. Muscles not trained in four weeks are left out
// (absence is the signal). The person's own exercises carry no muscle in
// the catalogue and are counted under their body part when they have one.
func MuscleLoad(S map[string]any, now time.Time) []any {
	loadCatalogue()
	end := msAt(now)
	from28 := msDay(end - 28*dayMS)
	from7 := msDay(end - 7*dayMS)
	from3 := msDay(end - 3*dayMS)
	today := msDay(end)
	type mrow struct {
		muscle  string
		sets7d  int
		sets28d int
		sets72h int
		last    string
	}
	by := map[string]*mrow{}
	var order []string
	custom := customOf(S)
	for _, w := range dlist(S["workouts"]) {
		wm := dmap(w)
		if wm == nil {
			continue
		}
		d := ""
		if s, ok := wm["d"].(string); ok && len(s) >= 10 {
			d = s[:10]
		}
		if d == "" || d < from28 || d > today {
			continue
		}
		for _, en := range dlist(wm["entries"]) {
			e := dmap(en)
			if e == nil {
				continue
			}
			id := dstrOr(e["id"])
			lib, hasLib := libByID[id]
			muscle := ""
			if hasLib && lib.TG != "" {
				muscle = lib.TG
			} else if c := custom[id]; c != nil {
				if bp, ok := c["bp"].(string); ok && bp != "" {
					muscle = cutRunes(bp, 40)
				}
			}
			if muscle == "" || (hasLib && lib.BP == "cardio") {
				continue
			}
			n := 0
			for _, s := range dlist(e["sets"]) {
				if doneWork(dmap(s)) {
					n++
				}
			}
			if n == 0 {
				continue
			}
			m := by[muscle]
			if m == nil {
				m = &mrow{muscle: muscle}
				by[muscle] = m
				order = append(order, muscle)
			}
			m.sets28d += n
			if d >= from7 {
				m.sets7d += n
			}
			if d >= from3 {
				m.sets72h += n
			}
			if d > m.last {
				m.last = d
			}
		}
	}
	sort.SliceStable(order, func(i, j int) bool {
		a, b := by[order[i]], by[order[j]]
		if a.sets28d != b.sets28d {
			return a.sets28d > b.sets28d
		}
		return a.muscle < b.muscle
	})
	if len(order) > MaxMuscles {
		order = order[:MaxMuscles]
	}
	todayNoon := parseDayNoon(today)
	var out []any
	for _, muscle := range order {
		m := by[muscle]
		lastNoon := parseDayNoon(m.last)
		daysSince := 0
		if !todayNoon.IsZero() && !lastNoon.IsZero() {
			daysSince = int(math.Max(0, math.Round((todayNoon.Sub(lastNoon).Hours())/24)))
		}
		out = append(out, map[string]any{
			"muscle":    m.muscle,
			"sets7d":    m.sets7d,
			"weeklyAvg": math.Round(float64(m.sets28d)/4*10) / 10,
			"sets72h":   m.sets72h,
			"daysSince": daysSince,
		})
	}
	return out
}

func parseDayNoon(day string) time.Time {
	if t, err := time.Parse("2006-01-02", day); err == nil {
		return t.Add(12 * time.Hour)
	}
	return time.Time{}
}

const (
	maxSizes = 16
	maxBells = 40
)

func cleanSizes(v any, maxN int) []any {
	seen := map[float64]bool{}
	var nums []float64
	for _, x := range dlist(v) {
		f, ok := dnumf(x)
		if !ok || f <= 0 || f >= 1000 || seen[f] {
			continue
		}
		seen[f] = true
		nums = append(nums, f)
	}
	sort.Float64s(nums)
	if len(nums) > maxN {
		nums = nums[:maxN]
	}
	out := []any{}
	for _, n := range nums {
		out = append(out, n)
	}
	return out
}

// GymOf: the active gym, as far as loading goes — its equipment, the plate
// sizes it has (a list of sizes, no counts) and the dumbbells it owns, in
// the profile's unit. Null when there is nothing to say. The gym's name is
// the person's own text and stays home.
func GymOf(S map[string]any) map[string]any {
	unit := "kg"
	if u, ok := S["unit"].(string); ok && u == "lb" {
		unit = "lb"
	}
	var prof map[string]any
	if on, _ := dboolOf(S, "equipFilterOn"); on {
		active := dstrOf(S, "activeEquipId")
		for _, p := range dlist(S["equipProfiles"]) {
			if m := dmap(p); m != nil {
				if id, _ := m["id"].(string); id != "" && id == active {
					prof = m
					break
				}
			}
		}
	}
	var equipment []any
	if prof != nil {
		for _, e := range dlist(prof["equipment"]) {
			if s, ok := e.(string); ok && s != "" {
				if len(equipment) >= 40 {
					break
				}
				equipment = append(equipment, cutRunes(s, 40))
			}
		}
	}
	var plates []any
	if platesMap := dmap(dmap(S["plates"])[unit]); platesMap != nil {
		var keys []any
		for k := range platesMap {
			if f, err := parseFloatSafe(k); err == nil && f > 0 {
				if n, ok := dnumf(platesMap[k]); ok && n > 0 {
					keys = append(keys, k)
				}
			}
		}
		plates = cleanSizes(keys, maxSizes)
	}
	var bells []any
	if bellsMap := dmap(dmap(S["dumbbells"])[unit]); bellsMap != nil {
		bells = cleanSizes(bellsMap["weights"], maxBells)
	}
	noDumbbells := ownsNoDumbbells(S)
	if len(equipment) == 0 && len(plates) == 0 && len(bells) == 0 && !noDumbbells {
		return nil
	}
	out := map[string]any{"unit": unit}
	if len(equipment) > 0 {
		out["equipment"] = equipment
	}
	if len(plates) > 0 {
		out["plates"] = plates
	}
	if len(bells) > 0 {
		out["dumbbells"] = bells
	}
	if noDumbbells {
		out["noDumbbells"] = true
	}
	return out
}

func parseFloatSafe(s string) (float64, error) {
	var f float64
	_, err := fmt.Sscanf(s, "%f", &f)
	return f, err
}

var challengeIDRe = regexp.MustCompile(`^[a-z]{2,20}$`)

// ChallengesOf: this month's goals and which are done, or null.
func ChallengesOf(S map[string]any, now time.Time) map[string]any {
	if b, ok := S["monthlyChallenges"].(bool); ok && !b {
		return nil
	}
	ch := dmap(S["challenges"])
	if ch == nil {
		return nil
	}
	month := isoDay(now)[:7]
	m := dmap(ch[month])
	if m == nil {
		return nil
	}
	done := map[string]bool{}
	for _, id := range dlist(m["done"]) {
		if s, ok := id.(string); ok {
			done[s] = true
		}
	}
	var goals []any
	for _, p := range dlist(m["picked"]) {
		if len(goals) >= 3 {
			break
		}
		pm := dmap(p)
		if pm == nil {
			continue
		}
		id, _ := pm["id"].(string)
		n, ok := dnumf(pm["n"])
		if !challengeIDRe.MatchString(id) || !ok || n <= 0 || n >= 1e7 {
			continue
		}
		g := map[string]any{"id": id, "n": n}
		if u, _ := pm["u"].(string); u == "kg" || u == "lb" {
			g["u"] = u
		}
		if done[id] {
			g["done"] = true
		}
		goals = append(goals, g)
	}
	if len(goals) == 0 {
		return nil
	}
	return map[string]any{"month": month, "goals": goals}
}

// MaxRecords bounds the records list (MAX_RECORDS).
const MaxRecords = 10

func e1rm(w, r float64) float64 {
	if w > 0 && r >= 1 && r <= 12 {
		if r == 1 {
			return w
		}
		return w * (1 + r/30)
	}
	return 0
}

func r1(v float64) float64 { return math.Round(v*10) / 10 }

// RecordsOf: estimated one-rep maxes (Epley) of the most trained loaded
// lifts over the last 12 weeks — best ever, the best of the last 4 weeks
// and of the 8 weeks before, and the trend between them.
func RecordsOf(S map[string]any, now time.Time) []any {
	loadCatalogue()
	t := msAt(now)
	recentFrom := msDay(t - 28*dayMS)
	windowFrom := msDay(t - 84*dayMS)
	type rrow struct {
		best   float64
		bestOn string
		recent float64
		before float64
		n      int
	}
	by := map[string]*rrow{}
	var order []string
	for _, w := range dlist(S["workouts"]) {
		wm := dmap(w)
		if wm == nil {
			continue
		}
		d, _ := wm["d"].(string)
		if len(d) > 10 {
			d = d[:10]
		}
		if d == "" {
			continue
		}
		for _, en := range dlist(wm["entries"]) {
			e := dmap(en)
			if e == nil {
				continue
			}
			id, ok := e["id"].(string)
			if !ok {
				continue
			}
			top := 0.0
			for _, s := range dlist(e["sets"]) {
				sm := dmap(s)
				if !doneWork(sm) {
					continue
				}
				r := dnumOr(sm["r"], 0)
				if sm["r"] == nil {
					r = dnumOr(sm["reps"], 0)
				}
				if v := e1rm(dnumOr(sm["w"], 0), r); v > top {
					top = v
				}
			}
			if !(top > 0) {
				continue
			}
			row := by[id]
			if row == nil {
				row = &rrow{}
				by[id] = row
				order = append(order, id)
			}
			if top > row.best {
				row.best = top
				row.bestOn = d
			}
			if d >= recentFrom {
				if top > row.recent {
					row.recent = top
				}
			} else if d >= windowFrom {
				if top > row.before {
					row.before = top
				}
			}
			if d >= windowFrom {
				row.n++
			}
		}
	}
	sort.SliceStable(order, func(i, j int) bool { return by[order[i]].n > by[order[j]].n })
	if len(order) > MaxRecords {
		order = order[:MaxRecords]
	}
	out := []any{}
	for _, id := range order {
		row := by[id]
		if row.n == 0 {
			continue
		}
		entry := map[string]any{
			"id":     cutRunes(id, 64),
			"name":   nil,
			"best":   r1(row.best),
			"bestOn": row.bestOn,
		}
		if n := libraryName(id); n != "" {
			entry["name"] = n
		}
		if row.recent > 0 {
			entry["recent"] = r1(row.recent)
		}
		if row.before > 0 {
			entry["before"] = r1(row.before)
		}
		if row.recent > 0 && row.before > 0 {
			entry["trendPct"] = math.Round((row.recent/row.before-1)*1000) / 10
		}
		out = append(out, entry)
	}
	return out
}

// MaxMeasures bounds the measurements list (MAX_MEASURES).
const MaxMeasures = 14

var healthKeys = map[string]bool{"bpSys": true, "bpDia": true, "pulse": true}

var measureKeyRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_:-]{0,39}$`)

// MeasurementsOf: per field, the latest value and the one about eight weeks
// before it, in the stored unit. Blood pressure and pulse belong to
// health, not here.
func MeasurementsOf(S map[string]any, now time.Time) []any {
	t := msAt(now)
	var rows []map[string]any
	for _, m := range dlist(S["measurements"]) {
		mm := dmap(m)
		if mm == nil {
			continue
		}
		if _, ok := mm["d"].(string); ok {
			rows = append(rows, mm)
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return strOf(rows[i]["d"]) < strOf(rows[j]["d"]) })
	type point struct {
		d string
		v float64
	}
	series := map[string][]point{}
	var order []string
	for _, m := range rows {
		vals := dmap(m["v"])
		if vals == nil {
			vals = m
		}
		for _, k := range sortedKeys(vals) {
			if k == "d" || k == "t" || k == "_ts" || k == "id" || k == "note" || healthKeys[k] || !measureKeyRe.MatchString(k) {
				continue
			}
			n, ok := dnumf(vals[k])
			if !(ok && n > 0 && n < 1000) {
				continue
			}
			if _, seen := series[k]; !seen {
				order = append(order, k)
			}
			series[k] = append(series[k], point{d: cutRunes(strOf(m["d"]), 10), v: n})
		}
	}
	before := msDay(t - 56*dayMS)
	out := []any{}
	for _, key := range order {
		pts := series[key]
		if len(pts) == 0 {
			continue
		}
		last := pts[len(pts)-1]
		var then *point
		for i := len(pts) - 1; i >= 0; i-- {
			if pts[i].d <= before {
				then = &pts[i]
				break
			}
		}
		if then == nil && len(pts) > 1 {
			then = &pts[0]
		}
		entry := map[string]any{"key": key, "last": r1(last.v), "on": last.d}
		if then != nil && then.d != last.d {
			entry["was"] = r1(then.v)
			entry["wasOn"] = then.d
		}
		out = append(out, entry)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return strOf(out[i].(map[string]any)["on"]) > strOf(out[j].(map[string]any)["on"])
	})
	if len(out) > MaxMeasures {
		out = out[:MaxMeasures]
	}
	return out
}

var formKeys = []string{"sleep", "energy", "sore", "stress"}

// HealthOf: how the person has been feeling, only when they switched
// `health` on: the daily-form check-ins of the last 14 days, the phone's
// vitals summary when one was sent, and the latest blood pressure.
func HealthOf(S map[string]any, now time.Time, vitals map[string]any) map[string]any {
	t := msAt(now)
	from := msDay(t - 14*dayMS)
	type checkin struct {
		d    string
		vals map[string]any
	}
	var checkins []checkin
	dayForm := dmap(S["dayForm"])
	if dayForm != nil {
		var days []string
		for d := range dayForm {
			days = append(days, d)
		}
		sort.Strings(days)
		for _, d := range days {
			if len(d) != 10 || d < from {
				continue
			}
			f := dmap(dayForm[d])
			if f == nil {
				continue
			}
			vals := map[string]any{}
			for _, k := range formKeys {
				if n, ok := dfint(f[k]); ok && n >= 1 && n <= 5 {
					vals[k] = n
				}
			}
			if len(vals) > 0 {
				checkins = append(checkins, checkin{d: d, vals: vals})
			}
		}
		if len(checkins) > 14 {
			checkins = checkins[len(checkins)-14:]
		}
	}
	out := map[string]any{}
	if len(checkins) > 0 {
		var list []any
		for _, c := range checkins {
			entry := map[string]any{"d": c.d}
			for k, v := range c.vals {
				entry[k] = v
			}
			list = append(list, entry)
		}
		out["checkins"] = list
	}
	if v := CleanVitals(vitals); v != nil {
		out["vitals"] = v
	}
	var bpPoint map[string]any
	var bpDate string
	for _, m := range dlist(S["measurements"]) {
		mm := dmap(m)
		if mm == nil {
			continue
		}
		d, ok := mm["d"].(string)
		if !ok {
			continue
		}
		vals := dmap(mm["v"])
		if vals == nil {
			vals = mm
		}
		sys := dnumOr(vals["bpSys"], 0)
		dia := dnumOr(vals["bpDia"], 0)
		if sys > 0 && dia > 0 && (bpDate == "" || cutRunes(d, 10) >= bpDate) {
			bpPoint = vals
			bpDate = cutRunes(d, 10)
		}
	}
	if bpPoint != nil {
		bp := map[string]any{"d": bpDate, "sys": int(math.Round(dnumOr(bpPoint["bpSys"], 0))), "dia": int(math.Round(dnumOr(bpPoint["bpDia"], 0)))}
		if pulse := dnumOr(bpPoint["pulse"], 0); pulse > 0 {
			bp["pulse"] = int(math.Round(pulse))
		}
		out["bloodPressure"] = bp
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// CleanVitals: the phone's vitals summary, bounded field by field.
func CleanVitals(v map[string]any) map[string]any {
	if v == nil {
		return nil
	}
	lim := map[string]float64{"sleep": 24 * 60, "rhr": 250, "hrv": 400, "steps": 200000}
	out := map[string]any{}
	for _, k := range []string{"sleep", "rhr", "hrv", "steps"} {
		e := dmap(v[k])
		if e == nil {
			continue
		}
		val, ok := dnumf(e["v"])
		if !(ok && val > 0 && val <= lim[k]) {
			continue
		}
		entry := map[string]any{"v": int(math.Round(val))}
		if d, ok := e["d"].(string); ok && len(d) == 10 {
			entry["d"] = d
		}
		if usual, ok := dnumf(e["usual"]); ok && usual > 0 && usual <= lim[k] {
			entry["usual"] = int(math.Round(usual))
		}
		out[k] = entry
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// RotationOf: the routine loop when the plan runs as a rotation — its
// order and what is next.
func RotationOf(S map[string]any) map[string]any {
	r := dmap(S["rotation"])
	if r == nil {
		return nil
	}
	seqList := dlist(r["sequence"])
	if len(seqList) == 0 {
		return nil
	}
	mode, _ := S["scheduleMode"].(string)
	if mode != "rotation" && dmap(S["queue"]) == nil {
		return nil
	}
	var seq []any
	for _, x := range seqList {
		if len(seq) >= 14 {
			break
		}
		if s, ok := x.(string); ok {
			seq = append(seq, cutRunes(s, 64))
		} else if x == nil {
			seq = append(seq, "rest")
		}
	}
	at := 0
	if n, ok := dfint(r["at"]); ok && n >= 0 && len(seq) > 0 {
		at = n % len(seq)
	}
	next := any("rest")
	if len(seq) > 0 {
		next = seq[at]
	}
	return map[string]any{"sequence": seq, "next": next}
}
