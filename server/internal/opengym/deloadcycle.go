// Deload weeks without a programme (1.4.5, gm-progress; deload-cycle.js). A
// programme has its own deload weeks (programmes.go); this is for everyone
// who just trains their routines: every N weeks one lighter week, or one
// suggested when the numbers (and, if you log it, how you feel) say so.
//
//	S.deloadCycle = { every: 4..12 | 0, from: weekKey, auto: true,
//	                  shift: [weekKey], extra: [weekKey], skip: [weekKey],
//	                  dismissed: weekKey }
//
//	every      a deload every N weeks; 0 or no key: none on a schedule
//	from       the week the count starts at (format.js weekKey, the profile's
//	           week start): the deloads are the weeks from + N−1, from + 2N−1, …
//	auto       suggest one when the signals say so (on unless false)
//	shift      scheduled deload weeks pushed back a week
//	extra      weeks made a deload by hand or by saying yes to a suggestion
//	skip       weeks taken back out (any kind), from the Home card
//	dismissed  the week a suggestion was waved off
//
// WHAT A DELOAD WEEK DOES (sessionstart.go): every exercise of a routine
// trains with deloadSetShare of its work sets (at least one), the weight held
// where it was, and the session stays out of progression. A running programme
// wins: its own weeks decide, and this schedule waits.
//
// The suggestion half of the module (the daily-form hook, performanceTrend,
// formTrend, deloadSuggestion, nextDeloadWeek, lastDeloadWeek) is the Home
// card's; no MCP tool reads it, so it does not land here. Neither do the
// setters — the write surface has no deload-cycle tool.
package opengym

import (
	"math"
	"regexp"
	"sort"
	"time"
)

const (
	// everyMin/everyMax are deload-cycle.js EVERY_MIN and EVERY_MAX.
	everyMin = 3
	everyMax = 12
	// deloadSetShare is deload-cycle.js DELOAD_SET_SHARE: 40% fewer sets.
	deloadSetShare = 0.6
	// deloadListMax is deload-cycle.js LIST_MAX: every list in the setting is
	// capped.
	deloadListMax = 24
)

// deloadISORe is deload-cycle.js ISO.
var deloadISORe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// deloadMS is deload-cycle.js ms: an ISO date as the instant of its local
// (here: UTC) noon, so the day arithmetic never sees a DST edge.
func deloadMS(iso string) float64 {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return math.NaN()
	}
	return float64(t.UTC().Add(12 * time.Hour).UnixMilli())
}

// deloadISOAt is deload-cycle.js isoAt: an instant back as a date.
func deloadISOAt(ms float64) string {
	return time.UnixMilli(int64(ms)).UTC().Format("2006-01-02")
}

// plusWeeks is deload-cycle.js plusWeeks.
func plusWeeks(wk string, n int) string {
	return deloadISOAt(deloadMS(wk) + float64(n)*7*86400000)
}

// weeksBetweenDeload is deload-cycle.js weeksBetween.
func weeksBetweenDeload(a, b string) float64 {
	return jsRound((deloadMS(b) - deloadMS(a)) / (7 * 86400000))
}

// deloadISOList is deload-cycle.js list: the ISO dates of a list, deduped,
// sorted, at most LIST_MAX.
func deloadISOList(v any) []string {
	l := listOf(v)
	if l == nil {
		return nil
	}
	seen := map[string]bool{}
	out := []string{}
	for _, item := range l {
		s, ok := item.(string)
		if !ok || !deloadISORe.MatchString(s) || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	sort.Strings(out)
	if len(out) > deloadListMax {
		out = out[len(out)-deloadListMax:]
	}
	return out
}

// deloadCycle is deload-cycle.ts deloadCycleOf: S.deloadCycle cleaned, with
// every default filled in.
type deloadCycle struct {
	Every     float64
	From      string // "" when there is none
	Auto      bool
	Shift     []string
	Extra     []string
	Skip      []string
	Dismissed string // "" when there is none
}

func deloadCycleOf(S any) deloadCycle {
	c := objOf(objOf(S)["deloadCycle"])
	if c == nil {
		c = map[string]any{}
	}
	every := num0(c["every"])
	if every != jsRound(every) || every < everyMin || every > everyMax {
		every = 0
	}
	out := deloadCycle{Every: every, Auto: c["auto"] != false}
	if every > 0 && isISODate(c["from"]) {
		out.From = str(c["from"])
	}
	out.Shift = deloadISOList(c["shift"])
	out.Extra = deloadISOList(c["extra"])
	out.Skip = deloadISOList(c["skip"])
	if isISODate(c["dismissed"]) {
		out.Dismissed = str(c["dismissed"])
	}
	return out
}

// deloadWkOf is deload-cycle.js wkOf: the week key of an ISO date on the
// profile's week start.
func deloadWkOf(S any, iso string) string {
	return weekKey(iso, weekStartOf(S))
}

// deloadScheduled is deload-cycle.js scheduled: whether the week `wk` is on
// the every-N-weeks schedule.
func deloadScheduled(c deloadCycle, wk string) bool {
	if c.Every == 0 || c.From == "" || wk < c.From {
		return false
	}
	return math.Mod(weeksBetweenDeload(c.From, wk)+1, c.Every) == 0
}

// deloadWhy is deload-cycle.ts deloadWhy: whether the week `wk` (a week key)
// is a deload week, and why: "cycle" | "extra" | "" (JS null).
func deloadWhy(S any, wk string) string {
	c := deloadCycleOf(S)
	if containsString(c.Skip, wk) {
		return ""
	}
	if containsString(c.Extra, wk) {
		return "extra"
	}
	if deloadScheduled(c, wk) && !containsString(c.Shift, wk) {
		return "cycle"
	}
	prev := plusWeeks(wk, -1)
	if deloadScheduled(c, prev) && containsString(c.Shift, prev) {
		return "cycle"
	}
	return ""
}

// isDeloadDay is deload-cycle.ts isDeloadDay: whether `iso` falls in a deload
// week. A running programme's own weeks win.
func isDeloadDay(S any, iso string, programmeOn bool) bool {
	if programmeOn || !isISODate(iso) {
		return false
	}
	return deloadWhy(S, deloadWkOf(S, iso)) != ""
}

// deloadSets is deload-cycle.ts deloadSets: how many work sets a deload week
// keeps of `sets`.
func deloadSets(sets any) float64 {
	n := num0(sets)
	if n < 1 {
		n = 1
	}
	return math.Max(1, jsRound(n*deloadSetShare))
}
