// Body weight in the volume of bodyweight lifts (#794), Settings → Units →
// "Count body weight in bodyweight lifts", off by default. A pull-up session
// otherwise reads 0 kg however many were done. Only volume follows the switch
// (history.js sessionVolume): records, e1RM and progression keep reading the
// logged load, so a weigh-in never turns into a fake record and an old pull-up
// stays comparable with today's.
//
// With it, bodyweight.js's bodyweightAt (the one rule every screen uses to
// read a weigh-in log at a moment) comes along, because bodyweightFor reads
// the session's own weight through it.
package opengym

import (
	"math"
	"regexp"
	"sort"
	"time"
)

// countsBodyweight is bw-load.js countsBodyweight: the switch on.
func countsBodyweight(S any) bool {
	sm := objOf(S)
	return sm != nil && sm["volumeBodyweight"] == true
}

// bodyLoad is bw-load.js bodyLoadOf's result: how much of your body weight a
// rep moves, and how the logged weight combines with it.
type bodyLoad struct {
	share    float64
	assisted bool
}

// bwSkipRE is bw-load.js SKIP: patterns that get nothing added.
var bwSkipRE = regexp.MustCompile(`(?i)stretch|form check|scapular|\bhold\b|\bassist(ed)?\b|\bbench\b|\bfloor\b|\bwall\b|reverse (push|dip)|handstand|\bpike\b`)

// bwPatterns is bw-load.js PATTERNS: the share of body weight one rep moves,
// by movement pattern matched on the name. First match wins.
var bwPatterns = []struct {
	re    *regexp.Regexp
	share float64
}{
	{regexp.MustCompile(`(?i)\b(pull[- ]?ups?|chin[- ]?ups?|muscle[- ]?ups?)\b`), 1},
	{regexp.MustCompile(`(?i)\bdips?\b`), 1},
	{regexp.MustCompile(`(?i)push[- ]?ups?.*\bknees?\b|\bknees?\b.*push[- ]?ups?`), 0.49},
	{regexp.MustCompile(`(?i)\bincline\b.*push[- ]?ups?`), 0.41},
	{regexp.MustCompile(`(?i)\bdecline\b.*push[- ]?ups?`), 0.74},
	{regexp.MustCompile(`(?i)push[- ]?ups?`), 0.64},
}

// bwBodyEq is bw-load.js BODY_EQ: equipment where the logged weight is on top
// of you (a belt, a vest) or there is none.
var bwBodyEq = map[string]bool{"body weight": true, "weighted": true, "suspension trainer": true, "rope": true}

// bwAssistRE is bw-load.js bodyLoadOf's plain-name strip.
var bwAssistRE = regexp.MustCompile(`(?i)\bassist(ed)?\b`)

// bodyLoadOf is bw-load.js bodyLoadOf: the share of body weight one rep of
// this exercise moves, and how the logged weight combines with it: `assisted`
// (an assistance machine, #232) takes the logged weight off, every other
// exercise adds it (a dip belt). Nil for exercises that get nothing added.
func bodyLoadOf(idOrEx any) *bodyLoad {
	ex, ok := exerciseOfID(idOrEx)
	if !ok || ex.BodyPart == "cardio" {
		return nil
	}
	name := ex.Name
	assisted := isAssisted(ex)
	if !assisted && (!bwBodyEq[ex.Equipment] || bwSkipRE.MatchString(name)) {
		return nil
	}
	// An assistance machine's name says "assisted"; only its pattern is read.
	plain := name
	if assisted {
		plain = bwAssistRE.ReplaceAllString(name, "")
		if bwSkipRE.MatchString(plain) {
			return nil
		}
	}
	for _, p := range bwPatterns {
		if p.re.MatchString(plain) {
			return &bodyLoad{share: p.share, assisted: assisted}
		}
	}
	return nil
}

// weighInPoint is weighInPoints' [t, w] pair.
type weighInPoint struct {
	t float64
	w float64
}

// weighInAt is bodyweight.js weighInAt: where a weigh-in day sits on a time
// axis. A day with timed weigh-ins sits at the time of the one its value comes
// from. Otherwise `t` is when it was typed, which is what a sync merge goes by;
// for a weigh-in logged for an earlier day that is not on its day, so it is
// put at noon of the day it is for instead.
func weighInAt(b any) int64 {
	bm := objOf(b)
	if bm == nil {
		return 0
	}
	if _, ok := bm["ins"].([]any); ok {
		target := num0(bm["w"])
		for _, r := range readingsOf(bm) {
			if num0(r["at"]) != 0 && num0(r["w"]) == target {
				return readingAt(str(bm["d"]), r["at"])
			}
		}
		return readingAt(str(bm["d"]), nil)
	}
	t := num0(bm["t"])
	if t > 0 && localIso(time.UnixMilli(int64(t))) == str(bm["d"]) {
		return int64(t)
	}
	return msOf(str(bm["d"]))
}

