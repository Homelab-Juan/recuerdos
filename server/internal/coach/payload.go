// payload.go — what actually leaves this server (ADR 0026 S4), ported
// from api/coach/core/payload.js.
//
// The consent screen makes a promise about which categories of data reach
// the provider, and this file is where that promise is either kept or
// quietly broken. So it is built as an allowlist: every field is copied in
// by name, bounded by what it is meant to be. Nothing is spread, nothing
// is passed through, and a field added to the state document next year
// cannot ride along by accident.
//
// Excluded on purpose and permanently: the profile's display name and user
// id (an opaque handle stands in), and every other category the allowlist
// does not name.
package coach

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Contract is the answer contract every task claims (parse.js CONTRACT).
const Contract = 1

// Bounds from FR-22. A review reads a training block, not a training
// career: more history makes the payload bigger and the reading vaguer,
// not better.
const (
	MaxWeeks          = 12
	MaxSessions       = 60
	MinReviewSessions = 12
	NoteMax           = 2000
	MaxNoteChars      = 4000
	MaxPayloadChars   = 300_000
	ExNoteMax         = 300
	ProfileWordMax    = 40
	ProfileEquipMax   = 40
	NameMax           = 80
	IDMax             = 64
	SetNoteMax        = 140
	MaxSetsPerEntry   = 30
	// MAX_PROGRAMME_TARGETS (payload.js): the per-programme target map is
	// read, in document order, up to this many entries.
	MaxProgrammeTargets = 24
	MaxEntriesToday     = 40
	MaxProgrammes       = 6
	MaxProgrammeTgts    = 24
	ReviewFresh         = 24
	FullDetailSessions  = 3
	AskSessions         = 8
	AskLibrary          = 90
	AdaptRecent         = 3
	ConvoLines          = 6
	ConvoChars          = 1200
)

// profileTextMax mirrors PROFILE_TEXT_MAX.
var profileTextMax = map[string]int{"limitations": 600, "likes": 300, "dislikes": 300, "notes": 600}

// Tasks is the job vocabulary (TASKS).
var Tasks = []string{"create", "review", "debrief", "ask", "adapt"}

// AdaptReasons is why someone asks the coach about an exercise
// mid-workout (ADAPT_REASONS).
var AdaptReasons = []string{"pain", "busy", "short", "great", "tired", "other"}

// DataCategories is what the consent screen names (categories.js
// DATA_CATEGORIES) — rendered from the same list the payload is built
// from, so the screen cannot promise less than leaves.
var DataCategories = []string{"plan", "training", "bodyweight", "profile", "prefs"}

var langTagRe = regexp.MustCompile(`^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$`)

func langTag(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.TrimSpace(s)
	if langTagRe.MatchString(s) {
		return s
	}
	return ""
}

var bodyweightRe = regexp.MustCompile(`(?i)\b(body ?weight|calisthenics?|no equipment|without equipment|at home|home workout|eigengewicht|ohne gerate|sans materiel|poids du corps|peso corporal|peso corporeo|senza attrezzi|sin equipo|sem equipamento|pull[- ]?up bar|klimmzugstange)\b`)

func asksForBodyweight(text string) bool {
	return bodyweightRe.MatchString(foldAccents(text))
}

// ---------- reading rules (modeOf/isBw/isPerSide/isWarmupSet) ----------
// Duplicated from the engine's reading of a session the way payload.js
// does: the parity fixture pins them against the frontend's originals.

func modeOf(cfg map[string]any, ex *Exercise) string {
	if cfg != nil {
		if m, _ := cfg["mode"].(string); m == "reps" || m == "time" || m == "cardio" {
			return m
		}
	}
	if ex != nil && ex.BP == "cardio" {
		return "cardio"
	}
	return "reps"
}

func isBw(cfg map[string]any, ex *Exercise) bool {
	if cfg != nil {
		if v, ok := cfg["bodyweight"]; ok && v != nil {
			b, _ := v.(bool)
			return b
		}
	}
	return ex != nil && ex.EQ == "body weight"
}

func isPerSide(cfg map[string]any) bool {
	if cfg == nil {
		return false
	}
	b, _ := cfg["side"].(bool)
	return b
}

func isWarmupSet(s map[string]any) bool {
	if s == nil {
		return false
	}
	if ph, ok := s["phase"].(string); ok {
		ph = strings.ToLower(strings.TrimSpace(ph))
		if ph != "" {
			return ph == "warmup" || ph == "warm-up" || ph == "warm_up"
		}
	}
	b, _ := s["warmup"].(bool)
	return b
}

// ---------- the profile's own exercises ----------

func customOf(S map[string]any) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, c := range dlist(S["customEx"]) {
		m := dmap(c)
		if m == nil {
			continue
		}
		if id, ok := m["id"].(string); ok && id != "" {
			out[id] = m
		}
	}
	return out
}

func exOf(id string, custom map[string]map[string]any) *Exercise {
	loadCatalogue()
	if e, ok := libByID[id]; ok {
		e := e // copy; the catalogue row is read-only
		return &e
	}
	if c, ok := custom[id]; ok {
		e := Exercise{ID: id}
		if n, ok := c["n"].(string); ok {
			e.N = n
		}
		if bp, ok := c["bp"].(string); ok {
			e.BP = bp
		}
		return &e
	}
	return nil
}

func nameOf(id string, custom map[string]map[string]any) any {
	loadCatalogue()
	if e, ok := libByID[id]; ok && e.N != "" {
		return e.N
	}
	if c, ok := custom[id]; ok {
		return dword(c["n"], NameMax)
	}
	return nil
}

func bpOf(id string, custom map[string]map[string]any) string {
	e := exOf(id, custom)
	if e == nil {
		return ""
	}
	return cutRunes(e.BP, 40)
}

// ---------- profile cleaning ----------

func activeEquipment(S map[string]any) []string {
	on, _ := dboolOf(S, "equipFilterOn")
	if !on {
		return nil
	}
	active := dstrOf(S, "activeEquipId")
	for _, p := range dlist(S["equipProfiles"]) {
		m := dmap(p)
		if m == nil {
			continue
		}
		if id, _ := m["id"].(string); id != "" && id == active {
			return strListOf(m["equipment"])
		}
	}
	return nil
}

