// The openGym tool surface (ADR 0026 D6/D7, S5a): the 19 tools openGym's MCP
// server serves — 13 reads and 6 writes — ported onto the Go engine. Every
// tool reads and writes the principal's document through DocEngine (no HTTP
// hop), the catalogue is the vendored EXDB, and the answer shapes are the
// MCP server's own: the same JSON an openGym client gets, with the engine's
// revision instead of the pod's.
//
// The registry mirrors training.ToolRegistry: a typed, principal-scoped
// catalog, identity derived server-side (never a tool argument), and the
// {data, completeness} envelope the AI layer unwraps. The positive allowlist
// is the whole catalog — the six writes are in it because the orchestrator
// (the router's proposal-and-confirmation design, S5b) owns the exposure
// decision, not this registry.
package opengym

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Tool is a typed, server-side, principal-scoped operation available to the
// AI layer (training.Tool's shape, deliberately: one seam for every domain).
// Write marks the six tools that mutate the document: the orchestrator's
// proposal-and-confirmation design (ADR 0026 S5b) plans them into a pending
// change list instead of executing them in the answer path.
type Tool struct {
	Name        string
	Description string
	Run         func(ctx context.Context, args json.RawMessage) (any, error)
	// Write is the read/write classification the S5b router splits a plan
	// on. It is a catalog fact (the MCP server's own tools.json declares
	// the same half), never a per-call decision.
	Write bool
}

// ToolRegistry exposes the openGym tool catalog over one principal's engine
// document.
type ToolRegistry struct {
	Engine *DocEngine
	// Now is the test seam pinning the clock (rate window, "today"); nil is
	// time.Now.
	Now func() time.Time

	// The hour's saves per profile key (write-tools.js savesBy): the write
	// budget is per principal, and a nil map lazily initialises.
	saves  map[string][]time.Time
	saveMu sync.Mutex
}

func (r *ToolRegistry) now() time.Time {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now()
}

// Execute runs one named tool for the principal: the positive-allowlist
// lookup, empty arguments as {}, unknown tools an error.
func (r *ToolRegistry) Execute(ctx context.Context, p Principal, name string, args json.RawMessage) (any, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return nil, ErrUnauthenticated
	}
	for _, tool := range r.Tools(p) {
		if tool.Name == name {
			b := args
			if len(b) == 0 {
				b = json.RawMessage(`{}`)
			}
			return tool.Run(ctx, b)
		}
	}
	return nil, fmt.Errorf("%w: unknown tool", ErrValidation)
}

// ErrUnauthenticated: the tool ran without a resolved principal.
var ErrUnauthenticated = fmt.Errorf("opengym: unauthenticated")

// completeness is the envelope's metadata half: the derivation and contract
// versions the citation labels carry, and the document's own sync state —
// whether the profile has synced and the revision the tools read. A failing
// load labels metadata_incomplete rather than guessing.
func (r *ToolRegistry) completeness(ctx context.Context, p Principal) map[string]any {
	meta := map[string]any{
		"derivation_version": derivationVersion,
		"contract_version":   contractVersion,
	}
	snap, err := r.Engine.Load(ctx, p)
	if err != nil {
		meta["metadata_incomplete"] = true
		return meta
	}
	meta["has_state"] = snap.Exists && len(snap.Doc) > 0
	meta["revision"] = snap.Rev
	return meta
}

// withMeta wraps a tool payload with its completeness envelope — the
// {data, completeness} shape every domain registry returns.
func withMeta(data any, meta map[string]any) any {
	return map[string]any{"data": data, "completeness": meta}
}

