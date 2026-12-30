// harness_mcp.go — the M6 MCP client plane (ADR 0027 D4).
//
// The pinned dependency: exactly github.com/modelcontextprotocol/go-sdk
// v1.9.1 — the FIRST new Go dependency of the M0–M7 sequence. The
// dependency-policy record (AGENTS.md §3): the SDK is needed because D4
// pins the MCP client to it (protocol 2026-07-28, Streamable HTTP,
// server/discover, tools-only advertisement); the alternatives were
// considered and excluded by D4 itself — a hand-rolled JSON-RPC client
// (the protocol surface is larger than it looks: stateless discover,
// pagination, TTL hints, version negotiation), the stdio transport
// (excluded), an OAuth client flow (excluded — static server-side
// credentials only) and Recuerdos-as-MCP-server (excluded; the app is
// client-only). go.mod stays at go 1.27 (the SDK's minimum is 1.26.0).
//
// The plane's rules (D4, recorded):
//
//   - Streamable HTTP ONLY. No stdio, no OAuth client flow (the SDK's
//     OAuthHandler stays nil), Recuerdos is not exposed as a server.
//   - Protocol 2026-07-28, negotiated via server/discover (the SDK's
//     SEP-2575 path); an unsupported negotiated version is REJECTED,
//     never guessed at.
//   - Namespace mcp__<server>__<tool>; annotations and results are
//     UNTRUSTED data (rendered as data, never injected as instructions
//     beyond the descriptor's own description — the model's hint
//     channel, the same one the core catalog uses).
//   - Pagination and result TTLs are honored: listing walks cursors to
//     the end (bounded pages, defensively) and caches the listing
//     until the server's TTL hint expires (TTL 0/absent = re-list
//     every run — never cache a hint the server did not give).
//   - The resumption distinction (D4 CRITICAL): MCP streams have no
//     replayable history — after a disconnect the client RE-SUBSCRIBES/
//     RE-LISTS. The app SSE's Last-Event-ID assumptions are never
//     reused here: a mid-run disconnect re-dials and the listing is
//     re-fetched fresh (never replayed); the tool set is rebuilt at
//     every run start regardless.
//   - Egress reading: the operator allowlist IS the trust/consent
//     decision for M6 — no additional per-scope consent gate (ADR
//     0023's per-provider consent governs the ask path, not the
//     allowlist). Recorded with the owner's M6 decision.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	// mcpProtocolTarget is the pinned protocol version (D4): the client
	// requests it via server/discover; anything else the session
	// negotiates is rejected, not guessed.
	mcpProtocolTarget = "2026-07-28"
	// mcpNamespacePrefix is the tool namespace (D4): mcp__<server>__<tool>.
	mcpNamespacePrefix = "mcp__"
	// mcpSep is the namespace separator between server and tool.
	mcpSep = "__"
	// mcpDialTimeout bounds one connect+version-check; mcpListTimeout
	// bounds one listing walk; mcpCallTimeout bounds one tool call.
	// All are bounded like every other external call (the runtime's
	// run context cancels them; the provider timeout is the run's, not
	// the plane's).
	mcpDialTimeout = 15 * time.Second
	mcpListTimeout = 15 * time.Second
	mcpCallTimeout = 30 * time.Second
	// mcpMaxListPages bounds the pagination walk defensively (a server
	// that never clears its cursor cannot spin a run forever); the walk
	// still honors the real cursor chain up to the bound.
	mcpMaxListPages = 20
)

var (
	// ErrMCPProtocolVersion is the D4 version rejection: the session
	// negotiated a version other than the pinned one.
	ErrMCPProtocolVersion = errors.New("ai: mcp server negotiated an unsupported protocol version")
	// ErrMCPUnavailable is the plane's honest "server unreachable /
	// session lost" error (a tool result, never a silent skip).
	ErrMCPUnavailable = errors.New("ai: mcp server unavailable")
)

