// apply.go — the apply layer (ADR 0026 D4): rewritten against the engine
// document this repo owns, ported from frontend/src/lib/coach.js
// (CHANGE_APPLY, mergePlan, markStale, snapshots) + plan-share.js
// (mergePlan/deleteRoutine) + programmes.js. Their coach UI retires; this
// is the other half of the propose→confirm loop.
//
// The server produces proposals; it never writes the state blob on the
// provider's behalf. Applying one is ordinary editing — snapshot, mutate
// the document, log — done atomically: a failure part-way through leaves
// the document exactly as it was, and the snapshot ring puts the plan back
// the way it was before the last applied change-set.
package coach

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

// ROUTINE_NAME_SEEN: the coach reads a routine's name cut at 80 characters
// (NAME_MAX), and the server copies that cut name into a rename's `before`.
// Compared whole, a longer name never matched, and every rename of it was
// shown as already overtaken by an edit.
const routineNameSeen = 80

/* ============================ staleness ============================ */

// currentOfValue: the plan's current value for whatever a change is about —
// what `before` is checked against (the frontend's currentValue). The
// undefined return means "structural: nothing to compare".
func currentOfValue(S map[string]any, c Change) (any, bool) {
	r := findRoutine(S, c.Target.RoutineID)
	var e map[string]any
	if c.Target.ExID != "" && r != nil {
		e = findEx(r, c.Target.ExID)
	}
	switch c.Type {
	case "sets", "reps", "repsMin", "repsMax", "sec", "inc":
		if e == nil {
			return nil, true
		}
		v, ok := e[c.Type]
		return v, ok
	case "exercise-prog":
		if e == nil {
			return nil, true
		}
		return e["prog"], true
	case "routine-prog":
		if r == nil {
			return nil, true
		}
		return r["prog"], true
	case "rename-routine":
		if r == nil || r["name"] == nil {
			return nil, true
		}
		return cutRunes(strOf(r["name"]), routineNameSeen), true
	case "week":
		week := dmap(S["week"])
		var list []any
		if c.Target.Weekday != nil && week != nil {
			list = dlist(week[strconv.Itoa(*c.Target.Weekday)])
		}
		return list, true
	case "warmup":
		if e == nil {
			return nil, true
		}
		return e["warmup"], true
	}
	return nil, false // structural changes have no single scalar to compare
}

func joinIDs(v any) string {
	var ids []string
	switch t := v.(type) {
	case []any:
		for _, x := range t {
			ids = append(ids, strOf(x))
		}
	case string:
		if t != "" {
			ids = append(ids, t)
		}
	}
	return strings.Join(ids, "+")
}

// MarkStale recomputes what can no longer be applied, against the live
// document. Two independent checks, because they fail differently: the
// whole proposal is stale when the plan has moved since it was computed,
// and an individual change is stale when the thing it names is gone or has
// already been changed by hand. A stale change is disabled, never silently
// skipped.
func MarkStale(proposal *Proposal, S map[string]any) *Proposal {
	if proposal == nil {
		return nil
	}
	out := *proposal
	out.PlanMoved = proposal.PlanHash != "" && proposal.PlanHash != PlanHash(S)
	changes := make([]Change, 0, len(proposal.Changes))
	for _, c := range proposal.Changes {
		stale := false
		r := findRoutine(S, c.Target.RoutineID)
		switch {
		case c.Type == "programme":
			// A programme names no routine: a revision is stale once the
			// programme it revises is gone.
			stale = c.Target.ProgrammeID != "" && programmeById(S, c.Target.ProgrammeID) == nil
		case c.Type != "add-routine" && c.Type != "week" && r == nil:
			stale = true
		case c.Target.ExID != "" && r != nil && findEx(r, c.Target.ExID) == nil:
			stale = true
		case c.Type == "week":
			// The day's value is a routine-id list; compare by canonical
			// join so order matters but shape does not.
			if len(c.Before) > 0 {
				cur, _ := currentOfValue(S, c)
				if joinIDs(cur) != joinIDs(mustDecode(c.Before)) {
					stale = true
				}
			}
		default:
			cur, hasCur := currentOfValue(S, c)
			if hasCur && cur != nil && len(c.Before) > 0 {
				before := mustDecode(c.Before)
				if before != nil && !sameJSON(cur, before) {
					stale = true
				}
			}
		}
		if stale {
			c.Status = "stale"
		} else if c.Status == "stale" {
			c.Status = "proposed"
		} else if c.Status == "" {
			c.Status = "proposed"
		}
		changes = append(changes, c)
	}
	out.Changes = changes
	return &out
}

func mustDecode(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	var v any
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.UseNumber()
	if dec.Decode(&v) != nil {
		return nil
	}
	return v
}

// Applicable: the changes that can still be applied.
func Applicable(proposal *Proposal) []Change {
	var out []Change
	for _, c := range proposal.Changes {
		if c.Status != "stale" {
			out = append(out, c)
		}
	}
	return out
}

/* ============================ the closed apply list ============================ */