// Tools returns the openGym tool catalog bound to the resolved principal, in
// the MCP server's own order (mcp-tools.js TOOLS, then the write tools):
// the thirteen reads first, then the six writes.
func (r *ToolRegistry) Tools(p Principal) []Tool {
	bound := func(fn func(context.Context, json.RawMessage) (any, error)) func(context.Context, json.RawMessage) (any, error) {
		return fn
	}
	// envelope wraps a handler's payload with the completeness metadata.
	envelope := func(name string, fn func(ctx context.Context, args json.RawMessage) (any, error)) func(context.Context, json.RawMessage) (any, error) {
		return func(ctx context.Context, args json.RawMessage) (any, error) {
			data, err := fn(ctx, args)
			if err != nil {
				return nil, err
			}
			return withMeta(data, r.completeness(ctx, p)), nil
		}
	}
	read := func(name string, fn func(context.Context, json.RawMessage) (any, error)) Tool {
		return Tool{Name: name, Description: toolDescription(name), Run: bound(envelope(name, fn))}
	}
	write := func(name string, fn func(context.Context, json.RawMessage) (any, error)) Tool {
		return Tool{Name: name, Description: toolDescription(name), Run: bound(envelope(name, fn)), Write: true}
	}
	tools := []Tool{
		read("list_routines", r.listRoutines),
		read("get_routine", r.getRoutine),
		read("preview_session", r.previewSession),
		read("get_week_plan", r.getWeekPlan),
		read("list_workouts", r.listWorkouts),
		read("get_workout", r.getWorkout),
		read("get_bodyweight", r.getBodyweight),
		read("get_measurements", r.getMeasurements),
		read("estimate_1rm", r.estimate1RM),
		read("muscle_balance", r.muscleBalance),
		read("get_programme", r.getProgramme),
		read("search_exercises", r.searchExercises),
		read("list_favourites", r.listFavourites),
		write("log_workout", r.logWorkout),
		write("create_routine", r.createRoutine),
		write("update_routine", r.updateRoutine),
		write("delete_routine", r.deleteRoutine),
		write("create_exercise", r.createExercise),
		write("log_bodyweight", r.logBodyweight),
	}
	return tools
}