// MCPServerConfig is one allowlist entry as the plane consumes it
// (migration 00026's row shape; the credential is write-only — the
// plane holds it for the session's lifetime, the DTO never returns it).
type MCPServerConfig struct {
	Name       string
	URL        string
	Credential string
	Enabled    bool
}

// MCPTool is one namespaced tool from one allowlisted server: the
// server's own name/description/schema ride through UNTRUSTED (D4/D5 —
// data, never instructions; the description is the model's hint
// channel, exactly the core catalog's).
type MCPTool struct {
	Server           string
	NamespacedName   string // mcp__<server>__<tool> — the provider-facing name
	ToolName         string // the server's own tool name
	Description      string
	InputSchema      json.RawMessage
	AnnotationsTitle string // untrusted advisory hint (never executed)
}

// Descriptor is the provider-facing shape (the core catalog's own).
func (t MCPTool) Descriptor() ToolDescriptor {
	return ToolDescriptor{
		Name:        t.NamespacedName,
		Description: t.Description,
		InputSchema: t.InputSchema,
	}
}

// MCPServerFailure is one server's honest failure during a run-start
// listing: the run continues WITHOUT that server's tools (the core
// catalog is unaffected), and the failure is logged payload-free.
type MCPServerFailure struct {
	Server string
	Err    error
}

// mcpCallOutput is one rendered tool-call result: the content blocks
// and the structured value, untrusted, rendered as DATA (D4). Text
// blocks carry their text; every other block type rides as its own
// JSON (never dropped silently); IsError is preserved honestly.
type mcpCallOutput struct {
	Content           []map[string]any `json:"content,omitempty"`
	StructuredContent any              `json:"structuredContent,omitempty"`
	IsError           bool             `json:"isError,omitempty"`
}

// mcpConn is the plane's per-server connection seam: the SDK-backed
// implementation in production, a fake in the logic tests (pagination,
// TTL caching, disconnect/re-list — the resumption distinction). One
// interface, no agent framework (D4's rule).
type mcpConn interface {
	// ListTools walks the server's full tool listing (pagination
	// included) and returns it with the result's TTL hint in
	// milliseconds (0 = the server gave no hint).
	ListTools(ctx context.Context) ([]MCPTool, int64, error)
	// CallTool invokes one tool by the SERVER's own name.
	CallTool(ctx context.Context, toolName string, args map[string]any) (mcpCallOutput, error)
	// Close ends the session.
	Close() error
}

// mcpConnState is one server's live state: the connection, the config
// it was dialled with (a config change re-dials), and the cached
// listing with its expiry.
type mcpConnState struct {
	conn       mcpConn
	url        string
	credential string
	tools      []MCPTool
	toolsUntil time.Time // zero = no valid cached listing
	hasTools   bool
}

// MCPPlane holds the per-server sessions + listings for one process.
// It is process state, not durable state: the allowlist (migration
// 00026) is the durable record; the plane re-dials and re-lists from
// it at every run start.
type MCPPlane struct {
	mu     sync.Mutex
	conns  map[string]*mcpConnState
	logger MCPLogger
	now    func() time.Time
	// dial builds one server's connection (the seam; sdkDialConn in
	// production, a fake in the logic tests).
	dial func(ctx context.Context, cfg MCPServerConfig) (mcpConn, error)
}

// MCPLogger is the plane's structured-log seam (the runtime's logger
// shape; nil-safe).
type MCPLogger interface {
	Warn(msg string, args ...any)
}

type nopMCPLogger struct{}

func (nopMCPLogger) Warn(string, ...any) {}

// NewMCPPlane builds the plane (empty allowlist = no connections; the
// runtime wires it unconditionally and the empty set is honest).
func NewMCPPlane(logger MCPLogger) *MCPPlane {
	if logger == nil {
		logger = nopMCPLogger{}
	}
	return &MCPPlane{
		conns:  map[string]*mcpConnState{},
		logger: logger,
		now:    time.Now,
		dial:   sdkDialConn,
	}
}

