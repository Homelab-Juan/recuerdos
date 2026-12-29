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
