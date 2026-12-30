// tools_e2e_test.go — the 19-tool surface end to end: one seeded document,
// every tool through the registry's Execute (the orchestrator's seam,
// internal/ai/ask.go), and each payload's shape pinned the way the port
// promises — the reads' keys and numbers, the writes' saved/revision
// contract, the envelope, the allowlist and the fresh-profile answers.
package opengym

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"recuerdos/internal/identity"
)

// seedDocument is one athlete's profile: a push day on Wednesdays, one
// logged session ten days back (bench 60×8 twice, 62.5×5), a weigh-in log
// with a goal line, a measurements log, a favourite, a confirmed weight —
// and a running one-week programme that targets the bench at 72.5% plus a
// 2.5-point bump. The clock is pinned to Wed 2026-12-30 09:00 UTC, so the
// weekday is 3 and the programme is in week 1.
const seedDocument = `{
  "unit": "kg",
  "targetW": 80,
  "routines": [
    {"id": "r1", "name": "Push Day", "emoji": "🔥", "ex": [
      {"id": "0025", "sets": 3, "reps": 8, "weight": 60},
      {"id": "3593", "sets": 3, "reps": 8}
    ]}
  ],
  "week": {"3": ["r1"]},
  "workouts": [
    {"id": "w1", "d": "2026-12-20", "routineId": "r1", "name": "Push Day",
     "start": 1797760800000, "end": 1797764400000, "bw": 79.5,
     "entries": [
       {"id": "0025", "sets": [
         {"w": 60, "r": 8, "done": true},
         {"w": 60, "r": 8, "done": true},
         {"w": 62.5, "r": 5, "done": true}
       ]}
     ],
     "prs": [{"id": "0025"}]}
  ],
  "bodyweight": [
    {"d": "2026-12-24", "w": 80.2},
    {"d": "2026-12-28", "w": 79.6}
  ],
  "favEx": ["0025"],
  "exWeights": {"0025": {"w": 62.5}},
  "measurements": [
    {"d": "2026-12-20", "waist": 86.0, "chest": 104.0},
    {"d": "2026-12-27", "waist": 85.2, "chest": 104.5}
  ],
  "programmes": {
    "p1": {"id": "p1", "name": "Base Block",
           "weeks": [{"t": {"0025": {"pct": 72.5, "rpe": 7}}}],
           "days": {"1": ["r1"], "4": ["r1"]}}
  },
  "programme": {"id": "p1", "startedOn": "2026-12-28", "bump": 2.5, "cycle": 1}
}`

// toolWorld is a seeded engine, its registry bound to the same clock, and a
// request context carrying the principal the way the identity middleware
// sets it in production (RequirePrincipal → PrincipalFromContext).
type toolWorld struct {
	e   *DocEngine
	r   *ToolRegistry
	p   Principal
	ctx context.Context
}

func newToolWorld(t *testing.T) *toolWorld {
	t.Helper()
	e, _, ids, owner := newDocWorld(t)
	now := func() time.Time { return time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC) }
	e.Now = now
	docWrite(t, e, owner, seedDocument, 0)
	return &toolWorld{e: e, r: &ToolRegistry{Engine: e, Now: now}, p: owner, ctx: principalCtx(t, ids)}
}

func principalCtx(t *testing.T, ids *identity.Service) context.Context {
	t.Helper()
	auth, err := ids.Login(t.Context(), identity.LoginRequest{LoginName: "og-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/trainingdoc/state", nil)
	req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	var out context.Context
	ids.RequirePrincipal(false)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { out = r.Context() })).
		ServeHTTP(httptest.NewRecorder(), req)
	if out == nil {
		t.Fatal("the principal middleware did not run")
	}
	return out
}

// run executes one tool and returns the envelope's data half, failing on
// transport errors and on a malformed envelope.
func (w *toolWorld) run(t *testing.T, name, args string) map[string]any {
	t.Helper()
	out, err := w.r.Execute(w.ctx, w.p, name, json.RawMessage(args))
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	env := objOf(out)
	if env == nil {
		t.Fatalf("%s: envelope is %T, want an object", name, out)
	}
	data := objOf(env["data"])
	if data == nil {
		t.Fatalf("%s: data is %T, want an object", name, env["data"])
	}
	return data
}

