// The MCP server's own i18n (mcp/i18n.js): locale selection is deliberately
// independent of the browser's i18n runtime — OPENGYM_LOCALE accepts a
// language tag and unknown or missing locales keep the English contract.
//
// The English dictionary is the contract: every string a tool answers with is
// either a value here or a template the lib substitutes into itself. The
// Italian copy is the same contract in another language; the engine port
// serves EN (the profile's `lang` picks it up only where a handler reads it),
// so IT defers with the rest of the locale runtime.
//
// t() is the readers' entry point: a string value, or the key itself when the
// dictionary does not carry it (the lib's templates — "{0} min", "TM {0}",
// "hold {0} s" — read as the key with the substitution done by the caller,
// because in English the pack carries them verbatim).
package opengym

import (
	"regexp"
	"strings"
)

// enStrings: the English contract dictionary (mcp-i18n.js EN).
var enStrings = map[string]string{
	"tool_list_routines":      "List the workout routines saved in the user's openGym profile (the same list the Plan screen shows). Each routine is a named set of exercises with set/rep targets, with the `folder` Plan lists it under (null when in none); `folders` names the folders in use, in Plan's order. Use this to discover the plan structure before diving into a specific routine or today's workout.",
	"tool_get_routine":        "Get the full exercise list for a single routine (the same view the routine editor shows). Returns mode (reps/time/cardio); cardio includes `minutes`, `speed` in `speed_unit` (canonical kmh), and `incline` when set; also set/rep/weight targets (a `pyramid` list of per-set rep targets, 'max' meaning as many reps as possible, when the exercise uses pyramid sets, with `pyramid_rest_sec` and `pyramid_weight` per set where planned, 0 meaning the exercise's rest or last time's weight), superset links, any per-exercise custom increment or Epley deload factor, and each exercise's own rest in seconds (absent means it inherits the global rest timer). `folder` is the folder Plan lists it under, null when in none. `warmups` (rep exercises) is the slot's warm-ups: 'own' with `sets` (percent of the work weight or the bar, reps, `about` the load at the planned weight), 'auto' (generated), 'none', 'count' (the older ramp-set number) or 'setting' (follows Settings → Warm-ups). `side: true` means per side: `reps` and `reps_min` are then the total of both sides (reps_per_side is half), and a hold is done once per side. `bodyweight` says whether the body is the load, `weight` then being the load added. `note` is the note for the whole routine, null when it has none. Under wendler (5/3/1) or accumulation an exercise has `training_max` and `training_max_increment` in the profile's unit when set (without one the rule starts from 90 % of the best estimated 1RM), and accumulation the numbers it runs on (`accumulation_percent`, `intensification_sets`, `intensification_reps`, `intensification_percent`, `intensification_sessions`). `back_off: true` is a top set followed by lighter back-off sets, at `back_off_percent` of the top set (and `back_off_reps`) when set, else one weight step down each. `sets_to_failure` is \"last\", \"all\" or the set numbers planned to failure. `hold_sec` (rep exercises) is how many seconds every rep is held before going back to rest, as in \"3 × 10 · hold 5 s\". Use routine_id from list_routines.",
	"tool_get_week_plan":      "Show the user's training plan. `days` is the authoritative answer to \"what is planned when\": the next seven dates from today with the routines planned for each (a date can hold several — a combined day) and how each was decided: a coach-week session (\"coach\"), a session the user pinned to that date (\"pinned\"), a one-off routine override (\"override\"), a \"rest\" override (\"rest_override\"), the weekday plan (\"weekday\") or nothing (\"rest\"). `coach_week` is the current coach week when one is running (a week written by an external planner through the API, never by the app): its sessions are done IN ORDER on whatever days the user trains (no weekday attached), the first undone one is today's session, a session can be pinned to a date, and `waiting` means the week starts on `starts_on`. `weekdays` is the user's own weekly plan keyed by JS getDay() (Sunday=0 … Saturday=6, the openGym state convention) — in a coach week it holds only the routines the user planned themselves, which ride along beside the coach-week session.",
	"tool_list_workouts":      "List recent finished workouts, newest first. Each item summarises the date, exercise count, sets done / planned, total volume (in the user's unit), duration and whether PRs were set. Use this before drilling into a specific date with get_workout.",
	"tool_get_workout":        "Get the full breakdown of one workout: every exercise, its mode (reps/time/cardio), the target, and per-set labels (e.g. \"5 @ 60 kg\", \"1:30 · 20 kg\"), and form_videos: how many sets the user filmed (a count only; the videos are never shared). `note` is the note on the whole session, each entry's `note` the one written on that exercise (`note_pinned`: it shows again next time), and `attached_media` how many photos and videos are on the workout (a count only; they are never shared). Read the notes before judging a session: \"swapped for the machine\" or \"RIR 0\" changes what the numbers mean. Each set carries `at` (when it was ticked, ms since epoch) and `hr` ({avg, max} bpm) when they were recorded; the session carries started_at and finished_at (ms since epoch) and its own hr. Identify it by workout_id (from list_workouts) or by date. Use list_workouts first if you don't know either.",
	"tool_get_bodyweight":     "Get the body-weight log: one entry per day, chronological, with the day's weight, current goal, deltas vs goal (signed positive = above goal), and a latest summary. A day can hold several weigh-ins: each entry lists them under `readings` with their local time (HH:MM, null when unknown), and the day's `weight` is the one the profile's daily-value setting picks (`daily_value`: first = morning, avg = average of the day, last). Useful for \"am I trending toward my weight goal?\" questions.",
	"tool_estimate_1rm":       "Estimate one-rep max with the formula the user picked in Settings (Epley unless they changed it), or the one `formula` names: Epley, Brzycki, Lombardi, O'Conner, Mayhew, Wathan, Lander, or weighted (a blend of all of them). If an exercise_id is given, returns the all-time best estimate for that exercise with the source set (weight × reps + date) and the trend across history. If no exercise_id is given, returns a PR table across all reps-mode exercises (sorted highest first). Every estimate comes with `low` and `high`: what the other formulas make of the same set, so the spread is honest (a single rep is a measurement, low = high). Refuses to guess above {cap} reps — above that, formulas diverge past 10% and \"work capacity\" is read instead of \"maximal strength\".",
	"tool_muscle_balance":     "Show which muscles the user has trained in a period, ranked by \"effective sets\" (volume in kg is intentionally not used — 100 kg leg press vs 12 kg lateral raise say nothing about which muscle worked harder). Reports worked muscles with a 0-4 relative level (1 = some work, 4 = most worked) and the muscles trained zero times in that period — useful for \"what am I neglecting?\" questions. Give `period` for a window ending today, or `from` and/or `to` for any dates, e.g. last month or the week before a deload.",
	"tool_preview_session":    "Preview the session a routine will actually open with — the numbers the user will see after the progression policy and their training history have overridden the routine's own targets. This is NOT the same as get_routine: a routine storing \"squat 3x8 @ 60kg\" can open at 75kg because the policy progressed or deloaded from that routine's last logged session. The reps are the routine's own unless a policy that moves reps moved them, or the profile starts planned sessions from the last session (starts_from). Always call this (not get_routine) before telling someone what weight they are about to lift, or before judging whether an edit to a routine had any effect. Returns, per exercise, the planned target, the policy's decision and its stated reason, the opening set rows, and where each number came from. Defaults to today's scheduled routine.",
	"arg_from_workouts":       "Inclusive start date YYYY-MM-DD. Defaults to no lower bound (list most recent).",
	"arg_from_bodyweight":     "Inclusive start date YYYY-MM-DD.",
	"arg_to":                  "Inclusive end date YYYY-MM-DD. Defaults to today.",
	"arg_workout_limit":       "Max items to return. Defaults to 25.",
	"arg_workout_date":        "The workout date as YYYY-MM-DD. If two sessions share that date, the answer lists them instead and asks for a workout_id.",
	"arg_workout_id":          "The id from list_workouts. Preferred: it names one session even on a day with two.",
	"arg_estimate_exercise":   "An exercise id from list_routines or get_workout entries. If omitted, returns a full PR table.",
	"arg_formula":             "Formula to use. Defaults to the one picked in Settings ({formula} unless changed).",
	"arg_period":              "window ending today: last 7 days, last 30 days, or all-time. Not with from/to.",
	"arg_preview_routine":     "Routine to preview. Defaults to the routine scheduled for `date`.",
	"arg_preview_date":        "Date the session would be started on, YYYY-MM-DD. Affects which routine is scheduled and any one-off day override. Defaults to today.",
	"date_format":             "must be YYYY-MM-DD",
	"invalid_date":            "not a date the calendar has (YYYY-MM-DD)",
	"invalid_uid":             "OPENGYM_UID is invalid. Check the server configuration.",
	"missing_data_dir":        "The openGym data directory is unavailable. Check OPENGYM_DATA and the server configuration.",
	"no_state":                "no synced state yet — sign in at least once from a device so the openGym api can save a state file for this profile",
	"no_routine":              "no routine with id {id}",
	"no_workout_id":           "no workout with id {id}",
	"no_workout_date":         "no workout on {date}",
	"need_workout_selector":   "get_workout needs either workout_id or date",
	"ambiguous_workouts":      "{count} workouts were logged on {date} — call get_workout again with one of these workout_id values.",
	"no_routine_scheduled":    "no routine is scheduled for this date (rest day)",
	"estimate_note":           "Estimates use the {formula} formula. Cap at {cap} reps applies; r=1 is treated as the measurement, not an estimate.",
	"no_qualifying_sets":      "This exercise has logged sets, but none of them qualify: every set was above the {cap}-rep cap, or carried no weight. That is not the same as never having trained it.",
	"unknown_exercise":        "No exercise with id {id} exists — not in the catalogue, not among this profile's custom exercises, and nothing is logged against it. Check the id against list_routines or a get_workout entry.",
	"no_completed_sets":       "No completed sets logged for this exercise.",
	"tool_get_measurements":   "Get the body measurements logged on the Measurements screen: one entry per day, oldest first, with the fields measured that day (a field not measured is absent, never 0) and the day's note, plus `change` per field between its first and last reading in the window and the `latest` entry. Built-in fields use these keys: {keys}; `labels` names every field returned. A custom field is keyed `other:<id>`. `units` says what each value is in, always the stored unit: lengths in cm, masses in kg, body fat in %, blood pressure in mmHg, pulse in bpm, null for a custom field without a unit. Convert for the user if their profile shows inches or pounds.",
	"arg_measurement_fields":  "Only these fields, by key (\"waist\", \"other:ab12\") or by name (\"Waist\"). Defaults to every field with a reading in the window.",
	"arg_from_balance":        "Inclusive start date YYYY-MM-DD of a window of dates, instead of `period`. Omit with `to` for everything up to `to`.",
	"arg_to_balance":          "Inclusive end date YYYY-MM-DD of a window of dates, instead of `period`. Defaults to today when `from` is given.",
	"balance_period_or_dates": "give period or from/to, not both",
	"balance_needs_window":    "muscle_balance needs period, or from and/or to",
	"from_after_to":           "from ({from}) is after to ({to})",
	"no_measurements":         "no measurements logged in this window",
	"source_programme":        "the running programme's %1RM target for this week, from the best estimated 1RM",
	"source_progression":      "the progression policy overrode the routine",
	"source_confirmed_weight": "your confirmed working weight for this exercise",
	"source_last_session":     "carried over from the last time this routine had this exercise (or any routine, if this one never has)",
	"source_routine_plan":     "the routine's own target",
}

