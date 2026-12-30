package ai

import (
	"encoding/json"
	"strings"
	"testing"
)

func toolArgMap(t *testing.T, raw json.RawMessage) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("tool args %q: %v", raw, err)
	}
	return m
}

func TestRouteHintTrainingSummary(t *testing.T) {
	plan := Route("whatever the question is", "training_summary", AskParams{})
	if plan.Intent != IntentTrainingSummary {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 1 || plan.Tools[0].Name != "weekly_summary" {
		t.Fatalf("tools = %+v", plan.Tools)
	}
	if len(plan.Scopes) != 1 || plan.Scopes[0] != ScopeTrainingSummary {
		t.Fatalf("scopes = %v", plan.Scopes)
	}
}

func TestRouteUnknownHintRefuses(t *testing.T) {
	plan := Route("summarize my workouts", "quantum_summary", AskParams{})
	if plan.Intent != IntentUnsupported {
		t.Fatalf("intent = %q, want unsupported for an uncatalogued hint", plan.Intent)
	}
	if !strings.Contains(plan.Reason, "quantum_summary") {
		t.Fatalf("reason should name the unknown hint: %q", plan.Reason)
	}
}

func TestRouteWorkoutDetailRequiresSession(t *testing.T) {
	plan := Route("details of this workout", "workout_detail", AskParams{})
	if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "session_id") {
		t.Fatalf("missing session_id should refuse with a labelled reason: %+v", plan)
	}
	plan = Route("details of this workout", "workout_detail", AskParams{SessionID: "sess-1"})
	if plan.Intent != IntentWorkoutDetail {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 1 || plan.Tools[0].Name != "get_workout" {
		t.Fatalf("tools = %+v", plan.Tools)
	}
	args := toolArgMap(t, plan.Tools[0].Args)
	if args["session_id"] != "sess-1" {
		t.Errorf("args = %v", args)
	}
	if len(plan.Scopes) != 1 || plan.Scopes[0] != ScopeTrainingDetail {
		t.Errorf("scopes = %v", plan.Scopes)
	}
}

func TestRouteExerciseProgressionRequiresExercise(t *testing.T) {
	plan := Route("progression please", "exercise_progression", AskParams{})
	if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "exercise name") {
		t.Fatalf("missing exercise should refuse: %+v", plan)
	}
	plan = Route("progression please", "exercise_progression", AskParams{Exercise: "bench press"})
	if plan.Intent != IntentExerciseProgression {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 1 || plan.Tools[0].Name != "exercise_progression" {
		t.Fatalf("tools = %+v", plan.Tools)
	}
	args := toolArgMap(t, plan.Tools[0].Args)
	if args["exercise"] != "bench press" {
		t.Errorf("args = %v", args)
	}
}

func TestRouteWeeklyReviewBoundedTools(t *testing.T) {
	plan := Route("weekly review", "weekly_review", AskParams{})
	if plan.Intent != IntentWeeklyReview {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 2 || plan.Tools[0].Name != "weekly_summary" || plan.Tools[1].Name != "list_workouts" {
		t.Fatalf("tools = %+v", plan.Tools)
	}
	args := toolArgMap(t, plan.Tools[1].Args)
	if args["limit"] != float64(weeklyReviewListLimit) {
		t.Errorf("list_workouts limit = %v, want the bounded %d", args["limit"], weeklyReviewListLimit)
	}
}

func TestRoutePlanRequest(t *testing.T) {
	plan := Route("my plans", "plan_request", AskParams{})
	if plan.Intent != IntentPlanRequest || len(plan.Tools) != 1 || plan.Tools[0].Name != "list_plans" {
		t.Fatalf("plan = %+v", plan)
	}
	plan = Route("my plans", "plan_request", AskParams{PlanID: "plan-1"})
	if len(plan.Tools) != 2 || plan.Tools[1].Name != "list_plan_versions" {
		t.Fatalf("plan with id = %+v", plan)
	}
	args := toolArgMap(t, plan.Tools[1].Args)
	if args["plan_id"] != "plan-1" {
		t.Errorf("args = %v", args)
	}
}

func TestRouteStagedIntentsRefuseWithLabels(t *testing.T) {
	for _, hint := range []string{"finance_summary", "finance_forecast"} {
		plan := Route("x", hint, AskParams{})
		if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "later slice") {
			t.Fatalf("%s should refuse with a later-slice label: %+v", hint, plan)
		}
	}
}

func TestRouteTrainingHealthReview(t *testing.T) {
	// Health-only default: the period summary plus one kind's trend.
	plan := Route("x", "training_health_review", AskParams{})
	if plan.Intent != IntentTrainingHealthReview {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 2 || plan.Tools[0].Name != "health_period_summary" || plan.Tools[1].Name != "health_trend" {
		t.Fatalf("tools = %+v", plan.Tools)
	}
	if plan.Tools[0].Domain != "health" || plan.Tools[1].Domain != "health" {
		t.Fatalf("domains = %q/%q", plan.Tools[0].Domain, plan.Tools[1].Domain)
	}
	args := toolArgMap(t, plan.Tools[1].Args)
	if args["kind"] != "weight" || args["limit"] != float64(100) {
		t.Errorf("trend args = %v, want the bounded weight default", args)
	}
	if len(plan.Scopes) != 1 || plan.Scopes[0] != ScopeHealthTrend {
		t.Errorf("scopes = %v", plan.Scopes)
	}
	// An explicit kind is validated against the v1 registry.
	plan = Route("x", "training_health_review", AskParams{Kind: "body_fat_percent"})
	args = toolArgMap(t, plan.Tools[1].Args)
	if args["kind"] != "body_fat_percent" {
		t.Errorf("kind arg = %v", args["kind"])
	}
	plan = Route("x", "training_health_review", AskParams{Kind: "hair_color"})
	if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "hair_color") {
		t.Fatalf("unknown kind should refuse: %+v", plan)
	}
	// SideBySide selects the ADR 0020 bundle.
	plan = Route("x", "training_health_review", AskParams{SideBySide: true})
	if len(plan.Tools) != 1 || plan.Tools[0].Name != "compare_training_health_periods" || plan.Tools[0].Domain != "ai" {
		t.Fatalf("bundle plan = %+v", plan.Tools)
	}
	if len(plan.Scopes) != 2 {
		t.Errorf("bundle scopes = %v, want the union", plan.Scopes)
	}
}

func TestRouteSideBySideKeywords(t *testing.T) {
	// The bundle phrases select the cross-domain bundle…
	plan := Route("compare my training and health this month", "", AskParams{})
	if plan.Intent != IntentTrainingHealthReview || len(plan.Tools) != 1 ||
		plan.Tools[0].Name != "compare_training_health_periods" || plan.Tools[0].Domain != "ai" {
		t.Fatalf("bundle routing = %+v", plan)
	}
	// …while bare health words select the health-only tool set.
	plan = Route("how is my weight trending", "", AskParams{})
	if plan.Intent != IntentTrainingHealthReview || plan.Tools[0].Name != "health_period_summary" {
		t.Fatalf("health routing = %+v", plan)
	}
}

func TestRouteKeywords(t *testing.T) {
	for _, q := range []string{
		"Summarize my workouts from last month",
		"how was my training week",
		"weekly volume recap please",
		"workout consistency check",
	} {
		if plan := Route(q, "", AskParams{}); plan.Intent != IntentTrainingSummary {
			t.Errorf("question %q: intent = %q, want training_summary", q, plan.Intent)
		}
	}
	for _, q := range []string{
		"what is the weather in Tokyo",
		"",
		"how do I invite my neighbour",
	} {
		if plan := Route(q, "", AskParams{}); plan.Intent != IntentUnsupported {
			t.Errorf("question %q: intent = %q, want unsupported", q, plan.Intent)
		}
	}
}

func TestRouteKeywordSpecificity(t *testing.T) {
	// "weekly review" is the more specific route and must win over the
	// generic training-summary keywords.
	if plan := Route("weekly review of my training", "", AskParams{}); plan.Intent != IntentWeeklyReview {
		t.Errorf("intent = %q, want weekly_review", plan.Intent)
	}
	if plan := Route("show my workout plan", "", AskParams{}); plan.Intent != IntentPlanRequest {
		t.Errorf("intent = %q, want plan_request", plan.Intent)
	}
	// Keyword-routed workout_detail still needs the bounded session id.
	if plan := Route("details of this workout", "", AskParams{}); plan.Intent != IntentUnsupported ||
		!strings.Contains(plan.Reason, "session_id") {
		t.Errorf("plan = %+v", plan)
	}
}

// TestRouteOpenGymIntents pins the S5b design table: the six write
// intents plan their same-named openGym tool at T-detail with required
// arguments; workout_log is the read intent over list_workouts at
// T-summary with optional arguments.
func TestRouteOpenGymIntents(t *testing.T) {
	writeIntents := []Intent{
		IntentLogWorkout, IntentCreateRoutine, IntentUpdateRoutine,
		IntentDeleteRoutine, IntentCreateExercise, IntentLogBodyweight,
	}
	for _, intent := range writeIntents {
		// Missing arguments refuse with a reason naming params.open_gym.
		plan := Route("whatever the question is", string(intent), AskParams{})
		if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "open_gym") {
			t.Fatalf("%s without args should refuse naming params.open_gym: %+v", intent, plan)
		}
		// With arguments: the same-named opengym tool, T-detail, args kept.
		argsJSON := json.RawMessage(`{"dry_run":true}`)
		if intent == IntentDeleteRoutine {
			// delete_routine additionally refuses a plan without
			// confirm:true (xhigh review of 6cb016ed, finding 2) —
			// the router will not guess a deletion.
			argsJSON = json.RawMessage(`{"dry_run":true,"confirm":true}`)
		}
		plan = Route("whatever the question is", string(intent), AskParams{OpenGym: argsJSON})
		if plan.Intent != intent {
			t.Fatalf("%s: intent = %q, want the served intent", intent, plan.Intent)
		}
		if len(plan.Tools) != 1 {
			t.Fatalf("%s: tools = %+v", intent, plan.Tools)
		}
		call := plan.Tools[0]
		if call.Name != string(intent) || call.Domain != "opengym" {
			t.Errorf("%s: tool = %+v, want the same-named opengym write", intent, call)
		}
		if len(plan.Scopes) != 1 || plan.Scopes[0] != ScopeTrainingDetail {
			t.Errorf("%s: scopes = %v", intent, plan.Scopes)
		}
		args := toolArgMap(t, call.Args)
		if args["dry_run"] != true {
			t.Errorf("%s: args = %v, want the caller's arguments", intent, args)
		}
	}
	// workout_log: the read intent — list_workouts, T-summary, and the
	// arguments optional ({} is valid; a supplied object is kept).
	plan := Route("x", "workout_log", AskParams{})
	if plan.Intent != IntentWorkoutLog || len(plan.Tools) != 1 ||
		plan.Tools[0].Name != "list_workouts" || plan.Tools[0].Domain != "opengym" {
		t.Fatalf("workout_log plan = %+v", plan)
	}
	if len(plan.Scopes) != 1 || plan.Scopes[0] != ScopeTrainingSummary {
		t.Errorf("workout_log scopes = %v", plan.Scopes)
	}
	if string(plan.Tools[0].Args) != "{}" {
		t.Errorf("workout_log default args = %s, want {}", plan.Tools[0].Args)
	}
	plan = Route("x", "workout_log", AskParams{OpenGym: json.RawMessage(`{"limit":5}`)})
	args := toolArgMap(t, plan.Tools[0].Args)
	if args["limit"] != float64(5) {
		t.Errorf("workout_log args = %v", args)
	}
}