// ApplyResult is what an apply step touched: the document categories that
// changed, the per-date reschedules it dropped (for the snapshot's undo),
// and the programme it replaced.
type ApplyResult struct {
	Touched          map[string]bool
	DayPlanDrops     map[string]json.RawMessage
	DayPlanIDsDrops  map[string]json.RawMessage
	ProgrammeRestore *ProgrammeRestore
}

func newApplyResult() *ApplyResult {
	return &ApplyResult{Touched: map[string]bool{}, DayPlanDrops: map[string]json.RawMessage{}, DayPlanIDsDrops: map[string]json.RawMessage{}}
}

func findRoutine(S map[string]any, id string) map[string]any {
	if id == "" {
		return nil
	}
	for _, r := range dlist(S["routines"]) {
		if rm := dmap(r); rm != nil && strOf(rm["id"]) == id {
			return rm
		}
	}
	return nil
}

func findEx(routine map[string]any, id string) map[string]any {
	if routine == nil {
		return nil
	}
	for _, e := range dlist(routine["ex"]) {
		if em := dmap(e); em != nil && strOf(em["id"]) == id {
			return em
		}
	}
	return nil
}

func routineExList(routine map[string]any) []any {
	if routine == nil {
		return nil
	}
	l, _ := routine["ex"].([]any)
	return l
}

// cleanupSg (history/supersets.ts): a superset tag whose neighbour is gone
// is an orphan — drop it. A circuit may be one exercise: its tag stays.
func cleanupSg(ex []any) {
	for i, e := range ex {
		em := dmap(e)
		if em == nil {
			continue
		}
		sg := strOf(em["sg"])
		if sg == "" {
			continue
		}
		prevSG, nextSG := "", ""
		if i > 0 {
			if pm := dmap(ex[i-1]); pm != nil {
				prevSG = strOf(pm["sg"])
			}
		}
		if i+1 < len(ex) {
			if nm := dmap(ex[i+1]); nm != nil {
				nextSG = strOf(nm["sg"])
			}
		}
		if prevSG != sg && nextSG != sg {
			if circuit, _ := em["sgCircuit"].(bool); !circuit {
				delete(em, "sg")
			}
		}
	}
}

// uid: the app's own id shape (Date.now().toString(36) + 5 random chars).
func uid() string {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	n := uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3])
	return strconv.FormatInt(time.Now().UnixMilli(), 36) + base36(n%1048576, 5)
}

func base36(v uint32, width int) string {
	const digits = "0123456789abcdefghijklmnopqrstuvwxyz"
	out := make([]byte, width)
	for i := width - 1; i >= 0; i-- {
		out[i] = digits[v%36]
		v /= 36
	}
	return string(out)
}

// exTarget is an add-exercise / add-routine exercise's `after`, as the
// validator cleaned it.
type exTarget struct {
	ID         string   `json:"id"`
	Sets       *int     `json:"sets"`
	Mode       string   `json:"mode"`
	Reps       *int     `json:"reps"`
	Sec        *int     `json:"sec"`
	Min        *int     `json:"min"`
	Speed      *float64 `json:"speed"`
	Weight     *float64 `json:"weight"`
	Prog       string   `json:"prog"`
	RepsMin    *int     `json:"repsMin"`
	RepsMax    *int     `json:"repsMax"`
	SetsMax    *int     `json:"setsMax"`
	Bodyweight *bool    `json:"bodyweight"`
	Side       bool     `json:"side"`
	Position   *int     `json:"position"`
}

// entryFromTarget builds the routine entry an add lands as: the same
// targets and defaults as the validator's (a cardio entry used to get reps
// — #640).
func entryFromTarget(a exTarget) map[string]any {
	e := map[string]any{"id": a.ID, "sets": 3, "mode": "reps"}
	if a.Sets != nil {
		e["sets"] = *a.Sets
	}
	mode := "reps"
	if a.Mode == "reps" || a.Mode == "time" || a.Mode == "cardio" {
		mode = a.Mode
	}
	e["mode"] = mode
	switch mode {
	case "cardio":
		minV := 20
		if a.Min != nil {
			minV = *a.Min
		}
		speed := 8.0
		if a.Speed != nil {
			speed = *a.Speed
		}
		e["min"], e["speed"] = minV, speed
	case "time":
		secV := 45
		if a.Sec != nil {
			secV = *a.Sec
		}
		e["sec"] = secV
	default:
		reps := 10
		if a.Reps != nil {
			reps = *a.Reps
		}
		e["reps"] = reps
	}
	if a.Weight != nil && *a.Weight > 0 {
		e["weight"] = *a.Weight
	}
	if inList(policies, a.Prog) {
		e["prog"] = a.Prog
	}
	if a.RepsMin != nil {
		e["repsMin"] = *a.RepsMin
	}
	if a.RepsMax != nil {
		e["repsMax"] = *a.RepsMax
	}
	if a.SetsMax != nil {
		e["setsMax"] = *a.SetsMax
	}
	// Only when the coach disagreed with the catalogue: an absent flag has
	// always meant "whatever the exercise says".
	if a.Bodyweight != nil {
		e["bodyweight"] = *a.Bodyweight
	}
	if a.Side {
		e["side"] = true
	}
	return e
}

type swapTarget struct {
	ID     string   `json:"id"`
	Sets   *int     `json:"sets"`
	Reps   *int     `json:"reps"`
	Weight *float64 `json:"weight"`
}

