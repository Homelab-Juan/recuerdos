// harness_mcp_run_test.go — the M6 runtime integration (ADR 0027 D4):
// allowlisted MCP tools join a run's tool set per-run, a failed server
// degrades honestly, and the tool set is REBUILT at every run start
// (the resumption distinction at the run level — MCP streams have no
// replayable history, so nothing is replayed between runs).
//
// The CORE catalog stays at its pinned count throughout (27 since
// publish_plan joined — ADR 0021 D3's addendum): the merge happens in
// the run loop, never in harnessCatalog() (the drift + count tests pin
// that).
package ai

import (
	"context"
	"strings"
	"testing"
	"time"
)

// mcpAllowlistEntry upserts one owner-scoped allowlist entry (the
// admin surface's write path — the run loop reads exactly this).
func mcpAllowlistEntry(t *testing.T, w *harnessWorld, serverURL string) {
	t.Helper()
	if _, err := w.store.UpsertMCPServer(context.Background(), w.alice, MCPServerInput{
		Name: "weather", URL: serverURL,
	}, time.Now()); err != nil {
		t.Fatalf("allowlist upsert: %v", err)
	}
}

// mcpDescriptorNames is the wire's tool-name list (assertion helper).
func mcpDescriptorNames(tools []ToolDescriptor) []string {
	out := make([]string, 0, len(tools))
	for _, d := range tools {
		out = append(out, d.Name)
	}
	return out
}

// TestMCPRunIntegration: a namespaced allowlisted tool joins the run's
// provider wire (description + schema, untrusted hints), executes
// through the plane, and its rendered result rides the tool message —
// the run completes normally.
func TestMCPRunIntegration(t *testing.T) {
	w := newHarnessWorld(t)
	ts := startStubMCP(t, newStubServer(nil, 1)) // one annotated tool: tool_0
	mcpAllowlistEntry(t, w, ts.URL)

	fake := &fakeToolLoop{rounds: []fakeRound{
		{
			toolCalls: []ToolLoopToolCall{{
				ID: "call_1", Type: "function",
				Function: ToolLoopFunctionCall{
					Name:      "mcp__weather__tool_0",
					Arguments: `{"name":"Juan"}`,
				},
			}},
			finish: "tool_calls",
		},
		{content: "The stub said hi.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	rt.SetMCPPlane(plane)

	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "MCP run")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "what does the weather tool say?", IdempotencyKey: "k-mcp-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v, want completed", got)
	}

	calls := fake.callList()
	if len(calls) != 2 {
		t.Fatalf("provider calls = %d, want 2", len(calls))
	}
	// Round 1: the core catalog PLUS the namespaced MCP tool — the
	// server's own description rides as the model's hint (untrusted,
	// D4/D5); the annotation title never rides the wire.
	sawNamespaced := false
	for _, d := range calls[0].Tools {
		if d.Name == "mcp__weather__tool_0" {
			sawNamespaced = true
			if !strings.Contains(d.Description, "stub tool 0") {
				t.Errorf("MCP descriptor description = %q, want the server's own", d.Description)
			}
			if len(d.InputSchema) == 0 {
				t.Errorf("MCP descriptor carries no schema")
			}
		}
	}
	if !sawNamespaced {
		t.Fatalf("round 1 tools lack mcp__weather__tool_0: %v", mcpDescriptorNames(calls[0].Tools))
	}
	if len(calls[0].Tools) != len(harnessDescriptors())+1 {
		t.Errorf("round 1 tools = %d, want %d core + 1 MCP",
			len(calls[0].Tools), len(harnessDescriptors()))
	}

	// Round 2: the tool message carries the plane's rendered result
	// (untrusted data — text blocks ride as text).
	var toolMsg *ToolLoopMessage
	for i := range calls[1].Messages {
		if calls[1].Messages[i].Role == ToolLoopRoleTool {
			toolMsg = &calls[1].Messages[i]
		}
	}
	if toolMsg == nil || toolMsg.ToolCallID != "call_1" || !strings.Contains(toolMsg.Content, "hi Juan") {
		t.Fatalf("round 2 tool message = %+v", toolMsg)
	}
}

