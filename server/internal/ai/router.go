package ai

import (
	"fmt"
	"strings"
)

// Intent is one closed-enum capability of the foundation. Slice 2a covers
// training_summary; the full catalogue (weekly_review,
// training_health_review, plan_request, finance_summary, finance_forecast,
// unsupported) lands with Slice 2b (AI_PERSONAL_TRAINER_ARCHITECTURE §3.1).
type Intent string

const (
	IntentTrainingSummary Intent = "training_summary"
	IntentUnsupported     Intent = "unsupported"
)

// RoutePlan is the deterministic routing decision: one intent, its minimum
// tool set and — for refusals — the labelled reason. Model-generated tool
// calls never choose intent, principal or scope (§3.1): the router does,
// from the question and the session.
type RoutePlan struct {
	Intent Intent
	Tools  []string
	Reason string
}

// trainingSummaryTools is the minimum allowlist for training_summary:
// weekly_summary aggregates bounded server-side (≤200 sessions, ISO
// weeks), so the router passes no user-supplied parameters in 2a.
var trainingSummaryTools = []string{"weekly_summary"}

// trainingSummaryKeywords is the Slice-2a heuristic — deterministic and
// honest about its crudeness; the 2b router replaces it with the full
// catalogue routing table. Substring matching on the lowercased question.
var trainingSummaryKeywords = []string{
	"workout", "training", "weekly", "week", "summary",
	"summarize", "summarise", "volume", "sessions",
	"consistency", "frequency", "recap",
}

// Route maps a question (plus an optional UI-provided hint) to a plan. A
// hint must name a catalogued intent; unknown hints refuse with a labelled
// reason rather than guessing. The principal is never routed on: scope
// derives from the session per request, and a model- or user-supplied
// user/scope argument has no effect (ADR 0012 D8).
func Route(question, hint string) RoutePlan {
	if h := strings.ToLower(strings.TrimSpace(hint)); h != "" {
		switch Intent(h) {
		case IntentTrainingSummary:
			return RoutePlan{Intent: IntentTrainingSummary, Tools: trainingSummaryTools}
		default:
			return RoutePlan{
				Intent: IntentUnsupported,
				Reason: fmt.Sprintf("unknown intent %q — the foundation covers training summaries today", h),
			}
		}
	}
	q := strings.ToLower(question)
	for _, kw := range trainingSummaryKeywords {
		if strings.Contains(q, kw) {
			return RoutePlan{Intent: IntentTrainingSummary, Tools: trainingSummaryTools}
		}
	}
	return RoutePlan{
		Intent: IntentUnsupported,
		Reason: "the question does not match a supported intent — the foundation covers training summaries (workouts, weekly volume, consistency) today",
	}
}
