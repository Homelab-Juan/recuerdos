// The floating coach week (`S.queue`): the week's sessions are an ordered
// list, and the first one not done yet is "today's session" on whatever day
// you next train. No weekday is attached to any of them — the weekday model
// (`S.week` / `S.dayPlan`) stays for the routines you plan yourself, and
// effectiveRoutineIds (history.go) puts the two side by side.
//
// Done rule, word for word with the app: a session is done when any FINISHED
// workout on that routine exists after the week was applied (`since`), or —
// when the pass is not strict — when it is dated inside the week (on or after
// `startsOn`, up to today) and its name names the routine at a ' + ' boundary
// (a merged session reads 'US W1 D1 + Core'). `S.active` is not in
// `S.workouts`, so a session in progress never counts.
package opengym

import (
	"sort"
	"time"
)

// readQueue is queue.ts queueOf's result: the raw queue with its ids cleaned
// (first valid occurrence of each id, only ids a routine still exists for)
// and startsOn filled in (missing = the day of the apply).
type readQueue struct {
	ids        []string
	since      float64
	startsOn   string
	label      string
	strict     bool
	rotationId string
}

// queueOf is queue.ts queueOf: the readable week, or nil for no queue, a
// malformed one, a strict pass without an apply time, or one with no session
// a routine still exists for. A bad shape reads as "no queue" rather than
// taking the whole read down with it.
func queueOf(S any) *readQueue {
	sm := objOf(S)
	q := objOf(sm["queue"])
	if q == nil {
		return nil
	}
	raw := listOf(q["ids"])
	if raw == nil {
		return nil
	}
	since := num0(q["since"])
	strict := jsStrictBool(q["strict"])
	if strict && !(since > 0) {
		return nil
	}
	var routines []map[string]any
	for _, item := range listOf(sm["routines"]) {
		if r := objOf(item); r != nil {
			routines = append(routines, r)
		}
	}
	exists := func(id string) bool {
		for _, r := range routines {
			if str(r["id"]) == id {
				return true
			}
		}
		return false
	}
	seen := map[string]bool{}
	var ids []string
	for _, item := range raw {
		id := str(item)
		if id == "" || seen[id] || !exists(id) {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil
	}
	startsOn := ""
	if s, ok := q["startsOn"].(string); ok {
		startsOn = s
	} else if since > 0 {
		startsOn = localIso(time.UnixMilli(int64(since)))
	}
	if startsOn == "" {
		return nil
	}
	rotationID, _ := q["rotationId"].(string)
	label, _ := q["label"].(string)
	return &readQueue{ids: ids, since: since, startsOn: startsOn, label: label, strict: strict, rotationId: rotationID}
}

// routineIdsOf is queue.ts routineIdsOf: the routines a workout trained, the
// plural list when it carries one, the legacy single id wrapped, else none.
func routineIdsOf(w any) []string {
	wm := objOf(w)
	if wm == nil {
		return nil
	}
	if list := listOf(wm["routineIds"]); list != nil {
		var out []string
		for _, item := range list {
			if s, ok := item.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	if s, ok := wm["routineId"].(string); ok && s != "" {
		return []string{s}
	}
	return nil
}

// namesRoutine is queue.ts namesRoutine: does this workout's name name this
// routine? A combined session joins its routines' names with ' + ', but a
// routine can itself be NAMED 'Push + Pull', so the name is looked for at a
// ' + ' boundary instead: whole, first, last or in the middle.
func namesRoutine(w any, name string) bool {
	if name == "" {
		return false
	}
	n := str(objOf(w)["name"])
	return n == name ||
		hasPrefix(n, name+" + ") ||
		hasSuffix(n, " + "+name) ||
		hasMiddle(n, " + "+name+" + ")
}

func hasPrefix(s, p string) bool { return len(s) >= len(p) && s[:len(p)] == p }
func hasSuffix(s, p string) bool { return len(s) >= len(p) && s[len(s)-len(p):] == p }
func hasMiddle(s, p string) bool {
	for i := 0; i+len(p) <= len(s); i++ {
		if s[i:i+len(p)] == p {
			return true
		}
	}
	return false
}

// countsFor is queue.ts countsFor: the DONE RULE for one workout and one
// session, as of `today`.
func countsFor(S any, q *readQueue, w any, id, today string) bool {
	found := false
	for _, rid := range routineIdsOf(w) {
		if rid == id {
			found = true
			break
		}
	}
	if !found {
		return false
	}
	if q.since > 0 && num0(objOf(w)["start"]) >= q.since {
		return true
	}
	if q.strict {
		return false
	}
	d := str(objOf(w)["d"])
	if d < q.startsOn || d > today {
		return false
	}
	name := ""
	for _, item := range listOf(objOf(S)["routines"]) {
		if r := objOf(item); r != nil && str(r["id"]) == id {
			name = str(r["name"])
			break
		}
	}
	return namesRoutine(w, name)
}

// isDone is queue.ts isDone: any finished workout in the log counts this
// session done.
func isDone(S any, q *readQueue, id, today string) bool {
	sm := objOf(S)
	if sm == nil {
		return false
	}
	for _, w := range listOf(sm["workouts"]) {
		if countsFor(S, q, w, id, today) {
			return true
		}
	}
	return false
}

// queueDone is queue.ts queueDone: the week's sessions already done as of
// `today`, in slot order. Nil without a queue.
func queueDone(S any, today string) []string {
	q := queueOf(S)
	if q == nil {
		return nil
	}
	var out []string
	for _, id := range q.ids {
		if isDone(S, q, id, today) {
			out = append(out, id)
		}
	}
	return out
}

// queueRemaining is queue.ts queueRemaining: the sessions still to do as of
// `today`, in slot order — the first is the next one. Nil without a queue.
func queueRemaining(S any, today string) []string {
	q := queueOf(S)
	if q == nil {
		return nil
	}
	var out []string
	for _, id := range q.ids {
		if !isDone(S, q, id, today) {
			out = append(out, id)
		}
	}
	return out
}

// queueOn is the one date the queue speaks for on a given today: today once
// the week has started, startsOn while it is still ahead.
func queueOn(q *readQueue, today string) string {
	if today > q.startsOn {
		return today
	}
	return q.startsOn
}

// pin is one active dated pin: a session given a day.
type pin struct {
	iso string
	id  string
}

// activePins is queue.ts activePins: dated picks naming a session still to
// do, dated today or later. A date given several routines pins every queue
// session in its list.
func activePins(S any, remaining []string, today string) []pin {
	var out []pin
	inRemaining := map[string]bool{}
	for _, id := range remaining {
		inRemaining[id] = true
	}
	for _, p := range dayPicks(S) {
		if p.iso < today {
			continue
		}
		for _, id := range p.ids {
			if inRemaining[id] {
				out = append(out, pin{iso: p.iso, id: id})
			}
		}
	}
	return out
}

// nextOn is queue.ts nextOn: the queue's session for the date `on` — the one
// pinned there, else the first undone one not pinned to another day. "" for
// none.
func nextOn(S any, remaining []string, on, today string) string {
	pins := activePins(S, remaining, today)
	for _, p := range pins {
		if p.iso == on {
			return p.id
		}
	}
	pinned := map[string]bool{}
	for _, p := range pins {
		pinned[p.id] = true
	}
	for _, id := range remaining {
		if !pinned[id] {
			return id
		}
	}
	return ""
}

// queueNext is queue.ts queueNext: the queue's answer for a date — the next
// undone session, on exactly one day: today, or startsOn while that is still
// ahead. Every other date gets "" (upstream null), so the calendar does not
// paint the same session onto every day.
func queueNext(S any, iso, today string) string {
	q := queueOf(S)
	if q == nil {
		return ""
	}
	on := queueOn(q, today)
	if iso != on {
		return ""
	}
	return nextOn(S, queueRemaining(S, today), on, today)
}

// queueLiveOn is queue.ts queueLiveOn: is `iso` the day the queue speaks
// for, with sessions still to do? True even when queueNext is "" there
// because every remaining session is pinned to another day: the planner's
// weekday pointers stay hidden behind the queue on that day whatever it
// answers.
func queueLiveOn(S any, iso, today string) bool {
	q := queueOf(S)
	return q != nil && iso == queueOn(q, today) && len(queueRemaining(S, today)) > 0
}

// pinState is queue.ts pinState: what a per-date override pointing at `id`
// on the date `iso` means for the queue as of `today` — "open" (the day
// trains the session), "done" (a fulfilled pin, to be read as no override),
// or "" (not a queue session, or no queue: the plain override rules apply).
// An empty `iso` (upstream's absent argument) is the rule for a pin before
// today: a done session's pin is fulfilled.
func pinState(S any, id, today, iso string) string {
	q := queueOf(S)
	if q == nil || id == "" {
		return ""
	}
	found := false
	for _, qid := range q.ids {
		if qid == id {
			found = true
			break
		}
	}
	if !found {
		return ""
	}
	if !isDone(S, q, id, today) {
		return "open"
	}
	if iso == "" || iso < today {
		return "done"
	}
	// Planned for today or later: fulfilled only by training it in that
	// day's own week, up to the day.
	sm := objOf(S)
	from := weekKey(iso, weekStartOf(sm))
	if sm == nil {
		return "done"
	}
	for _, w := range listOf(sm["workouts"]) {
		d := str(objOf(w)["d"])
		if d < from || d > iso {
			continue
		}
		for _, rid := range routineIdsOf(w) {
			if rid == id {
				return "done"
			}
		}
	}
	return "open"
}

// queueView is queue.ts queueView: everything Home's progress row shows,
// derived once. Nil without a queue.
func queueView(S any, today string) map[string]any {
	q := queueOf(S)
	if q == nil {
		return nil
	}
	sm := objOf(S)
	remaining := queueRemaining(S, today)
	inRemaining := map[string]bool{}
	for _, id := range remaining {
		inRemaining[id] = true
	}
	on := queueOn(q, today)
	next := nextOn(S, remaining, on, today)
	pins := activePins(S, remaining, today)
	sort.SliceStable(pins, func(i, j int) bool { return pins[i].iso < pins[j].iso })
	// A routine the planner has since retired keeps its id as the name —
	// better than a blank chip.
	nameOf := func(id string) string {
		for _, item := range listOf(sm["routines"]) {
			if r := objOf(item); r != nil && str(r["id"]) == id {
				if n := str(r["name"]); n != "" {
					return n
				}
			}
		}
		return id
	}
	items := make([]any, 0, len(q.ids))
	for _, id := range q.ids {
		var p *pin
		if id != next {
			for i := range pins {
				if pins[i].id == id && pins[i].iso != on {
					p = &pins[i]
					break
				}
			}
		}
		state := "later"
		switch {
		case !inRemaining[id]:
			state = "done"
		case id == next:
			state = "next"
		case p != nil:
			state = "pinned"
		}
		item := map[string]any{"id": id, "name": nameOf(id), "state": state}
		if p != nil {
			item["on"] = p.iso
		}
		items = append(items, item)
	}
	return map[string]any{
		"label":     q.label,
		"items":     items,
		"remaining": remaining,
		"complete":  len(remaining) == 0,
		"startsOn":  q.startsOn,
		"waiting":   today < q.startsOn,
	}
}

// weekTally is queue.ts weekTally: the streak card's fraction, done /
// planned, for the week `today` is in.
//
// Without a queue it is the calendar week's finished workouts over the
// weekdays that hold a plan of routines that still exist (a combined day is
// one day, one workout). With an active queue the coach week is the unit, and
// your own training counts beside it: `planned` is the queue's sessions plus
// the weekdays you plan yourself (a weekday whose routines the queue already
// covers adds nothing), and `done` is the queue's finished sessions plus this
// calendar week's workouts on top of them. A queue still ahead of its
// startsOn is next week's plan, so until then the card is the calendar-week
// count alone.
func weekTally(S any, today string) map[string]any {
	sm := objOf(S)
	ws := weekStartOf(sm)
	week := weekKey(today, ws)
	var thisWeek []any
	for _, w := range listOf(sm["workouts"]) {
		if weekKey(str(objOf(w)["d"]), ws) == week {
			thisWeek = append(thisWeek, w)
		}
	}
	q0 := queueOf(S)
	var q *readQueue
	if q0 != nil && today >= q0.startsOn {
		q = q0
	}
	inQueue := map[string]bool{}
	if q != nil {
		for _, id := range q.ids {
			inQueue[id] = true
		}
	}
	// A weekday counts as planned only for routines that still exist.
	// "Covered by the queue" is tested against the raw ids.
	unqueued := func(id string) bool { return q == nil || !inQueue[id] }
	// A routine of the loop this app runs has no weekday of its own.
	loop := loopIds(S)
	ownIds := func(v any) []string {
		var out []string
		for _, id := range idListOf(v) {
			if routineExists(sm, id) && unqueued(id) && !loop[id] {
				out = append(out, id)
			}
		}
		return out
	}
	ownDays := 0
	if weekMap := objOf(sm["week"]); weekMap != nil {
		isos := make([]string, 0, len(weekMap))
		for k := range weekMap {
			isos = append(isos, k)
		}
		sort.Strings(isos)
		for _, k := range isos {
			if len(ownIds(weekMap[k])) > 0 {
				ownDays++
			}
		}
	}
	if q == nil {
		return map[string]any{"done": len(thisWeek), "planned": ownDays}
	}
	// The workout that earns each session its credit is the earliest one the
	// DONE RULE accepts (by date, then start — a backfilled log is not always
	// in order); every other workout this week is training on top, and so is
	// a crediting workout's own half.
	credited := map[any]bool{}
	earliest := map[string]any{}
	type ord struct {
		d     string
		start float64
	}
	before := func(a, b ord) bool {
		if a.d != b.d {
			return a.d < b.d
		}
		return a.start < b.start
	}
	for _, id := range q.ids {
		var best any
		var bestOrd ord
		for _, w := range listOf(sm["workouts"]) {
			if !countsFor(S, q, w, id, today) {
				continue
			}
			o := ord{d: str(objOf(w)["d"]), start: num0(objOf(w)["start"])}
			if best == nil || before(o, bestOrd) {
				best, bestOrd = w, o
			}
		}
		if best != nil {
			credited[best] = true
			earliest[id] = best
		}
	}
	// Training on top stops at `today`, as the DONE RULE's name clause does.
	other := 0
	for _, w := range thisWeek {
		wm := objOf(w)
		if str(wm["d"]) > today {
			continue
		}
		if !credited[w] {
			other++
			continue
		}
		for _, rid := range routineIdsOf(w) {
			if unqueued(rid) {
				other++
				break
			}
		}
	}
	return map[string]any{"done": len(queueDone(S, today)) + other, "planned": len(q.ids) + ownDays}
}

// loopIds is queue.ts loopIds: the routines of the loop this app runs
// (`S.rotation`, lib/rotation.js), as a set; empty for a fixed week and for a
// planner's queue. The loop says when they are trained, so a weekday they
// were planned on before is no day of theirs (#1913). The whole sequence, not
// `S.queue.ids`: a loop with rest days runs one segment at a time, and rests
// with none running. Routines outside the loop keep their weekdays beside it.
func loopIds(S any) map[string]bool {
	sm := objOf(S)
	out := map[string]bool{}
	r := objOf(sm["rotation"])
	if r == nil {
		return out
	}
	rid := str(r["id"])
	seq := listOf(r["sequence"])
	if rid == "" || seq == nil {
		return out
	}
	q := queueOf(S)
	inCharge := false
	if q != nil {
		inCharge = q.rotationId == rid
	} else {
		m, _ := sm["scheduleMode"].(string)
		inCharge = m == "rotation"
	}
	if !inCharge {
		return out
	}
	for _, item := range seq {
		if s, ok := item.(string); ok && s != "" && s != "rest" {
			out[s] = true
		}
	}
	return out
}