// TestMCPRunServerDegradation: a server whose listing fails contributes
// NO tools this run — the core catalog is unaffected and the run
// completes (the failure degrades honestly, logged payload-free).
func TestMCPRunServerDegradation(t *testing.T) {
	w := newHarnessWorld(t)
	// Port 9 (discard): connection refused immediately — the dial
	// fails fast, no timeout wait.
	mcpAllowlistEntry(t, w, "http://127.0.0.1:9/mcp")

	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: "Answered without MCP tools.", finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	rt.SetMCPPlane(plane)

	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "MCP degraded")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hello?", IdempotencyKey: "k-mcp-2",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v, want completed (the run continues without the failed server)", got)
	}
	calls := fake.callList()
	if len(calls) != 1 {
		t.Fatalf("provider calls = %d, want 1", len(calls))
	}
	if len(calls[0].Tools) != len(harnessDescriptors()) {
		t.Errorf("round 1 tools = %d, want exactly the %d core (the failed server contributes nothing)",
			len(calls[0].Tools), len(harnessDescriptors()))
	}
	for _, d := range calls[0].Tools {
		if strings.HasPrefix(d.Name, mcpNamespacePrefix) {
			t.Errorf("failed server leaked a tool: %q", d.Name)
		}
	}
}

// TestMCPRunToolsetRebuiltPerRun: the resumption distinction at the run
// level — the tool set is REBUILT from the allowlist at every run
// start; a deleted server's tools vanish from the next run's wire
// (nothing is replayed; MCP 2026-07-28 has no stream resumption — the
// app SSE's Last-Event-ID assumptions never touch this path).
func TestMCPRunToolsetRebuiltPerRun(t *testing.T) {
	w := newHarnessWorld(t)
	ts := startStubMCP(t, newStubServer(nil, 1))

	ctx := context.Background()

	// Run 1: the allowlisted tool is on the wire.
	mcpAllowlistEntry(t, w, ts.URL)
	fake1 := &fakeToolLoop{rounds: []fakeRound{{content: "one.", finish: "stop"}}}
	rt1 := newHarnessRuntime(t, w, fake1, nil, nil, nil)
	plane1 := NewMCPPlane(nil)
	t.Cleanup(plane1.CloseAll)
	rt1.SetMCPPlane(plane1)
	conv1, err := rt1.CreateConversation(ctx, w.alice, "MCP rebuild 1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt1.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv1.ID, Content: "run one", IdempotencyKey: "k-mcp-3",
	}); err != nil {
		t.Fatal(err)
	}
	rt1.Wait()
	calls1 := fake1.callList()
	if len(calls1) != 1 {
		t.Fatalf("run 1 provider calls = %d, want 1", len(calls1))
	}
	sawNamespaced := false
	for _, d := range calls1[0].Tools {
		if d.Name == "mcp__weather__tool_0" {
			sawNamespaced = true
		}
	}
	if !sawNamespaced {
		t.Fatalf("run 1 wire lacks the namespaced tool: %v", mcpDescriptorNames(calls1[0].Tools))
	}

	// The owner deletes the allowlist entry (the admin surface).
	if err := w.store.DeleteMCPServer(ctx, w.alice, "weather", time.Now()); err != nil {
		t.Fatal(err)
	}

	// Run 2: a FRESH runtime + plane (process restart posture) — the
	// wire is the core catalog alone. The tool set came from the
	// allowlist, not from the previous run's state: nothing replays.
	fake2 := &fakeToolLoop{rounds: []fakeRound{{content: "two.", finish: "stop"}}}
	rt2 := newHarnessRuntime(t, w, fake2, nil, nil, nil)
	plane2 := NewMCPPlane(nil)
	t.Cleanup(plane2.CloseAll)
	rt2.SetMCPPlane(plane2)
	conv2, err := rt2.CreateConversation(ctx, w.alice, "MCP rebuild 2")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt2.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv2.ID, Content: "run two", IdempotencyKey: "k-mcp-4",
	}); err != nil {
		t.Fatal(err)
	}
	rt2.Wait()

	calls2 := fake2.callList()
	if len(calls2) != 1 {
		t.Fatalf("run 2 provider calls = %d, want 1", len(calls2))
	}
	if len(calls2[0].Tools) != len(harnessDescriptors()) {
		t.Errorf("run 2 tools = %d, want exactly the %d core (the deleted server's tools vanished — no replay)",
			len(calls2[0].Tools), len(harnessDescriptors()))
	}
	for _, d := range calls2[0].Tools {
		if strings.HasPrefix(d.Name, mcpNamespacePrefix) {
			t.Errorf("deleted server leaked a tool: %q", d.Name)
		}
	}
}
