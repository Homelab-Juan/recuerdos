package ai

import (
	"encoding/json"
	"fmt"
	"strings"

	"recuerdos/internal/health"
)

// Intent is one closed-enum catalogue entry (AI_PERSONAL_TRAINER_ARCHITECTURE
// §3.1). Slice 2b serves the training-tool intents; training_health_review
// arrives with Slice 3 and finance_summary/finance_forecast with Slice 4 —
// until then they refuse with a labelled reason rather than guessing.
type Intent string

const (
	IntentTrainingSummary      Intent = "training_summary"
	IntentWorkoutDetail        Intent = "workout_detail"
	IntentExerciseProgression  Intent = "exercise_progression"
	IntentWeeklyReview         Intent = "weekly_review"
	IntentPlanRequest          Intent = "plan_request"
	IntentTrainingHealthReview Intent = "training_health_review" // Slice 3
	IntentFinanceSummary       Intent = "finance_summary"        // Slice 4
	IntentFinanceForecast      Intent = "finance_forecast"       // Slice 4
	IntentUnsupported          Intent = "unsupported"
)

// servedIntents are the intents the 2b router can actually answer.
var servedIntents = []Intent{
	IntentTrainingSummary, IntentWorkoutDetail, IntentExerciseProgression,
	IntentWeeklyReview, IntentPlanRequest,
}

// AskParams carries bounded, typed arguments the UI may supply (e.g.
// "ask about this workout" from a workout row). The router validates and
// bounds them; a principal or scope never appears here — those derive
// from the session per request (ADR 0012 D8).
type AskParams struct {
	SessionID string `json:"session_id,omitempty"`
	Exercise  string `json:"exercise,omitempty"`
	PlanID    string `json:"plan_id,omitempty"`
	// Kind selects the Health metric for training_health_review
	// (validated against the v1 registry; defaults to weight, the
	// canonical v1 health kind — ADR 0013 D5).
	Kind string `json:"kind,omitempty"`
	// SideBySide requests the ADR 0020 Training + Health bundle
	// instead of the health-only tool set.
	SideBySide bool `json:"side_by_side,omitempty"`
}

// ToolCall is one bounded tool invocation the router selected. Domain
// routes execution to the right registry ("training" default, "health",
// or "ai" for the cross-domain bundle).
type ToolCall struct {
	Name   string          `json:"name"`
	Args   json.RawMessage `json:"args"`
	Domain string          `json:"domain,omitempty"`
}

// RoutePlan is the deterministic routing decision: one intent, its
// minimum tool set, its consent scopes and — for refusals — the labelled
// reason. Model-generated tool calls never choose intent, principal,
// scope, SQL or unbounded history (§3.1).
type RoutePlan struct {
	Intent Intent
	Tools  []ToolCall
	Scopes []ScopeLabel
	Reason string
}

const (
	maxSessionIDLen       = 64
	maxExerciseLen        = 200
	maxPlanIDLen          = 64
	weeklyReviewListLimit = 20
)

// keywordRoutes is the 2b/3 heuristic — deterministic and honest about
// its crudeness; an explicit intent hint is the precise path and wins.
// Most-specific first. The side-by-side phrases select the ADR 0020
// bundle; bare health words select the health-only tool set.
var keywordRoutes = []struct {
	intent     Intent
	sideBySide bool
	keywords   []string
}{
	{IntentTrainingHealthReview, true, []string{"training and health", "both training", "side by side", "training plus health", "training and weight"}},
	{IntentExerciseProgression, false, []string{"progression", "personal record", "pr ", "best set", "heaviest", "top set"}},
	{IntentWorkoutDetail, false, []string{"this workout", "that workout", "this session", "that session", "workout details", "session details"}},
	{IntentPlanRequest, false, []string{"my plan", "my plans", "workout plan", "training plan", "routine", "template"}},
	{IntentWeeklyReview, false, []string{"weekly review", "week review", "how was my week", "this week", "last week", "streak", "trained days"}},
	{IntentTrainingHealthReview, false, []string{"weight", "body composition", "body fat", "impedance", "scale reading", "health trend", "metabolic"}},
	{IntentTrainingSummary, false, []string{"workout", "training", "weekly", "week", "summary", "summarize", "summarise", "volume", "sessions", "consistency", "frequency", "recap"}},
}

// Route maps a question (plus an optional hint and bounded params) to a
// plan. A hint must name a catalogued intent; unknown hints and
// unmatched questions refuse with labelled reasons.
func Route(question, hint string, params AskParams) RoutePlan {
	if h := strings.ToLower(strings.TrimSpace(hint)); h != "" {
		switch Intent(h) {
		case IntentTrainingSummary, IntentWorkoutDetail, IntentExerciseProgression,
			IntentWeeklyReview, IntentPlanRequest, IntentTrainingHealthReview,
			IntentFinanceSummary, IntentFinanceForecast:
			return buildPlan(Intent(h), params)
		default:
			return unsupportedPlan(fmt.Sprintf("unknown intent %q — the catalogue covers %s today", h, servedIntentList()))
		}
	}
	q := strings.ToLower(question)
	for _, r := range keywordRoutes {
		for _, kw := range r.keywords {
			if strings.Contains(q, kw) {
				if r.sideBySide {
					params.SideBySide = true
				}
				return buildPlan(r.intent, params)
			}
		}
	}
	return unsupportedPlan("the question does not match a supported intent — the foundation covers " + servedIntentList() + " today")
}