// TestRouteDeleteRoutineNeedsConfirm: the router never reads the
// document, so it cannot know a deletion — and a delete planned without
// confirm could never save (the tool waits for an explicit yes first).
// The refusal is at plan time, labelled (xhigh review of 6cb016ed,
// finding 2); with confirm the plan exists.
func TestRouteDeleteRoutineNeedsConfirm(t *testing.T) {
	plan := Route("delete a routine", "", AskParams{OpenGym: json.RawMessage(`{"routine_id":"0001"}`)})
	if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "confirm") {
		t.Fatalf("plan without confirm = %+v, want the labelled refusal", plan)
	}
	plan = Route("delete a routine", "delete_routine", AskParams{OpenGym: json.RawMessage(`{"routine_id":"0001","confirm":true}`)})
	if plan.Intent != IntentDeleteRoutine || len(plan.Tools) != 1 || plan.Tools[0].Name != "delete_routine" {
		t.Fatalf("plan with confirm = %+v, want the delete_routine plan", plan)
	}
}

// TestRouteOpenGymKeywordSpecificity: the openGym block sits above
// workout_detail / plan_request / health on purpose — "log this workout"
// plans the write, "log my weight" plans the weigh-in, "add a routine"
// plans the create — while the routes below it keep theirs. The write
// intents still need the caller's arguments (params.open_gym rides with
// the question, like every other bounded param); without them they
// refuse with their own labelled reason, which is what proves the write
// intent was reached at all.
func TestRouteOpenGymKeywordSpecificity(t *testing.T) {
	args := AskParams{OpenGym: json.RawMessage(`{"dry_run":true}`)}
	cases := []struct {
		q      string
		want   Intent
		params AskParams
	}{
		{"log this workout", IntentLogWorkout, args},
		{"log my workout please", IntentLogWorkout, args},
		{"log my weight", IntentLogBodyweight, args},
		{"I weighed 78.4 this morning", IntentLogBodyweight, args},
		{"add a routine", IntentCreateRoutine, args},
		{"create a new routine", IntentCreateRoutine, args},
		{"delete a routine", IntentDeleteRoutine, AskParams{OpenGym: json.RawMessage(`{"dry_run":true,"confirm":true}`)}},
		{"update a routine", IntentUpdateRoutine, args},
		{"add an exercise", IntentCreateExercise, args},
		{"what did i log", IntentWorkoutLog, AskParams{}},
		{"show my workout history", IntentWorkoutLog, AskParams{}},
		// Regressions: the routes the block sits above must keep theirs.
		{"show my workout plan", IntentPlanRequest, AskParams{}},
		{"how is my weight trending", IntentTrainingHealthReview, AskParams{}},
		{"weekly review of my training", IntentWeeklyReview, AskParams{}},
		{"summarize my workouts", IntentTrainingSummary, AskParams{}},
	}
	for _, c := range cases {
		if plan := Route(c.q, "", c.params); plan.Intent != c.want {
			t.Errorf("question %q: intent = %q, want %q (%s)", c.q, plan.Intent, c.want, plan.Reason)
		}
	}
	// Without the arguments the keyword-routed write intents refuse with
	// their own reason naming params.open_gym — a workout_detail refusal
	// would name session_id instead.
	for _, q := range []string{"log this workout", "log my weight", "add a routine"} {
		plan := Route(q, "", AskParams{})
		if plan.Intent != IntentUnsupported || !strings.Contains(plan.Reason, "open_gym") {
			t.Errorf("question %q without args: plan = %+v", q, plan)
		}
	}
	// Keyword-routed workout_detail still wins its own phrases (and still
	// needs the bounded session id).
	if plan := Route("details of this workout", "", AskParams{}); plan.Intent != IntentUnsupported ||
		!strings.Contains(plan.Reason, "session_id") {
		t.Errorf("details of this workout: plan = %+v", plan)
	}
	if plan := Route("details of this workout", "", AskParams{SessionID: "s1"}); plan.Intent != IntentWorkoutDetail {
		t.Errorf("details of this workout: intent = %q", plan.Intent)
	}
}