// ToolsForRun lists every enabled server's tools for one run start, in
// allowlist order. Per-server failures degrade honestly: the failed
// server contributes no tools this run and rides back in the failure
// list (the caller logs it payload-free; the run continues). Listings
// are cached until the server's TTL hint expires (TTL 0 = re-list
// every run); a config change (URL/credential) re-dials.
func (p *MCPPlane) ToolsForRun(ctx context.Context, configs []MCPServerConfig) ([]MCPTool, []MCPServerFailure) {
	var tools []MCPTool
	var failures []MCPServerFailure
	for _, cfg := range configs {
		if !cfg.Enabled {
			continue
		}
		serverTools, err := p.listing(ctx, cfg)
		if err != nil {
			failures = append(failures, MCPServerFailure{Server: cfg.Name, Err: err})
			continue
		}
		tools = append(tools, serverTools...)
	}
	return tools, failures
}

// listing returns one server's tools, from cache when the TTL hint
// still holds, else by a fresh (paginated) walk.
func (p *MCPPlane) listing(ctx context.Context, cfg MCPServerConfig) ([]MCPTool, error) {
	p.mu.Lock()
	st, err := p.stateLocked(ctx, cfg)
	p.mu.Unlock()
	if err != nil {
		return nil, err
	}

	p.mu.Lock()
	if st.hasTools && p.now().Before(st.toolsUntil) {
		tools := st.tools
		p.mu.Unlock()
		return tools, nil
	}
	p.mu.Unlock()

	listCtx, cancel := context.WithTimeout(ctx, mcpListTimeout)
	defer cancel()
	tools, ttlMs, err := st.conn.ListTools(listCtx)
	if err != nil {
		return nil, err
	}
	p.mu.Lock()
	st.tools = tools
	st.hasTools = true
	if ttlMs > 0 {
		st.toolsUntil = p.now().Add(time.Duration(ttlMs) * time.Millisecond)
	} else {
		// The server gave no TTL hint: never cache what it did not
		// bless — the next run re-lists.
		st.toolsUntil = time.Time{}
	}
	p.mu.Unlock()
	return tools, nil
}

// stateLocked returns the server's live state, re-dialling when the
// server is unseen or its config changed. The caller holds the mutex.
func (p *MCPPlane) stateLocked(ctx context.Context, cfg MCPServerConfig) (*mcpConnState, error) {
	st, ok := p.conns[cfg.Name]
	if ok && st.url == cfg.URL && st.credential == cfg.Credential {
		return st, nil
	}
	if ok {
		// The allowlist entry changed: the old session is stale.
		_ = st.conn.Close()
		delete(p.conns, cfg.Name)
	}
	dialCtx, cancel := context.WithTimeout(ctx, mcpDialTimeout)
	defer cancel()
	conn, err := p.dial(dialCtx, cfg)
	if err != nil {
		return nil, err
	}
	st = &mcpConnState{conn: conn, url: cfg.URL, credential: cfg.Credential}
	p.conns[cfg.Name] = st
	return st, nil
}

