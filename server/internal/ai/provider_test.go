package ai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

// fakeEngine is an OpenAI-compatible stand-in for the pyroclast engine:
// /health capability probe, /v1/models id resolution and one chat
// endpoint whose reply, status and latency the tests control.
type fakeEngine struct {
	t          *testing.T
	mu         sync.Mutex // guards the recorded fields under concurrent requests
	healthCode int
	chatCode   int
	chatBody   string
	chatSeq    []string // scripted replies, popped in order; empty → chatBody
	chatDelay  time.Duration
	modelsBody string

	chatCalls   int
	modelsCalls int
	lastChat    map[string]any
	lastAuth    string
}

func newFakeEngine(t *testing.T) *fakeEngine {
	return &fakeEngine{
		t:          t,
		healthCode: http.StatusOK,
		chatCode:   http.StatusOK,
		chatBody:   `{"choices":[{"message":{"content":"narrated"},"finish_reason":"stop"}],"usage":{"total_tokens":42}}`,
		modelsBody: `{"data":[{"id":"fake-model"}]}`,
	}
}

func (f *fakeEngine) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/health":
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(f.healthCode)
		_, _ = w.Write([]byte(`{"status":"ok","engine":"fake","tools":true,"vision":false,"max_ctx":884736}`))
	case "/v1/models":
		f.mu.Lock()
		f.modelsCalls++
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(f.modelsBody))
	case "/v1/chat/completions":
		f.mu.Lock()
		f.chatCalls++
		f.lastAuth = r.Header.Get("Authorization")
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.lastChat = body
		reply := f.chatBody
		if len(f.chatSeq) > 0 {
			reply = f.chatSeq[0]
			f.chatSeq = f.chatSeq[1:]
		}
		f.mu.Unlock()
		if f.chatDelay > 0 {
			time.Sleep(f.chatDelay)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(f.chatCode)
		_, _ = w.Write([]byte(reply))
	default:
		f.t.Fatalf("unexpected path %q", r.URL.Path)
	}
}

func testProviderCfg(t *testing.T, srv *httptest.Server) Config {
	t.Helper()
	cfg := DefaultConfig()
	cfg.BaseURL = srv.URL
	cfg.Timeout = 5 * time.Second
	return cfg
}

func TestHomelabAnswerSuccess(t *testing.T) {
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	p, err := NewHomelabProvider(testProviderCfg(t, srv))
	if err != nil {
		t.Fatalf("new provider: %v", err)
	}
	ans, err := p.Answer(context.Background(), AnswerRequest{
		Question:  "summarize my week",
		System:    "SYS-PROMPT",
		MaxTokens: 100,
		Context:   []ToolResult{{Name: "weekly_summary", Data: testWeeklyData()}},
	})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	if ans.Text != "narrated" || ans.Model != "fake-model" || ans.UsageTokens != 42 || ans.FinishReason != "stop" {
		t.Fatalf("answer = %+v", ans)
	}
	if fe.chatCalls != 1 {
		t.Fatalf("chat calls = %d", fe.chatCalls)
	}
	if got := fe.lastChat["model"]; got != "fake-model" {
		t.Errorf("request model = %v, want the resolved id", got)
	}
	msgs, _ := fe.lastChat["messages"].([]any)
	if len(msgs) != 2 {
		t.Fatalf("messages = %v", msgs)
	}
	sys, _ := msgs[0].(map[string]any)
	usr, _ := msgs[1].(map[string]any)
	if sys["role"] != "system" || sys["content"] != "SYS-PROMPT" {
		t.Errorf("system message = %v", sys)
	}
	usrContent, _ := usr["content"].(string)
	if usr["role"] != "user" || !strings.Contains(usrContent, "summarize my week") || !strings.Contains(usrContent, "weekly_summary") {
		t.Errorf("user message should carry the question + tool results: %v", usrContent)
	}
	caps := p.Capabilities()
	if !caps.Chat || !caps.ToolCalling || caps.MaxContextTokens != 884736 {
		t.Errorf("capabilities = %+v", caps)
	}
	// Slice 2a claims no more than it negotiated per endpoint.
	if caps.StructuredOutput || caps.Streaming {
		t.Errorf("2a should not claim structuredOutput/streaming: %+v", caps)
	}
}

