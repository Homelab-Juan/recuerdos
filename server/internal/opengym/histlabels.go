// The lines a set and a plan read as (frontend/src/lib/history/labels.ts):
// one logged set ("87.5×8", "L 15×8 · R 15×7", "20 min @ 8 km/h"), what a
// plan asks for per set ("3 × 8–12"), and a planned exercise's one-line
// summary ("3 × 10 · 60 kg"). The tools return these verbatim — the set
// labels of get_workout and the summaries of get_routine and preview_session
// are built here, so a ported label reads exactly as the app's screens read
// it.
//
// The rows and configs are the document's own maps (any/map[string]any),
// numbers through num0/numStrict, strings through str — the same loose read
// the rest of the package takes, because a stored row may carry any of the
// shapes an older build wrote.
package opengym

import (
	"math"
	"strings"
)

/* ---------- setLabel ---------- */

// setLabel is history/labels.ts setLabel: the one-line summary of a logged
// set, bidi-isolated (lib/bidi.js isoRun — in Arabic and Persian the whole
// label is one isolated run; in English isoRun is the identity). `id` is the
// caller's when the config does not carry one; `cfg` nil keeps the id-only
// reading (an older set's own fields then say what it was); `speedUnit` is
// the profile's ("" reads km/h); `wUnit` ('kg' or 'lb', "" for none) is
// written next to every weight and spaces it from the reps, "87.5 kg × 8".
func setLabel(id string, s any, cfg map[string]any, speedUnit, wUnit string) string {
	return isoRun(setLabelText(id, s, cfg, speedUnit, wUnit))
}

