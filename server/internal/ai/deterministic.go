package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// DeterministicPlanner is the always-available baseline provider: it
// renders pre-fetched tool results faithfully — every number comes from
// the typed tools; the planner only formats (AI_ARCHITECTURE §1.1). No
// model, no provider dependency, no egress. It is the honest
// AI-disabled/deterministic fallback, not a claim of LLM equivalence
// (ADR 0019 D1).
type DeterministicPlanner struct{}

func (DeterministicPlanner) Name() string               { return "deterministic" }
func (DeterministicPlanner) Capabilities() Capabilities { return Capabilities{} }

// Answer never fails: rendering is total over the request context.
func (DeterministicPlanner) Answer(_ context.Context, req AnswerRequest) (Answer, error) {
	var b strings.Builder
	b.WriteString("Training summary — computed deterministically by Recuerdos tools (no model).\n")
	rendered := false
	for _, res := range req.Context {
		switch res.Name {
		case "weekly_summary":
			b.WriteString("\n" + renderWeeklySummary(res.Data) + "\n")
			rendered = true
		default:
			// Unknown tool in context: label it, never narrate it.
			fmt.Fprintf(&b, "\n(%s: result present; the deterministic baseline does not render it)\n", res.Name)
			rendered = true
		}
		for _, label := range citationLabels(res.Meta) {
			fmt.Fprintf(&b, "  [%s]\n", label)
		}
	}
	if !rendered {
		b.WriteString("\nNo training tools returned data for this question.")
	}
	return Answer{Text: strings.TrimRight(b.String(), "\n") + "\n"}, nil
}

type weekAgg struct {
	sessions     int64
	durationSecs int64
	calories     int64
}

// renderWeeklySummary formats the weekly_summary tool output (week →
// sessions/duration/calories). Numbers are the tool's; the planner adds
// labels and ordering only. Weeks render most-recent-first.
func renderWeeklySummary(data any) string {
	weeks := normaliseWeeks(data)
	if len(weeks) == 0 {
		return "No synced workouts yet — connect Speediance and run a sync to populate weekly summaries."
	}
	keys := make([]string, 0, len(weeks))
	for k := range weeks {
		keys = append(keys, k)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(keys)))
	var b strings.Builder
	b.WriteString("Weekly training (most recent first):\n")
	for _, k := range keys {
		w := weeks[k]
		fmt.Fprintf(&b, "- %s: %d session(s), %s total, %d kcal reported\n",
			k, w.sessions, formatDuration(w.durationSecs), w.calories)
	}
	return strings.TrimRight(b.String(), "\n")
}

// normaliseWeeks accepts the registry's shape (map[string]map[string]any
// with int/int64 values) and post-JSON shapes (float64/json.Number)
// without panicking; unparseable entries are skipped, never invented.
func normaliseWeeks(data any) map[string]weekAgg {
	out := map[string]weekAgg{}
	outer, ok := data.(map[string]any)
	if !ok {
		return out
	}
	for week, v := range outer {
		inner, ok := v.(map[string]any)
		if !ok {
			continue
		}
		out[week] = weekAgg{
			sessions:     toInt64(inner["sessions"]),
			durationSecs: toInt64(inner["duration_secs"]),
			calories:     toInt64(inner["calories"]),
		}
	}
	return out
}

func toInt64(v any) int64 {
	switch n := v.(type) {
	case int:
		return int64(n)
	case int64:
		return n
	case float64:
		return int64(n)
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return i
		}
		if f, err := n.Float64(); err == nil {
			return int64(f)
		}
		return 0
	}
	return 0
}

func formatDuration(secs int64) string {
	if secs <= 0 {
		return "0m"
	}
	h, m := secs/3600, (secs%3600)/60
	if h > 0 {
		return fmt.Sprintf("%dh %02dm", h, m)
	}
	return fmt.Sprintf("%dm", m)
}