func TestHomelabExplicitModelSkipsResolution(t *testing.T) {
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	cfg := testProviderCfg(t, srv)
	cfg.Model = "explicit-model"
	p, err := NewHomelabProvider(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"}); err != nil {
		t.Fatal(err)
	}
	if fe.modelsCalls != 0 {
		t.Errorf("/v1/models should not be consulted when AI_PROVIDER_MODEL is set (calls=%d)", fe.modelsCalls)
	}
	if got := fe.lastChat["model"]; got != "explicit-model" {
		t.Errorf("request model = %v", got)
	}
}

func TestHomelabErrorTaxonomy(t *testing.T) {
	t.Run("non-200 is provider down", func(t *testing.T) {
		fe := newFakeEngine(t)
		fe.chatCode = http.StatusBadGateway
		srv := httptest.NewServer(fe)
		defer srv.Close()
		p, _ := NewHomelabProvider(testProviderCfg(t, srv))
		_, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
		if !errors.Is(err, ErrProviderDown) {
			t.Fatalf("err = %v, want ErrProviderDown", err)
		}
		if reasonClass(err) != "provider_unavailable" {
			t.Errorf("reasonClass = %q", reasonClass(err))
		}
	})
	t.Run("bad json is bad response", func(t *testing.T) {
		fe := newFakeEngine(t)
		fe.chatBody = `{not json`
		srv := httptest.NewServer(fe)
		defer srv.Close()
		p, _ := NewHomelabProvider(testProviderCfg(t, srv))
		_, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
		if !errors.Is(err, ErrProviderBadResponse) {
			t.Fatalf("err = %v, want ErrProviderBadResponse", err)
		}
	})
	t.Run("slow engine times out", func(t *testing.T) {
		fe := newFakeEngine(t)
		fe.chatDelay = 300 * time.Millisecond
		srv := httptest.NewServer(fe)
		defer srv.Close()
		cfg := testProviderCfg(t, srv)
		cfg.Timeout = 60 * time.Millisecond
		p, _ := NewHomelabProvider(cfg)
		_, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
		if !errors.Is(err, ErrProviderTimeout) {
			t.Fatalf("err = %v, want ErrProviderTimeout", err)
		}
	})
	t.Run("empty content with tool_calls is bad response", func(t *testing.T) {
		fe := newFakeEngine(t)
		fe.chatBody = `{"choices":[{"message":{"content":""},"finish_reason":"tool_calls"}],"usage":{}}`
		srv := httptest.NewServer(fe)
		defer srv.Close()
		p, _ := NewHomelabProvider(testProviderCfg(t, srv))
		_, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
		if !errors.Is(err, ErrProviderBadResponse) {
			t.Fatalf("err = %v, want ErrProviderBadResponse", err)
		}
	})
}

func TestHomelabAuthHeader(t *testing.T) {
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	cfg := testProviderCfg(t, srv)
	cfg.APIKey = "secret-key"
	p, _ := NewHomelabProvider(cfg)
	if _, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"}); err != nil {
		t.Fatal(err)
	}
	if fe.lastAuth != "Bearer secret-key" {
		t.Errorf("Authorization = %q", fe.lastAuth)
	}
}

func TestHomelabReasoningNotLeaked(t *testing.T) {
	fe := newFakeEngine(t)
	fe.chatBody = `{"choices":[{"message":{"content":"narrated","reasoning_content":"SECRET-THOUGHT"},"finish_reason":"stop"}],"usage":{}}`
	srv := httptest.NewServer(fe)
	defer srv.Close()
	p, _ := NewHomelabProvider(testProviderCfg(t, srv))
	ans, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
	if err != nil {
		t.Fatal(err)
	}
	if ans.Text != "narrated" {
		t.Errorf("chain-of-thought leaked into the answer: %q", ans.Text)
	}
}

func TestHomelabUnconfigured(t *testing.T) {
	if _, err := NewHomelabProvider(Config{Timeout: time.Second}); !errors.Is(err, ErrProviderUnconfigured) {
		t.Fatalf("err = %v, want ErrProviderUnconfigured", err)
	}
}

