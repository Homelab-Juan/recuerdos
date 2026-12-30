package ai

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"recuerdos/internal/health"
)

// Intent is one closed-enum catalogue entry (AI_PERSONAL_TRAINER_ARCHITECTURE
// §3.1). Slice 2b serves the training-tool intents; training_health_review
// arrives with Slice 3 and finance_summary/finance_forecast with Slice 4 —
// until then they refuse with a labelled reason rather than guessing.
// The openGym tool-planning intents (ADR 0026 S5b) serve the tool
// surface: workout_log reads, the six write intents plan a proposal.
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
	// ADR 0026 S5b: the openGym tool-planning intents. The write intents
	// mirror their tool names; workout_log is the read intent over the
	// same surface.
	IntentWorkoutLog     Intent = "workout_log"
	IntentLogWorkout     Intent = "log_workout"
	IntentCreateRoutine  Intent = "create_routine"
	IntentUpdateRoutine  Intent = "update_routine"
	IntentDeleteRoutine  Intent = "delete_routine"
	IntentCreateExercise Intent = "create_exercise"
	IntentLogBodyweight  Intent = "log_bodyweight"
	IntentUnsupported    Intent = "unsupported"
)

// servedIntents are the intents the router can actually answer.
var servedIntents = []Intent{
	IntentTrainingSummary, IntentWorkoutDetail, IntentExerciseProgression,
	IntentWeeklyReview, IntentPlanRequest,
	IntentWorkoutLog, IntentLogWorkout, IntentCreateRoutine,
	IntentUpdateRoutine, IntentDeleteRoutine, IntentCreateExercise,
	IntentLogBodyweight,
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
	// OpenGym carries the openGym tool arguments (ADR 0026 S5b): required
	// for the six write intents, optional for workout_log (defaults to
	// {}). Validated and canonicalised by the router — a JSON object,
	// bounded, sorted keys — so the plan's idempotency key is stable.
	OpenGym json.RawMessage `json:"open_gym,omitempty"`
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
	// maxOpenGymArgsLen bounds params.open_gym (S5b): the ask body is
	// already capped at 32 KiB; the tool arguments stay half of it so a
	// plan's fingerprint and stored args stay bounded.
	maxOpenGymArgsLen = 16_000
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
	// ADR 0026 S5b: the openGym tool-planning intents. The block sits
	// above workout_detail / plan_request / health on purpose, so "log
	// this workout" plans log_workout (not the detail read), "log my
	// weight" plans log_bodyweight (not the health trend) and "add a
	// routine" plans create_routine (not the plan read). Most-specific
	// first inside the block; the reads never out-rank their writes.
	{IntentWorkoutLog, false, []string{"workout log", "workout history", "logged workouts", "my logged workouts", "what did i log"}},
	{IntentLogWorkout, false, []string{"log this workout", "log my workout", "log that workout", "log the workout", "log a workout", "log yesterday's workout", "log today's workout"}},
	{IntentCreateRoutine, false, []string{"create a routine", "create routine", "add a routine", "new routine", "make a routine", "build a routine"}},
	{IntentUpdateRoutine, false, []string{"update a routine", "update routine", "change a routine", "edit a routine", "rename a routine", "move a routine"}},
	{IntentDeleteRoutine, false, []string{"delete a routine", "delete routine", "remove a routine", "delete the routine"}},
	{IntentCreateExercise, false, []string{"create an exercise", "create exercise", "add an exercise", "new exercise", "custom exercise"}},
	{IntentLogBodyweight, false, []string{"log my weight", "log my bodyweight", "log a weigh-in", "log my weigh-in", "i weighed"}},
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
			IntentFinanceSummary, IntentFinanceForecast,
			IntentWorkoutLog, IntentLogWorkout, IntentCreateRoutine,
			IntentUpdateRoutine, IntentDeleteRoutine, IntentCreateExercise,
			IntentLogBodyweight:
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
	case IntentWorkoutLog:
		// The openGym read intent (S5b): list_workouts over the principal's
		// document. The arguments are optional ({} is valid — the tool
		// bounds its own limit); a supplied object is validated and
		// canonicalised like a write's.
		args, ok, reason := canonicalOpenGymArgs(params.OpenGym)
		if !ok {
			return unsupportedPlan(fmt.Sprintf("workout_log tool arguments — %s", reason))
		}
		return RoutePlan{
			Intent: intent,
			Tools:  []ToolCall{{Name: "list_workouts", Args: args, Domain: "opengym"}},
			Scopes: []ScopeLabel{ScopeTrainingSummary},
		}
	case IntentLogWorkout, IntentCreateRoutine, IntentUpdateRoutine,
		IntentDeleteRoutine, IntentCreateExercise, IntentLogBodyweight:
		// The six write intents (S5b): the same-named openGym tool, its
		// arguments required — a write with no arguments is a guess, and
		// the proposal refuses to guess. The intent name mirrors the tool
		// name by design (toolplan.go's table).
		if len(params.OpenGym) == 0 {
			return unsupportedPlan(fmt.Sprintf("%s needs the tool arguments in params.open_gym — a write with no arguments is a guess", intent))
		}
		args, ok, reason := canonicalOpenGymArgs(params.OpenGym)
		if !ok {
			return unsupportedPlan(fmt.Sprintf("%s needs the tool arguments in params.open_gym — %s", intent, reason))
		}
		// delete_routine's confirm is a tool-required field the router
		// cannot know — it never reads the document — and a plan without
		// it could never save (the tool waits for an explicit yes). Refuse
		// at plan time with the labelled reason rather than plan a doomed
		// call (xhigh review of 6cb016ed, finding 2). expected_revision
		// stays the caller's: a stale one surfaces at resolve as the
		// payload's own honest text (finding 1).
		if intent == IntentDeleteRoutine {
			var probe map[string]any
			if json.Unmarshal(args, &probe) != nil {
				probe = map[string]any{}
			}
			if c, ok := probe["confirm"].(bool); !ok || !c {
				return unsupportedPlan(fmt.Sprintf("%s needs confirm: true in params.open_gym — the router will not guess a deletion", intent))
			}
		}
		return RoutePlan{
			Intent: intent,
			Tools:  []ToolCall{{Name: string(intent), Args: args, Domain: "opengym"}},
			Scopes: []ScopeLabel{ScopeTrainingDetail},
		}
	case IntentFinanceSummary, IntentFinanceForecast:
		return unsupportedPlan("finance tools land with a later slice — the foundation covers training today")
	default:
		return unsupportedPlan(fmt.Sprintf("unknown intent %q", intent))
	}
}

// canonicalOpenGymArgs validates and bounds the params.open_gym object:
// a JSON object of at most maxOpenGymArgsLen bytes, re-rendered
// canonically (sorted keys, json.Number fidelity) so the plan's
// idempotency key is stable across re-plans. !ok carries the labelled
// reason for the refusal.
func canonicalOpenGymArgs(raw json.RawMessage) (json.RawMessage, bool, string) {
	if len(raw) == 0 {
		return json.RawMessage("{}"), true, ""
	}
	if len(raw) > maxOpenGymArgsLen {
		return nil, false, fmt.Sprintf("larger than %d bytes", maxOpenGymArgsLen)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, false, "must be a JSON object"
	}
	if _, isObj := v.(map[string]any); !isObj {
		return nil, false, "must be a JSON object"
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil, false, "must be a JSON object"
	}
	return b, true, ""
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
