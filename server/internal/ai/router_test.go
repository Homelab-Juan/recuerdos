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