func TestHomelabTrailingSlashBaseURL(t *testing.T) {
	// The env value often carries a trailing slash; it must not double
	// the path on every request and mark a live provider "down" (review M2).
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	cfg := testProviderCfg(t, srv)
	cfg.BaseURL = srv.URL + "/"
	p, err := NewHomelabProvider(cfg)
	if err != nil {
		t.Fatal(err)
	}
	ans, err := p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
	if err != nil {
		t.Fatalf("trailing-slash base URL marked a live provider down: %v", err)
	}
	if ans.Text != "narrated" {
		t.Errorf("answer = %q", ans.Text)
	}
}

func TestHomelabConcurrentProbeAndAnswer(t *testing.T) {
	// Probe + answer contention under -race: the mutex must serialise
	// negotiation without dropping or duplicating work (review M4).
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	p, err := NewHomelabProvider(testProviderCfg(t, srv))
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); _ = p.Capabilities() }()
		go func() {
			defer wg.Done()
			_, _ = p.Answer(context.Background(), AnswerRequest{Question: "q", System: "s"})
		}()
	}
	wg.Wait()
}

func TestAssembleMessagesTruncatesAtRuneBoundary(t *testing.T) {
	// Multi-byte content: a naive byte cut would split a rune.
	big := strings.Repeat("é", 20_000)
	req := AnswerRequest{
		Question: "summarize",
		System:   "s",
		Context:  []ToolResult{{Name: "weekly_summary", Data: big}},
	}
	msgs := assembleMessages(req)
	user := msgs[1].Content
	if !strings.Contains(user, "context truncated") {
		t.Fatal("truncation marker missing")
	}
	if !utf8.ValidString(user) {
		t.Error("truncation split a multi-byte rune")
	}
	if len(user) > 32_000+128 {
		t.Errorf("truncated message too long: %d bytes", len(user))
	}
}

// ---------- usage accounting (ADR 0032 D3) ----------

// sseUsageFrame is the streaming usage frame (stream_options.
// include_usage): `choices: []` + the usage object — the prompt/
// completion/cached token accounting the engine reports in the stream's
// final frames. cached < 0 omits the details block (the engine that
// reports no cached tokens).
func sseUsageFrame(prompt, completion, cached int64) string {
	usage := map[string]any{
		"prompt_tokens":     prompt,
		"completion_tokens": completion,
		"total_tokens":      prompt + completion,
	}
	if cached >= 0 {
		usage["prompt_tokens_details"] = map[string]any{"cached_tokens": cached}
	}
	b, err := json.Marshal(map[string]any{"choices": []any{}, "usage": usage})
	if err != nil {
		panic(err)
	}
	return string(b)
}

// TestHomelabToolLoopUsageParsing: the streaming adapter REQUESTS the
// usage (stream_options.include_usage) and CAPTURES the engine's usage
// frame — prompt/completion/cached tokens ride the result instead of
// the usage-only chunk being discarded.
func TestHomelabToolLoopUsageParsing(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseContentDelta("ok"),
		sseFinish("stop"),
		sseUsageFrame(1234, 56, 789),
	}
	p := newToolLoopTestProvider(t, fe)

	res, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
	if err != nil {
		t.Fatalf("tool loop: %v", err)
	}
	if res.Usage == nil {
		t.Fatal("usage = nil, want the captured usage frame")
	}
	if res.Usage.PromptTokens == nil || *res.Usage.PromptTokens != 1234 {
		t.Errorf("prompt_tokens = %v, want 1234", res.Usage.PromptTokens)
	}
	if res.Usage.CompletionTokens == nil || *res.Usage.CompletionTokens != 56 {
		t.Errorf("completion_tokens = %v, want 56", res.Usage.CompletionTokens)
	}
	if res.Usage.CachedTokens == nil || *res.Usage.CachedTokens != 789 {
		t.Errorf("cached_tokens = %v, want 789", res.Usage.CachedTokens)
	}
	if res.Usage.TotalTokens == nil || *res.Usage.TotalTokens != 1290 {
		t.Errorf("total_tokens = %v, want 1290", res.Usage.TotalTokens)
	}

	// The wire request carried the usage request.
	fe.mu.Lock()
	body := fe.lastChat
	fe.mu.Unlock()
	opts, _ := body["stream_options"].(map[string]any)
	if opts == nil || opts["include_usage"] != true {
		t.Errorf("stream_options = %v, want include_usage true", body["stream_options"])
	}
}

