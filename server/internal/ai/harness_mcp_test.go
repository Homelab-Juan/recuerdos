// harness_mcp_test.go — the M6 MCP client plane tests (ADR 0027 D4):
// the SDK stub server (Streamable HTTP over httptest — the hermetic
// pattern) covers the protocol level (namespace, untrusted rendering,
// pagination, version rejection, the static credential header, the
// stdio/OAuth negatives), and the dial seam's fake conn covers the
// plane's own logic (TTL caching, config-change re-dial, the
// disconnect → re-list resumption distinction).
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// ---------- the SDK stub server (Streamable HTTP, hermetic) ----------

// startStubMCP runs one SDK MCP server over Streamable HTTP on an
// httptest server. The handler is STATELESS (D4's posture: the app
// consumes no server-initiated messages) — and it is the HANDLER (not
// the raw transport) that parses the Mcp-Protocol-Version header, so
// the version-carrying requests validate end to end.
func startStubMCP(t *testing.T, srv *mcp.Server) *httptest.Server {
	t.Helper()
	handler := mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return srv },
		&mcp.StreamableHTTPOptions{Stateless: true})
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	return ts
}

type stubGreetArgs struct {
	Name string `json:"name" jsonschema:"the person to greet"`
}

// newStubServer builds an SDK server advertising one annotated tool
// (the annotations ride as untrusted advisory metadata — D4/D5).
func newStubServer(opts *mcp.ServerOptions, tools int) *mcp.Server {
	srv := mcp.NewServer(&mcp.Implementation{Name: "stub-server", Version: "test"}, opts)
	if tools <= 0 {
		tools = 1
	}
	for i := 0; i < tools; i++ {
		name := fmt.Sprintf("tool_%d", i)
		mcp.AddTool(srv, &mcp.Tool{
			Name:        name,
			Description: fmt.Sprintf("stub tool %d — the description rides through UNTRUSTED", i),
			Annotations: &mcp.ToolAnnotations{Title: "Stub " + name, ReadOnlyHint: true},
		}, func(_ context.Context, _ *mcp.CallToolRequest, args stubGreetArgs) (*mcp.CallToolResult, any, error) {
			return &mcp.CallToolResult{
				Content: []mcp.Content{&mcp.TextContent{Text: "hi " + args.Name}},
			}, nil, nil
		})
	}
	return srv
}

func mcpCfg(name, url, cred string) MCPServerConfig {
	return MCPServerConfig{Name: name, URL: url, Credential: cred, Enabled: true}
}

// ---------- protocol-level tests (the SDK stub) ----------

// TestMCPPlaneSDKStubEndToEnd: discovery through the plane, the
// mcp__<server>__<tool> namespace, the descriptor shape (description +
// schema only — annotations never ride into the provider wire), the
// untrusted result rendering and the annotation title's honest carry.
func TestMCPPlaneSDKStubEndToEnd(t *testing.T) {
	ts := startStubMCP(t, newStubServer(nil, 1))
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)

	tools, failures := plane.ToolsForRun(context.Background(), []MCPServerConfig{mcpCfg("stub", ts.URL, "")})
	if len(failures) != 0 {
		t.Fatalf("failures = %+v, want none", failures)
	}
	if len(tools) != 1 {
		t.Fatalf("tools = %d, want 1", len(tools))
	}
	got := tools[0]
	if got.NamespacedName != "mcp__stub__tool_0" {
		t.Errorf("namespaced name = %q, want mcp__stub__tool_0", got.NamespacedName)
	}
	if got.ToolName != "tool_0" || got.Server != "stub" {
		t.Errorf("tool = %q/%q, want tool_0/stub", got.ToolName, got.Server)
	}
	if !strings.Contains(got.Description, "UNTRUSTED") {
		t.Errorf("description = %q, want the server's own text verbatim", got.Description)
	}
	if got.AnnotationsTitle != "Stub tool_0" {
		t.Errorf("annotation title = %q, want the untrusted advisory carry", got.AnnotationsTitle)
	}
	// The descriptor: name + description + schema ONLY. Annotations
	// never ride into the provider wire (D4: untrusted data).
	d := got.Descriptor()
	if d.Name != "mcp__stub__tool_0" || d.Description != got.Description {
		t.Errorf("descriptor = %+v", d)
	}
	var schema map[string]any
	if err := json.Unmarshal(d.InputSchema, &schema); err != nil {
		t.Fatalf("descriptor schema: %v (%s)", err, d.InputSchema)
	}
	if schema["type"] != "object" {
		t.Errorf("schema type = %v, want object", schema["type"])
	}

	// The call: the result renders as data (the text block carries the
	// server's text; IsError stays false — honestly).
	out, err := plane.Call(context.Background(), "mcp__stub__tool_0", json.RawMessage(`{"name":"Juan"}`))
	if err != nil {
		t.Fatalf("call: %v", err)
	}
	doc, ok := out.(mcpCallOutput)
	if !ok {
		t.Fatalf("call output = %T, want mcpCallOutput", out)
	}
	if doc.IsError {
		t.Error("isError = true, want false")
	}
	if len(doc.Content) != 1 || doc.Content[0]["text"] != "hi Juan" {
		t.Errorf("content = %+v, want one text block 'hi Juan'", doc.Content)
	}
}