func setLabelText(id string, s any, cfg map[string]any, speedUnit, wUnit string) string {
	// The id is the caller's when the config does not carry one: a freestyle
	// target is built without it, and modeOf would then fall back to 'reps'
	// and print a run as "0×0".
	c := cfg
	if c == nil {
		c = map[string]any{"id": id}
	} else {
		c = copyMap(cfg)
		if c["id"] == nil {
			c["id"] = id
		}
	}
	sm := objOf(s)
	mode := modeOf(c)
	// A set saved by an older build carries no target with it; the set's own
	// fields still say what it was — seconds for a timed set, minutes for
	// cardio — so those are not read back as "0 reps".
	if cfg == nil && !(num0(sm["r"]) > 0) {
		if num0(sm["min"]) > 0 || num0(sm["speed"]) > 0 {
			mode = modeCardio
		} else if num0(sm["sec"]) > 0 {
			mode = modeTime
		} else if num0(sm["m"]) > 0 {
			mode = modeDistance
		}
	}
	// A target with no mode of its own takes it from the exercise, and an
	// exercise can change: a custom one moved to Cardio after months of rep
	// sets read them all as "0 min @ 0 km/h", next to the volume those same
	// sets still count. A set with reps and nothing cardio was a rep set.
	if !hasExplicitMode(cfg) && mode != modeReps && num0(sm["r"]) > 0 &&
		!(num0(sm["min"]) > 0 || num0(sm["speed"]) > 0 || num0(sm["sec"]) > 0) {
		mode = modeReps
	}
	// A set logged in metres reads as one even where the target says nothing
	// of it.
	if !hasExplicitMode(cfg) && num0(sm["m"]) > 0 && !(num0(sm["r"]) > 0) && !(num0(sm["sec"]) > 0) {
		mode = modeDistance
	}
	// A treadmill grade rides along when the set has one (lib/incline.js); a
	// flat set reads as it did.
	// A set logged by its distance (#887, lib/distance.js) reads as the
	// distance and the pace.
	if mode == modeCardio && num0(sm["km"]) > 0 {
		du := "km"
		if speedUnit == "mph" {
			du = "mi"
		}
		parts := []string{numString(num0(sm["min"])) + " min", fmtDist(num0(sm["km"]), du)}
		if p := fmtPace(sm, du); p != "" {
			parts = append(parts, p)
		}
		return strings.Join(parts, " · ") + tiltTail(sm)
	}
	if mode == modeCardio {
		return numString(num0(sm["min"])) + " min @ " + fmtSpeed(num0(sm["speed"]), speedUnit) + tiltTail(sm)
	}
	// A set taken to failure carries its "F" behind the numbers, the mark
	// lifting logs use for it; the history, the text export and the set menu
	// all read it from here.
	fail := ""
	if isFailureSet(sm) {
		fail = " " + t("F")
	}
	// Hold each rep (lib/rep-hold.ts): " · hold 5 s" after a rep set done
	// with one, the set's own or the plan's it was logged under. A warm-up is
	// not held; a set without a hold reads as before.
	hold := ""
	if mode == modeReps && !isWarmupRow(sm) {
		hold = holdTail(repHoldOf(c, sm))
	}
	amount := func(w float64) string {
		if wUnit != "" {
			return fmtNum(w) + " " + wUnit
		}
		return fmtNum(w)
	}
	if mode == modeTime {
		if num0(sm["w"]) > 0 {
			return fmtSec(sm["sec"]) + " · " + amount(num0(sm["w"])) + fail
		}
		return fmtSec(sm["sec"]) + fail
	}
	// A carry or a sled (Reddit, #1011): the distance, then the load,
	// "40 m · 32".
	if mode == modeDistance {
		if num0(sm["w"]) > 0 {
			return fmtMetres(sm["m"]) + " · " + amount(num0(sm["w"])) + fail
		}
		return fmtMetres(sm["m"]) + fail
	}
	bw := isBw(c)
	// A dumbbell weight that says what it means (lib/dumbbells.js, issue
	// #474) says it here too: "20 each × 8" is one 20 in each hand, "40 total
	// × 8" both together. Spaced like the "+10 × 12" of added weight, since
	// the number is no longer the whole load on its own. As entered, and a
	// one-arm exercise (one bell, so both meanings are the same number), read
	// as they always did.
	meaning := ""
	if !bw && bellsIn(c) == 2 {
		meaning = string(dbLoadOf(c["dbLoad"]))
	}
	load := func(w float64, reps string) string {
		if bw {
			pre := ""
			if w > 0 {
				pre = "+" + amount(w) + " × "
			}
			return ltrRun(pre + reps)
		}
		if meaning == "each" {
			return tA("{0} each", amount(w)) + " × " + reps
		}
		if meaning == "total" {
			return tA("{0} total", amount(w)) + " × " + reps
		}
		if wUnit != "" {
			return ltrRun(amount(w) + " × " + reps)
		}
		return ltrRun(fmtNum(w) + "×" + reps)
	}
	// A rest-pause set's reps read as its bursts, "60×10+4+2" (burstRepsOf).
	repsOf := func(side map[string]any) string { return burstRepsOf(side, c) }
	// One side's "weight×reps" (or bodyweight "reps" / "+belt × reps"), the
	// same shape a whole straight set reads as — reused for each side of a
	// unilateral set below. A drop-set's drops follow it ("100×8 ↘ 80×6"):
	// the volume of the workout counts them, so the list has to show them, or
	// the total includes weight nobody can see where it came from.
	oneSide := func(side map[string]any) string {
		var b strings.Builder
		b.WriteString(load(num0(side["w"]), repsOf(side)))
		for _, dItem := range dropsOf(side) {
			d := objOf(dItem)
			if d == nil || !(num0(d["r"]) > 0) {
				continue
			}
			b.WriteString(" ↘ " + load(num0(d["w"]), numString(num0(d["r"]))))
		}
		return b.String()
	}
	// A unilateral set logged per side (issue #60) reads "L 15×8 · R 15×7" —
	// the asymmetry is the whole point, so both sides are shown rather than a
	// single combined total. An unfinished side of a half-done set reads "–".
	if isSideSet(sm) {
		sidesM := objOf(sm["sides"])
		if sidesM == nil {
			sidesM = map[string]any{}
		}
		lSide, rSide := objOf(sidesM["L"]), objOf(sidesM["R"])
		partial := lSide["done"] != rSide["done"]
		var parts []string
		for _, key := range []string{"L", "R"} {
			side := objOf(sidesM[key])
			if side == nil {
				side = map[string]any{}
			}
			body := "–"
			if !(partial && !jsTruth(side["done"])) {
				body = oneSide(side) + effortTail(side)
			}
			parts = append(parts, t(key)+" "+body)
		}
		out := strings.Join(parts, " · ")
		if bands := setBandsOf(sm); len(bands) > 0 {
			out += " · " + bandText(bands, nil)
		}
		return out + fail + hold
	}
	// Bands (lib/bands.js, Reddit): "15 × Red + Yellow", or "20×15 + Red"
	// with a weight as well.
	if bands := setBandsOf(sm); len(bands) > 0 {
		names := bandText(bands, nil)
		if num0(sm["w"]) > 0 && !bw {
			return load(num0(sm["w"]), repsOf(sm)) + " + " + names + fail + effortTail(sm) + hold
		}
		return repsOf(sm) + " × " + names + fail + effortTail(sm) + hold
	}
	// Bodyweight reads as what you did — "12", or "+10 × 12" once there is a
	// belt involved — rather than "0×12", which says a set was performed with
	// no weight and means nothing.
	return oneSide(sm) + fail + effortTail(sm) + hold
}

