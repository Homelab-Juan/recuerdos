// cadence.go — scheduled reviews (ported from api/coach/cadence.js +
// core/due.js). A separate tick from everything else's: the reminder has
// to land on the minute someone chose, this only has to happen on the
// right evening. Sixty seconds is plenty.
//
// Skips are silent and logged, never pushed: somebody whose provider is
// down, or who trained nothing this week, should hear nothing at all — a
// notification that exists to report the absence of news is how people
// turn notifications off.
package coach

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"time"
	_ "time/tzdata" // IANA zones must not depend on host zoneinfo
)

const cadenceTick = 60 * time.Second

// RetryWaiting: a scheduled review that just failed for a passing reason
// is tried again, but not before this (due.js RETRY_AFTER_MS).
const retryAfter = 15 * time.Minute

// CadenceTarget: the provider and host reviews go to, as the account
// disclosure names them — the app keeps the one automatic review was
// switched on for (S.coach.cadenceFor), and a switch of endpoint pauses
// until the member is asked again.
func (s *Service) CadenceTarget() string {
	host := ""
	if u, err := url.Parse(s.AICfg.BaseURL); err == nil {
		host = u.Host
	}
	return "homelab-llm|" + host
}

// why: every skip is silent, so the tick says it in the server log — once
// per principal each time the reason changes. Not "nothing new to read" or
// "not due yet", which is most minutes for most people.
type whyTracker struct {
	mu     sync.Mutex
	last   map[string]string
	logger *slog.Logger
}

func (t *whyTracker) say(key, reason string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.last[key] == reason {
		return
	}
	t.last[key] = reason
	if reason != "" && t.logger != nil {
		t.logger.Info("coach: automatic review held back", "principal", key, "reason", reason)
	}
}

func (s *Service) StartCadence(ctx context.Context, interval time.Duration) {
	t := &whyTracker{last: map[string]string{}, logger: s.logger()}
	go func() {
		timer := time.NewTicker(interval)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				s.cadenceTick(ctx, t)
			}
		}
	}()
}

// cadenceTick: one pass over every principal with a document.
func (s *Service) cadenceTick(ctx context.Context, t *whyTracker) {
	if !s.Enabled() {
		return
	}
	target := s.CadenceTarget()
	rows, err := s.DB.QueryContext(ctx, `SELECT household_id, owner_user_id FROM opengym_state`)
	if err != nil {
		return
	}
	type pop struct{ p Principal }
	var pops []pop
	for rows.Next() {
		var h, u string
		if rows.Scan(&h, &u) != nil {
			continue
		}
		pops = append(pops, pop{p: Principal{UserID: u, HouseholdID: h}})
	}
	rows.Close()
	for _, o := range pops {
		p := o.p
		key := p.UserID
		func() {
			defer func() {
				if r := recover(); r != nil {
					s.logger().Warn("coach cadence panicked", "principal", key, "panic", r)
				}
			}()
			docSnap, err := s.Doc.Load(ctx, p)
			if err != nil {
				return
			}
			S := parseDoc(docSnap.Doc)
			coachBlock := dmap(S["coach"])
			if coachBlock == nil {
				return
			}
			cadence := dmap(coachBlock["cadence"])
			on := cadence != nil
			if !on {
				if v, ok := coachBlock["cadence"].(string); ok {
					on = v != "" && v != "off"
				}
			}
			if !on {
				t.say(key, "")
				return
			}
			// A profile that never agreed to the coach is skipped before
			// anything else is read (consent revoked ⇒ cadence stops).
			if !hasCoachConsent(S) {
				t.say(key, "no Coach consent")
				return
			}
			if b, ok := dmap(S["modules"])["coach"].(bool); ok && !b {
				t.say(key, "the Coach module is off")
				return
			}
			// Agreed for another provider or host: paused until the app
			// asks the member again.
			if cadenceFor, _ := coachBlock["cadenceFor"].(string); cadenceFor != target {
				t.say(key, "switched on for "+orDefault(cadenceFor, "an older version")+", the server now uses "+target)
				return
			}
			// A job still running, or a proposal nobody has answered, is
			// not a reason for another.
			rec, err := s.store.read(ctx, p)
			if err != nil {
				return
			}
			nowMS := fmtMs(s.now())
			if rec.CurrentJob != nil {
				return
			}
			if rec.Pending != nil && !(rec.Pending.ExpiresAt != 0 && rec.Pending.ExpiresAt < nowMS) {
				t.say(key, "a proposal is still waiting for an answer")
				return
			}
			reviewedAt := reviewedAtOf(rec.History)
			if retryWaitingHistory(rec.History, nowMS) {
				t.say(key, "the last try failed, trying again in a few minutes")
				return
			}
			tz := "UTC"
			if reminder := dmap(S["reminder"]); reminder != nil {
				if z, ok := reminder["tz"].(string); ok && z != "" {
					tz = z
				}
			}
			wall := wallNow(s.now(), tz)
			if !isDue(coachBlock, S, wall, reviewedAt, tz) {
				t.say(key, "")
				return
			}
			t.say(key, "")
			if _, err := s.Enqueue(ctx, p, EnqueueOptions{Kind: "review", Trigger: "scheduled"}); err != nil {
				// Caps, an in-flight job, a provider that just went down:
				// all ordinary, all silent.
				var ce *CoachError
				if errors.As(err, &ce) {
					t.say(key, ce.Code+": "+ce.Message)
				}
				return
			}
			s.logger().Info("coach: scheduled review queued", "principal", key)
		}()
	}
}