func servedIntentList() string {
	names := make([]string, 0, len(servedIntents))
	for _, i := range servedIntents {
		names = append(names, string(i))
	}
	return strings.Join(names, ", ")
}

func unsupportedPlan(reason string) RoutePlan {
	return RoutePlan{Intent: IntentUnsupported, Reason: reason}
}

// buildPlan selects the intent's minimum tool set with bounded arguments.
// Every argument is validated here; the tools re-validate at execution.
func buildPlan(intent Intent, params AskParams) RoutePlan {
	switch intent {
	case IntentTrainingSummary:
		return RoutePlan{
			Intent: intent,
			Tools:  []ToolCall{{Name: "weekly_summary", Args: json.RawMessage("{}")}},
			Scopes: []ScopeLabel{ScopeTrainingSummary},
		}
	case IntentWeeklyReview:
		return RoutePlan{
			Intent: intent,
			Tools: []ToolCall{
				{Name: "weekly_summary", Args: json.RawMessage("{}")},
				{Name: "list_workouts", Args: toolArgs(listWorkoutsArgs{Limit: weeklyReviewListLimit})},
			},
			Scopes: []ScopeLabel{ScopeTrainingSummary},
		}
	case IntentWorkoutDetail:
		id := strings.TrimSpace(params.SessionID)
		if id == "" || len(id) > maxSessionIDLen {
			return unsupportedPlan("workout_detail needs a session_id — open a workout and ask about it")
		}
		return RoutePlan{
			Intent: intent,
			Tools:  []ToolCall{{Name: "get_workout", Args: toolArgs(getWorkoutArgs{SessionID: id})}},
			Scopes: []ScopeLabel{ScopeTrainingDetail},
		}
	case IntentExerciseProgression:
		ex := strings.TrimSpace(params.Exercise)
		if ex == "" || len(ex) > maxExerciseLen {
			return unsupportedPlan("exercise_progression needs an exercise name")
		}
		return RoutePlan{
			Intent: intent,
			Tools:  []ToolCall{{Name: "exercise_progression", Args: toolArgs(exerciseArgs{Exercise: ex})}},
			Scopes: []ScopeLabel{ScopeTrainingSummary, ScopeTrainingDetail},
		}
	case IntentPlanRequest:
		tools := []ToolCall{{Name: "list_plans", Args: json.RawMessage("{}")}}
		if pid := strings.TrimSpace(params.PlanID); pid != "" && len(pid) <= maxPlanIDLen {
			tools = append(tools, ToolCall{Name: "list_plan_versions", Args: toolArgs(planVersionsArgs{PlanID: pid})})
		}
		return RoutePlan{Intent: intent, Tools: tools, Scopes: []ScopeLabel{ScopeTrainingSummary}}
	case IntentTrainingHealthReview:
		// Health-only by default: the period summary plus one kind's
		// trend. SideBySide (explicit param or the bundle keyword
		// phrases) selects the ADR 0020 cross-domain bundle instead.
		kind := strings.TrimSpace(params.Kind)
		if kind == "" {
			kind = health.KindWeight
		}
		if _, ok := health.LookupMetric(kind); !ok {
			return unsupportedPlan(fmt.Sprintf("kind %q is not a v1 registry metric", kind))
		}
		if params.SideBySide {
			return RoutePlan{
				Intent: intent,
				Tools: []ToolCall{{
					Name:   "compare_training_health_periods",
					Args:   toolArgs(bundleArgs{Kind: kind}),
					Domain: "ai",
				}},
				Scopes: []ScopeLabel{ScopeTrainingSummary, ScopeHealthTrend},
			}
		}
		return RoutePlan{
			Intent: intent,
			Tools: []ToolCall{
				{Name: "health_period_summary", Args: json.RawMessage("{}"), Domain: "health"},
				{Name: "health_trend", Args: toolArgs(healthTrendArgs{Kind: kind, Limit: 100}), Domain: "health"},
			},
			Scopes: []ScopeLabel{ScopeHealthTrend},
		}
	case IntentFinanceSummary, IntentFinanceForecast:
		return unsupportedPlan("finance tools land with a later slice — the foundation covers training today")
	default:
		return unsupportedPlan(fmt.Sprintf("unknown intent %q", intent))
	}
}

type bundleArgs struct {
	Kind string `json:"kind,omitempty"`
}

type healthTrendArgs struct {
	Kind  string `json:"kind"`
	Limit int    `json:"limit"`
}

func toolArgs(v any) json.RawMessage {
	b, err := json.Marshal(v)
	if err != nil {
		return json.RawMessage("{}")
	}
	return b
}

type listWorkoutsArgs struct {
	Limit int `json:"limit"`
}

type getWorkoutArgs struct {
	SessionID string `json:"session_id"`
}

type exerciseArgs struct {
	Exercise string `json:"exercise"`
}

type planVersionsArgs struct {
	PlanID string `json:"plan_id"`
}