// hasExplicitMode: the app's EXPLICIT_MODES — whether a config carries one
// of the four mode values itself (a target with no mode of its own takes it
// from the exercise).
func hasExplicitMode(cfg map[string]any) bool {
	if cfg == nil {
		return false
	}
	switch str(cfg["mode"]) {
	case modeReps, modeTime, modeCardio, modeDistance:
		return true
	}
	return false
}

// tiltTail: " · 10% incline" / " · Level 3" — the grade and level a cardio
// set or plan carries (lib/incline.js); a flat one reads as it did.
func tiltTail(m map[string]any) string {
	var b strings.Builder
	if hasIncline(m) {
		b.WriteString(" · " + tA("{0}% incline", fmtNum(num0(m["incline"]))))
	}
	if hasLevel(m) {
		b.WriteString(" · " + tA("Level {0}", fmtNum(num0(m["level"]))))
	}
	return b.String()
}

// burstRepsOf is history/labels.ts burstRepsOf: a set's reps as its label
// writes them — a rest-pause set's bursts, "8+4+2+1+1", a cluster's
// mini-sets, and any other set its plain count. The row's own `r` is the
// total either way; a planned set's bursts already add up to it, while
// bursts added live sit on top of the activation set, which is then whatever
// the total leaves over. Bursts that do not fit the total are not shown. A
// planned set has no activation set in front of its bursts, so when its
// total was raised by hand the leftover is not one: such a set reads as its
// plain total. The target (`cfg`) says whether the exercise plans
// rest-pause; a row added to it and given bursts live can only be told apart
// by that, and reads as its plain total too, which is still what was lifted.
func burstRepsOf(side map[string]any, cfg map[string]any) string {
	planned := false
	if cfg != nil {
		if intm := objOf(cfg["intensifier"]); intm != nil {
			switch str(intm["type"]) {
			case "restpause", "cluster":
				planned = true
			}
		}
	}
	if side == nil {
		side = map[string]any{}
	}
	reps := num0(side["r"])
	var bursts []float64
	for _, bItem := range clustersOf(side) {
		if b := objOf(bItem); b != nil {
			if r := num0(b["r"]); r > 0 {
				bursts = append(bursts, r)
			}
		}
	}
	sum := 0.0
	for _, r := range bursts {
		sum += r
	}
	// A row planned since 1.4.6 carries its activation set in `r` (`act`,
	// #1252), so what the bursts leave over is that set, however it was
	// edited.
	if len(bursts) == 0 || sum > reps || (planned && side["act"] != true && sum != reps) {
		return numString(reps)
	}
	if reps > sum {
		out := []string{numString(reps - sum)}
		for _, r := range bursts {
			out = append(out, numString(r))
		}
		return strings.Join(out, "+")
	}
	out := make([]string, 0, len(bursts))
	for _, r := range bursts {
		out = append(out, numString(r))
	}
	return strings.Join(out, "+")
}