// wallNow is the user's own wall clock (date, hh:mm, weekday) in their
// zone — what isDue reads.
type wallClock struct {
	Date    string // YYYY-MM-DD
	HHMM    string // HH:MM
	Weekday int    // 0 = Sunday
}

func wallNow(t time.Time, tz string) wallClock {
	loc, err := time.LoadLocation(tz)
	if err != nil || loc == nil {
		loc = time.UTC
	}
	l := t.In(loc)
	return wallClock{
		Date:    l.Format("2006-01-02"),
		HHMM:    l.Format("15:04"),
		Weekday: int(l.Weekday()),
	}
}

var dateRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})$`)
var hhmmRe = regexp.MustCompile(`^(\d{1,2}):(\d{2})$`)

func hhmmToMin(v string) (int, bool) {
	m := hhmmRe.FindStringSubmatch(v)
	if m == nil {
		return 0, false
	}
	h, _ := strconv.Atoi(m[1])
	min, _ := strconv.Atoi(m[2])
	if h > 23 || min > 59 {
		return 0, false
	}
	return h*60 + min, true
}

// isDue: the one rule, shared by the server's tick and (were it here) the
// phone that brings its own key. Pure: the caller hands in the clock, the
// run marker and the zone.
//
// Weekly cadence fires within the minute it has passed (the tick is every
// 60 s and unaligned, so the exact-minute test lost the whole week to a
// restart); everyWorkouts fires as soon as the count is met. `reviewedAt`
// is when the server last finished a review for this person: a review
// nobody has opened yet — or one that found nothing to change — still read
// those workouts.
func isDue(coachBlock map[string]any, S map[string]any, now wallClock, reviewedAt int64, tz string) bool {
	cadence := dmap(coachBlock["cadence"])
	if cadence == nil {
		return false
	}
	if b, ok := dmap(S["modules"])["coach"].(bool); ok && !b {
		return false
	}
	lastAt := int64(0)
	if lr := dmap(coachBlock["lastReview"]); lr != nil {
		lastAt = int64(dnumOr(lr["at"], 0))
	}
	if reviewedAt > lastAt {
		lastAt = reviewedAt
	}

	// Nothing new to read is the most common reason not to run, and it
	// applies to both modes.
	var workouts []any
	for _, w := range dlist(S["workouts"]) {
		if dmap(w) != nil {
			workouts = append(workouts, w)
		}
	}
	lastDay := ""
	if lastAt > 0 {
		lastDay = msDay(lastAt)
	}
	var since []any
	for _, w := range workouts {
		wm := dmap(w)
		end := dnumOr(wm["end"], 0)
		d := dday(wm["d"])
		if lastAt == 0 {
			since = append(since, w)
			continue
		}
		if end > 0 {
			if int64(end) > lastAt {
				since = append(since, w)
			}
		} else if lastDay != "" && d > lastDay {
			since = append(since, w)
		}
	}
	if len(since) == 0 {
		return false
	}

	if everyWorkouts, ok := dfint(cadence["everyWorkouts"]); ok && everyWorkouts > 0 {
		want := everyWorkouts
		if want > 20 {
			want = 20
		}
		return len(since) >= want
	}
	if weekly := dmap(cadence["weekly"]); weekly != nil {
		wantDay := 0
		if d, ok := dfint(weekly["day"]); ok {
			wantDay = d
		}
		wantTime := "18:00"
		if t, ok := weekly["time"].(string); ok && t != "" {
			wantTime = t
		}
		at, ok := weeklySlotAt(now, wantDay, wantTime, tz)
		if !ok {
			return false
		}
		return lastAt < at
	}
	return false
}

// weeklySlotAt: when this week's slot fell, as an epoch-ms instant — the
// clock `lastAt` is on. "This week's" is the slot's most recent occurrence
// at or before now, so on the slot's own day but before its time it is
// last week's — which the last run is already past, so nothing fires
// early.
//
// The zone's offset that matters is the one AT the slot, not the one here
// now: the slot can be six days old, and twice a year the zone moved in
// between. So the slot is resolved at its own instant: instant = wall −
// offset(instant), settled in two passes.
func weeklySlotAt(now wallClock, wantDay int, wantTime string, tz string) (int64, bool) {
	d := dateRe.FindStringSubmatch(now.Date)
	if d == nil {
		return 0, false
	}
	year, _ := strconv.Atoi(d[1])
	month, _ := strconv.Atoi(d[2])
	day, _ := strconv.Atoi(d[3])
	nowMin, ok := hhmmToMin(now.HHMM)
	if !ok {
		return 0, false
	}
	wantMin, ok := hhmmToMin(wantTime)
	if !ok {
		return 0, false
	}
	midnight := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	back := (now.Weekday - wantDay + 7) % 7
	if back == 0 && nowMin < wantMin {
		back = 7
	}
	wall := midnight.Add(-time.Duration(back) * 24 * time.Hour).Add(time.Duration(wantMin) * time.Minute)
	here := midnight.Add(time.Duration(nowMin) * time.Minute)

	loc, err := time.LoadLocation(tz)
	if err != nil || loc == nil {
		loc = time.UTC
	}
	nowInstant := time.Now().UTC()
	fallback := here.Sub(nowInstant)
	offsetAt := func(t time.Time) time.Duration {
		if t.IsZero() {
			return fallback
		}
		_, off := t.In(loc).Zone()
		return time.Duration(off) * time.Second
	}
	inner := offsetAt(nowInstant)
	mid := wall.Add(-inner)
	outer := offsetAt(mid)
	slot := wall.Add(-outer)
	return slot.UnixMilli(), true
}

// reviewedAtOf: when the last review that settles this round ran —
// answered, or failed for good.
func reviewedAtOf(history []HistoryRow) int64 {
	var at int64
	for _, h := range history {
		if h.Kind != "review" {
			continue
		}
		settled := h.Outcome == "ready" || h.Outcome == "nochange" ||
			(h.Outcome == "failed" && FinalFailures[ErrorClass(h.ErrorClass)])
		if settled && h.At > at {
			at = h.At
		}
	}
	return at
}

// retryWaitingHistory: whether a scheduled review that just failed for a
// passing reason is still waiting its turn.
func retryWaitingHistory(history []HistoryRow, now int64) bool {
	for i := len(history) - 1; i >= 0; i-- {
		h := history[i]
		if h.Kind != "review" || h.Trigger != "scheduled" {
			continue
		}
		if h.Outcome != "failed" || FinalFailures[ErrorClass(h.ErrorClass)] {
			return false
		}
		return now-h.At < int64(retryAfter/time.Millisecond)
	}
	return false
}