func cleanProfile(profile map[string]any) map[string]any {
	if profile == nil {
		return nil
	}
	seen := map[int]bool{}
	var preferred []any
	for _, d := range dlist(profile["preferredDays"]) {
		if n, ok := dweekday(d); ok && !seen[n] {
			seen[n] = true
			preferred = append(preferred, n)
		}
	}
	var equipment []any
	for _, e := range dlist(profile["equipment"]) {
		if s, ok := e.(string); ok && s != "" {
			if len(equipment) >= ProfileEquipMax {
				break
			}
			equipment = append(equipment, cutRunes(s, ProfileWordMax))
		}
	}
	out := map[string]any{
		"goal":          dword(profile["goal"], ProfileWordMax),
		"experience":    dword(profile["experience"], ProfileWordMax),
		"daysPerWeek":   dcount(profile["daysPerWeek"], 1, 7),
		"preferredDays": preferred,
		"sessionMin":    dcount(profile["sessionMin"], 1, 24*60),
		"equipment":     equipment,
		"limitations":   dtext(profile["limitations"], profileTextMax["limitations"]),
		"likes":         dtext(profile["likes"], profileTextMax["likes"]),
		"dislikes":      dtext(profile["dislikes"], profileTextMax["dislikes"]),
		"notes":         dtext(profile["notes"], profileTextMax["notes"]),
	}
	return out
}

// ---------- plan cleaning ----------

var policies = []string{"off", "linear", "greyskull", "double", "steady", "triple", "undulating", "density", "ladder", "time", "wendler", "accumulation"}

func policyOf(v any) string {
	s, _ := v.(string)
	for _, p := range policies {
		if p == s {
			return s
		}
	}
	return ""
}

var numericRe = regexp.MustCompile(`^-?\d{1,9}(\.\d{1,6})?$`)

// num keeps a finite number, or a number written as a short string, as it
// arrived (the model's `before` must equal what the plan holds).
func num(v any) any {
	switch t := v.(type) {
	case json.Number:
		return t
	case float64:
		if !math.IsInf(t, 0) && !math.IsNaN(t) {
			return t
		}
	case string:
		if numericRe.MatchString(t) {
			return t
		}
	}
	return nil
}

func putNum(o map[string]any, k string, v any) {
	if n := num(v); n != nil {
		o[k] = n
	}
}

var warmupModes = []string{"auto", "own", "none"}

func warmupModeOf(v any) string {
	s, _ := v.(string)
	for _, m := range warmupModes {
		if m == s {
			return s
		}
	}
	return ""
}

// cleanEx mirrors plan-share.js cleanEx through payload.js: one exercise
// of a plan, every field read by what it is meant to be.
func cleanEx(e map[string]any, custom map[string]map[string]any) map[string]any {
	id := e["id"]
	cat := exOf(dstrOr(id), custom)
	o := map[string]any{"id": dident(id), "name": nameOf(dstrOr(id), custom), "sets": num(e["sets"])}
	mode := modeOf(e, cat)
	o["mode"] = mode
	switch mode {
	case "cardio":
		putNum(o, "min", e["min"])
		putNum(o, "speed", e["speed"])
	case "time":
		putNum(o, "sec", e["sec"])
		if w := num(e["weight"]); w != nil {
			o["weight"] = w
		}
	default:
		putNum(o, "reps", e["reps"])
		if w := num(e["weight"]); w != nil {
			o["weight"] = w
		}
	}
	if p := policyOf(e["prog"]); p != "" {
		o["prog"] = p
	}
	if f, ok := dnumf(e["inc"]); ok && f > 0 {
		putNum(o, "inc", e["inc"])
	}
	putNum(o, "repsMin", e["repsMin"])
	putNum(o, "repsMax", e["repsMax"])
	putNum(o, "setsMax", e["setsMax"])
	if v, ok := e["bodyweight"]; ok && v != nil {
		b, _ := v.(bool)
		o["bodyweight"] = b
	}
	if side, ok := e["side"].(bool); ok && side {
		o["side"] = true
	}
	if sg, ok := e["sg"].(string); ok && sg != "" {
		o["sg"] = dident(sg)
	}
	if note, ok := e["note"].(string); ok && strings.TrimSpace(note) != "" {
		o["note"] = dtext(strings.TrimSpace(note), ExNoteMax)
	}
	if subs := dlist(e["subs"]); len(subs) > 0 {
		var clean []any
		for _, s := range subs {
			if str, ok := s.(string); ok && str != "" && len(clean) < 5 {
				clean = append(clean, dident(str))
			}
		}
		if len(clean) > 0 {
			o["subs"] = clean
		}
	}
	wm := warmupModeOf(e["warmup"])
	if wm != "" {
		o["warmup"] = wm
	}
	if wm == "own" {
		if rows := warmupRowsOut(e["warmupRows"]); len(rows) > 0 {
			o["warmupRows"] = rows
		}
	} else if o["warmup"] == nil {
		if n, ok := dfint(e["warmupSets"]); ok && n > 0 {
			o["warmupSets"] = minInt(5, n)
		}
	}
	return o
}

func dstrOr(v any) string {
	s, _ := v.(string)
	return s
}

// warmupRowsOut: a block of your own the way the model reads and writes
// it — {bar: true, reps} for the bare bar, {pct, reps} for a share of the
// work weight. Five rows at most.
func warmupRowsOut(rows any) []any {
	var out []any
	for _, r := range dlist(rows) {
		if len(out) >= 5 {
			break
		}
		m := dmap(r)
		if m == nil {
			continue
		}
		repsF, ok := dnumf(m["r"])
		if !ok {
			continue
		}
		reps := int(math.Round(repsF))
		if reps < 1 || reps > 30 {
			continue
		}
		if wb, _ := m["wb"].(bool); wb {
			out = append(out, map[string]any{"bar": true, "reps": reps})
			continue
		}
		pctF, ok := dnumf(m["wp"])
		if !ok || pctF < 0 || pctF > 95 {
			continue
		}
		out = append(out, map[string]any{"pct": int(math.Round(pctF)), "reps": reps})
	}
	return out
}

// ---------- programmes ----------

func halfStep(v float64) float64 { return math.Round(v*2) / 2 }

func programmeWeekOut(w map[string]any) map[string]any {
	out := map[string]any{}
	if w == nil {
		return out
	}
	if d, _ := w["deload"].(bool); d {
		out["deload"] = true
	}
	if rpeF, ok := dnumf(w["rpe"]); ok && rpeF >= 6 && rpeF <= 10 {
		out["rpe"] = halfStep(rpeF)
	}
	targets := dmap(w["t"])
	if targets != nil {
		var list []any
		for _, k := range sortedKeys(targets) {
			if len(list) >= MaxProgrammeTargets {
				break
			}
			v := dmap(targets[k])
			if v == nil {
				continue
			}
			at := strings.Index(k, ":")
			exID := k
			var routineID any
			if at >= 0 {
				exID = k[at+1:]
				routineID = dident(k[:at])
			}
			t := map[string]any{"exId": dident(exID)}
			if routineID != nil {
				t["routineId"] = routineID
			}
			has := false
			if pctF, ok := dnumf(v["pct"]); ok && pctF >= 30 && pctF <= 110 {
				t["pct"] = halfStep(pctF)
				has = true
			}
			if rpeF, ok := dnumf(v["rpe"]); ok && rpeF >= 6 && rpeF <= 10 {
				t["rpe"] = halfStep(rpeF)
				has = true
			}
			if has {
				list = append(list, t)
			}
		}
		if len(list) > 0 {
			out["targets"] = list
		}
	}
	return out
}