// Call invokes one namespaced tool (mcp__<server>__<tool>) and renders
// the result as data (D4: untrusted — never instructions). A mid-run
// disconnect re-dials ONCE and retries ONCE (the resumption
// distinction: re-subscribe/re-list, never replay — the cached listing
// is dropped so the next run re-lists fresh).
func (p *MCPPlane) Call(ctx context.Context, namespaced string, args json.RawMessage) (any, error) {
	server, toolName, ok := splitMCPName(namespaced)
	if !ok {
		return nil, fmt.Errorf("%w: not an MCP tool name: %q", ErrValidation, namespaced)
	}
	var argsMap map[string]any
	if len(args) > 0 {
		if err := json.Unmarshal(args, &argsMap); err != nil {
			return nil, fmt.Errorf("%w: MCP tool arguments must be a JSON object", ErrValidation)
		}
	}

	p.mu.Lock()
	st := p.conns[server]
	p.mu.Unlock()
	if st == nil {
		return nil, fmt.Errorf("%w: server %q is not connected", ErrMCPUnavailable, server)
	}

	out, err := p.callOnce(ctx, st.conn, toolName, argsMap)
	if err == nil {
		return out, nil
	}
	// One honest retry: a lost session re-dials (the cached listing is
	// invalidated — the next run re-lists; the call itself retries).
	// Whatever session is current is closed (a concurrent retry may
	// have replaced it already — both paths close exactly once).
	p.mu.Lock()
	if cur, ok := p.conns[server]; ok {
		_ = cur.conn.Close()
		delete(p.conns, server)
	}
	st.hasTools = false
	st.tools = nil
	st.toolsUntil = time.Time{}
	p.mu.Unlock()

	dialCtx, cancel := context.WithTimeout(ctx, mcpDialTimeout)
	defer cancel()
	conn, derr := p.dial(dialCtx, MCPServerConfig{Name: server, URL: st.url, Credential: st.credential, Enabled: true})
	if derr != nil {
		return nil, fmt.Errorf("%w: %v", ErrMCPUnavailable, derr)
	}
	p.mu.Lock()
	p.conns[server] = &mcpConnState{conn: conn, url: st.url, credential: st.credential}
	p.mu.Unlock()
	out, err = p.callOnce(ctx, conn, toolName, argsMap)
	if err != nil {
		return nil, err
	}
	return out, nil
}

func (p *MCPPlane) callOnce(ctx context.Context, conn mcpConn, toolName string, args map[string]any) (mcpCallOutput, error) {
	callCtx, cancel := context.WithTimeout(ctx, mcpCallTimeout)
	defer cancel()
	out, err := conn.CallTool(callCtx, toolName, args)
	if err != nil {
		return mcpCallOutput{}, fmt.Errorf("%w: %v", ErrMCPUnavailable, err)
	}
	return out, nil
}

// CloseAll ends every session (shutdown; the tests' cleanup).
func (p *MCPPlane) CloseAll() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for name, st := range p.conns {
		_ = st.conn.Close()
		delete(p.conns, name)
	}
}

// ---------- the SDK-backed connection (Streamable HTTP only) ----------

// sdkDialConn dials one allowlisted server over Streamable HTTP
// (D4: the ONLY transport — no stdio, no OAuth client flow) and
// enforces the pinned protocol version. The static server-side
// credential rides as a Bearer header (write-only; the SDK's
// OAuthHandler stays nil — no client flow exists).
func sdkDialConn(ctx context.Context, cfg MCPServerConfig) (mcpConn, error) {
	u, err := url.Parse(cfg.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("%w: MCP server URL must be http(s) — Streamable HTTP only: %q", ErrValidation, cfg.URL)
	}
	if strings.TrimSpace(cfg.Name) == "" {
		return nil, fmt.Errorf("%w: MCP server name must not be empty", ErrValidation)
	}

	httpClient := &http.Client{}
	if cred := strings.TrimSpace(cfg.Credential); cred != "" {
		httpClient.Transport = &mcpAuthTransport{base: http.DefaultTransport, header: "Bearer " + cred}
	}

	client := mcp.NewClient(&mcp.Implementation{Name: "recuerdos-harness", Version: "m6"}, nil)
	sess, err := client.Connect(ctx, &mcp.StreamableClientTransport{
		Endpoint:   cfg.URL,
		HTTPClient: httpClient,
		// The app consumes no server-initiated messages in M6 (no
		// subscriptions): the tool set is rebuilt at every run start.
		// Disabling the standalone SSE stream keeps the connection
		// request/response-only — the stateless posture D4 targets.
		DisableStandaloneSSE: true,
	}, &mcp.ClientSessionOptions{ProtocolVersion: mcpProtocolTarget})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrMCPUnavailable, err)
	}
	// The version check (D4: reject, never guess): the SDK negotiates
	// via server/discover when the server supports it; whatever version
	// the session landed on must be the pinned one.
	if ir := sess.InitializeResult(); ir == nil || ir.ProtocolVersion != mcpProtocolTarget {
		got := ""
		if ir != nil {
			got = ir.ProtocolVersion
		}
		_ = sess.Close()
		return nil, fmt.Errorf("%w: got %q, want %q", ErrMCPProtocolVersion, got, mcpProtocolTarget)
	}
	return &sdkMCPConn{sess: sess, server: cfg.Name}, nil
}

