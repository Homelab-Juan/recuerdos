package ai

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func testWeeklyData() map[string]any {
	return map[string]any{
		"2026-W52": map[string]any{"sessions": 3, "duration_secs": 5400, "calories": 900},
		"2026-W51": map[string]any{"sessions": 1, "duration_secs": 1800, "calories": 300},
	}
}

func TestDeterministicRendersWeeklySummary(t *testing.T) {
	meta := map[string]any{
		"derivation_version": 1,
		"contract_version":   "test/1",
		"truncated":          true,
	}
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{
		Context: []ToolResult{{Name: "weekly_summary", Data: testWeeklyData(), Meta: meta}},
	})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	text := ans.Text
	for _, want := range []string{
		"no model",             // the baseline labels itself
		"2026-W52", "2026-W51", // both weeks render
		"3 session(s), 1h 30m total, 900 kcal reported",
		"1 session(s), 30m total, 300 kcal reported",
		"derivation_version=1", "contract_version=test/1", "truncated=true",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("answer missing %q:\n%s", want, text)
		}
	}
	// Most recent week first.
	if strings.Index(text, "2026-W52") > strings.Index(text, "2026-W51") {
		t.Errorf("weeks should render most-recent-first:\n%s", text)
	}
}

func TestDeterministicEmptyWeeks(t *testing.T) {
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{
		Context: []ToolResult{{Name: "weekly_summary", Data: map[string]any{}}},
	})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	if !strings.Contains(ans.Text, "No synced workouts yet") {
		t.Fatalf("empty state should be labelled, not invented:\n%s", ans.Text)
	}
}

func TestDeterministicNoResults(t *testing.T) {
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	if !strings.Contains(ans.Text, "No training tools returned data") {
		t.Fatalf("missing context should be labelled:\n%s", ans.Text)
	}
}

func TestDeterministicPostJSONShapes(t *testing.T) {
	// After a JSON round-trip the registry's int/int64 values arrive as
	// float64/json.Number — the renderer must not panic or drop them.
	raw, err := json.Marshal(testWeeklyData())
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{
		Context: []ToolResult{{Name: "weekly_summary", Data: decoded}},
	})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	if !strings.Contains(ans.Text, "2026-W52") || !strings.Contains(ans.Text, "900 kcal") {
		t.Fatalf("float-shaped data should render:\n%s", ans.Text)
	}
}

func TestDeterministicUnknownToolLabelled(t *testing.T) {
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{
		Context: []ToolResult{{Name: "some_future_tool", Data: map[string]any{"x": 1}}},
	})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	if !strings.Contains(ans.Text, "some_future_tool") || !strings.Contains(ans.Text, "does not render") {
		t.Fatalf("unknown tools should be labelled, never narrated:\n%s", ans.Text)
	}
}

func TestFormatDuration(t *testing.T) {
	cases := []struct {
		secs int64
		want string
	}{
		{0, "0m"}, {-5, "0m"}, {59, "0m"}, {60, "1m"},
		{3600, "1h 00m"}, {5400, "1h 30m"}, {7325, "2h 02m"},
	}
	for _, c := range cases {
		if got := formatDuration(c.secs); got != c.want {
			t.Errorf("formatDuration(%d) = %q, want %q", c.secs, got, c.want)
		}
	}
}

func TestToInt64(t *testing.T) {
	cases := []struct {
		in   any
		want int64
	}{
		{int(3), 3},
		{int64(4), 4},
		{float64(5.9), 5},
		{json.Number("6"), 6},
		{json.Number("7.5"), 7}, // decimal strings must not silently drop to 0
		{json.Number("nope"), 0},
		{"x", 0},
		{nil, 0},
	}
	for _, c := range cases {
		if got := toInt64(c.in); got != c.want {
			t.Errorf("toInt64(%v) = %d, want %d", c.in, got, c.want)
		}
	}
}