func programmesOut(S map[string]any, now time.Time) []any {
	all := dmap(S["programmes"])
	var progs []map[string]any
	if all != nil {
		for _, v := range all {
			if m := dmap(v); m != nil {
				if id, ok := m["id"].(string); ok && id != "" {
					progs = append(progs, m)
				}
			}
		}
	}
	sort.SliceStable(progs, func(i, j int) bool {
		return dnumOr(progs[i]["at"], 0) > dnumOr(progs[j]["at"], 0)
	})
	if len(progs) > MaxProgrammes {
		progs = progs[:MaxProgrammes]
	}
	run := dmap(S["programme"])
	var out []any
	for _, p := range progs {
		var weeks []any
		for _, w := range dlist(p["weeks"]) {
			if len(weeks) >= 16 {
				break
			}
			weeks = append(weeks, programmeWeekOut(dmap(w)))
		}
		if len(weeks) == 0 {
			weeks = []any{map[string]any{}}
		}
		entry := map[string]any{
			"id":    dident(p["id"]),
			"name":  dtext(strOf(p["name"]), NameMax),
			"weeks": weeks,
		}
		if run != nil {
			if rid, _ := run["id"].(string); rid == strOf(p["id"]) {
				if startedOn, ok := run["startedOn"].(string); ok {
					runInfo := map[string]any{"startedOn": dday(startedOn), "week": runWeek(run, now, len(weeks))}
					if _, paused := run["pausedOn"].(string); paused {
						runInfo["paused"] = true
					}
					entry["running"] = runInfo
				}
			}
		}
		out = append(out, entry)
	}
	return out
}

// runWeek: the week of the block a running programme is in today, by whole
// weeks since it started (the app counts calendar weeks from the profile's
// week start; a week either way is close enough here). The start is
// noon-anchored, as their Date.parse(...T12:00:00Z) does.
func runWeek(run map[string]any, now time.Time, weeks int) int {
	startedOn := dday(strOf(run["startedOn"]))
	if startedOn == "" {
		return 1
	}
	start, err := time.Parse("2006-01-02", startedOn)
	if err != nil {
		return 1
	}
	start = start.Add(12 * time.Hour)
	days := int(math.Floor(now.Sub(start).Hours() / 24))
	w := days/7 + 1
	if w < 1 {
		w = 1
	}
	if weeks > 0 && w > weeks {
		w = weeks
	}
	return w
}

func strOf(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}

// cleanPlan: the plan reduced to what the model reads, names and icons
// bounded (cleanPlan in payload.js).
func cleanPlan(S map[string]any, now time.Time) map[string]any {
	custom := customOf(S)
	var routines []any
	for _, r := range dlist(S["routines"]) {
		m := dmap(r)
		if m == nil {
			continue
		}
		out := map[string]any{"id": dident(m["id"])}
		if m["name"] != nil {
			out["name"] = dtext(strOf(m["name"]), NameMax)
		}
		if m["emoji"] != nil {
			out["emoji"] = GlyphStr(m["emoji"])
		}
		if p := policyOf(m["prog"]); p != "" {
			out["prog"] = p
		}
		var ex []any
		for _, e := range dlist(m["ex"]) {
			if em := dmap(e); em != nil {
				ex = append(ex, cleanEx(em, custom))
			}
		}
		out["ex"] = ex
		routines = append(routines, out)
	}
	week := map[string]any{}
	for _, d := range []int{1, 2, 3, 4, 5, 6, 0} {
		vals := dlist(dmap(S["week"])[fmt.Sprint(d)])
		if len(vals) == 0 {
			continue
		}
		var ids []any
		for _, v := range vals {
			ids = append(ids, dident(v))
		}
		week[fmt.Sprint(d)] = ids
	}
	out := map[string]any{"routines": routines, "week": week}
	if progs := programmesOut(S, now); len(progs) > 0 {
		out["programmes"] = progs
	}
	return out
}

// ---------- effort scale ----------

func effortOf(S map[string]any) string {
	if e, ok := S["effort"].(string); ok && (e == "none" || e == "rir" || e == "rpe") {
		return e
	}
	if b, ok := S["showRir"].(bool); ok && b {
		return "rir"
	}
	return "none"
}

// ---------- window + aggregates ----------

func isoDay(t time.Time) string { return t.UTC().Format("2006-01-02") }

func msDay(ms int64) string { return isoDay(time.UnixMilli(ms)) }

// sinceDay: the last review's time (epoch ms or an ISO string) as a day.
func sinceDay(at any) string {
	if at == nil {
		return ""
	}
	switch t := at.(type) {
	case json.Number:
		if ms, err := t.Int64(); err == nil {
			return msDay(ms)
		}
		return ""
	case float64:
		return msDay(int64(t))
	case string:
		if t == "" {
			return ""
		}
		if n, err := parseInt64(t); err == nil {
			return msDay(n)
		}
		if parsed, err := time.Parse(time.RFC3339, t); err == nil {
			return isoDay(parsed)
		}
		if d := dday(t); d != "" {
			return d
		}
	}
	return ""
}

func parseInt64(s string) (int64, error) {
	var n int64
	_, err := fmt.Sscanf(s, "%d", &n)
	return n, err
}

// reviewWindow: the sessions a review reads — from the last review on, but
// never fewer than MinReviewSessions, never more than MaxSessions, never
// older than MaxWeeks.
func reviewWindow(S map[string]any, since any, now time.Time) []any {
	var all []any
	for _, w := range dlist(S["workouts"]) {
		wm := dmap(w)
		if wm != nil && dday(wm["d"]) != "" {
			all = append(all, w)
		}
	}
	cutoff := isoDay(now.AddDate(0, 0, -MaxWeeks*7))
	var recent []any
	for _, w := range all {
		if dday(mDay(w)) >= cutoff {
			recent = append(recent, w)
		}
	}
	day := sinceDay(since)
	if day == "" || day <= cutoff {
		return tail(recent, MaxSessions)
	}
	var fresh []any
	for _, w := range recent {
		if mDay(w) >= day {
			fresh = append(fresh, w)
		}
	}
	base := recent
	if len(fresh) >= MinReviewSessions {
		base = fresh
	} else {
		base = tail(recent, MinReviewSessions)
	}
	return tail(base, MaxSessions)
}

func mDay(w any) string { return dday(dmap(w)["d"]) }

func tail[T any](list []T, n int) []T {
	if len(list) <= n {
		return list
	}
	return list[len(list)-n:]
}

// sessionRead is one logged exercise read the way the engine reads it
// (readSession): did the planned work get done.
type sessionRead struct {
	mode  string
	bw    bool
	goal  float64
	count int
	ok    bool
}