// runErr executes one tool and wants the error, as a sentinel.
func (w *toolWorld) runErr(t *testing.T, name, args string, want error) {
	t.Helper()
	_, err := w.r.Execute(w.ctx, w.p, name, json.RawMessage(args))
	if !errors.Is(err, want) {
		t.Fatalf("%s: error = %v, want %v", name, err, want)
	}
}

// toolText captures the package's i18n t() before *testing.T shadows it in
// the tests' scopes.
var toolText = t

func wantNumber(t *testing.T, v any, want float64, what string) {
	t.Helper()
	var f float64
	var ok bool
	switch x := v.(type) {
	case float64:
		f, ok = x, true
	case int:
		f, ok = float64(x), true
	case int64:
		f, ok = float64(x), true
	case json.Number:
		if v2, err := x.Float64(); err == nil {
			f, ok = v2, true
		}
	}
	if !ok || math.Abs(f-want) > 0.05 {
		t.Errorf("%s = %v (%T), want %v", what, v, v, want)
	}
}

func wantString(t *testing.T, v any, want string, what string) {
	t.Helper()
	s, _ := v.(string)
	if s != want {
		t.Errorf("%s = %v (%T), want %q", what, v, v, want)
	}
}

func wantBool(t *testing.T, v any, want bool, what string) {
	t.Helper()
	b, _ := v.(bool)
	if b != want {
		t.Errorf("%s = %v (%T), want %v", what, v, v, want)
	}
}

func rows(t *testing.T, v any, what string) []any {
	t.Helper()
	switch x := v.(type) {
	case []any:
		return x
	case []string:
		out := make([]any, 0, len(x))
		for _, s := range x {
			out = append(out, s)
		}
		return out
	}
	t.Fatalf("%s = %v (%T), want a list", what, v, v)
	return nil
}

/* ---------- the thirteen reads, each on its own seeded world ---------- */