// holdTail is history/labels.ts holdTail: " · hold 5 s" for a hold of that
// many seconds, "" for none.
func holdTail(sec float64) string {
	if sec > 0 {
		return " · " + tA("hold {0} s", sec)
	}
	return ""
}

/* ---------- setsRepsOf / exLine ---------- */

// hasRange: a double-progression range is stored as its top (`reps`) and its
// bottom (`repsMin`), and reads as the range it is: "8–12". Printing the top
// alone made "Reps from 10, up to 15" read as "2 × 15" in the plan and then
// open at 10.
func hasRange(cfg map[string]any) bool {
	return num0(cfg["repsMin"]) > 0 && num0(cfg["repsMin"]) < num0(cfg["reps"])
}

// cfgRepsOf reads a config's reps as its label writes them ("8–12" with a
// range, the bound otherwise); `fmtFn` formats each bound (a per-side split).
func cfgRepsOf(cfg map[string]any, fmtFn func(float64) string) string {
	if hasRange(cfg) {
		return fmtFn(num0(cfg["repsMin"])) + "–" + fmtFn(num0(cfg["reps"]))
	}
	return fmtFn(num0(cfg["reps"]))
}

// setsRepsOf is history/labels.ts setsRepsOf: "2 × 10", "3 × 8–12",
// "2 × 0:45" — what a plan asks for per set, without its load.
func setsRepsOf(cfg map[string]any) string {
	return isoRun(setsRepsText(cfg))
}

func setsRepsText(cfg map[string]any) string {
	mode := modeOf(cfg)
	n := num0(cfg["sets"])
	if n == 0 {
		n = 1
	}
	if mode == modeCardio {
		minutes := num0(cfg["min"])
		if minutes == 0 {
			minutes = 20
		}
		return numString(n) + " × " + numString(minutes) + " min"
	}
	if mode == modeTime {
		sec := num0(cfg["sec"])
		if sec == 0 {
			sec = 45
		}
		return numString(n) + " × " + fmtSec(sec)
	}
	if mode == modeDistance {
		m := num0(cfg["m"])
		if m == 0 {
			m = 20
		}
		return numString(n) + " × " + fmtMetres(m)
	}
	if isPyramid(cfg) {
		return pyramidLabel(listOf(cfg["pyramid"]))
	}
	// Triple progression's set range reads as a range too: "3–5 × 8–12".
	sets := numString(n)
	if num0(cfg["setsMax"]) > n {
		sets = numString(n) + "–" + numString(num0(cfg["setsMax"]))
	}
	return sets + " × " + cfgRepsOf(cfg, numString)
}

// tmAt is where a training-max rule stands for the line: the 5/3/1 week
// (0 to 3) and the accumulation phase, and the training max the next session
// builds on (`tm` in `tmU`), which the line reads over the slot's own when
// given. The tools read it straight off the session's stamps (progression.ts
// tmWeekFor / tmAtFor); wkNone is "the week is not known" — 5/3/1 then reads
// as its first week.
type tmAt struct {
	wk  int
	ph  string
	tm  float64
	tmU string
}

const wkNone = -1

// tmTargetOut is what a training-max rule's line reads: its text, the set
// count it holds, and one side's reps for a per-side split ("" when the sets
// differ or the rule has no split).
type tmTargetOut struct {
	text string
	sets float64
	side string
}

// isTmRule: the training-max rules (lib/training-max.ts) read straight off
// the slot — wendler or accumulation with a TM, the slot's own or the one
// the session derives.
func isTmRule(cfg map[string]any, at *tmAt) bool {
	prog := str(cfg["prog"])
	if prog != "wendler" && prog != "accumulation" {
		return false
	}
	if num0(cfg["tm"]) > 0 {
		return true
	}
	return at != nil && at.tm > 0
}