func readSession(entry map[string]any, fallback map[string]any) sessionRead {
	target := dmap(entry["target"])
	if target == nil {
		target = fallback
	}
	if target == nil {
		target = map[string]any{}
	}
	ex := exOf(dstrOr(entry["id"]), nil)
	mode := modeOf(target, ex)
	bw := isBw(target, ex)
	var logged []map[string]any
	for _, s := range dlist(entry["sets"]) {
		if sm := dmap(s); sm != nil && !isWarmupSet(sm) {
			logged = append(logged, sm)
		}
	}
	var rowGoals []float64
	if mode == "reps" {
		rg := dlist(target["rowReps"])
		if len(rg) > 0 {
			for _, r := range rg {
				f, _ := dnumf(r)
				if f < 0 {
					f = 0
				}
				rowGoals = append(rowGoals, f)
			}
		}
	}
	planned := len(rowGoals)
	if planned == 0 {
		if n, ok := dins(target["sets"], 1, 1000); ok {
			planned = n
		} else {
			planned = len(logged)
		}
	}
	enough := len(logged) >= planned
	// Only the sets the plan asked for decide whether the session was hit.
	sets := logged
	if entry["target"] != nil && planned > 0 {
		n := maxInt(1, planned)
		if n > len(logged) {
			n = len(logged)
		}
		sets = logged[:n]
	}
	if mode == "time" {
		goal := dnumOr(target["sec"], 0)
		held := make([]float64, 0, len(sets))
		for _, s := range sets {
			v := 0.0
			if d, _ := s["done"].(bool); d {
				v = dnumOr(s["sec"], 0)
			}
			held = append(held, v)
		}
		ok := goal > 0 && enough && len(held) > 0
		for _, h := range held {
			if h < goal {
				ok = false
			}
		}
		return sessionRead{mode: mode, bw: bw, goal: goal, ok: ok}
	}
	goal := dnumOr(target["reps"], 0)
	if len(rowGoals) > 0 {
		goal = rowGoals[0]
		for _, r := range rowGoals {
			if r > goal {
				goal = r
			}
		}
	}
	reps := make([]float64, 0, len(sets))
	done := 0
	for _, s := range sets {
		if d, _ := s["done"].(bool); d {
			done++
			reps = append(reps, dnumOr(s["r"], 0))
		}
	}
	ok := goal > 0 && enough && len(reps) > 0
	for i, r := range reps {
		want := goal
		if len(rowGoals) > 0 && i < len(rowGoals) {
			want = rowGoals[i]
		}
		if r < want {
			ok = false
		}
	}
	return sessionRead{mode: mode, bw: bw, goal: goal, count: done, ok: ok}
}

// stallCount: consecutive misses counting back from the most recent
// session.
func stallCount(sessions []sessionRead) int {
	n := 0
	for i := len(sessions) - 1; i >= 0; i-- {
		if sessions[i].ok {
			break
		}
		n++
	}
	return n
}

// aggregates: stalls, adherence and muscle coverage over the same sessions
// the engine would see (aggregates() in payload.js).
func aggregates(S map[string]any, workouts []any) map[string]any {
	custom := customOf(S)
	byEx := map[string][]sessionRead{}
	var order []string
	planCfg := map[string]map[string]any{}
	for _, r := range dlist(S["routines"]) {
		for _, e := range dlist(dmap(r)["ex"]) {
			if em := dmap(e); em != nil {
				if id, ok := em["id"].(string); ok {
					planCfg[id] = em
				}
			}
		}
	}
	for _, w := range workouts {
		for _, en := range dlist(dmap(w)["entries"]) {
			e := dmap(en)
			if e == nil {
				continue
			}
			anyDone := false
			for _, s := range dlist(e["sets"]) {
				if sm := dmap(s); sm != nil {
					if d, _ := sm["done"].(bool); d {
						anyDone = true
						break
					}
				}
			}
			if !anyDone {
				continue
			}
			id := dstrOr(e["id"])
			if _, seen := byEx[id]; !seen {
				order = append(order, id)
			}
			byEx[id] = append(byEx[id], readSession(e, planCfg[id]))
		}
	}
	var exercises []any = []any{}
	for _, id := range order {
		sessions := byEx[id]
		stalls := stallCount(sessions)
		if stalls > 0 || len(sessions) >= 3 {
			lastOK := len(sessions) > 0 && sessions[len(sessions)-1].ok
			exercises = append(exercises, map[string]any{
				"id": dident(id), "name": nameOf(id, custom),
				"sessions": len(sessions), "stalls": stalls, "lastOk": lastOK,
			})
		}
	}

	trained := map[string]bool{}
	for _, w := range workouts {
		trained[mDay(w)] = true
	}
	plannedDays := 0
	for _, v := range dmap(S["week"]) {
		if len(dlist(v)) > 0 {
			plannedDays++
		}
	}
	firstDay := ""
	if len(workouts) > 0 {
		firstDay = mDay(workouts[0])
	}
	reschedules := 0
	for d := range dmap(S["dayPlan"]) {
		_hit := trained[d] || d >= firstDay
		if _hit {
			reschedules++
		}
	}

	hit := map[string]int{}
	var hitOrder []string
	for _, w := range workouts {
		for _, en := range dlist(dmap(w)["entries"]) {
			e := dmap(en)
			if e == nil {
				continue
			}
			work := 0
			for _, s := range dlist(e["sets"]) {
				sm := dmap(s)
				if sm == nil {
					continue
				}
				if d, _ := sm["done"].(bool); d && !isWarmupSet(sm) {
					work++
				}
			}
			if work == 0 {
				continue
			}
			bp := bpOf(dstrOr(e["id"]), custom)
			if bp == "" {
				continue
			}
			if _, seen := hit[bp]; !seen {
				hitOrder = append(hitOrder, bp)
			}
			hit[bp] += work
		}
	}
	setsByBodyPart := map[string]any{}
	for _, bp := range hitOrder {
		setsByBodyPart[bp] = hit[bp]
	}

	var durations []int
	for _, w := range workouts {
		m := dmap(w)
		start := dnumOr(m["start"], 0)
		end := dnumOr(m["end"], 0)
		if start > 0 && end > 0 {
			durations = append(durations, int(math.Round((end-start)/60000)))
		}
	}
	var sessionMinutes any
	if len(durations) > 0 {
		sort.Ints(durations)
		median := durations[len(durations)/2]
		minV, maxV := durations[0], durations[len(durations)-1]
		sessionMinutes = map[string]any{"median": median, "min": minV, "max": maxV}
	}

	return map[string]any{
		"exercises": exercises,
		"adherence": map[string]any{
			"plannedPerWeek":   plannedDays,
			"sessionsInWindow": len(workouts),
			"distinctDays":     len(trained),
			"dayOverrides":     reschedules,
		},
		"setsByBodyPart": setsByBodyPart,
		"sessionMinutes": sessionMinutes,
	}
}