// TestMCPPlaneSDKStubPagination: the server paginates (PageSize 2 over
// 5 tools); the plane's walk collects EVERY page in order — pagination
// honored (D4), no tool dropped, no duplicate.
func TestMCPPlaneSDKStubPagination(t *testing.T) {
	srv := newStubServer(&mcp.ServerOptions{PageSize: 2}, 5)
	ts := startStubMCP(t, srv)
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)

	tools, failures := plane.ToolsForRun(context.Background(), []MCPServerConfig{mcpCfg("stub", ts.URL, "")})
	if len(failures) != 0 {
		t.Fatalf("failures = %+v, want none", failures)
	}
	if len(tools) != 5 {
		t.Fatalf("tools = %d, want 5 (every page)", len(tools))
	}
	seen := map[string]bool{}
	for i, tool := range tools {
		if seen[tool.ToolName] {
			t.Errorf("duplicate tool %q at %d", tool.ToolName, i)
		}
		seen[tool.ToolName] = true
		if tool.NamespacedName != "mcp__stub__"+tool.ToolName {
			t.Errorf("namespaced = %q", tool.NamespacedName)
		}
	}
}

// TestMCPPlaneVersionRejection: a server that speaks only 2025-11-25
// cannot hold the pinned 2026-07-28 — the session negotiates DOWN and
// the plane rejects the negotiated version — it never guesses at
// compatibility (D4).
func TestMCPPlaneVersionRejection(t *testing.T) {
	srv := newStubServer(&mcp.ServerOptions{
		SupportedProtocolVersions: []string{"2025-11-25"},
	}, 1)
	ts := startStubMCP(t, srv)
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)

	tools, failures := plane.ToolsForRun(context.Background(), []MCPServerConfig{mcpCfg("old", ts.URL, "")})
	if len(tools) != 0 {
		t.Errorf("tools = %d, want none (the version rejects the server)", len(tools))
	}
	if len(failures) != 1 || !errors.Is(failures[0].Err, ErrMCPProtocolVersion) {
		t.Fatalf("failures = %+v, want one ErrMCPProtocolVersion", failures)
	}
}

// TestMCPPlaneTransportNegatives: the D4 negatives at the dial seam —
// stdio (a non-http(s) URL), an empty URL, a non-empty name check. No
// stdio transport, no OAuth flow: the plane ONLY builds Streamable
// HTTP clients, and the credential is the static Bearer header.
func TestMCPPlaneTransportNegatives(t *testing.T) {
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)

	for _, bad := range []MCPServerConfig{
		mcpCfg("s", "stdio://greeter", ""),
		mcpCfg("s", "", ""),
		mcpCfg("s", "ftp://example.com/mcp", ""),
		{Name: "  ", URL: "http://x/mcp", Enabled: true},
	} {
		_, failures := plane.ToolsForRun(context.Background(), []MCPServerConfig{bad})
		if len(failures) != 1 || !errors.Is(failures[0].Err, ErrValidation) {
			t.Errorf("config %+v: failures = %+v, want one ErrValidation", bad, failures)
		}
	}
}

// TestMCPPlaneCredentialHeader: the static server-side credential
// rides as a Bearer header (write-only — the SDK's OAuthHandler stays
// nil: no client flow). A server requiring the header answers 401
// without it; the plane reports the failure honestly.
func TestMCPPlaneCredentialHeader(t *testing.T) {
	var sawAuth atomic.Value
	srv := newStubServer(nil, 1)
	handler := mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return srv },
		&mcp.StreamableHTTPOptions{Stateless: true})
	wrapped := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth.Store(r.Header.Get("Authorization"))
		if r.Header.Get("Authorization") != "Bearer stub-secret" {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		handler.ServeHTTP(w, r)
	})
	ts := httptest.NewServer(wrapped)
	t.Cleanup(ts.Close)

	// With the credential: the session dials and the header arrives.
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	tools, failures := plane.ToolsForRun(context.Background(), []MCPServerConfig{mcpCfg("stub", ts.URL, "stub-secret")})
	if len(failures) != 0 || len(tools) != 1 {
		t.Fatalf("failures = %+v / tools = %d, want the credentialed dial to work", failures, len(tools))
	}
	if sawAuth.Load() != "Bearer stub-secret" {
		t.Errorf("Authorization header = %v, want Bearer stub-secret", sawAuth.Load())
	}

	// Without it: the server's 401 surfaces as an honest failure.
	plane2 := NewMCPPlane(nil)
	t.Cleanup(plane2.CloseAll)
	_, failures = plane2.ToolsForRun(context.Background(), []MCPServerConfig{mcpCfg("stub", ts.URL, "")})
	if len(failures) != 1 || !errors.Is(failures[0].Err, ErrMCPUnavailable) {
		t.Fatalf("failures = %+v, want one ErrMCPUnavailable (the 401)", failures)
	}
}