// TestHomelabToolLoopMissingUsage: an engine that reports NO usage
// frame leaves the result's Usage nil — the honest "not reported"
// (the accounting row's NULL, never zero). A usage frame WITHOUT the
// details block reports no cached tokens (nil, not zero).
func TestHomelabToolLoopMissingUsage(t *testing.T) {
	t.Run("no usage frame", func(t *testing.T) {
		fe := newSSEEngine(t)
		fe.frames = []string{sseContentDelta("ok"), sseFinish("stop")}
		p := newToolLoopTestProvider(t, fe)
		res, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
		if err != nil {
			t.Fatal(err)
		}
		if res.Usage != nil {
			t.Errorf("usage = %+v, want nil (not reported)", res.Usage)
		}
	})

	t.Run("usage frame without details", func(t *testing.T) {
		fe := newSSEEngine(t)
		fe.frames = []string{
			sseContentDelta("ok"),
			sseFinish("stop"),
			sseUsageFrame(100, 10, -1), // no prompt_tokens_details
		}
		p := newToolLoopTestProvider(t, fe)
		res, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
		if err != nil {
			t.Fatal(err)
		}
		if res.Usage == nil {
			t.Fatal("usage = nil, want the captured frame")
		}
		if res.Usage.CachedTokens != nil {
			t.Errorf("cached_tokens = %v, want nil (no details reported — never zero)", res.Usage.CachedTokens)
		}
	})
}

// TestHomelabToolLoopUsageWithToolCalls: the usage capture does not
// break the streaming tool-call assembly — the reassembled calls AND
// the usage both ride (the M0 contract stays intact).
func TestHomelabToolLoopUsageWithToolCalls(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseRoleDelta(),
		sseToolCallDelta(0, "call_1", "weekly_summary", `{"limit":20}`),
		sseFinish("tool_calls"),
		sseUsageFrame(999, 21, 500),
	}
	p := newToolLoopTestProvider(t, fe)
	events := make(chan ToolLoopEvent, 16)

	res, err := p.ToolLoop(context.Background(), toolLoopReqEvents(events))
	if err != nil {
		t.Fatalf("tool loop: %v", err)
	}
	if len(res.Messages) != 1 || len(res.Messages[0].ToolCalls) != 1 {
		t.Fatalf("messages = %+v, want one assistant turn with one call", res.Messages)
	}
	call := res.Messages[0].ToolCalls[0]
	if call.ID != "call_1" || call.Function.Name != "weekly_summary" ||
		call.Function.Arguments != `{"limit":20}` {
		t.Errorf("reassembled call = %+v (usage capture broke the assembly)", call)
	}
	if res.FinishReason != "tool_calls" {
		t.Errorf("finish_reason = %q", res.FinishReason)
	}
	if res.Usage == nil || res.Usage.PromptTokens == nil || *res.Usage.PromptTokens != 999 {
		t.Errorf("usage = %+v, want the captured frame", res.Usage)
	}
	calls := toolLoopEventsOfKind(collectToolLoopEvents(t, events), "tool_call")
	if len(calls) != 1 || calls[0].ToolCall == nil || calls[0].ToolCall.ID != "call_1" {
		t.Errorf("tool_call events = %+v", calls)
	}
}

// TestHomelabShimIdentity: the shim identity seam (ADR 0032 D3) — the
// engine's reported identity rides (the fake's health reports
// engine "fake"), and the UNREPORTED version is the explicit unknown
// (never blank).
func TestHomelabShimIdentity(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{sseContentDelta("ok"), sseFinish("stop")}
	p := newToolLoopTestProvider(t, fe)

	if _, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil)); err != nil {
		t.Fatal(err)
	}
	var seam ToolLoopShimIdentity = p
	if got := seam.ShimID(); got != "fake" {
		t.Errorf("ShimID = %q, want the engine's reported identity %q", got, "fake")
	}
	if got := seam.ShimVersion(); got != ToolLoopShimVersionUnknown {
		t.Errorf("ShimVersion = %q, want the explicit unknown %q", got, ToolLoopShimVersionUnknown)
	}
}