// ---------- sets, workouts, today ----------

func fmtSet(w, r, sec, minv, speed any, rir, rpe any, failure bool, warmup bool) string {
	eff := ""
	if rir != nil {
		eff = "@RIR" + fmt.Sprint(rir)
	} else if rpe != nil {
		eff = "@RPE" + fmt.Sprint(rpe)
	} else if failure && !warmup {
		eff = "@failure"
	}
	if sec != nil {
		return fmt.Sprint(sec) + "s" + eff
	}
	if minv != nil {
		s := fmt.Sprint(minv) + "min"
		if speed != nil {
			s += "/" + fmt.Sprint(speed)
		}
		return s + eff
	}
	pre := ""
	if w != nil {
		pre = fmt.Sprint(w) + "x"
	}
	rp := "?"
	if r != nil {
		rp = fmt.Sprint(r)
	}
	return pre + rp + eff
}

// cleanSet: one logged set, its numbers only.
func cleanSet(s map[string]any) map[string]any {
	o := map[string]any{}
	d, _ := s["done"].(bool)
	o["done"] = d
	if isWarmupSet(s) {
		o["warmup"] = true
	} else if f, ok := s["failure"].(bool); ok && f {
		o["failure"] = true
	}
	for _, k := range []string{"w", "r", "sec", "min", "speed", "rir", "rpe"} {
		putNum(o, k, s[k])
	}
	return o
}

func targetOf(en map[string]any) any {
	t := dmap(en["target"])
	if t == nil {
		return nil
	}
	return map[string]any{
		"sets": num(t["sets"]), "reps": num(t["reps"]),
		"sec": num(t["sec"]), "weight": num(t["weight"]),
	}
}

// compactWorkout: one older workout as a summary — what was done, the top
// set, whether targets were hit.
func compactWorkout(w map[string]any, custom map[string]map[string]any) map[string]any {
	entries := dlist(w["entries"])
	out := []any{}
	for _, en := range entries {
		e := dmap(en)
		if e == nil {
			continue
		}
		var sets []map[string]any
		for _, s := range dlist(e["sets"]) {
			if sm := dmap(s); sm != nil && !isWarmupSet(sm) {
				sets = append(sets, sm)
			}
		}
		var done []map[string]any
		for _, s := range sets {
			if d, _ := s["done"].(bool); d {
				done = append(done, s)
			}
		}
		var top map[string]any
		score := func(s map[string]any) float64 {
			return dnumOr(s["w"], 0)*dnumOr(s["r"], 0) + dnumOr(s["sec"], 0)
		}
		for _, s := range done {
			if top == nil || score(s) > score(top) {
				top = s
			}
		}
		row := map[string]any{
			"id":   dident(e["id"]),
			"name": nameOf(dstrOr(e["id"]), custom),
			"done": fmt.Sprint(len(done)) + "/" + fmt.Sprint(len(sets)),
		}
		if t := targetOf(e); t != nil {
			tm := t.(map[string]any)
			row["target"] = fmtSet(tm["weight"], tm["reps"], tm["sec"], nil, nil, nil, nil, false, false)
		}
		if top != nil {
			failure, _ := top["failure"].(bool)
			row["top"] = fmtSet(top["w"], top["r"], top["sec"], top["min"], top["speed"], top["rir"], top["rpe"], failure, isWarmupSet(top))
		}
		out = append(out, row)
	}
	return map[string]any{
		"d":       dday(w["d"]),
		"name":    dword(w["name"], NameMax),
		"minutes": minutesOf(w),
		"prs":     len(dlist(w["prs"])),
		"compact": true,
		"entries": out,
	}
}

func minutesOf(w map[string]any) any {
	start := dnumOr(w["start"], 0)
	end := dnumOr(w["end"], 0)
	if start > 0 && end > 0 {
		return int(math.Round((end - start) / 60000))
	}
	return nil
}

// cleanWorkout: one workout, reduced to what a coach reads. Sets are
// capped per exercise (MAX_SETS_PER_ENTRY): far past any real session, and
// a bound on a running session the client sends along with a question.
func cleanWorkout(w map[string]any, custom map[string]map[string]any) map[string]any {
	entries := []any{}
	for _, en := range dlist(w["entries"]) {
		e := dmap(en)
		if e == nil {
			continue
		}
		var sets []any
		for _, s := range dlist(e["sets"]) {
			if len(sets) >= MaxSetsPerEntry {
				break
			}
			sm := dmap(s)
			if sm == nil {
				continue
			}
			o := cleanSet(sm)
			if note, ok := sm["note"].(string); ok && strings.TrimSpace(note) != "" {
				o["note"] = cutRunes(strings.TrimSpace(note), SetNoteMax)
			}
			sets = append(sets, o)
		}
		entries = append(entries, map[string]any{
			"id":     dident(e["id"]),
			"name":   nameOf(dstrOr(e["id"]), custom),
			"target": targetOf(e),
			"sets":   sets,
		})
	}
	out := map[string]any{
		"d":       dday(w["d"]),
		"name":    dword(w["name"], NameMax),
		"minutes": minutesOf(w),
		"prs":     len(dlist(w["prs"])),
		"entries": entries,
	}
	if rating := w["rating"]; rating != nil {
		if n, ok := rating.(json.Number); ok {
			out["rating"] = n
		} else if f, ok := rating.(float64); ok {
			out["rating"] = f
		} else {
			out["rating"] = dtext(strOf(rating), 20)
		}
	}
	if note, ok := w["note"].(string); ok && note != "" {
		out["note"] = cutRunes(note, NoteMax)
	}
	return out
}

// cleanToday: the session running on the phone as the question is asked,
// bounded like a logged one (the server never holds the running session;
// the client sends it, and this bounds it).
func cleanToday(a map[string]any, custom map[string]map[string]any) map[string]any {
	if a == nil {
		return nil
	}
	allEntries, ok := a["entries"].([]any)
	if !ok {
		return nil
	}
	entries := allEntries
	if len(entries) > MaxEntriesToday {
		entries = entries[:MaxEntriesToday]
	}
	w := make(map[string]any, len(a)+1)
	for k, v := range a {
		w[k] = v
	}
	w["entries"] = entries
	w["end"] = nil
	out := cleanWorkout(w, custom)
	// The running session's own elapsed minutes, when the phone says so;
	// the start/end derivation above does not apply to a session in
	// progress.
	out["minutes"] = num(a["minutes"])
	return out
}

// ---------- body weight ----------