type cardioTargetApply struct {
	Min   *int     `json:"min"`
	Speed *float64 `json:"speed"`
}

type supersetTarget struct {
	Link bool   `json:"link"`
	With string `json:"with"`
}

type warmupRowApply struct {
	Bar  bool    `json:"bar"`
	Pct  float64 `json:"pct"`
	Reps int     `json:"reps"`
}

type warmupTarget struct {
	Mode string           `json:"mode"`
	Rows []warmupRowApply `json:"rows"`
}

type programmeWeekApply struct {
	Deload  *bool    `json:"deload"`
	Rpe     *float64 `json:"rpe"`
	Targets []struct {
		ExID      string   `json:"exId"`
		RoutineID string   `json:"routineId"`
		Pct       *float64 `json:"pct"`
		Rpe       *float64 `json:"rpe"`
	} `json:"targets"`
}

type programmeTarget struct {
	Name  string               `json:"name"`
	Weeks []programmeWeekApply `json:"weeks"`
}

type addRoutineTarget struct {
	Name  string     `json:"name"`
	Emoji string     `json:"emoji"`
	Prog  string     `json:"prog"`
	Ex    []exTarget `json:"ex"`
}

// applyChange implements one change type over the document. One
// implementation per allowed type: the closed list on this side of the
// wire — a type with no entry here cannot be applied, whatever the server
// let through.
func applyChange(S map[string]any, c Change, res *ApplyResult) error {
	touch := func(category string) { res.Touched[category] = true }
	switch c.Type {
	case "add-exercise":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			var a exTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("add-exercise: unreadable after")
			}
			e := entryFromTarget(a)
			ex := routineExList(r)
			at := len(ex)
			if a.Position != nil && *a.Position >= 0 {
				at = minInt(*a.Position, len(ex))
			}
			newEx := append(ex, nil)
			copy(newEx[at+1:], newEx[at:])
			newEx[at] = e
			r["ex"] = newEx
			cleanupSg(newEx)
			touch("routines")
			return nil
		}
	case "remove-exercise":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			ex := routineExList(r)
			var kept []any
			for _, e := range ex {
				if em := dmap(e); em != nil && strOf(em["id"]) == c.Target.ExID {
					continue
				}
				kept = append(kept, e)
			}
			r["ex"] = kept
			cleanupSg(kept)
			touch("routines")
			return nil
		}
	case "swap-exercise":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			ex := routineExList(r)
			idx := -1
			for i, e := range ex {
				if em := dmap(e); em != nil && strOf(em["id"]) == c.Target.ExID {
					idx = i
					break
				}
			}
			if idx < 0 {
				return fmt.Errorf("swap-exercise: missing exercise")
			}
			var a swapTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("swap-exercise: unreadable after")
			}
			old := dmap(ex[idx])
			// Keep the old prescription unless the coach deliberately changed
			// it: a swap is about the movement. The two v1.2.4 flags are the
			// exception — they describe the movement, not the prescription.
			kept := map[string]any{}
			for k, v := range old {
				if k == "bodyweight" || k == "side" {
					continue
				}
				kept[k] = v
			}
			kept["id"] = a.ID
			if a.Sets != nil {
				kept["sets"] = *a.Sets
			}
			if a.Reps != nil {
				kept["reps"] = *a.Reps
			}
			if a.Weight != nil && *a.Weight > 0 {
				kept["weight"] = *a.Weight
			}
			ex[idx] = kept
			touch("routines")
			return nil
		}
	case "sets", "reps", "repsMin", "repsMax", "sec", "inc":
		{
			e := findExIn(S, c)
			if e == nil {
				return fmt.Errorf("missing target")
			}
			e[c.Type] = mustDecode(c.After)
			touch("routines")
			return nil
		}
	case "cardio":
		{
			e := findExIn(S, c)
			if e == nil {
				return fmt.Errorf("missing target")
			}
			var a cardioTargetApply
			if !c.RawAfter(&a) {
				return fmt.Errorf("cardio: unreadable after")
			}
			if a.Min != nil {
				e["min"] = *a.Min
			}
			if a.Speed != nil {
				e["speed"] = *a.Speed
			}
			touch("routines")
			return nil
		}
	case "exercise-prog":
		{
			e := findExIn(S, c)
			if e == nil {
				return fmt.Errorf("missing target")
			}
			e["prog"] = strOf(mustDecode(c.After))
			touch("routines")
			return nil
		}
	case "routine-prog":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			r["prog"] = strOf(mustDecode(c.After))
			touch("routines")
			return nil
		}
	case "reorder":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			ex := routineExList(r)
			by := map[string]any{}
			for _, e := range ex {
				if em := dmap(e); em != nil {
					by[strOf(em["id"])] = e
				}
			}
			var orderRaw []any
			if !c.RawAfter(&orderRaw) {
				return fmt.Errorf("reorder: unreadable after")
			}
			var next []any
			seen := map[string]bool{}
			for _, v := range orderRaw {
				id := strOf(v)
				e, ok := by[id]
				if !ok || seen[id] {
					return fmt.Errorf("incomplete reorder")
				}
				seen[id] = true
				next = append(next, e)
			}
			if len(next) != len(ex) {
				return fmt.Errorf("incomplete reorder")
			}
			r["ex"] = next
			cleanupSg(next)
			touch("routines")
			return nil
		}
	case "superset":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			ex := routineExList(r)
			idx := -1
			for i, e := range ex {
				if em := dmap(e); em != nil && strOf(em["id"]) == c.Target.ExID {
					idx = i
					break
				}
			}
			if idx < 0 {
				return fmt.Errorf("superset: missing exercise")
			}
			var a supersetTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("superset: unreadable after")
			}
			if !a.Link {
				delete(dmap(ex[idx]), "sg")
				cleanupSg(ex)
				touch("routines")
				return nil
			}
			if a.With == c.Target.ExID {
				return fmt.Errorf("superset with itself")
			}
			j := -1
			for i, e := range ex {
				if em := dmap(e); em != nil && strOf(em["id"]) == a.With {
					j = i
					break
				}
			}
			if j < 0 {
				return fmt.Errorf("superset: missing partner")
			}
			// Supersets are a property of adjacency: move the partner next to
			// the anchor first, then tag both.
			partner := ex[j]
			newEx := append(append([]any{}, ex[:j]...), ex[j+1:]...)
			at := -1
			for i, e := range newEx {
				if em := dmap(e); em != nil && strOf(em["id"]) == c.Target.ExID {
					at = i
					break
				}
			}
			if at < 0 {
				return fmt.Errorf("superset: missing anchor")
			}
			newEx = append(newEx, nil)
			copy(newEx[at+2:], newEx[at+1:])
			newEx[at+1] = partner
			tag := base36(uint32(randTag()), 6)
			if am := dmap(newEx[at]); am != nil {
				am["sg"] = tag
			}
			if pm := dmap(newEx[at+1]); pm != nil {
				pm["sg"] = tag
			}
			r["ex"] = newEx
			cleanupSg(newEx)
			touch("routines")
			return nil
		}
	case "add-routine":
		{
			var a addRoutineTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("add-routine: unreadable after")
			}
			routines, _ := S["routines"].([]any)
			if routines == nil {
				routines = []any{}
			}
			nr := map[string]any{"id": uid(), "name": a.Name, "emoji": orDefault(a.Emoji, defaultGlyph)}
			if inList(policies, a.Prog) {
				nr["prog"] = a.Prog
			}
			var ex []any
			for _, e := range a.Ex {
				ex = append(ex, entryFromTarget(e))
			}
			nr["ex"] = ex
			S["routines"] = append(routines, nr)
			touch("routines")
			return nil
		}
	case "remove-routine":
		{
			deleteRoutine(S, c.Target.RoutineID, res)
			touch("routines")
			touch("week")
			if len(res.DayPlanDrops) > 0 {
				touch("dayPlan")
			}
			return nil
		}
	case "rename-routine":
		{
			r := findRoutine(S, c.Target.RoutineID)
			if r == nil {
				return fmt.Errorf("missing target")
			}
			r["name"] = strOf(mustDecode(c.After))
			touch("routines")
			return nil
		}
	case "warmup":
		{
			e := findExIn(S, c)
			if e == nil {
				return fmt.Errorf("missing target")
			}
			var a warmupTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("warmup: unreadable after")
			}
			if !inList(warmupModes, a.Mode) {
				return fmt.Errorf("bad warm-up")
			}
			var rows []any
			if a.Mode == "own" {
				for _, r := range a.Rows {
					if len(rows) >= 5 {
						break
					}
					if r.Bar {
						rows = append(rows, map[string]any{"wb": true, "r": r.Reps})
						continue
					}
					if r.Pct < 0 || r.Pct > 95 {
						continue
					}
					rows = append(rows, map[string]any{"wp": int(math.Round(r.Pct)), "r": r.Reps})
				}
				if len(rows) == 0 {
					return fmt.Errorf("bad warm-up")
				}
			}
			// The older ramp-set count goes, since the choice now says it.
			delete(e, "warmupSets")
			e["warmup"] = a.Mode
			if len(rows) > 0 {
				e["warmupRows"] = rows
			} else {
				delete(e, "warmupRows")
			}
			touch("routines")
			return nil
		}
	case "programme":
		{
			var a programmeTarget
			if !c.RawAfter(&a) {
				return fmt.Errorf("programme: unreadable after")
			}
			if len(a.Weeks) == 0 {
				return fmt.Errorf("bad programme")
			}
			programmes := dmap(S["programmes"])
			if programmes == nil {
				programmes = map[string]any{}
				S["programmes"] = programmes
			}
			id := c.Target.ProgrammeID
			var prev json.RawMessage
			if id != "" {
				p := dmap(programmes[id])
				if p == nil {
					return fmt.Errorf("missing programme")
				}
				prev, _ = json.Marshal(p)
			} else {
				id = uid()
			}
			// The schedule the programme runs over: the week (or the loop), as
			// programmes.js currentSchedule stores it.
			np := map[string]any{"id": id, "name": clampStr(a.Name, 60), "at": fmtMs(timeNowApply()), "weeks": []any{}}
			if seq := rotationSequence(S); len(seq) > 0 {
				np["sequence"] = seq
			} else {
				np["days"] = cleanDaysOf(S)
			}
			for _, w := range a.Weeks {
				if len(dlist(np["weeks"].([]any))) >= 16 {
					break
				}
				week := map[string]any{}
				if w.Deload != nil && *w.Deload {
					week["deload"] = true
				}
				if w.Rpe != nil {
					week["rpe"] = halfStep(*w.Rpe)
				}
				targets := map[string]any{}
				for _, t := range w.Targets {
					if t.ExID == "" {
						continue
					}
					tt := map[string]any{}
					if t.Pct != nil {
						tt["pct"] = halfStep(*t.Pct)
					}
					if t.Rpe != nil {
						tt["rpe"] = halfStep(*t.Rpe)
					}
					if len(tt) == 0 {
						continue
					}
					key := t.ExID
					if t.RoutineID != "" {
						key = t.RoutineID + ":" + t.ExID
					}
					targets[key] = tt
				}
				if len(targets) > 0 {
					week["t"] = targets
				}
				np["weeks"] = append(np["weeks"].([]any), week)
			}
			if prev != nil {
				res.ProgrammeRestore = &ProgrammeRestore{ID: id, Prev: prev}
			} else {
				res.ProgrammeRestore = &ProgrammeRestore{ID: id}
			}
			programmes[id] = np
			touch("programmes")
			return nil
		}
	case "week":
		{
			week := dmap(S["week"])
			if week == nil {
				week = map[string]any{}
				S["week"] = week
			}
			if c.Target.Weekday == nil {
				return fmt.Errorf("week: no weekday")
			}
			key := strconv.Itoa(*c.Target.Weekday)
			after := mustDecode(c.After)
			s, isStr := after.(string)
			if after == nil || (isStr && (s == "rest" || s == "")) {
				delete(week, key)
			} else {
				// A single-routine op: the slot is a list, but the coach only
				// ever names one routine (or rest), and it replaces the day.
				week[key] = []any{s}
			}
			touch("week")
			return nil
		}
	}
	return fmt.Errorf("no apply implementation for change type %q", c.Type)
}