func TestToolReadsParity(t *testing.T) {
	cases := []struct {
		name  string
		args  string
		check func(t *testing.T, d map[string]any)
	}{
		{"list_routines", `{}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["unit"], "kg", "unit")
			wantNumber(t, d["revision"], 1, "revision")
			rs := rows(t, d["routines"], "routines")
			if len(rs) != 1 {
				t.Fatalf("routines = %d, want 1", len(rs))
			}
			r0 := objOf(rs[0])
			wantString(t, r0["id"], "r1", "routine id")
			wantString(t, r0["name"], "Push Day", "routine name")
			wantString(t, r0["emoji"], "🔥", "emoji")
			wantNumber(t, r0["exercise_count"], 2, "exercise_count")
			wantBool(t, r0["exclude_from_progression"], false, "exclude_from_progression")
		}},
		{"get_routine", `{"routine_id":"r1"}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["id"], "r1", "id")
			wantString(t, d["name"], "Push Day", "name")
			wantString(t, d["speed_unit"], "kmh", "speed_unit")
			wantNumber(t, d["revision"], 1, "revision")
			exs := rows(t, d["exercises"], "exercises")
			if len(exs) != 2 {
				t.Fatalf("exercises = %d, want 2", len(exs))
			}
			e0 := objOf(exs[0])
			wantString(t, e0["id"], "0025", "exercise id")
			wantString(t, e0["name"], "barbell bench press", "exercise name")
			wantNumber(t, e0["sets"], 3, "sets")
			wantNumber(t, e0["position"], 1, "position")
		}},
		{"get_routine missing", `{"routine_id":"nope"}`, nil}, // checked below: the error path
		{"preview_session", `{}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["date"], "2026-12-30", "date")
			wantString(t, d["routine_id"], "r1", "routine_id")
			wantString(t, d["routine_name"], "Push Day", "routine_name")
			wantString(t, d["unit"], "kg", "unit")
			// No startFrom on the profile: the routine's own reps open it.
			wantString(t, d["starts_from"], "plan", "starts_from")
			if str(d["policy"]) == "" {
				t.Error("policy missing")
			}
			if str(d["policy_name"]) == "" {
				t.Error("policy_name missing")
			}
			exs := rows(t, d["exercises"], "exercises")
			if len(exs) != 2 {
				t.Fatalf("exercises = %d, want 2", len(exs))
			}
			e0 := objOf(exs[0])
			wantString(t, e0["id"], "0025", "exercise id")
			wantString(t, e0["mode"], "reps", "mode")
			// The running programme targets the bench this week: 72.5 + 2.5
			// bump = 75, and the prescription says so.
			pres := objOf(e0["prescription"])
			if pres == nil {
				t.Fatal("prescription missing")
			}
			wantString(t, pres["kind"], "programme", "prescription kind")
			prog := objOf(pres["programme"])
			if prog == nil {
				t.Fatal("programme prescription carries no programme target")
			}
			wantNumber(t, prog["week"], 1, "programme week")
			wantNumber(t, prog["weeks"], 1, "programme weeks")
			wantNumber(t, prog["pct_1rm"], 75, "programme pct (72.5 + 2.5 bump)")
			wantNumber(t, prog["target_rpe"], 7, "programme target rpe")
			wantBool(t, prog["deload"], false, "programme deload")
			wantString(t, e0["weight_source"], "programme", "weight_source")
			wantString(t, e0["weight_source_text"], toolText("source_programme"), "weight_source_text")
			wantString(t, e0["reps_source"], "routine_plan", "reps_source")
			open := rows(t, e0["opening_sets"], "opening_sets")
			if len(open) != 3 {
				t.Fatalf("opening_sets = %d, want 3", len(open))
			}
			o0 := objOf(open[0])
			wantString(t, o0["phase"], "work", "opening phase")
			if str(o0["label"]) == "" {
				t.Error("opening set has no label")
			}
			planned := objOf(e0["planned"])
			if planned == nil || str(planned["summary"]) == "" {
				t.Error("planned summary missing")
			}
			// The squat has no programme target and no history: the routine's
			// own numbers, sourced as such.
			e1 := objOf(exs[1])
			wantString(t, e1["id"], "3593", "second exercise id")
		}},
		{"get_week_plan", `{}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["today"], "2026-12-30", "today")
			wantString(t, d["today_routine_id"], "r1", "today_routine_id")
			wantString(t, d["today_routine_name"], "Push Day", "today_routine_name")
			days := rows(t, d["days"], "days")
			if len(days) != 7 {
				t.Fatalf("days = %d, want 7", len(days))
			}
			d0 := objOf(days[0])
			wantString(t, d0["date"], "2026-12-30", "days[0].date")
			wantNumber(t, d0["weekday"], 3, "days[0].weekday")
			wantString(t, d0["weekday_name"], "Wednesday", "days[0].weekday_name")
			ids := rows(t, d0["routine_ids"], "days[0].routine_ids")
			if len(ids) != 1 || str(ids[0]) != "r1" {
				t.Errorf("days[0].routine_ids = %v, want [r1]", ids)
			}
			wantString(t, d0["planned_by"], "weekday", "days[0].planned_by")
			// The programme's own Monday/Thursday do not leak into the weekday
			// plan — that merge is the store's job when the programme starts.
			d1 := objOf(days[1])
			wantString(t, d1["date"], "2026-12-31", "days[1].date")
			if ids := rows(t, d1["routine_ids"], "days[1].routine_ids"); len(ids) != 0 {
				t.Errorf("days[1].routine_ids = %v, want []", ids)
			}
		}},
		{"list_workouts", `{"from":"2026-12-01"}`, func(t *testing.T, d map[string]any) {
			wantNumber(t, d["total_count"], 1, "total_count")
			wantNumber(t, d["matching_count"], 1, "matching_count")
			wantString(t, d["unit"], "kg", "unit")
			ws := rows(t, d["workouts"], "workouts")
			if len(ws) != 1 {
				t.Fatalf("workouts = %d, want 1", len(ws))
			}
			w0 := objOf(ws[0])
			wantString(t, w0["id"], "w1", "workout id")
			wantString(t, w0["date"], "2026-12-20", "workout date")
			wantString(t, w0["routine_name"], "Push Day", "routine_name")
			wantNumber(t, w0["sets_done"], 3, "sets_done")
			wantNumber(t, w0["sets_planned"], 3, "sets_planned")
			wantNumber(t, w0["volume"], 1272.5, "volume")
			wantNumber(t, w0["duration_ms"], 3600000, "duration_ms")
			wantNumber(t, w0["prs"], 1, "prs")
			wantNumber(t, w0["bodyweight_at_workout"], 79.5, "bodyweight_at_workout")
			if w0["gym"] != nil {
				t.Errorf("gym = %v, want null with no gyms", w0["gym"])
			}
		}},
		{"get_workout", `{"workout_id":"w1"}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["id"], "w1", "id")
			wantString(t, d["date"], "2026-12-20", "date")
			wantString(t, d["routine_name"], "Push Day", "routine_name")
			wantString(t, d["unit"], "kg", "unit")
			wantNumber(t, d["sets_done"], 3, "sets_done")
			wantNumber(t, d["volume"], 1272.5, "volume")
			wantNumber(t, d["started_at"], 1797760800000, "started_at")
			wantNumber(t, d["finished_at"], 1797764400000, "finished_at")
			entries := rows(t, d["entries"], "entries")
			if len(entries) != 1 {
				t.Fatalf("entries = %d, want 1", len(entries))
			}
			e0 := objOf(entries[0])
			wantString(t, e0["id"], "0025", "entry id")
			wantString(t, e0["name"], "barbell bench press", "entry name")
			if sets := rows(t, e0["sets"], "entry sets"); len(sets) != 3 {
				t.Errorf("entry sets = %d, want 3", len(sets))
			}
		}},
		{"get_bodyweight", `{}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["unit"], "kg", "unit")
			wantNumber(t, d["goal"], 80, "goal")
			wantNumber(t, d["count"], 2, "count")
			latest := objOf(d["latest"])
			if latest == nil {
				t.Fatal("latest missing")
			}
			wantString(t, latest["date"], "2026-12-28", "latest date")
			wantNumber(t, latest["weight"], 79.6, "latest weight")
			wantNumber(t, latest["delta_vs_goal"], -0.4, "latest delta_vs_goal")
			entries := rows(t, d["entries"], "entries")
			if len(entries) != 2 {
				t.Fatalf("entries = %d, want 2", len(entries))
			}
			e1 := objOf(entries[1])
			wantString(t, e1["date"], "2026-12-28", "entries[1].date")
			wantNumber(t, e1["delta_vs_goal"], -0.4, "entries[1].delta_vs_goal")
			if readings := rows(t, e1["readings"], "entries[1].readings"); len(readings) != 1 {
				t.Errorf("readings = %d, want the legacy synthesis of one", len(readings))
			}
		}},
		{"get_measurements", `{}`, func(t *testing.T, d map[string]any) {
			wantNumber(t, d["count"], 2, "count")
			fields := rows(t, d["fields"], "fields")
			found := false
			for _, f := range fields {
				if str(f) == "waist" {
					found = true
				}
			}
			if !found {
				t.Error("fields does not carry waist")
			}
			latest := objOf(d["latest"])
			if latest == nil {
				t.Fatal("latest missing")
			}
			wantString(t, latest["date"], "2026-12-27", "latest date")
			lv := objOf(latest["values"])
			wantNumber(t, lv["waist"], 85.2, "latest waist")
			change := objOf(d["change"])
			if change == nil {
				t.Fatal("change missing")
			}
			waist := objOf(change["waist"])
			if waist == nil {
				t.Fatal("change.waist missing")
			}
			wantNumber(t, waist["delta"], -0.8, "waist delta")
			chest := objOf(change["chest"])
			if chest == nil {
				t.Fatal("change.chest missing")
			}
			wantNumber(t, chest["delta"], 0.5, "chest delta")
		}},
		{"estimate_1rm", `{"exercise_id":"0025"}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["formula"], "epley", "formula")
			if str(d["formula_note"]) == "" {
				t.Error("formula_note missing")
			}
			ex := objOf(d["exercise"])
			if ex == nil {
				t.Fatal("exercise row missing")
			}
			wantString(t, ex["id"], "0025", "exercise id")
			best := objOf(d["best"])
			if best == nil {
				t.Fatal("best missing")
			}
			// Epley over the logged sets: 60×8 beats 62.5×5.
			wantNumber(t, best["w"], 60, "best weight")
			wantNumber(t, best["r"], 8, "best reps")
			wantNumber(t, best["est"], 76, "best estimate (60 × 1 + 8/30)")
			wantString(t, best["date"], "2026-12-20", "best date")
			if trend := rows(t, d["trend"], "trend"); len(trend) != 1 {
				t.Errorf("trend = %d, want one point for one session", len(trend))
			}
		}},
		{"estimate_1rm unknown", `{"exercise_id":"zzz"}`, nil}, // the no-qualifying-sets reason, checked below
		{"muscle_balance", `{"period":"month"}`, func(t *testing.T, d map[string]any) {
			wantString(t, d["cutoff_iso"], "2026-12-01", "cutoff_iso")
			wantString(t, d["period"], "month", "period")
			wantNumber(t, d["workouts_in_period"], 1, "workouts_in_period")
			worked := rows(t, d["worked"], "worked")
			if len(worked) == 0 {
				t.Error("worked is empty after a bench session")
			} else {
				w0 := objOf(worked[0])
				if str(w0["slug"]) == "" || str(w0["name"]) == "" {
					t.Errorf("worked[0] = %v, want slug+name", w0)
				}
			}
			if neg := rows(t, d["neglected"], "neglected"); len(neg) == 0 {
				t.Error("neglected is empty")
			}
			order := rows(t, d["muscle_order_head_to_toe"], "muscle_order_head_to_toe")
			if len(order) == 0 {
				t.Error("muscle order is empty")
			}
		}},
		{"get_programme", `{}`, func(t *testing.T, d map[string]any) {
			ps := rows(t, d["programmes"], "programmes")
			if len(ps) != 1 {
				t.Fatalf("programmes = %d, want 1", len(ps))
			}
			p0 := objOf(ps[0])
			wantString(t, p0["id"], "p1", "programme id")
			wantString(t, p0["name"], "Base Block", "programme name")
			wantNumber(t, p0["weeks"], 1, "weeks")
			ids := rows(t, p0["routine_ids"], "routine_ids")
			if len(ids) != 1 || str(ids[0]) != "r1" {
				t.Errorf("routine_ids = %v, want [r1]", ids)
			}
			sched := objOf(p0["schedule"])
			if sched == nil {
				t.Fatal("schedule missing")
			}
			wantString(t, sched["kind"], "weekdays", "schedule kind")
			days := objOf(sched["days"])
			mon := rows(t, days["Monday"], "schedule.days.Monday")
			if len(mon) != 1 || str(mon[0]) != "Push Day" {
				t.Errorf("Monday = %v, want [Push Day]", mon)
			}
			running := objOf(d["running"])
			if running == nil {
				t.Fatal("running missing")
			}
			wantNumber(t, running["week"], 1, "running week")
			wantNumber(t, running["weeks"], 1, "running weeks")
			wantBool(t, running["done"], false, "running done")
			wantBool(t, running["paused"], false, "running paused")
			wantString(t, running["started_on"], "2026-12-28", "running started_on")
			wantNumber(t, running["extra_pct_1rm"], 2.5, "running extra_pct_1rm")
			thisWeek := objOf(running["this_week"])
			if thisWeek == nil {
				t.Fatal("this_week missing")
			}
			targets := rows(t, thisWeek["targets"], "this_week.targets")
			if len(targets) != 1 {
				t.Fatalf("targets = %d, want 1", len(targets))
			}
			tg := objOf(targets[0])
			wantString(t, tg["exercise_id"], "0025", "target exercise")
			wantNumber(t, tg["pct_1rm"], 72.5, "target pct")
		}},
		{"search_exercises", `{"query":"bench press"}`, func(t *testing.T, d map[string]any) {
			exs := rows(t, d["exercises"], "exercises")
			if len(exs) == 0 {
				t.Fatal("no rows for 'bench press'")
			}
			if total, ok := d["total"].(int); !ok || total < len(exs) {
				t.Errorf("total = %v (%T), want ≥ the returned rows", d["total"], d["total"])
			}
			found := false
			for _, item := range exs {
				row := objOf(item)
				if str(row["id"]) == "0025" {
					found = true
					wantString(t, row["name"], "barbell bench press", "row name")
				}
			}
			if !found {
				t.Error("bench press (0025) is not in the results")
			}
		}},
		{"list_favourites", `{}`, func(t *testing.T, d map[string]any) {
			wantNumber(t, d["total"], 1, "total")
			exs := rows(t, d["exercises"], "exercises")
			if len(exs) != 1 {
				t.Fatalf("exercises = %d, want 1", len(exs))
			}
			e0 := objOf(exs[0])
			wantString(t, e0["id"], "0025", "id")
			wantString(t, e0["name"], "barbell bench press", "name")
			if e0["own"] != nil {
				t.Errorf("own = %v, want absent for a catalogue exercise", e0["own"])
			}
		}},
	}
	for _, c := range cases {
		if c.check == nil {
			continue // the error/shape paths are their own tests
		}
		t.Run(c.name, func(t *testing.T) {
			w := newToolWorld(t)
			c.check(t, w.run(t, c.name, c.args))
		})
	}
}

func TestToolErrorPaths(t *testing.T) {
	w := newToolWorld(t)
	t.Run("get_routine unknown id", func(t *testing.T) {
		_, err := w.r.Execute(w.ctx, w.p, "get_routine", json.RawMessage(`{"routine_id":"nope"}`))
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
	})
	t.Run("preview_session unknown routine", func(t *testing.T) {
		w.runErr(t, "preview_session", `{"routine_id":"nope"}`, ErrNotFound)
	})
	t.Run("get_workout unknown id", func(t *testing.T) {
		w.runErr(t, "get_workout", `{"workout_id":"zz"}`, ErrNotFound)
	})
	t.Run("estimate_1rm never trained", func(t *testing.T) {
		d := w.run(t, "estimate_1rm", `{"exercise_id":"1197"}`)
		if d["best"] != nil {
			t.Errorf("best = %v, want null for an untrained exercise", d["best"])
		}
		if str(d["no_estimate_reason"]) == "" {
			t.Error("no_estimate_reason missing")
		}
	})
	t.Run("muscle_balance needs a window", func(t *testing.T) {
		w.runErr(t, "muscle_balance", `{}`, ErrValidation)
		w.runErr(t, "muscle_balance", `{"period":"month","from":"2026-12-01"}`, ErrValidation)
	})
	t.Run("measurements from after to", func(t *testing.T) {
		w.runErr(t, "get_measurements", `{"from":"2026-12-10","to":"2026-12-01"}`, ErrValidation)
	})
	t.Run("unknown tool", func(t *testing.T) {
		w.runErr(t, "no_such_tool", `{}`, ErrValidation)
	})
	t.Run("unauthenticated", func(t *testing.T) {
		if _, err := w.r.Execute(context.Background(), w.p, "list_routines", nil); !errors.Is(err, ErrUnauthenticated) {
			t.Fatalf("err = %v, want ErrUnauthenticated", err)
		}
	})
}

/* ---------- the envelope and the allowlist ---------- */

func TestToolEnvelopeAndAllowlist(t *testing.T) {
	w := newToolWorld(t)
	out, err := w.r.Execute(w.ctx, w.p, "list_routines", nil)
	if err != nil {
		t.Fatal(err)
	}
	env := objOf(out)
	meta := objOf(env["completeness"])
	if meta == nil {
		t.Fatalf("completeness missing: %T", env["completeness"])
	}
	wantBool(t, meta["has_state"], true, "has_state")
	wantNumber(t, meta["revision"], 1, "revision")
	wantNumber(t, meta["derivation_version"], 1, "derivation_version")
	if str(meta["contract_version"]) != contractVersion {
		t.Errorf("contract_version = %v, want %q", meta["contract_version"], contractVersion)
	}

	tools := w.r.Tools(w.p)
	want := []string{
		"list_routines", "get_routine", "preview_session", "get_week_plan",
		"list_workouts", "get_workout", "get_bodyweight", "get_measurements",
		"estimate_1rm", "muscle_balance", "get_programme", "search_exercises",
		"list_favourites",
		"log_workout", "create_routine", "update_routine", "delete_routine",
		"create_exercise", "log_bodyweight",
	}
	if len(tools) != len(want) {
		t.Fatalf("tools = %d, want %d", len(tools), len(want))
	}
	for i, tool := range tools {
		if tool.Name != want[i] {
			t.Errorf("tool %d = %q, want %q", i, tool.Name, want[i])
		}
		if tool.Description == "" {
			t.Errorf("%s has no description", tool.Name)
		}
		if tool.Run == nil {
			t.Errorf("%s has no Run", tool.Name)
		}
	}
}

/* ---------- a profile that never synced ---------- */

func TestToolFreshProfile(t *testing.T) {
	e, _, ids, owner := newDocWorld(t)
	now := func() time.Time { return time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC) }
	e.Now = now
	r := &ToolRegistry{Engine: e, Now: now}
	ctx := principalCtx(t, ids)
	run := func(name, args string) map[string]any {
		out, err := r.Execute(ctx, owner, name, json.RawMessage(args))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		return objOf(objOf(out)["data"])
	}

	// Every read except search_exercises answers the no-state payload; the
	// catalogue search still works — a fresh account gets the library.
	for _, c := range []struct{ name, args string }{
		{"list_routines", `{}`},
		{"get_routine", `{}`},
		{"preview_session", `{}`},
		{"get_week_plan", `{}`},
		{"list_workouts", `{}`},
		{"get_workout", `{}`},
		{"get_bodyweight", `{}`},
		{"get_measurements", `{}`},
		{"estimate_1rm", `{}`},
		{"muscle_balance", `{"period":"month"}`}, // the window is validated before the state
		{"get_programme", `{}`},
		{"list_favourites", `{}`},
	} {
		d := run(c.name, c.args)
		wantString(t, d["error"], toolText("no_state"), c.name+" error")
		wantString(t, d["unit"], "kg", c.name+" unit")
	}
	d := run("search_exercises", `{"query":"bench press"}`)
	if total, ok := d["total"].(int); !ok || total < 1 {
		t.Errorf("search total = %v on a fresh profile, want catalogue rows", d["total"])
	}

	// The writes refuse: there is nothing to file a change into. (update and
	// delete answer their argument guards first, so they get args that pass
	// them.)
	for _, c := range []struct{ name, args string }{
		{"log_workout", `{}`},
		{"create_routine", `{}`},
		{"update_routine", `{"routine_id":"r1","name":"x"}`},
		{"delete_routine", `{"routine_id":"r1","confirm":true,"expected_revision":1}`},
		{"create_exercise", `{}`},
		{"log_bodyweight", `{}`},
	} {
		if _, err := r.Execute(ctx, owner, c.name, json.RawMessage(c.args)); !errors.Is(err, ErrNoState) {
			t.Errorf("%s: err = %v, want ErrNoState", c.name, err)
		}
	}
}

/* ---------- the six writes, in the order a session would need them ---------- */

func TestToolWritesRoundTrip(t *testing.T) {
	w := newToolWorld(t)

	t.Run("log_workout dry run then real", func(t *testing.T) {
		dry := w.run(t, "log_workout", `{"date":"2026-12-30","dry_run":true,"exercises":[{"exercise":"0032","sets":[{"reps":5,"weight":70}]}]}`)
		wantBool(t, dry["logged"], false, "dry logged")
		wantBool(t, dry["dry_run"], true, "dry_run")
		if objOf(dry["would_log"]) == nil {
			t.Error("would_log missing")
		}
		real := w.run(t, "log_workout", `{"date":"2026-12-30","exercises":[{"exercise":"0032","sets":[{"reps":5,"weight":70}]}]}`)
		wantBool(t, real["logged"], true, "logged")
		if str(real["workout_id"]) == "" {
			t.Error("workout_id missing")
		}
		wantString(t, real["date"], "2026-12-30", "date")
		wantNumber(t, real["revision"], 2, "revision")
	})

	t.Run("create_routine", func(t *testing.T) {
		d := w.run(t, "create_routine", `{"name":"Pull Day","exercises":[{"exercise":"0032","sets":3,"reps":5}]}`)
		wantBool(t, d["saved"], true, "saved")
		wantNumber(t, d["revision"], 3, "revision")
		routine := objOf(d["routine"])
		if routine == nil {
			t.Fatal("routine missing")
		}
		wantString(t, routine["name"], "Pull Day", "routine name")
		list := w.run(t, "list_routines", `{}`)
		if rs := rows(t, list["routines"], "routines"); len(rs) != 2 {
			t.Errorf("routines = %d after create, want 2", len(rs))
		}
	})

	t.Run("update_routine over the revision it read", func(t *testing.T) {
		d := w.run(t, "update_routine", `{"routine_id":"r1","name":"Push Day II","expected_revision":3}`)
		wantBool(t, d["saved"], true, "saved")
		routine := objOf(d["routine"])
		if routine == nil {
			t.Fatal("routine missing")
		}
		wantString(t, routine["name"], "Push Day II", "renamed")
		// A stale expected_revision answers the conflict, never a silent write.
		stale := w.run(t, "update_routine", `{"routine_id":"r1","name":"Push Day III","expected_revision":1}`)
		wantBool(t, stale["saved"], false, "stale saved")
		wantBool(t, stale["conflict"], true, "stale conflict")
	})

	t.Run("delete_routine only after confirm", func(t *testing.T) {
		ask := w.run(t, "delete_routine", `{"routine_id":"r1"}`)
		wantBool(t, ask["saved"], false, "unconfirmed saved")
		gone := w.run(t, "delete_routine", `{"routine_id":"r1","confirm":true,"expected_revision":4}`)
		wantBool(t, gone["saved"], true, "saved")
		deleted := objOf(gone["deleted"])
		if deleted == nil {
			t.Fatal("deleted missing")
		}
		wantString(t, deleted["id"], "r1", "deleted id")
		list := w.run(t, "list_routines", `{}`)
		if rs := rows(t, list["routines"], "routines"); len(rs) != 1 {
			t.Errorf("routines = %d after delete, want 1", len(rs))
		}
	})

	t.Run("create_exercise", func(t *testing.T) {
		d := w.run(t, "create_exercise", `{"name":"Zorba plank pull"}`)
		wantBool(t, d["saved"], true, "saved")
		ex := objOf(d["exercise"])
		if ex == nil {
			t.Fatal("exercise missing")
		}
		wantString(t, ex["name"], "Zorba plank pull", "exercise name")
		if str(ex["id"]) == "" {
			t.Error("exercise id missing")
		}
		search := w.run(t, "search_exercises", `{"query":"zorba"}`)
		found := false
		for _, item := range rows(t, search["exercises"], "search rows") {
			row := objOf(item)
			if str(row["id"]) == str(ex["id"]) {
				found = true
				wantBool(t, row["own"], true, "own")
			}
		}
		if !found {
			t.Error("the new exercise is not in the library")
		}
	})

	t.Run("log_bodyweight", func(t *testing.T) {
		d := w.run(t, "log_bodyweight", `{"weight":79.2,"date":"2026-12-30"}`)
		wantBool(t, d["saved"], true, "saved")
		bw := w.run(t, "get_bodyweight", `{"to":"2026-12-30"}`)
		wantNumber(t, bw["count"], 3, "count")
		latest := objOf(bw["latest"])
		wantString(t, latest["date"], "2026-12-30", "latest date")
		wantNumber(t, latest["weight"], 79.2, "latest weight")
		wantNumber(t, latest["delta_vs_goal"], -0.8, "latest delta_vs_goal")
	})
}