func weighIns(S map[string]any, from, to string) []any {
	var out []any
	for _, b := range dlist(S["bodyweight"]) {
		m := dmap(b)
		if m == nil {
			continue
		}
		d := dday(m["d"])
		w := num(m["w"])
		if d == "" || w == nil {
			continue
		}
		if from != "" && d < from {
			continue
		}
		if to != "" && d > to {
			continue
		}
		row := map[string]any{"d": d, "w": w}
		if ins := dlist(m["ins"]); len(ins) > 1 {
			row["n"] = minInt(len(ins), 99)
		}
		out = append(out, row)
	}
	return out
}

func dailyOf(S map[string]any) map[string]any {
	if s, _ := S["bwDaily"].(string); s == "avg" || s == "last" {
		return map[string]any{"daily": s}
	}
	return nil
}

// ---------- one workout, for a debrief ----------

func findWorkout(S map[string]any, workoutID string) map[string]any {
	w, _ := findWorkoutIdx(S, workoutID)
	return w
}

// findWorkoutIdx is findWorkout plus the position in the filtered list —
// the JS `all.indexOf(w)` the debrief's "previous sessions" reads.
func findWorkoutIdx(S map[string]any, workoutID string) (map[string]any, int) {
	var all []map[string]any
	for _, w := range dlist(S["workouts"]) {
		if m := dmap(w); m != nil && dday(m["d"]) != "" {
			all = append(all, m)
		}
	}
	if workoutID != "" {
		for i, w := range all {
			if id, ok := w["id"].(string); ok && id == workoutID {
				return w, i
			}
		}
	}
	if len(all) > 0 {
		return all[len(all)-1], len(all) - 1
	}
	return nil, -1
}

// WorkoutMeta: the little a debrief's card needs to name the session.
type WorkoutMeta struct {
	ID      *string `json:"id"`
	D       string  `json:"d"`
	Name    *string `json:"name"`
	Minutes *int    `json:"minutes"`
	Vol     int     `json:"vol"`
	Sets    int     `json:"sets"`
	PRs     int     `json:"prs"`
}

func workoutMeta(S map[string]any, workoutID string) *WorkoutMeta {
	w := findWorkout(S, workoutID)
	if w == nil {
		return nil
	}
	vol := 0
	sets := 0
	for _, en := range dlist(w["entries"]) {
		for _, s := range dlist(dmap(en)["sets"]) {
			sm := dmap(s)
			if sm == nil {
				continue
			}
			d, _ := sm["done"].(bool)
			if !d || isWarmupSet(sm) {
				continue
			}
			sets++
			vol += int(dnumOr(sm["w"], 0) * dnumOr(sm["r"], 0))
		}
	}
	meta := &WorkoutMeta{D: dday(w["d"]), Vol: vol, Sets: sets, PRs: len(dlist(w["prs"]))}
	if id, ok := w["id"].(string); ok {
		meta.ID = &id
	}
	if n, ok := w["name"].(string); ok {
		meta.Name = &n
	}
	if m := minutesOf(w); m != nil {
		if n, ok := dfint(m); ok {
			meta.Minutes = &n
		}
	}
	if v, ok := dfint(w["vol"]); ok {
		meta.Vol = v
	}
	return meta
}

// ---------- the conversation ----------

// conversation: the last few lines of the chat, so "shorter, like last
// time" has something to point at. User lines (data, never instruction)
// and the coach's earlier verdicts; never proposals, errors or the intake
// card. The message being sent right now rides in userNote/refine, so it
// is left out here.
func conversation(coachBlock map[string]any, current ...string) []any {
	nowSet := map[string]bool{}
	for _, c := range current {
		if s := strings.TrimSpace(c); s != "" {
			nowSet[s] = true
		}
	}
	var kept []map[string]any
	for _, m := range dlist(coachBlock["chat"]) {
		mm := dmap(m)
		if mm == nil {
			continue
		}
		text, ok := mm["text"].(string)
		if !ok || strings.TrimSpace(text) == "" {
			continue
		}
		role, _ := mm["role"].(string)
		kind, _ := mm["kind"].(string)
		isUser := role == "user" && kind == "text"
		isCoach := role == "coach" && (kind == "nochange" || kind == "text")
		if !isUser && !isCoach {
			continue
		}
		trimmed := strings.TrimSpace(text)
		if isUser && nowSet[trimmed] {
			continue
		}
		kept = append(kept, map[string]any{"role": role, "text": trimmed})
	}
	kept = tail(kept, ConvoLines)
	var out []any
	for _, m := range kept {
		who := "coach"
		if m["role"] == "user" {
			who = "user"
		}
		out = append(out, map[string]any{"who": who, "text": cutRunes(m["text"].(string), ConvoChars)})
	}
	return out
}

// ---------- build ----------

// BuildOptions is what a job hands the builder.
type BuildOptions struct {
	Handle    string         // the opaque per-principal pseudonym (required)
	Kind      string         // create | review | debrief | ask | adapt
	Intake    map[string]any // the intake answers, when the job carries them
	Note      string         // the review note / question / adapt note
	Refine    string         // a revision's words
	Previous  any            // the pending create bundle a revision revises
	WorkoutID string         // a debrief's session
	Today     map[string]any // the running session (ask/adapt); the server never holds it
	Focus     *AdaptFocusIn  // an adapt job's exercise and reason
	Lang      string         // the language the app was showing
	Now       time.Time      // the one clock the payload reads
}

// AdaptFocusIn is an adapt job's focus as the route receives it.
type AdaptFocusIn struct {
	Entry  int
	Reason string
}