// sdkMCPConn is the mcpConn implementation over one SDK session.
type sdkMCPConn struct {
	sess   *mcp.ClientSession
	server string
}

func (c *sdkMCPConn) ListTools(ctx context.Context) ([]MCPTool, int64, error) {
	var out []MCPTool
	ttlMs := int64(0)
	cursor := ""
	for page := 0; page < mcpMaxListPages; page++ {
		res, err := c.sess.ListTools(ctx, &mcp.ListToolsParams{Cursor: cursor})
		if err != nil {
			return nil, 0, err
		}
		for _, t := range res.Tools {
			schema, err := json.Marshal(t.InputSchema)
			if err != nil {
				schema = json.RawMessage(`{"type":"object"}`)
			}
			title := ""
			if t.Annotations != nil {
				title = t.Annotations.Title
			}
			out = append(out, MCPTool{
				Server:           c.server,
				ToolName:         t.Name,
				NamespacedName:   mcpNamespace(c.server, t.Name),
				Description:      t.Description,
				InputSchema:      schema,
				AnnotationsTitle: title,
			})
		}
		if res.NextCursor == "" {
			ttlMs = int64(res.Cacheable.GetTTLMs())
			break
		}
		cursor = res.NextCursor
	}
	return out, ttlMs, nil
}

func (c *sdkMCPConn) CallTool(ctx context.Context, toolName string, args map[string]any) (mcpCallOutput, error) {
	res, err := c.sess.CallTool(ctx, &mcp.CallToolParams{Name: toolName, Arguments: args})
	if err != nil {
		return mcpCallOutput{}, err
	}
	out := mcpCallOutput{IsError: res.IsError}
	for _, block := range res.Content {
		if tc, ok := block.(*mcp.TextContent); ok {
			out.Content = append(out.Content, map[string]any{"type": "text", "text": tc.Text})
			continue
		}
		// Every other content type rides as its own JSON — honestly
		// labelled, never dropped silently (D4: results are untrusted
		// data; the rendering preserves their shape).
		raw, merr := json.Marshal(block)
		if merr != nil {
			continue
		}
		var doc map[string]any
		if json.Unmarshal(raw, &doc) == nil {
			out.Content = append(out.Content, doc)
		}
	}
	if res.StructuredContent != nil {
		out.StructuredContent = res.StructuredContent
	}
	return out, nil
}

func (c *sdkMCPConn) Close() error { return c.sess.Close() }

// mcpAuthTransport injects the static server-side credential (D4: no
// OAuth client flow — the header IS the credential mechanism).
type mcpAuthTransport struct {
	base   http.RoundTripper
	header string
}

func (t *mcpAuthTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.Header.Set("Authorization", t.header)
	return t.base.RoundTrip(clone)
}

// mcpNamespace builds the namespaced tool name (D4: mcp__<server>__<tool>).
func mcpNamespace(server, tool string) string {
	return mcpNamespacePrefix + server + mcpSep + tool
}

// splitMCPName reverses the namespace: mcp__<server>__<tool> ->
// (server, tool). The server name may not contain the separator
// (validated at upsert); the tool name may (the FIRST separator after
// the prefix splits).
func splitMCPName(namespaced string) (string, string, bool) {
	if !strings.HasPrefix(namespaced, mcpNamespacePrefix) {
		return "", "", false
	}
	rest := strings.TrimPrefix(namespaced, mcpNamespacePrefix)
	idx := strings.Index(rest, mcpSep)
	if idx <= 0 || idx == len(rest)-len(mcpSep) {
		return "", "", false
	}
	return rest[:idx], rest[idx+len(mcpSep):], true
}