// tmTarget: a training-max rule decides its own sets and reps, so its line
// reads those, not the slot's leftovers: 5/3/1 the week of the cycle
// ("3 × 5+", "5 · 3 · 1+" in week 3, the "+" its as-many-as-you-can last
// set), the first week when the week is not known; accumulation its sets
// across the rep range it climbs ("3 × 8–12"), and intensification its heavy
// sets ("3 × 4").
func tmTarget(cfg map[string]any, at *tmAt) tmTargetOut {
	if at == nil {
		at = &tmAt{wk: wkNone}
	}
	stride := repStep(cfg)
	if str(cfg["prog"]) == "wendler" {
		wk := at.wk
		if wk < 0 || wk >= len(wendlerCycle) {
			wk = 0
		}
		week := wendlerCycle[wk]
		reps := make([]float64, len(week))
		for i, s := range week {
			reps[i] = s.Reps * stride
		}
		same := true
		for _, r := range reps {
			if r != reps[0] {
				same = false
				break
			}
		}
		mark := ""
		for _, s := range week {
			if s.Amrap {
				mark = "+"
				break
			}
		}
		if mark == "" {
			mark = failureSuffix(cfg, len(week))
		}
		text := strings.Join(numStringsOf(reps), " · ")
		if same {
			text = numString(float64(len(week))) + " × " + numString(reps[0])
		}
		out := tmTargetOut{text: text + mark, sets: float64(len(week))}
		if same {
			out.side = fmtNum(sideReps(reps[0]))
		}
		return out
	}
	if at.ph == "int" {
		p := tmParams(cfg)
		reps := p.IntReps * stride
		return tmTargetOut{
			text: numString(p.IntSets) + " × " + numString(reps) + failureSuffix(cfg, int(p.IntSets)),
			sets: p.IntSets,
			side: fmtNum(sideReps(reps)),
		}
	}
	// `Math.max(1, Math.round(Number(cfg.sets)) || 1)` — a missing, zero or
	// fractional-down count reads as one set.
	sets := math.Round(num0(cfg["sets"]))
	if sets < 1 {
		sets = 1
	}
	repsUpper := num0(cfg["reps"])
	if repsUpper == 0 {
		repsUpper = 12
	}
	rng := normalizeRepRange(repsUpper, num0(cfg["repsMin"]), stride)
	return tmTargetOut{
		text: numString(sets) + " × " + numString(rng.repsMin) + "–" + numString(rng.reps) + failureSuffix(cfg, int(sets)),
		sets: sets,
		side: fmtNum(sideReps(rng.repsMin)) + "–" + fmtNum(sideReps(rng.reps)),
	}
}

// tmTag: " · TM 100 kg" — in the unit the TM was stored in, else the line's.
func tmTag(cfg map[string]any, unit string, at *tmAt) string {
	tm := num0(cfg["tm"])
	tmU := str(cfg["tmU"])
	if at != nil && at.tm > 0 {
		tm, tmU = at.tm, at.tmU
	}
	u := unit
	if tmU == "kg" || tmU == "lb" {
		u = tmU
	}
	return " · " + ltrRun(tA("TM {0}", fmtNum(tm)+" "+u))
}

// entryPlanOut is what a workout entry's plan line reads: the plan with its
// failure mark, and a TM rule's own sets and TM.
type entryPlanOut struct {
	Text string
	Sets float64
	TM   bool
}