func randTag() uint32 {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3])
}

func timeNowApply() time.Time { return time.Now() }

func findExIn(S map[string]any, c Change) map[string]any {
	return findEx(findRoutine(S, c.Target.RoutineID), c.Target.ExID)
}

// rotationSequence: the loop's sequence when the plan runs as a rotation
// (a new programme over the schedule you train by now).
func rotationSequence(S map[string]any) []any {
	r := dmap(S["rotation"])
	if r == nil {
		return nil
	}
	mode, _ := S["scheduleMode"].(string)
	if mode != "rotation" && dmap(S["queue"]) == nil {
		return nil
	}
	var seq []any
	for _, x := range dlist(r["sequence"]) {
		if s, ok := x.(string); ok {
			seq = append(seq, s)
		} else if x == nil {
			seq = append(seq, "rest")
		}
	}
	return seq
}

// cleanDaysOf: the weekday schedule as a programme stores it (cleanDays).
func cleanDaysOf(S map[string]any) map[string]any {
	out := map[string]any{}
	week := dmap(S["week"])
	for d := 0; d <= 6; d++ {
		var ids []any
		for _, x := range dlist(week[strconv.Itoa(d)]) {
			if s, ok := x.(string); ok && s != "" {
				ids = append(ids, s)
			}
		}
		if len(ids) > 0 {
			out[strconv.Itoa(d)] = ids
		}
	}
	return out
}

