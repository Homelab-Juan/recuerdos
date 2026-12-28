package ai

import (
	"strings"
	"testing"
)

func TestRouteHintTrainingSummary(t *testing.T) {
	plan := Route("whatever the question is", "training_summary")
	if plan.Intent != IntentTrainingSummary {
		t.Fatalf("intent = %q", plan.Intent)
	}
	if len(plan.Tools) != 1 || plan.Tools[0] != "weekly_summary" {
		t.Fatalf("tools = %v", plan.Tools)
	}
}

func TestRouteUnknownHintRefuses(t *testing.T) {
	plan := Route("summarize my workouts", "finance_summary")
	if plan.Intent != IntentUnsupported {
		t.Fatalf("intent = %q, want unsupported for an uncatalogued hint", plan.Intent)
	}
	if !strings.Contains(plan.Reason, "finance_summary") {
		t.Fatalf("reason should name the unknown hint: %q", plan.Reason)
	}
}

func TestRouteKeywords(t *testing.T) {
	for _, q := range []string{
		"Summarize my workouts from last month",
		"how was my training week",
		"weekly volume recap please",
		"workout consistency check",
	} {
		if plan := Route(q, ""); plan.Intent != IntentTrainingSummary {
			t.Errorf("question %q: intent = %q, want training_summary", q, plan.Intent)
		}
	}
	for _, q := range []string{
		"what is the weather in Tokyo",
		"",
		"how do I invite my neighbour",
	} {
		if plan := Route(q, ""); plan.Intent != IntentUnsupported {
			t.Errorf("question %q: intent = %q, want unsupported", q, plan.Intent)
		}
	}
}