// entryPlan is history/labels.ts entryPlan: the plan an entry was built
// from, as the workout's plan line reads it — "3 × 12(+)", or a TM rule's
// "3 × 5+ · TM 100 kg" for the week or phase the session was stamped with.
// `planned` is the routine's numbers (progression.ts plannedOf), `target`
// the session's (it carries the slot's failure plan, its rule and the TM the
// session was built on). `sets` is what today's set count is held against.
// Without a failure plan or a TM the text is exactly setsRepsOf of the plan.
func entryPlan(planned, target map[string]any, mode, unit string) entryPlanOut {
	if planned == nil {
		planned = map[string]any{}
	}
	today := target
	if today == nil {
		today = map[string]any{}
	}
	// The routine's numbers over the session's: the session's reps and sets
	// are the rule's for today. A session stamped before `planned` kept a
	// carry's metres: today's, not the 20 m default. The spread writes every
	// key — a planned field the routine does not carry lands as nil, which is
	// how the app reads an absent number too.
	cfg := copyMap(today)
	cfg["sets"] = planned["sets"]
	cfg["reps"] = planned["reps"]
	cfg["repsMin"] = planned["repsMin"]
	cfg["setsMax"] = planned["setsMax"]
	cfg["sec"] = planned["sec"]
	if planned["m"] != nil {
		cfg["m"] = planned["m"]
	} else if mode == modeDistance && num0(today["m"]) > 0 {
		cfg["m"] = today["m"]
	} else {
		cfg["m"] = nil
	}
	cfg["weight"] = planned["weight"]
	cfg["mode"] = mode
	if mode == modeReps && isTmRule(cfg, nil) {
		at := &tmAt{wk: wkNone}
		if f, ok := numStrict(today["wk"]); ok && f == math.Trunc(f) && f >= 0 {
			at.wk = int(f)
		}
		at.ph = str(today["ph"])
		rule := tmTarget(cfg, at)
		return entryPlanOut{Text: isoRun(rule.text + tmTag(cfg, unit, at)), Sets: rule.sets, TM: true}
	}
	n := num0(cfg["sets"])
	if n == 0 {
		n = 1
	}
	count := n
	if num0(cfg["setsMax"]) > count {
		count = num0(cfg["setsMax"])
	}
	return entryPlanOut{Text: isoRun(setsRepsText(cfg) + failureSuffix(cfg, int(count))), Sets: n, TM: false}
}

// exLine is history/labels.ts exLine: the one-line summary of a planned
// exercise ("3 × 10 · 60 kg"), shared by the routine editor and the plan
// export so a mode is described the same way everywhere. `unit` is the
// profile's ('kg'/'lb'); `speedUnit` as setLabel; `at` is where a
// training-max rule stands (the 5/3/1 week of the next session) when the
// caller knows — without it 5/3/1 reads as its first week.
func exLine(cfg map[string]any, unit, speedUnit string, at *tmAt) string {
	return isoRun(exLineText(cfg, unit, speedUnit, at))
}