// programmeById: one programme as this app keeps it, or nil.
func programmeById(S map[string]any, id string) map[string]any {
	programmes := dmap(S["programmes"])
	if programmes == nil {
		return nil
	}
	p := dmap(programmes[id])
	if p == nil {
		return nil
	}
	if pid, ok := p["id"].(string); !ok || pid == "" {
		return nil
	}
	return p
}

// deleteRoutine (routines.ts): the same delete as Plan and RoutineEdit —
// the routine goes, every day that pointed at it loses it (a combined day
// keeps the others), and the reschedules that named it are recorded so an
// Undo can put them back.
func deleteRoutine(S map[string]any, id string, res *ApplyResult) {
	var routines []any
	for _, r := range dlist(S["routines"]) {
		if rm := dmap(r); rm != nil && strOf(rm["id"]) == id {
			continue
		}
		routines = append(routines, r)
	}
	S["routines"] = routines
	week := dmap(S["week"])
	if week != nil {
		for d, v := range week {
			ids := dlist(v)
			kept := false
			var next []any
			for _, x := range ids {
				if strOf(x) == id {
					continue
				}
				next = append(next, x)
				kept = true
			}
			if kept {
				week[d] = next
			} else {
				delete(week, d)
			}
		}
	}
	dayPlan := dmap(S["dayPlan"])
	if dayPlan != nil {
		var keys []string
		for k := range dayPlan {
			keys = append(keys, k)
		}
		for _, iso := range keys {
			if strOf(dayPlan[iso]) == id {
				if res != nil {
					res.DayPlanDrops[iso] = jsonRaw(dayPlan[iso])
				}
				delete(dayPlan, iso)
			}
		}
	}
	dayPlanIDs := dmap(S["dayPlanIds"])
	if dayPlanIDs != nil {
		var keys []string
		for k := range dayPlanIDs {
			keys = append(keys, k)
		}
		for _, iso := range keys {
			list := dlist(dayPlanIDs[iso])
			var kept []any
			for _, x := range list {
				if strOf(x) != id {
					kept = append(kept, x)
				}
			}
			if len(kept) > 0 {
				dayPlanIDs[iso] = kept
			} else {
				delete(dayPlanIDs, iso)
			}
		}
		if len(dayPlanIDs) == 0 {
			delete(S, "dayPlanIds")
		}
	}
}