// ---------- plane-logic tests (the dial seam's fake conn) ----------

// fakeMCPConn scripts ListTools/CallTool for the plane's own logic
// tests (cache/TTL, config-change re-dial, disconnect → re-list).
type fakeMCPConn struct {
	tools     []MCPTool
	ttlMs     int64
	listCalls int
	listErr   error
	callErrs  int // the next N CallTool calls fail ("connection lost")
	calls     []string
	closed    bool
}

func (f *fakeMCPConn) ListTools(ctx context.Context) ([]MCPTool, int64, error) {
	f.listCalls++
	if f.listErr != nil {
		return nil, 0, f.listErr
	}
	return f.tools, f.ttlMs, nil
}

func (f *fakeMCPConn) CallTool(ctx context.Context, toolName string, _ map[string]any) (mcpCallOutput, error) {
	f.calls = append(f.calls, toolName)
	if f.callErrs > 0 {
		f.callErrs--
		return mcpCallOutput{}, errors.New("connection lost")
	}
	return mcpCallOutput{
		Content: []map[string]any{{"type": "text", "text": "ok " + toolName}},
	}, nil
}

func (f *fakeMCPConn) Close() error { f.closed = true; return nil }

func fakeTool(server, name string) MCPTool {
	return MCPTool{Server: server, ToolName: name, NamespacedName: mcpNamespace(server, name),
		Description: "fake", InputSchema: json.RawMessage(`{"type":"object"}`)}
}

// TestMCPPlaneTTLCache: the TTL hint is honored — a listing with a TTL
// is cached until it expires (the second run-start re-lists nothing);
// a server that gave NO hint is never cached (it re-lists every run).
func TestMCPPlaneTTLCache(t *testing.T) {
	ctx := context.Background()

	// TTL > 0: cached across run starts.
	conn := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "a")}, ttlMs: 60_000}
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	plane.dial = func(context.Context, MCPServerConfig) (mcpConn, error) { return conn, nil }

	if _, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")}); len(failures) != 0 {
		t.Fatalf("failures = %+v", failures)
	}
	if _, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")}); len(failures) != 0 {
		t.Fatalf("failures = %+v", failures)
	}
	if conn.listCalls != 1 {
		t.Errorf("listCalls = %d, want 1 (the TTL held the listing)", conn.listCalls)
	}

	// TTL 0: never cache what the server did not bless.
	conn2 := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "a")}, ttlMs: 0}
	plane2 := NewMCPPlane(nil)
	t.Cleanup(plane2.CloseAll)
	plane2.dial = func(context.Context, MCPServerConfig) (mcpConn, error) { return conn2, nil }
	plane2.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")})
	plane2.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")})
	if conn2.listCalls != 2 {
		t.Errorf("listCalls = %d, want 2 (no TTL hint = re-list every run)", conn2.listCalls)
	}
}

// TestMCPPlaneConfigChangeRedials: an allowlist edit (URL/credential)
// re-dials — the stale session is closed, the new config is used. The
// runtime-config record: the owner's answer ("runtime config, no
// restart") made concrete.
func TestMCPPlaneConfigChangeRedials(t *testing.T) {
	ctx := context.Background()
	conn1 := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "a")}, ttlMs: 60_000}
	conn2 := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "b")}, ttlMs: 60_000}
	dials := 0
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	plane.dial = func(context.Context, MCPServerConfig) (mcpConn, error) {
		dials++
		if dials == 1 {
			return conn1, nil
		}
		return conn2, nil
	}

	if _, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://old/mcp", "")}); len(failures) != 0 {
		t.Fatalf("first listing failed: %+v", failures)
	}
	// The same config again: cached (no re-dial).
	plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://old/mcp", "")})
	if dials != 1 || conn1.closed {
		t.Fatalf("dials = %d / conn1 closed = %v, want 1 / false (the cache held)", dials, conn1.closed)
	}
	// The allowlist changes: re-dial, stale session closed.
	tools, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://new/mcp", "cred")})
	if len(failures) != 0 {
		t.Fatalf("failures = %+v", failures)
	}
	if dials != 2 || !conn1.closed {
		t.Errorf("dials = %d / conn1 closed = %v, want 2 / true", dials, conn1.closed)
	}
	if len(tools) != 1 || tools[0].ToolName != "b" {
		t.Errorf("tools = %+v, want the NEW server's listing", tools)
	}
}