func exLineText(cfg map[string]any, unit, speedUnit string, at *tmAt) string {
	mode := modeOf(cfg)
	n := num0(cfg["sets"])
	if n == 0 {
		n = 1
	}
	// Added weight reads as added: "+10 kg" on a dip belt, "60 kg" on a
	// barbell. Back-off sets read as the sequence they open at:
	// "3 × 6 · 26 → 24 → 22 kg".
	weight := num0(cfg["weight"])
	backoff := 0.0
	if mode == modeReps && weight > 0 {
		backoff = backoffStepOf(cfg, unit)
	}
	// Or at a share of the top set, "100 → 85 → 85 kg", at reps of their own
	// when the plan names them: the numbers the workout builds
	// (session-start.js), so the row and the printout agree.
	pct := 0.0
	if backoff != 0 {
		pct = backoffPctOf(cfg)
	}
	pctReps := 0.0
	if pct != 0 && n > 1 {
		pctReps = backoffRepsOf(cfg)
	}
	var backoffLoads []float64
	if backoff != 0 {
		if pct != 0 {
			for k := 0; k < int(n); k++ {
				if k == 0 {
					backoffLoads = append(backoffLoads, weight)
				} else {
					backoffLoads = append(backoffLoads, backoffPctAt(weight, pct, backoff))
				}
			}
		} else {
			backoffLoads = backoffWeights(weight, int(n), backoff)
		}
	}
	// A pyramid keeps its own weight per set (the flat weight is only the
	// fallback for a set planned at 0), so the line reads those: one number
	// when they match, else the sequence, "–" for a set left to open at what
	// it lifted last time.
	var perSet []float64
	if mode == modeReps && isPyramid(cfg) {
		perSet = normalizePyramidWeight(cfg["pyramidWeight"], len(listOf(cfg["pyramid"])))
	}
	perSetLoad := ""
	if len(perSet) > 0 {
		prefix := ""
		if isBw(cfg) {
			prefix = "+"
		}
		same := true
		for _, w := range perSet {
			if w != perSet[0] {
				same = false
				break
			}
		}
		if same {
			perSetLoad = " · " + ltrRun(prefix+fmtNum(perSet[0])+" "+unit)
		} else {
			parts := make([]string, 0, len(perSet))
			for _, w := range perSet {
				if w > 0 {
					parts = append(parts, fmtNum(w))
				} else {
					parts = append(parts, "–")
				}
			}
			perSetLoad = " · " + ltrRun(prefix+strings.Join(parts, " → ")+" "+unit)
		}
	}
	// A training-max rule (5/3/1, accumulation/intensification) works every
	// set out of its TM, so the TM is the number the line has room for:
	// "3 × 5+ · TM 100 kg".
	var rule *tmTargetOut
	if mode == modeReps && isTmRule(cfg, at) {
		r := tmTarget(cfg, at)
		rule = &r
	}
	tm := ""
	if rule != nil {
		tm = tmTag(cfg, unit, at)
	}
	load := tm
	if load == "" {
		switch {
		case len(perSet) > 0:
			load = perSetLoad
		case weight == 0:
			load = ""
		case backoff != 0:
			parts := make([]string, 0, len(backoffLoads))
			for _, w := range backoffLoads {
				parts = append(parts, fmtNum(w))
			}
			prefix := ""
			if isBw(cfg) {
				prefix = "+"
			}
			load = " · " + ltrRun(prefix+strings.Join(parts, " → ")+" "+unit)
		default:
			prefix := ""
			if isBw(cfg) {
				prefix = "+"
			}
			load = " · " + ltrRun(prefix+fmtNum(weight)+" "+unit)
		}
	}
	if mode == modeCardio {
		minutes := num0(cfg["min"])
		if minutes == 0 {
			minutes = 20
		}
		speed := num0(cfg["speed"])
		if speed == 0 {
			speed = 8
		}
		return numString(n) + " × " + numString(minutes) + " min @ " + fmtSpeed(speed, speedUnit) + tiltTail(cfg)
	}
	// A timed hold has no rep count to spell a split out of ("8/side" below)
	// — "per side" says it happens twice, once each side (buildWorkSets),
	// rather than trying to divide a duration.
	// "+" after the reps (or the time) when every set goes to failure, "(+)"
	// when some do: the number is the least, not the end. Counted over the
	// most sets the plan can have.
	count := n
	if isPyramid(cfg) {
		count = float64(len(listOf(cfg["pyramid"])))
	} else if num0(cfg["setsMax"]) > count {
		count = num0(cfg["setsMax"])
	}
	// Back-off reps of their own read as the two parts they are:
	// "1 × 5 + 2 × 8".
	plain := setsRepsText(cfg)
	if pctReps != 0 && rule == nil && !isPyramid(cfg) && !(num0(cfg["setsMax"]) > n) {
		plain = "1 × " + cfgRepsOf(cfg, numString) + " + " + numString(n-1) + " × " + numString(pctReps)
	}
	target := plain + failureSuffix(cfg, int(count))
	if rule != nil {
		target = rule.text
	}
	target = isoRun(target)
	if mode == modeTime || mode == modeDistance {
		side := ""
		if isPerSide(cfg) {
			side = " · " + t("per side")
		}
		return target + load + side
	}
	// This is the line with room for it, so the split is spelled out:
	// "3 × 16 · 8/side". A TM rule's split is of its own reps, and only when
	// every set has the same.
	split := ""
	if isPerSide(cfg) {
		if rule != nil {
			if rule.side != "" {
				split = " · " + tA("{0}/side", rule.side)
			}
		} else {
			split = " · " + tA("{0}/side", cfgRepsOf(cfg, func(v float64) string { return fmtNum(sideReps(v)) }))
		}
	}
	// Hold each rep (lib/rep-hold.ts) comes last, "3 × 10 · hold 5 s": a line
	// without one is as it was.
	return target + load + split + holdTail(repHoldOf(cfg, nil))
}

// numStringsOf writes every number the way String() writes it.
func numStringsOf(vs []float64) []string {
	out := make([]string, 0, len(vs))
	for _, v := range vs {
		out = append(out, numString(v))
	}
	return out
}