// sweepDayPlan: drop per-date reschedules from `fromISO` onwards. A
// created plan replaces the whole week, so overrides made against the old
// one are no longer about anything. Past dates stay — those are history,
// not intent. The dropped values ride on the snapshot for Undo.
func sweepDayPlan(S map[string]any, fromISO string, res *ApplyResult) {
	dayPlan := dmap(S["dayPlan"])
	if dayPlan == nil {
		return
	}
	var keys []string
	for k := range dayPlan {
		keys = append(keys, k)
	}
	for _, iso := range keys {
		if iso < fromISO {
			continue
		}
		if res != nil {
			res.DayPlanDrops[iso] = jsonRaw(dayPlan[iso])
		}
		delete(dayPlan, iso)
	}
	dayPlanIDs := dmap(S["dayPlanIds"])
	if dayPlanIDs != nil {
		var ids []string
		for k := range dayPlanIDs {
			ids = append(ids, k)
		}
		for _, iso := range ids {
			if iso >= fromISO {
				if res != nil {
					res.DayPlanIDsDrops[iso] = jsonRaw(dayPlanIDs[iso])
				}
				delete(dayPlanIDs, iso)
			}
		}
		if len(dayPlanIDs) == 0 {
			delete(S, "dayPlanIds")
		}
	}
}

/* ============================ applying a change-set ============================ */

// ApplyChangeSet applies the accepted subset, atomically: a failure
// part-way through leaves the document exactly as it was (the caller keeps
// the pre-apply copy for the snapshot, and writes only on success). Stale
// changes are refused even when ticked.
func ApplyChangeSet(S map[string]any, proposal *Proposal, acceptedIDs []string, now time.Time) (applied, rejected int, res *ApplyResult, err error) {
	res = newApplyResult()
	accepted := map[string]bool{}
	for _, id := range acceptedIDs {
		accepted[id] = true
	}
	stamped := MarkStale(proposal, S)
	var work []Change
	for _, c := range stamped.Changes {
		if accepted[c.ID] && c.Status != "stale" {
			work = append(work, c)
		}
	}
	if len(work) == 0 {
		// Nothing to apply, but the proposal is settled: every change the
		// person did not accept counts as rejected.
		return 0, len(stamped.Changes), res, nil
	}
	// The document as it stands, so a failure part-way can be refused by
	// the caller simply not writing (the mutation below is over a copy the
	// caller owns: it parsed the document for this apply).
	for _, c := range work {
		if err := applyChange(S, c, res); err != nil {
			return 0, 0, res, err
		}
		applied++
	}
	rejected = len(proposal.Changes) - applied
	// The review log: what was proposed, what was accepted, what was
	// declined — declined changes keep their before/after too, so "you
	// declined something about sets" is not a memory anyone can use.
	coachBlock := CoachBlockOf(S)
	decisions := make([]any, 0, len(stamped.Changes))
	for _, c := range stamped.Changes {
		status := "rejected"
		if c.Status == "stale" {
			status = "stale"
		}
		if accepted[c.ID] && c.Status != "stale" {
			status = "accepted"
		}
		decisions = append(decisions, map[string]any{
			"id": c.ID, "type": c.Type, "target": changeTargetRaw(c), "before": c.Before,
			"after": c.After, "why": c.Why, "routineName": orNil2(c.RoutineName), "status": status,
		})
	}
	AppendLog(coachBlock, map[string]any{
		"kind": "review", "at": fmtMs(now), "proposalId": proposal.ID,
		"summary": proposal.Summary, "evidence": evidenceRaw(proposal.Evidence),
		"notes": proposal.Notes, "decisions": decisions,
	}, now)
	// lastReview: the review window reads from it (the server stamps it
	// now that the server owns the apply).
	coachBlock["lastReview"] = map[string]any{"at": fmtMs(now)}
	res.Touched["coach"] = true
	return applied, rejected, res, nil
}

func changeTargetRaw(c Change) map[string]any {
	t := map[string]any{}
	if c.Target.RoutineID != "" {
		t["routineId"] = c.Target.RoutineID
	}
	if c.Target.ExID != "" {
		t["exId"] = c.Target.ExID
	}
	if c.Target.Weekday != nil {
		t["weekday"] = *c.Target.Weekday
	}
	if c.Target.ProgrammeID != "" {
		t["programmeId"] = c.Target.ProgrammeID
	}
	return t
}

func evidenceRaw(e *Evidence) any {
	if e == nil {
		return nil
	}
	return map[string]any{"from": e.From, "to": e.To, "sessions": e.Sessions}
}