// Build builds one job payload (payload.js build()). It returns the
// payload as a JSON-ready map; the caller marshals it compactly for the
// prompt and size-checks it before billing.
func Build(S map[string]any, opts BuildOptions) (map[string]any, error) {
	if opts.Handle == "" {
		return nil, fmt.Errorf("payload.build: opts.Handle is required")
	}
	if S == nil {
		S = map[string]any{}
	}
	now := opts.Now
	if now.IsZero() {
		now = time.Now()
	}
	coachBlock := dmap(S["coach"])
	if coachBlock == nil {
		coachBlock = map[string]any{}
	}
	var profile map[string]any
	if opts.Intake != nil {
		profile = opts.Intake
	} else if p := dmap(coachBlock["profile"]); p != nil {
		profile = p
	}
	custom := customOf(S)
	kind := opts.Kind
	if !containsStr(Tasks, kind) {
		kind = "create"
	}

	p := map[string]any{
		"coach_contract": Contract,
		"task":           kind,
		"meta": map[string]any{
			"profile":     opts.Handle,
			"lang":        firstNonEmpty(langTag(opts.Lang), strOrDefault(dword(S["lang"], 16), "en")),
			"unit":        strOrDefault(dword(S["unit"], 8), "kg"),
			"effortScale": effortOf(S),
			"warmups":     warmupsOf(S),
			"today":       isoDay(now),
		},
		"coachProfile": cleanProfile(profile),
		"plan":         cleanPlan(S, now),
	}

	// The newer picture (context.js): each only when there is something in
	// it; a debrief reads one session and gets none of it.
	if kind != "debrief" {
		if muscles := MuscleLoad(S, now); len(muscles) > 0 && kind != "create" {
			p["muscles"] = muscles
		}
		if gym := GymOf(S); gym != nil {
			p["gym"] = gym
		}
		if kind == "review" || kind == "ask" {
			if challenges := ChallengesOf(S, now); challenges != nil {
				p["challenges"] = challenges
			}
		}
	}
	// The switchable categories (categories.js): a review and a question
	// read them; each only when its switch is on and there is something.
	if kind == "review" || kind == "ask" {
		share := shareOf(coachBlock)
		if share["records"] {
			if r := RecordsOf(S, now); len(r) > 0 {
				p["records"] = r
			}
		}
		if share["measurements"] {
			if m := MeasurementsOf(S, now); len(m) > 0 {
				p["measurements"] = m
			}
		}
		if share["health"] {
			if h := HealthOf(S, now, nil); h != nil {
				p["health"] = h
			}
		}
		if rot := RotationOf(S); rot != nil {
			p["rotation"] = rot
		}
	}

	coachProfile, _ := p["coachProfile"].(map[string]any)
	if coachProfile != nil {
		eq, _ := coachProfile["equipment"].([]any)
		if len(eq) == 0 {
			coachProfile["equipment"] = cleanProfile(map[string]any{"equipment": activeEquipment(S)})["equipment"]
		}
	}
	if machines := gymMachines(S); machines != nil {
		p["machines"] = machines
	}
	if ownsNoDumbbells(S) {
		p["noDumbbells"] = true
		if coachProfile != nil {
			eq, _ := coachProfile["equipment"].([]any)
			var kept []any
			for _, e := range eq {
				if s, ok := e.(string); ok && !strings.EqualFold(s, "dumbbell") {
					kept = append(kept, s)
				}
			}
			coachProfile["equipment"] = kept
		}
	}

	// What the user already turned down, so the coach does not re-propose
	// it without new evidence (FR-26). Summaries only, the last 15.
	var declined []any
	for _, e := range dlist(coachBlock["log"]) {
		em := dmap(e)
		if em == nil {
			continue
		}
		if k, _ := em["kind"].(string); k == "adapt" {
			continue
		}
		for _, d := range dlist(em["decisions"]) {
			dm := dmap(d)
			if dm == nil {
				continue
			}
			if status, _ := dm["status"].(string); status == "rejected" {
				declined = append(declined, map[string]any{
					"type": dword(dm["type"], ProfileWordMax),
					"why":  dtext(dm["why"], profileTextMax["notes"]),
				})
			}
		}
	}
	if len(declined) > 15 {
		declined = declined[len(declined)-15:]
	}
	if len(declined) > 0 {
		p["previouslyDeclined"] = declined
	}

	equipmentOfProfile := func() []string {
		if coachProfile == nil {
			return nil
		}
		eq, _ := coachProfile["equipment"].([]any)
		var out []string
		for _, e := range eq {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}

	switch kind {
	case "debrief":
		{
			w, wIdx := findWorkoutIdx(S, opts.WorkoutID)
			if w != nil {
				var all []map[string]any
				for _, x := range dlist(S["workouts"]) {
					if m := dmap(x); m != nil && dday(m["d"]) != "" {
						all = append(all, m)
					}
				}
				idx := wIdx
				wName := dstrOr(w["name"])
				var previous []map[string]any
				if idx >= 0 && wName != "" {
					for _, x := range all[:idx] {
						if dstrOr(x["name"]) == wName {
							previous = append(previous, x)
						}
					}
					previous = tail(previous, 3)
				}
				session := cleanWorkout(w, custom)
				if id := w["id"]; id != nil {
					session["id"] = dident(id)
				} else {
					session["id"] = nil
				}
				p["session"] = session
				prevOut := []any{}
				for _, x := range previous {
					prevOut = append(prevOut, cleanWorkout(x, custom))
				}
				p["previous"] = prevOut
				inSession := map[string]bool{}
				for _, en := range dlist(w["entries"]) {
					inSession[dstrOr(dmap(en)["id"])] = true
				}
				agg := aggregates(S, []any{w})
				var keptEx []any
				for _, e := range dlist(agg["exercises"]) {
					if id := dstrOr(dmap(e)["id"]); inSession[id] {
						keptEx = append(keptEx, e)
					}
				}
				agg["exercises"] = keptEx
				p["aggregates"] = agg
				on := dday(w["d"])
				bw := map[string]any{"goal": num(S["targetW"])}
				if d := dailyOf(S); d != nil {
					for k, v := range d {
						bw[k] = v
					}
				}
				bw["series"] = []any{}
				if on != "" {
					since := parseDayOrNow(on).AddDate(0, 0, -28)
					bw["series"] = weighIns(S, isoDay(since), on)
				}
				p["bodyweight"] = bw
			} else {
				p["session"] = nil
				p["previous"] = []any{}
			}
		}
	case "ask":
		{
			p["question"] = cutRunes(opts.Note, MaxNoteChars)
			workouts := tail(dlist(S["workouts"]), AskSessions)
			detailFrom := maxInt(0, len(workouts)-FullDetailSessions)
			p["window"] = workoutWindow(workouts, detailFrom, custom)
			p["aggregates"] = aggregates(S, workouts)
			if today := cleanToday(opts.Today, custom); today != nil {
				p["today"] = today
			}
			since := now.AddDate(0, 0, -28)
			bw := map[string]any{"goal": num(S["targetW"])}
			if d := dailyOf(S); d != nil {
				for k, v := range d {
					bw[k] = v
				}
			}
			bw["series"] = weighIns(S, isoDay(since), "")
			p["bodyweight"] = bw
			eq := equipmentOfProfile()
			if asksForBodyweight(opts.Note) {
				eq = []string{"body weight"}
			}
			p["library"] = LibrarySlice(S, eq, librarySliceOptions{
				Keep:  trainedIDs(S, workouts),
				Max:   AskLibrary,
				Focus: focusTexts(coachProfile, opts.Note),
			})
		}
	case "adapt":
		{
			today := cleanToday(opts.Today, custom)
			var entries []any
			if today != nil {
				for i, en := range dlist(today["entries"]) {
					em := dmap(en)
					if em == nil {
						continue
					}
					withIdx := map[string]any{"i": i}
					for k, v := range em {
						withIdx[k] = v
					}
					entries = append(entries, withIdx)
				}
				today["entries"] = entries
			}
			p["today"] = today
			p["focus"] = nil
			if today != nil && opts.Focus != nil {
				at := opts.Focus.Entry
				if at >= 0 && at < len(entries) {
					em := dmap(entries[at])
					if em != nil {
						reason := "other"
						if containsStr(AdaptReasons, opts.Focus.Reason) {
							reason = opts.Focus.Reason
						}
						p["focus"] = map[string]any{
							"entry": at, "exId": em["id"], "name": em["name"], "reason": reason,
						}
					}
				}
			}
			if opts.Note != "" {
				p["userNote"] = cutRunes(opts.Note, MaxNoteChars)
			}
			recent := tail(dlist(S["workouts"]), AdaptRecent)
			compact := []any{}
			for _, w := range recent {
				compact = append(compact, compactWorkout(dmap(w), custom))
			}
			p["window"] = map[string]any{"workouts": compact}
			eq := equipmentOfProfile()
			if len(eq) == 0 {
				if gym := dmap(p["gym"]); gym != nil {
					eq = strListOf(gym["equipment"])
				}
			}
			var keep []string
			if today != nil {
				for _, en := range dlist(today["entries"]) {
					if id, ok := dmap(en)["id"].(string); ok {
						keep = append(keep, id)
					}
				}
			}
			focusID := ""
			if fm, ok := p["focus"].(map[string]any); ok {
				focusID = dstrOr(fm["exId"])
			}
			p["library"] = SwapSlice(S, eq, focusID, keep, 36)
		}
	case "review":
		{
			lastReview := dmap(coachBlock["lastReview"])
			workouts := reviewWindow(S, lastReview["at"], now)
			detailFrom := maxInt(0, len(workouts)-FullDetailSessions)
			p["window"] = workoutWindow(workouts, detailFrom, custom)
			p["aggregates"] = aggregates(S, workouts)
			from := ""
			if len(workouts) > 0 {
				from = mDay(workouts[0])
			}
			bw := map[string]any{"goal": num(S["targetW"])}
			if d := dailyOf(S); d != nil {
				for k, v := range d {
					bw[k] = v
				}
			}
			bw["series"] = weighIns(S, from, "")
			p["bodyweight"] = bw
			if opts.Note != "" {
				p["userNote"] = cutRunes(opts.Note, MaxNoteChars)
			}
			p["library"] = LibrarySlice(S, equipmentOfProfile(), librarySliceOptions{
				Keep:  trainedIDs(S, workouts),
				Max:   60,
				Fresh: ReviewFresh,
				Focus: focusTexts(coachProfile, opts.Note),
			})
		}
	default:
		{ // create (and refine)
			p["library"] = LibrarySlice(S, equipmentOfProfile(), librarySliceOptions{
				Keep:  trainedIDs(S, dlist(S["workouts"])),
				Focus: focusTexts(coachProfile, opts.Refine),
			})
			// Creation for a returning user: what they have actually handled,
			// so proposed baselines start from evidence rather than optimism.
			best := map[string]float64{}
			var bestOrder []string
			for _, w := range dlist(S["workouts"]) {
				for _, en := range dlist(dmap(w)["entries"]) {
					e := dmap(en)
					if e == nil {
						continue
					}
					id := dstrOr(e["id"])
					for _, s := range dlist(e["sets"]) {
						sm := dmap(s)
						if sm == nil {
							continue
						}
						d, _ := sm["done"].(bool)
						wv := dnumOr(sm["w"], 0)
						if d && wv > 0 && !isWarmupSet(sm) {
							if _, seen := best[id]; !seen {
								bestOrder = append(bestOrder, id)
							}
							if wv > best[id] {
								best[id] = wv
							}
						}
					}
				}
			}
			if len(bestOrder) > 0 {
				var workingWeights []any
				for _, id := range bestOrder {
					workingWeights = append(workingWeights, map[string]any{
						"id": dident(id), "name": nameOf(id, custom), "best": best[id],
					})
				}
				since := ""
				if ws := dlist(S["workouts"]); len(ws) > 0 {
					since = mDay(ws[0])
				}
				p["history"] = map[string]any{
					"sessions":       len(dlist(S["workouts"])),
					"since":          since,
					"workingWeights": workingWeights,
				}
			}
			if opts.Refine != "" && opts.Previous != nil {
				p["refine"] = map[string]any{"text": cutRunes(opts.Refine, MaxNoteChars), "previous": opts.Previous}
			} else if opts.Refine != "" {
				p["userNote"] = cutRunes(opts.Refine, MaxNoteChars)
			}
		}
	}

	if kind != "debrief" && kind != "adapt" {
		if said := conversation(coachBlock, opts.Note, opts.Refine); len(said) > 0 {
			p["conversation"] = said
		}
	}
	return p, nil
}

func workoutWindow(workouts []any, detailFrom int, custom map[string]map[string]any) map[string]any {
	list := []any{}
	for i, w := range workouts {
		wm := dmap(w)
		if wm == nil {
			continue
		}
		if i >= detailFrom {
			list = append(list, cleanWorkout(wm, custom))
		} else {
			list = append(list, compactWorkout(wm, custom))
		}
	}
	from := ""
	to := ""
	if len(workouts) > 0 {
		from = mDay(workouts[0])
		to = mDay(workouts[len(workouts)-1])
	}
	return map[string]any{"from": from, "to": to, "workouts": list}
}

func warmupsOf(S map[string]any) string {
	if s, _ := S["warmupAuto"].(string); s == "compounds" || s == "all" {
		return s
	}
	return "off"
}

func shareOf(coachBlock map[string]any) map[string]bool {
	set := dmap(coachBlock["share"])
	out := map[string]bool{"records": true, "measurements": true, "health": false}
	for id := range out {
		if v, ok := set[id].(bool); ok {
			out[id] = v
		}
	}
	return out
}

// trainedIDs: every exercise id the plan names or the given workouts
// logged — the ones a proposal has to be able to refer to.
func trainedIDs(S map[string]any, workouts []any) []string {
	seen := map[string]bool{}
	var out []string
	add := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	for _, r := range dlist(S["routines"]) {
		for _, e := range dlist(dmap(r)["ex"]) {
			add(dstrOr(dmap(e)["id"]))
		}
	}
	for _, w := range workouts {
		for _, en := range dlist(dmap(w)["entries"]) {
			add(dstrOr(dmap(en)["id"]))
		}
	}
	return out
}

// focusTexts: what the person said they want more of — the note or refine
// text and the profile's goal and likes.
func focusTexts(profile map[string]any, said string) []string {
	var out []string
	if said != "" {
		out = append(out, said)
	}
	if profile != nil {
		for _, k := range []string{"goal", "likes", "notes"} {
			if s, ok := profile[k].(string); ok && s != "" {
				out = append(out, s)
			}
		}
	}
	return out
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

func strOrDefault(v any, def string) string {
	if s, ok := v.(string); ok && s != "" {
		return s
	}
	return def
}

func parseDayOrNow(day string) time.Time {
	if t, err := time.Parse("2006-01-02", day); err == nil {
		return t
	}
	return time.Now()
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