// weighInPoints is bodyweight.js weighInPoints: the log as [t, w] points,
// sorted by time. A reading carries its day (d) and maybe its moment (t); one
// with only a moment is read by it.
func weighInPoints(log []any) []weighInPoint {
	var pts []weighInPoint
	for _, item := range log {
		b := objOf(item)
		if b == nil {
			continue
		}
		hasD := str(b["d"]) != ""
		hasT := num0(b["t"]) > 0
		if !(hasD || hasT) || !(num0(b["w"]) > 0) {
			continue
		}
		var t float64
		if hasD {
			t = float64(weighInAt(b))
		} else {
			t = num0(b["t"])
		}
		if t != t {
			continue
		}
		pts = append(pts, weighInPoint{t: t, w: num0(b["w"])})
	}
	sort.SliceStable(pts, func(i, j int) bool { return pts[i].t < pts[j].t })
	return pts
}

// bodyweightAt is bodyweight.js bodyweightAt: body weight at a moment, from
// the weigh-in log — the one rule every screen uses (relative strength,
// strength levels, volume with body weight counted, the calorie estimate), so
// they never disagree about the same day.
//
//   - weighed in at that moment: that reading
//   - weigh-ins on both sides within maxGapDays: the straight line between the
//     last one before and the next one after, by time
//   - only one side within reach: the nearest reading on that side
//   - nothing within maxGapDays: false. Infinity always gets the nearest one.
func bodyweightAt(log []any, t float64, maxGapDays float64) (float64, bool) {
	if log == nil || t != t {
		return 0, false
	}
	pts := weighInPoints(log)
	if len(pts) == 0 {
		return 0, false
	}
	// The first reading after t, by halving.
	lo, hi := 0, len(pts)
	for lo < hi {
		mid := (lo + hi) / 2
		if pts[mid].t <= t {
			lo = mid + 1
		} else {
			hi = mid
		}
	}
	var before, after *weighInPoint
	if lo > 0 {
		before = &pts[lo-1]
	}
	if lo < len(pts) {
		after = &pts[lo]
	}
	limit := maxGapDays * 86400000
	var nearB, nearA *weighInPoint
	if before != nil && t-before.t <= limit {
		nearB = before
	}
	if after != nil && after.t-t <= limit {
		nearA = after
	}
	if nearB != nil && nearB.t == t {
		return nearB.w, true
	}
	if nearB != nil && nearA != nil {
		return nearB.w + (nearA.w-nearB.w)*((t-nearB.t)/(nearA.t-nearB.t)), true
	}
	if nearB != nil {
		return nearB.w, true
	}
	if nearA != nil {
		return nearA.w, true
	}
	return 0, false
}

// bodyweightFor is bw-load.js bodyweightFor: the body weight a session was
// done at: the one checked in for it (`w.bw`), else read off the weigh-in log
// at its start (between two weigh-ins, the line between them; else the nearest
// one, before or after, so a weigh-in synced late still lands on it). 0 with
// none.
func bodyweightFor(w, S any) float64 {
	wm := objOf(w)
	own := num0(wm["bw"])
	if own > 0 {
		return own
	}
	log := listOf(objOf(S)["bodyweight"])
	// When it started; a session with no start time sits at noon of its day, as
	// workoutAt has it. Between two weigh-ins, the line between them; else the
	// nearest, however far: a pull-up always moves something.
	dIso := str(wm["d"])
	at := num0(wm["start"])
	if wm["start"] == nil || at != at {
		at = float64(msOf(dIso))
	}
	if dIso == "" && (wm["start"] == nil || at != at) {
		// No start and no day: the newest weigh-in with one.
		var bestD string
		best := 0.0
		for _, item := range log {
			b := objOf(item)
			if b == nil || str(b["d"]) == "" || !(num0(b["w"]) > 0) {
				continue
			}
			if bestD == "" || str(b["d"]) >= bestD {
				bestD = str(b["d"])
				best = num0(b["w"])
			}
		}
		return best
	}
	v, _ := bodyweightAt(log, at, math.Inf(1))
	return v
}