func orNil2(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// ApplyCreatedPlan: accepting a created plan is exactly importing a plan
// file — routines arrive as new ones with fresh ids, existing routines and
// history are never touched, and the week schedule only moves when asked.
func ApplyCreatedPlan(S map[string]any, proposal *Proposal, schedule bool, now time.Time) (res *ApplyResult, err error) {
	res = newApplyResult()
	b := proposal.Bundle
	if b == nil || len(b.Routines) == 0 {
		return res, fmt.Errorf("the proposal can't be read")
	}
	for _, r := range b.Routines {
		if len(r.Ex) == 0 {
			return res, fmt.Errorf("the proposal can't be read")
		}
	}
	mergePlan(S, b, schedule, now, res)
	coachBlock := CoachBlockOf(S)
	AppendLog(coachBlock, map[string]any{
		"kind": "create", "at": fmtMs(now), "proposalId": proposal.ID,
		"summary": proposal.Summary, "iteration": proposal.Iteration,
		"scheduled": schedule, "bundle": lightBundle(b),
	}, now)
	res.Touched["coach"] = true
	return res, nil
}

// lightBundle: what a created plan looked like, small enough to keep —
// names, days and prescriptions, no rationale text.
func lightBundle(b *PlanBundle) map[string]any {
	week := map[string]any{}
	for k, v := range b.Week {
		week[k] = v
	}
	routines := make([]any, 0, len(b.Routines))
	for _, r := range b.Routines {
		ex := make([]any, 0, len(r.Ex))
		for _, e := range r.Ex {
			ne := map[string]any{"id": e["id"], "sets": e["sets"], "mode": orDefault(strOf(e["mode"]), "reps")}
			if reps, ok := e["reps"]; ok {
				ne["reps"] = reps
			}
			if sec, ok := e["sec"]; ok {
				ne["sec"] = sec
			}
			if w, ok := e["weight"]; ok {
				ne["weight"] = w
			}
			if why, ok := e["why"].(string); ok && why != "" {
				ne["why"] = cutRunes(why, 200)
			}
			if note, ok := e["note"].(string); ok && note != "" {
				ne["note"] = cutRunes(note, 300)
			}
			if subs := dlist(e["subs"]); len(subs) > 0 {
				var keep []any
				for _, s := range subs {
					if len(keep) >= 3 {
						break
					}
					keep = append(keep, s)
				}
				ne["subs"] = keep
			}
			ex = append(ex, ne)
		}
		routines = append(routines, map[string]any{
			"id": r.ID, "name": r.Name, "emoji": r.Emoji, "why": r.Why, "ex": ex,
		})
	}
	return map[string]any{"name": b.Name, "summary": b.Summary, "week": week, "routines": routines}
}

// mergePlan (plan-share.js): customs match by name + body part (preferring
// exact equipment); routines always arrive as NEW ones with fresh ids —
// never overwriting yours; the schedule, when on, REPLACES yours (a
// half-overwritten week would silently mix two plans).
func mergePlan(S map[string]any, b *PlanBundle, schedule bool, now time.Time, res *ApplyResult) []string {
	exIdMap := map[string]string{}
	customs, _ := S["customEx"].([]any)
	if customs == nil {
		customs = []any{}
	}
	for _, c := range b.CustomEx {
		// Candidates match by name + body part; an exact equipment match is
		// preferred even when an unknown candidate appears earlier.
		var candidates []map[string]any
		for _, x := range customs {
			xm := dmap(x)
			if xm == nil {
				continue
			}
			if strings.ToLower(strOf(xm["n"])) == strings.ToLower(c.N) && strOf(xm["bp"]) == c.BP {
				candidates = append(candidates, xm)
			}
		}
		var match map[string]any
		if c.EQ != "" {
			for _, xm := range candidates {
				if strings.ToLower(strOf(xm["eq"])) == strings.ToLower(c.EQ) {
					match = xm
					break
				}
			}
		}
		if match == nil && len(candidates) > 0 {
			match = candidates[0]
		}
		if match != nil {
			exIdMap[c.ID] = strOf(match["id"])
			continue
		}
		nid := uid()
		exIdMap[c.ID] = nid
		entry := map[string]any{"id": nid, "n": c.N, "bp": c.BP, "custom": true}
		if c.Desc != "" {
			entry["desc"] = c.Desc
		}
		if c.EQ != "" {
			entry["eq"] = c.EQ
		}
		if len(c.Primaries) > 0 {
			entry["primaries"] = c.Primaries
		}
		if len(c.Secondaries) > 0 {
			entry["secondaries"] = c.Secondaries
			entry["sm"] = c.Secondaries
		}
		if len(c.Aliases) > 0 {
			entry["aliases"] = c.Aliases
		}
		if c.MV != 0 {
			entry["mv"] = c.MV
		}
		customs = append(customs, entry)
	}
	S["customEx"] = customs
	res.Touched["customEx"] = true

	ridMap := map[string]string{}
	routines, _ := S["routines"].([]any)
	if routines == nil {
		routines = []any{}
	}
	ids := make([]string, 0, len(b.Routines))
	for _, r := range b.Routines {
		nid := uid()
		ridMap[r.ID] = nid
		ids = append(ids, nid)
		nr := map[string]any{"id": nid, "name": orDefault(r.Name, "Coach routine"), "emoji": orDefault(r.Emoji, defaultGlyph)}
		if r.Prog != "" {
			nr["prog"] = r.Prog
		}
		var ex []any
		for _, e := range r.Ex {
			ne := map[string]any{}
			for k, v := range e {
				// The coach's `why` texts are for the review screen; they
				// have no place in the routine data.
				if k == "why" {
					continue
				}
				ne[k] = v
			}
			if mapped, ok := exIdMap[strOf(e["id"])]; ok {
				ne["id"] = mapped
			}
			ex = append(ex, ne)
		}
		nr["ex"] = ex
		routines = append(routines, nr)
	}
	S["routines"] = routines
	res.Touched["routines"] = true

	if schedule {
		week := map[string]any{}
		S["week"] = week
		for d, rid := range b.Week {
			mapped, ok := ridMap[rid]
			if !ok {
				continue
			}
			week[d] = []any{mapped}
		}
		res.Touched["week"] = true
		// A created plan replaces the whole week: per-date reschedules made
		// against the old one are no longer about anything.
		sweepDayPlan(S, todayISO(now), res)
		if len(res.DayPlanDrops) > 0 {
			res.Touched["dayPlan"] = true
		}
	}
	return ids
}

/* ============================ the coach block ============================ */

// CoachBlockOf: the document's coach category, created when absent (the
// decision log, the conversation and the undo ring live under it, like
// their synced state — bounded, and the engine's category isolation keeps
// every other category byte-identical).
func CoachBlockOf(S map[string]any) map[string]any {
	c := dmap(S["coach"])
	if c == nil {
		c = map[string]any{}
		S["coach"] = c
	}
	return c
}

// AppendLog: one decision-log entry, capped (LOG_MAX).
func AppendLog(coachBlock map[string]any, entry map[string]any, now time.Time) string {
	id := uid()
	e := map[string]any{"id": id}
	for k, v := range entry {
		e[k] = v
	}
	logs := dlist(coachBlock["log"])
	logs = append(logs, e)
	if len(logs) > LogMax {
		logs = logs[len(logs)-LogMax:]
	}
	coachBlock["log"] = logs
	return id
}

// AppendChat: one conversation line, capped (CHAT_MAX). Kinds — user:
// 'text'; coach: 'text', 'applied', 'dismissed', 'reverted', 'error',
// 'nochange'.
func AppendChat(coachBlock map[string]any, entry map[string]any, now time.Time) string {
	id := uid()
	e := map[string]any{"id": id, "at": fmtMs(now)}
	for k, v := range entry {
		e[k] = v
	}
	chat := dlist(coachBlock["chat"])
	chat = append(chat, e)
	if len(chat) > ChatMax {
		chat = chat[len(chat)-ChatMax:]
	}
	coachBlock["chat"] = chat
	return id
}

// RecordDismissal: turned down whole, or expired — recorded so a later
// review knows not to re-propose it.
func RecordDismissal(S map[string]any, proposal *Proposal, now time.Time) {
	coachBlock := CoachBlockOf(S)
	decisions := make([]any, 0, len(proposal.Changes))
	for _, c := range proposal.Changes {
		decisions = append(decisions, map[string]any{
			"id": c.ID, "type": c.Type, "target": changeTargetRaw(c), "before": c.Before,
			"after": c.After, "why": c.Why, "routineName": orNil2(c.RoutineName), "status": "rejected",
		})
	}
	entry := map[string]any{
		"kind": proposal.Kind, "at": fmtMs(now), "proposalId": proposal.ID,
		"summary": proposal.Summary, "dismissed": true,
		"evidence": evidenceRaw(proposal.Evidence), "notes": proposal.Notes,
		"decisions": decisions,
	}
	if proposal.Bundle != nil {
		entry["bundle"] = lightBundle(proposal.Bundle)
		entry["iteration"] = proposal.Iteration
	}
	AppendLog(coachBlock, entry, now)
	if proposal.Kind != "create" {
		coachBlock["lastReview"] = map[string]any{"at": fmtMs(now)}
	}
}

// RecordDebrief: a debrief has no decision to make — it is read, kept, and
// shown again on request.
func RecordDebrief(S map[string]any, proposal *Proposal, now time.Time) {
	coachBlock := CoachBlockOf(S)
	AppendLog(coachBlock, map[string]any{
		"kind": "debrief", "at": fmtMs(now), "proposalId": proposal.ID,
		"workout": proposal.Workout, "summary": proposal.Summary,
		"score": proposal.Score, "highlights": proposal.Highlights,
		"watch": proposal.Watch, "nextTime": proposal.NextTime,
	}, now)
}

// RecordRevert: the log line an undo leaves.
func RecordRevert(S map[string]any, snap Snapshot, now time.Time) {
	coachBlock := CoachBlockOf(S)
	AppendLog(coachBlock, map[string]any{
		"kind": "revert", "at": fmtMs(now), "proposalId": snap.ProposalID,
		"summary": "Reverted the last Coach changes.",
	}, now)
}
