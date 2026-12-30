// toolplan_test.go — ADR 0026 S5b: the proposal-and-confirmation seam's
// unit surface — the read/write classification pinned against the real
// registry, the idempotency fingerprint's stability, the key injection,
// the card lines and the plan split.
package ai

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/opengym"
)

// TestOpenGymWriteClassificationMatchesRegistry pins the router's write
// map against the real catalog's Write tags: the two halves are one fact
// and must not drift. A nil-engine registry is safe to construct — the
// catalog closures touch the engine only at Run.
func TestOpenGymWriteClassificationMatchesRegistry(t *testing.T) {
	tools := (&opengym.ToolRegistry{}).Tools(opengym.Principal{UserID: "u", HouseholdID: "h"})
	var writes, reads int
	for _, tool := range tools {
		if tool.Write {
			writes++
			if !openGymWrites[tool.Name] {
				t.Errorf("registry tags %q as a write; the router's map does not", tool.Name)
			}
			if openGymWriteVerbs[tool.Name] == "" {
				t.Errorf("write tool %q has no card verb", tool.Name)
			}
		} else {
			reads++
			if openGymWrites[tool.Name] {
				t.Errorf("the router's map has %q as a write; the registry does not tag it", tool.Name)
			}
		}
	}
	if writes != len(openGymWrites) {
		t.Fatalf("write tools: registry %d, map %d", writes, len(openGymWrites))
	}
	if reads != 13 {
		t.Fatalf("read tools = %d, want the catalog's 13", reads)
	}
	if len(tools) != 19 {
		t.Fatalf("catalog = %d tools, want 19", len(tools))
	}
}

// TestToolFingerprintStable: the idempotency key is a function of tool +
// canonical args — argument order never changes it, content does.
func TestToolFingerprintStable(t *testing.T) {
	a := toolFingerprint("log_workout", json.RawMessage(`{"exercises":[{"exercise":"0032","sets":3}],"dry_run":true}`))
	b := toolFingerprint("log_workout", json.RawMessage(`{"dry_run":true,"exercises":[{"exercise":"0032","sets":3}]}`))
	if a == "" || a != b {
		t.Fatalf("fingerprint must survive key reordering: %q vs %q", a, b)
	}
	c := toolFingerprint("log_workout", json.RawMessage(`{"dry_run":false}`))
	if a == c {
		t.Fatal("different args must fingerprint differently")
	}
	d := toolFingerprint("log_bodyweight", json.RawMessage(`{"dry_run":true}`))
	if a == d {
		t.Fatal("different tools must fingerprint differently")
	}
	// Re-planning the same request: the same raw args, the same key.
	e := toolFingerprint("log_workout", json.RawMessage(`{"exercises":[{"exercise":"0032","sets":3}],"dry_run":true}`))
	if a != e {
		t.Fatal("the same request must re-plan to the same key")
	}
}

// TestInjectIdempotencyKey: the key merges into the args at apply time,
// the other args survive, and empty args accept the key.
func TestInjectIdempotencyKey(t *testing.T) {
	out, err := InjectIdempotencyKey(json.RawMessage(`{"weight":78.4,"date":"2026-12-30"}`), "key-1")
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	m := toolArgMap(t, out)
	if m["idempotency_key"] != "key-1" {
		t.Errorf("key not injected: %v", m)
	}
	if m["weight"] != 78.4 || m["date"] != "2026-12-30" {
		t.Errorf("args lost in the merge: %v", m)
	}
	out, err = InjectIdempotencyKey(nil, "key-2")
	if err != nil {
		t.Fatalf("inject into empty args: %v", err)
	}
	m = toolArgMap(t, out)
	if m["idempotency_key"] != "key-2" || len(m) != 1 {
		t.Errorf("empty args + key = %v", m)
	}
	if _, err := InjectIdempotencyKey(json.RawMessage(`[1,2]`), "k"); err == nil {
		t.Fatal("non-object args must refuse")
	}
}