// toolDescription is the MCP server's description for a tool: the EN
// dictionary carries the reads; the write tools' descriptions are their own
// files' literals (write-tools.js, routine-tools.js, bodyweight-tools.js),
// ported here verbatim.
func toolDescription(name string) string {
	switch name {
	case "list_routines":
		return t("tool_list_routines")
	case "get_routine":
		return t("tool_get_routine")
	case "get_week_plan":
		return t("tool_get_week_plan")
	case "list_workouts":
		return t("tool_list_workouts")
	case "get_workout":
		return t("tool_get_workout")
	case "get_bodyweight":
		return t("tool_get_bodyweight")
	case "get_measurements":
		return t("tool_get_measurements")
	case "estimate_1rm":
		return tSub("tool_estimate_1rm", map[string]string{"cap": "12"})
	case "muscle_balance":
		return t("tool_muscle_balance")
	case "preview_session":
		return t("tool_preview_session")
	case "log_workout":
		return strings.Join([]string{
			"Log a workout the user describes into their openGym history (it syncs to all their devices). Turn what they said into exercises and one entry per set:",
			"\"curls, 12 kg, 12/12/10\" is three sets of {reps, weight: 12}; \"3 sets of 12, except the last was 10\" is 12, 12, 10.",
			"Ask instead of assuming when the weight, the number of sets or the reps are unclear.",
			"Exercises are matched against the user's library by name or id. A common name resolves to the library's default variant (\"shoulder press\" is the barbell one): when the reply's `name` differs from `you_said` and the variant matters (dumbbell vs barbell, machine vs cable), confirm with the user, or pass an id. If a name matches several exercises, or none, nothing is saved and `problems` lists candidates: ask the user which one, then call again with its id.",
			"Only set create_custom for an exercise the user confirms is not in the library.",
			"Call with dry_run: true first when you had to interpret anything, show the user the preview, and log it once they agree.",
			"Cardio is minutes per set plus speed or distance and an optional incline: \"20 min treadmill walk at 3.5 mph, incline 7\" is {exercise: \"treadmill\", sets: [{minutes: 20, speed: 3.5, incline: 7}]} with speed_unit \"mph\".",
			"Calling again with the same description does not log it twice. Supersets are not supported here.",
		}, " ")
	case "create_routine":
		return strings.Join([]string{
			"Create a routine in the user's openGym plan (it syncs to all their devices), e.g. \"squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays\".",
			"Exercises are matched against the library like log_workout: when a name matches several or none, nothing is saved and `problems` lists candidates to put to the user.",
			"Each exercise starts the way picking it in the app starts it; only what you pass is set on top. For cardio, set numeric targets on that exercise, for example {exercise: \"treadmill\", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent on incline-capable cardio. A note is text only and does not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `weekdays` puts it on those days of the weekly plan, next to whatever is planned there already.",
			"Rep ranges and progression: `policy` on the routine or an exercise (\"double\"), and `reps_min` with `reps` for the range, e.g. {exercise: \"bench press\", reps_min: 8, reps: 12}, and `increment` for its own weight step. `side: true` plans it per side, with `reps` the total of both sides (8 each side is reps 16); `bodyweight: true` for a bodyweight exercise, where `weight` is the load added. Supersets: the same `superset` label on exercises next to each other. Band exercises: `bands` by the profile's band names, never a weight.",
			"Warm-ups: `warmups` on an exercise, e.g. [{bar: true, reps: 10}, {percent: 50, reps: 5}, {percent: 75, reps: 3}], or \"auto\" / \"none\".",
			"An exercise the user confirms is not in the library is made as their own with create_custom (and body_part when the name does not say); the answer lists it under new_custom_exercises. A name close to one library exercise is planned as that one, so check the names in the answer.",
			"`folder` files it under that folder in Plan: when the user keeps related routines in a folder (a programme, a training block), put the new one there too, and ask when it is not clear which.",
			"Training max rules, per exercise: {exercise: \"squat\", policy: \"wendler\", training_max: 140} runs 5/3/1 (5s, 3s, 5/3/1 with the last set as many reps as possible, then a deload week); policy \"accumulation\" with reps_min and reps builds reps at a share of the training max, then a few heavy intensification sessions. Top set and back-off: back_off_percent (and back_off_reps). sets_to_failure: \"last\", \"all\" or set numbers.",
			"`note` is a note for the whole routine, shown at the top of its workout.",
		}, " ")
	case "update_routine":
		return strings.Join([]string{
			"Change a routine: rename it, replace its exercise list, append exercises, move it to another folder, or move it to other weekdays. Use routine_id from list_routines.",
			"`exercises` is the whole new list in order; an exercise named again keeps everything its slot had (rest, warm-ups, progression, notes) except what you pass. For cardio, set numeric targets on the exercise itself, e.g. {exercise: \"treadmill\", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent when supported. Notes are text only and do not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `add_exercises` appends. `weekdays` is every day it should be on (it leaves the others); omit it to leave the schedule alone.",
			"Each exercise takes the same reps_min, policy, training_max (and the other training-max numbers), back_off_percent, back_off_reps, sets_to_failure, superset, bands, side, bodyweight, increment, hold_sec, warmups and create_custom as in create_routine; `policy` at the top changes the routine's own rule.",
			"`folder` moves it to that folder (an existing one from list_routines, or a new name) and \"\" takes it out of its folder; omit it to leave it where it is.",
			"`note` replaces the routine's own note and \"\" clears it; omit it to leave the note as it is.",
			"Pass expected_revision (from get_routine) when the user confirmed a change against what they saw: if the profile moved since, nothing is saved and you get a conflict to read again.",
		}, " ")
	case "delete_routine":
		return "Delete a routine from the plan, and from every weekday and date it was planned on. Logged workouts stay. Only after the user said yes to deleting that routine by name: pass confirm: true and expected_revision from get_routine or list_routines. If the profile changed since, nothing is deleted and you get a conflict to read again."
	case "create_exercise":
		return strings.Join([]string{
			"Add an exercise of the user's own to their openGym library (it syncs to their devices, and only they see it), for something the library does not have, e.g. \"Tindeq 20 mm half crimp pull\".",
			"Search with search_exercises first. A name the library or the user already has, a common name for one (\"skull crusher\") or another spelling (\"push up\") is refused with the id to use; a name that means several (\"pull up\") comes back with the candidates to ask about.",
			"A name a word or two short of library names is still made, with those in close_matches: show them in the dry run, and use one of their ids instead if it is the same exercise.",
			"body_part is needed when the name does not say it. primary_muscles and secondary_muscles are optional, as in the app; without them muscle_balance counts it from its body part. The new id works in create_routine, update_routine and log_workout at once.",
			"Call with dry_run: true first, show the user the name, and save once they agree.",
		}, " ")
	case "log_bodyweight":
		return strings.Join([]string{
			"Log a weigh-in the user tells you (\"I weighed 78.4 this morning\") into their openGym body-weight log; it syncs to all their devices.",
			"A day can hold several weigh-ins, each at its time: without `time`, one logged for today is at the current time, one for an earlier day at the time of that day's first weigh-in (or 08:00). Saving again at the same time of the same day corrects that weigh-in instead of adding a second one.",
			"The day's value on the charts (`day.weight`) is the one the profile's daily-value setting picks: the first of the day, the average or the last.",
			"A weight more than 15% off the last weigh-in is not saved: ask the user, then call again with confirmed: true. Call with dry_run: true when you had to interpret the number.",
		}, " ")
	}
	return name
}