// weekdayNamesEN: JS getDay() order (Sunday first), the state's own convention.
var weekdayNamesEN = []string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}

// policyNamesEN: the EN dictionary's policy names — six of them. The other
// six policies (steady, undulating, density, ladder, wendler, accumulation)
// have no dictionary entry and read through POLICY_NAME (progression.ts);
// policyName resolves the chain.
var policyNamesEN = map[string]string{
	"off":       "No automatic progression",
	"linear":    "Linear progression",
	"greyskull": "Greyskull LP",
	"double":    "Double progression",
	"triple":    "Triple progression",
	"time":      "Add time",
}

// muscleNamesEN: the EN dictionary carries none — muscle names resolve
// through MUSCLE_NAME (muscles.ts), which muscleName already does.
var muscleNamesEN = map[string]string{}

var placeholderRE = regexp.MustCompile(`\{(\w+)\}`)

// localeCode is mcp-i18n.js localeCode: a language tag down to its base,
// Italian kept, everything else the English contract.
func localeCode(locale string) string {
	raw := strings.ReplaceAll(strings.TrimSpace(locale), "_", "-")
	base := strings.ToLower(strings.SplitN(raw, "-", 2)[0])
	if base == "it" {
		return "it"
	}
	return "en"
}

// dateLocale is i18n-core's dateLocale: the EN contract formats numbers and
// dates en-GB (comma thousands, day-first), which is what fmtNum mirrors.
func dateLocale() string { return "en-GB" }

// t is mcp-i18n.js t for the string keys: the EN value, or the key itself
// when the dictionary does not carry it (the lib's templates read as the key —
// in English the pack carries them verbatim).
func t(key string) string {
	if v, ok := enStrings[key]; ok {
		return v
	}
	return key
}

// tSub is t with {name} substitutions: the params' value for each name the
// key carries, an unknown name left as it is.
func tSub(key string, params map[string]string) string {
	v := t(key)
	if len(params) == 0 {
		return v
	}
	return placeholderRE.ReplaceAllStringFunc(v, func(m string) string {
		name := m[1 : len(m)-1]
		if rep, ok := params[name]; ok {
			return rep
		}
		return m
	})
}

// tList is the dictionary's list values (weekday_names).
func tList(key string) []string {
	if key == "weekday_names" {
		out := make([]string, len(weekdayNamesEN))
		copy(out, weekdayNamesEN)
		return out
	}
	return nil
}

// tMap is the dictionary's object values (policy_names, muscle_names).
func tMap(key string) map[string]string {
	switch key {
	case "policy_names":
		return policyNamesEN
	case "muscle_names":
		return muscleNamesEN
	}
	return nil
}