// TestMCPPlaneDisconnectRelist is the resumption distinction (D4
// CRITICAL): a mid-run disconnect re-dials and RETRIES the call once;
// the cached listing is invalidated, so the next run-start re-lists
// FRESH — the new tool appears, the stale one is whatever the server
// says now. Nothing is replayed (MCP has no Last-Event-ID): the app
// SSE resume assumptions never touch this path.
func TestMCPPlaneDisconnectRelist(t *testing.T) {
	ctx := context.Background()
	conn1 := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "old")}, ttlMs: 60_000, callErrs: 1}
	conn2 := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "old"), fakeTool("s", "new")}, ttlMs: 60_000}
	dials := 0
	plane := NewMCPPlane(nil)
	t.Cleanup(plane.CloseAll)
	plane.dial = func(context.Context, MCPServerConfig) (mcpConn, error) {
		dials++
		if dials == 1 {
			return conn1, nil
		}
		return conn2, nil
	}

	if _, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")}); len(failures) != 0 {
		t.Fatalf("first listing: %+v", failures)
	}
	// The call hits the lost connection, re-dials ONCE, retries ONCE.
	out, err := plane.Call(ctx, "mcp__s__old", json.RawMessage(`{}`))
	if err != nil {
		t.Fatalf("call after re-dial: %v", err)
	}
	if doc, ok := out.(mcpCallOutput); !ok || len(doc.Content) != 1 || doc.Content[0]["text"] != "ok old" {
		t.Errorf("call output = %+v, want the retried result", out)
	}
	if dials != 2 || !conn1.closed {
		t.Errorf("dials = %d / conn1 closed = %v, want 2 / true", dials, conn1.closed)
	}
	// The next run-start re-lists FRESH: the new tool appears (re-list,
	// never replay).
	tools, failures := plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")})
	if len(failures) != 0 {
		t.Fatalf("second listing: %+v", failures)
	}
	names := map[string]bool{}
	for _, tool := range tools {
		names[tool.ToolName] = true
	}
	if !names["old"] || !names["new"] || len(tools) != 2 {
		t.Errorf("tools = %+v, want the FRESH listing (old + new)", tools)
	}
}

// TestMCPPlaneLifecycleReset: CloseAll ends every session; the next
// run-start re-dials from scratch — no cross-lifecycle replay.
func TestMCPPlaneLifecycleReset(t *testing.T) {
	ctx := context.Background()
	conn := &fakeMCPConn{tools: []MCPTool{fakeTool("s", "a")}, ttlMs: 60_000}
	plane := NewMCPPlane(nil)
	plane.dial = func(context.Context, MCPServerConfig) (mcpConn, error) { return conn, nil }
	plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")})
	plane.CloseAll()
	if !conn.closed {
		t.Fatal("CloseAll left the session open")
	}
	// A disabled server contributes nothing (the allowlist is the
	// gate — D4: operator allowlist = trust/consent).
	tools, failures := plane.ToolsForRun(ctx, []MCPServerConfig{{Name: "s", URL: "http://x/mcp", Enabled: false}})
	if len(tools) != 0 || len(failures) != 0 {
		t.Errorf("disabled server: tools = %d failures = %+v, want 0/0", len(tools), failures)
	}
	tools, _ = plane.ToolsForRun(ctx, []MCPServerConfig{mcpCfg("s", "http://x/mcp", "")})
	if len(tools) != 1 {
		t.Errorf("tools = %d after re-dial, want 1", len(tools))
	}
}

// TestSplitMCPName pins the namespace reversal: the FIRST separator
// after the prefix splits server from tool (server names carrying the
// separator are rejected at upsert — migration 00026's validation).
func TestSplitMCPName(t *testing.T) {
	cases := []struct {
		in           string
		server, tool string
		ok           bool
	}{
		{"mcp__stub__greet", "stub", "greet", true},
		{"mcp__stub__tool__with__sep", "stub", "tool__with__sep", true},
		{"stub__greet", "", "", false},
		{"mcp____greet", "", "", false},  // empty server
		{"mcp__stub__", "", "", false},   // empty tool
		{"mcp__", "", "", false},         // nothing left
		{"list_workouts", "", "", false}, // a core tool
	}
	for _, c := range cases {
		s, tool, ok := splitMCPName(c.in)
		if ok != c.ok || s != c.server || tool != c.tool {
			t.Errorf("splitMCPName(%q) = %q/%q/%v, want %q/%q/%v", c.in, s, tool, ok, c.server, c.tool, c.ok)
		}
	}
}