// TestDescribeProposedToolAndProposalAnswer: the card lines are the
// verbs, bounded; an unknown tool names itself; the write-only answer
// waits for the confirmation when a card is waiting — and labels the
// degradation when none is (finding 5a).
func TestDescribeProposedToolAndProposalAnswer(t *testing.T) {
	for tool, verb := range openGymWriteVerbs {
		if describeProposedTool(tool) != verb {
			t.Errorf("describe(%q) = %q, want %q", tool, describeProposedTool(tool), verb)
		}
	}
	if got := describeProposedTool("mystery_tool"); got != "mystery_tool" {
		t.Errorf("unknown tool should name itself, got %q", got)
	}
	if got := describeProposedTool(strings.Repeat("x", 200)); len([]rune(got)) > 81 {
		t.Errorf("description must stay bounded, got %d runes", len([]rune(got)))
	}
	plan := ToolProposal{Changes: []ProposedTool{{Tool: "log_workout"}, {Tool: "log_bodyweight"}}}
	ans := proposalAnswer(plan, true)
	if !strings.HasPrefix(ans, "Waiting for your confirmation — ") {
		t.Errorf("answer = %q", ans)
	}
	if !strings.Contains(ans, "Log a workout") || !strings.Contains(ans, "Log a weigh-in") {
		t.Errorf("answer must name every planned call: %q", ans)
	}
	degraded := proposalAnswer(plan, false)
	if !strings.Contains(degraded, "Ready when you are") || !strings.Contains(degraded, "No card is waiting") {
		t.Errorf("the unsaved plan must be labelled, not claimed: %q", degraded)
	}
	if !strings.Contains(degraded, "Log a workout") || !strings.Contains(degraded, "Log a weigh-in") {
		t.Errorf("the degradation must still name every planned call: %q", degraded)
	}
}

// TestCanonicalOpenGymArgs: the router's argument validation — objects
// only, bounded, canonically re-rendered (sorted keys).
func TestCanonicalOpenGymArgs(t *testing.T) {
	got, ok, _ := canonicalOpenGymArgs(json.RawMessage(`{"b":1,"a":2}`))
	if !ok || string(got) != `{"a":2,"b":1}` {
		t.Fatalf("canonical args = %q (ok %v), want sorted keys", got, ok)
	}
	got, ok, _ = canonicalOpenGymArgs(nil)
	if !ok || string(got) != "{}" {
		t.Fatalf("empty args = %q (ok %v), want {}", got, ok)
	}
	_, ok, reason := canonicalOpenGymArgs(json.RawMessage(`[1,2]`))
	if ok || !strings.Contains(reason, "JSON object") {
		t.Fatalf("array args should refuse with a labelled reason: ok %v %q", ok, reason)
	}
	big := json.RawMessage(`{"x":"` + strings.Repeat("a", maxOpenGymArgsLen) + `"}`)
	_, ok, reason = canonicalOpenGymArgs(big)
	if ok || !strings.Contains(reason, "16000") {
		t.Fatalf("oversize args should refuse naming the bound: ok %v %q", ok, reason)
	}
}

// TestSplitOpenGymWrites: the split is by domain + tool name; order is
// preserved within each half; a write name outside the opengym domain is
// not a write.
func TestSplitOpenGymWrites(t *testing.T) {
	tools := []ToolCall{
		{Name: "weekly_summary"},
		{Name: "log_workout", Domain: "opengym"},
		{Name: "list_workouts", Domain: "opengym"},
		{Name: "log_workout"}, // no opengym domain: not the write tool
		{Name: "create_routine", Domain: "opengym"},
	}
	writes, reads := splitOpenGymWrites(tools)
	if len(writes) != 2 || writes[0].Name != "log_workout" || writes[1].Name != "create_routine" {
		t.Fatalf("writes = %+v", writes)
	}
	if len(reads) != 3 || reads[0].Name != "weekly_summary" || reads[1].Name != "list_workouts" || reads[2].Domain != "" {
		t.Fatalf("reads = %+v", reads)
	}
}

// TestNewToolProposal: the proposal carries the plan's identity, one
// keyed call per write, in order — the shape the card and the sink read.
func TestNewToolProposal(t *testing.T) {
	plan := RoutePlan{
		Intent: IntentLogWorkout,
		Tools: []ToolCall{
			{Name: "log_workout", Args: json.RawMessage(`{"dry_run":true}`), Domain: "opengym"},
		},
	}
	now := time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC)
	p := newToolProposal(plan, "log my curls", []ToolCall{plan.Tools[0]}, now)
	if p.ID == "" || p.Intent != "log_workout" || p.Question != "log my curls" || !p.CreatedAt.Equal(now) {
		t.Fatalf("proposal = %+v", p)
	}
	if len(p.Changes) != 1 {
		t.Fatalf("changes = %+v", p.Changes)
	}
	c := p.Changes[0]
	if c.ID == "" || c.Tool != "log_workout" {
		t.Fatalf("call = %+v", c)
	}
	if c.Description != openGymWriteVerbs["log_workout"] {
		t.Errorf("description = %q", c.Description)
	}
	want := toolFingerprint("log_workout", json.RawMessage(`{"dry_run":true}`))
	if c.IdempotencyKey != want {
		t.Errorf("key = %q, want the fingerprint %q", c.IdempotencyKey, want)
	}
	// The question is bounded like every other user string.
	long := newToolProposal(plan, strings.Repeat("q", 900), []ToolCall{plan.Tools[0]}, now)
	if len([]rune(long.Question)) > 501 {
		t.Errorf("question = %d runes, want the 500-rune bound", len([]rune(long.Question)))
	}
}
