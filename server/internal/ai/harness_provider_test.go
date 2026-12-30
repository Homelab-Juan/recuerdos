// harness_provider_test.go — the HomelabProvider ToolLoop adapter tests
// (the M1a acceptance bar: "fake provider end-to-end plus a live-
// Pyroclast smoke"). An httptest fake engine serves OpenAI SSE frames;
// the tests pin the wire shape (tools as {type:function,
// function:{name, description, parameters}}, tool_choice, stream,
// max_tokens), the index-reassembled tool calls, the delta forwarding,
// the error taxonomy (down/cancelled/bad-response) and — the parity
// test — that the adapter reassembles exactly like the fake provider.
// The live smoke (TestHomelabToolLoopLive, AI_HARNESS_LIVE=1) runs one
// real round against the installed engine.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// ---------- fake streaming engine ----------

// sseEngine is an OpenAI-compatible stand-in for the pyroclast engine
// that serves the chat endpoint as SSE: /health capability probe,
// /v1/models id resolution and scripted `data:` frames + [DONE].
type sseEngine struct {
	t          *testing.T
	mu         sync.Mutex
	chatCode   int
	chatBody   string        // the non-200 body (the provider's own words)
	frames     []string      // scripted data-frame payloads, in order
	frameDelay time.Duration // pause between frames (the cancel test)
	modelsBody string

	chatCalls int
	lastChat  map[string]any
}

func newSSEEngine(t *testing.T) *sseEngine {
	return &sseEngine{
		t:          t,
		chatCode:   http.StatusOK,
		modelsBody: `{"data":[{"id":"fake-model"}]}`,
	}
}

func (f *sseEngine) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/health":
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok","engine":"fake","tools":true,"vision":false,"max_ctx":884736}`))
	case "/v1/models":
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(f.modelsBody))
	case "/v1/chat/completions":
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.mu.Lock()
		f.chatCalls++
		f.lastChat = body
		f.mu.Unlock()
		if f.chatCode != http.StatusOK {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(f.chatCode)
			_, _ = w.Write([]byte(f.chatBody))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		flusher, _ := w.(http.Flusher)
		if flusher != nil {
			flusher.Flush()
		}
		for i, frame := range f.frames {
			if f.frameDelay > 0 && i > 0 {
				time.Sleep(f.frameDelay)
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\n", frame)
			if flusher != nil {
				flusher.Flush()
			}
		}
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
		if flusher != nil {
			flusher.Flush()
		}
	default:
		f.t.Fatalf("unexpected path %q", r.URL.Path)
	}
}

// Frame builders — the OpenAI streaming chunk shapes the shim speaks.

func sseRoleDelta() string {
	return sseChunk(map[string]any{"delta": map[string]any{"role": "assistant"}})
}

func sseContentDelta(text string) string {
	return sseChunk(map[string]any{"delta": map[string]any{"role": "assistant", "content": text}})
}

// sseToolCallDelta is one delta.tool_calls frame: the first frame of a
// call carries index/id/type/function.name; later frames carry only
// argument fragments (the M0 multi-frame contract).
func sseToolCallDelta(index int, id, name, argsFragment string) string {
	tc := map[string]any{"index": index}
	if id != "" {
		tc["id"] = id
		tc["type"] = "function"
	}
	fn := map[string]any{}
	if name != "" {
		fn["name"] = name
	}
	if argsFragment != "" {
		fn["arguments"] = argsFragment
	}
	tc["function"] = fn
	return sseChunk(map[string]any{"delta": map[string]any{"tool_calls": []any{tc}}})
}

func sseFinish(reason string) string {
	return sseChunk(map[string]any{"delta": map[string]any{}, "finish_reason": reason})
}

func sseChunk(choices map[string]any) string {
	b, err := json.Marshal(map[string]any{"choices": []any{choices}})
	if err != nil {
		panic(err)
	}
	return string(b)
}

// ---------- helpers ----------

func newToolLoopTestProvider(t *testing.T, fe *sseEngine) *HomelabProvider {
	t.Helper()
	srv := httptest.NewServer(fe)
	t.Cleanup(srv.Close)
	p, err := NewHomelabProvider(testProviderCfg(t, srv))
	if err != nil {
		t.Fatalf("new provider: %v", err)
	}
	return p
}

// collectToolLoopEvents closes the channel after the round returned and
// drains everything the provider forwarded.
func collectToolLoopEvents(t *testing.T, ch chan ToolLoopEvent) []ToolLoopEvent {
	t.Helper()
	close(ch)
	var out []ToolLoopEvent
	for ev := range ch {
		out = append(out, ev)
	}
	return out
}

func toolLoopEventsOfKind(events []ToolLoopEvent, kind string) []ToolLoopEvent {
	var out []ToolLoopEvent
	for _, ev := range events {
		if ev.Kind == kind {
			out = append(out, ev)
		}
	}
	return out
}

func toolLoopReqEvents(events chan ToolLoopEvent) ToolLoopRequest {
	return ToolLoopRequest{
		System: "SYS-PROMPT",
		Messages: []ToolLoopMessage{
			{Role: ToolLoopRoleUser, Content: "week?"},
		},
		Tools: []ToolDescriptor{{
			Name:        "weekly_summary",
			Description: "Summarize weekly training frequency.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{}}`),
		}},
		ToolChoice: ToolChoiceAuto,
		Events:     events,
	}
}

// ---------- (a) single tool-call round + wire shape ----------

func TestHomelabToolLoopToolCallRound(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseRoleDelta(),
		sseToolCallDelta(0, "call_1", "weekly_summary", `{"limit":20}`),
		sseFinish("tool_calls"),
	}
	p := newToolLoopTestProvider(t, fe)
	events := make(chan ToolLoopEvent, 16)
	req := toolLoopReqEvents(events)

	res, err := p.ToolLoop(context.Background(), req)
	if err != nil {
		t.Fatalf("tool loop: %v", err)
	}
	if res.FinishReason != "tool_calls" {
		t.Errorf("finish_reason = %q, want tool_calls", res.FinishReason)
	}
	if res.Model != "fake-model" {
		t.Errorf("model = %q, want the probed fake-model", res.Model)
	}
	if len(res.Messages) != 1 {
		t.Fatalf("messages = %+v, want one assistant turn", res.Messages)
	}
	msg := res.Messages[0]
	if msg.Role != ToolLoopRoleAssistant || msg.Content != "" {
		t.Errorf("assistant turn = %+v", msg)
	}
	if len(msg.ToolCalls) != 1 {
		t.Fatalf("tool calls = %+v, want one reassembled call", msg.ToolCalls)
	}
	call := msg.ToolCalls[0]
	if call.ID != "call_1" || call.Type != "function" ||
		call.Function.Name != "weekly_summary" || call.Function.Arguments != `{"limit":20}` {
		t.Errorf("reassembled call = %+v", call)
	}

	// The wire shape the shim speaks: tools as {type:"function",
	// function:{name, description, parameters}} — NOT the harness's
	// input_schema key — plus tool_choice auto and stream true.
	fe.mu.Lock()
	body := fe.lastChat
	fe.mu.Unlock()
	if body["stream"] != true {
		t.Errorf("stream = %v, want true", body["stream"])
	}
	if body["tool_choice"] != "auto" {
		t.Errorf("tool_choice = %v, want auto", body["tool_choice"])
	}
	if body["max_tokens"] != float64(answerMaxTokens) {
		t.Errorf("max_tokens = %v, want the answerMaxTokens default (%d)", body["max_tokens"], answerMaxTokens)
	}
	tools, _ := body["tools"].([]any)
	if len(tools) != 1 {
		t.Fatalf("tools = %v, want one", body["tools"])
	}
	tool, _ := tools[0].(map[string]any)
	if tool["type"] != "function" {
		t.Errorf("tool type = %v, want function", tool["type"])
	}
	fn, _ := tool["function"].(map[string]any)
	if fn["name"] != "weekly_summary" || fn["description"] != "Summarize weekly training frequency." {
		t.Errorf("tool function = %v", fn)
	}
	params, _ := fn["parameters"].(map[string]any)
	if params == nil || params["type"] != "object" {
		t.Errorf("tool parameters = %v (the InputSchema must ride as `parameters`)", fn["parameters"])
	}
	msgs, _ := body["messages"].([]any)
	if len(msgs) != 2 {
		t.Fatalf("messages = %v, want system + user", body["messages"])
	}
	sys, _ := msgs[0].(map[string]any)
	usr, _ := msgs[1].(map[string]any)
	if sys["role"] != "system" || sys["content"] != "SYS-PROMPT" {
		t.Errorf("system message = %v", sys)
	}
	if usr["role"] != "user" || usr["content"] != "week?" {
		t.Errorf("user message = %v", usr)
	}

	// Events: the finish frame once and the completed call (the runtime
	// persists deltas only; these are the seam's honest extras).
	got := collectToolLoopEvents(t, events)
	finishes := toolLoopEventsOfKind(got, "finish")
	calls := toolLoopEventsOfKind(got, "tool_call")
	if len(finishes) != 1 || finishes[0].FinishReason != "tool_calls" {
		t.Errorf("finish events = %+v", finishes)
	}
	if len(calls) != 1 || calls[0].ToolCall == nil || calls[0].ToolCall.ID != "call_1" {
		t.Errorf("tool_call events = %+v", calls)
	}
	if deltas := toolLoopEventsOfKind(got, "delta"); len(deltas) != 0 {
		t.Errorf("delta events on a tool-call round = %+v", deltas)
	}
}

func TestHomelabToolLoopMaxTokensAndNoTools(t *testing.T) {
	fe := newSSEEngine(t)
	// A coherent stop-with-content round (the probe + chat both run).
	fe.frames = []string{sseContentDelta("ok"), sseFinish("stop")}
	p := newToolLoopTestProvider(t, fe)

	// A pinned MaxTokens rides verbatim.
	req := toolLoopReqEvents(nil)
	req.MaxTokens = 123
	if _, err := p.ToolLoop(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	fe.mu.Lock()
	if fe.lastChat["max_tokens"] != float64(123) {
		t.Errorf("max_tokens = %v, want 123", fe.lastChat["max_tokens"])
	}
	fe.mu.Unlock()

	// An empty catalog omits the tools/tool_choice keys entirely.
	req.Tools = nil
	if _, err := p.ToolLoop(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	fe.mu.Lock()
	if _, ok := fe.lastChat["tools"]; ok {
		t.Errorf("tools key present with an empty catalog: %v", fe.lastChat["tools"])
	}
	if _, ok := fe.lastChat["tool_choice"]; ok {
		t.Errorf("tool_choice key present with an empty catalog")
	}
	fe.mu.Unlock()
}

// ---------- (b) multi-frame text deltas ----------

func TestHomelabToolLoopTextDeltas(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseRoleDelta(),
		sseContentDelta("Hello"),
		sseContentDelta(" world"),
		sseContentDelta("!"),
		sseFinish("stop"),
	}
	p := newToolLoopTestProvider(t, fe)
	events := make(chan ToolLoopEvent, 16)

	res, err := p.ToolLoop(context.Background(), toolLoopReqEvents(events))
	if err != nil {
		t.Fatalf("tool loop: %v", err)
	}
	if res.FinishReason != "stop" {
		t.Errorf("finish_reason = %q, want stop", res.FinishReason)
	}
	if len(res.Messages) != 1 || res.Messages[0].Content != "Hello world!" {
		t.Fatalf("messages = %+v, want one turn with the joined content", res.Messages)
	}
	// Every delta forwarded, in order, verbatim.
	got := collectToolLoopEvents(t, events)
	deltas := toolLoopEventsOfKind(got, "delta")
	want := []string{"Hello", " world", "!"}
	if len(deltas) != len(want) {
		t.Fatalf("delta events = %+v, want %d", deltas, len(want))
	}
	for i, ev := range deltas {
		if ev.Text != want[i] {
			t.Errorf("delta %d = %q, want %q (order/verbatim broken)", i, ev.Text, want[i])
		}
	}
}

// ---------- (c) mixed content + multi-frame tool calls ----------

func TestHomelabToolLoopMixedFrames(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseRoleDelta(),
		sseContentDelta("On it"),
		// The call's id/name frame, then TWO argument-fragment frames:
		// the multi-frame reassembly contract (M0).
		sseToolCallDelta(0, "call_9", "weekly_summary", ""),
		sseToolCallDelta(0, "", "", `{"limit":`),
		sseToolCallDelta(0, "", "", `20}`),
		sseFinish("tool_calls"),
	}
	p := newToolLoopTestProvider(t, fe)
	events := make(chan ToolLoopEvent, 16)

	req := toolLoopReqEvents(events)
	// History turns: an assistant turn with a prior call + the tool
	// result — the wire shape must carry them faithfully.
	req.Messages = append(req.Messages,
		ToolLoopMessage{Role: ToolLoopRoleAssistant, ToolCalls: []ToolLoopToolCall{{
			ID: "call_0", Type: "function",
			Function: ToolLoopFunctionCall{Name: "list_workouts", Arguments: "{}"},
		}}},
		ToolLoopMessage{Role: ToolLoopRoleTool, ToolCallID: "call_0", Name: "list_workouts", Content: `{"data":[]}`},
	)

	res, err := p.ToolLoop(context.Background(), req)
	if err != nil {
		t.Fatalf("tool loop: %v", err)
	}
	if len(res.Messages) != 1 {
		t.Fatalf("messages = %+v, want one assistant turn", res.Messages)
	}
	msg := res.Messages[0]
	if msg.Content != "On it" {
		t.Errorf("content = %q, want %q", msg.Content, "On it")
	}
	if len(msg.ToolCalls) != 1 {
		t.Fatalf("tool calls = %+v, want one reassembled call", msg.ToolCalls)
	}
	call := msg.ToolCalls[0]
	if call.ID != "call_9" || call.Function.Name != "weekly_summary" || call.Function.Arguments != `{"limit":20}` {
		t.Errorf("reassembled call = %+v (multi-frame args must concatenate by index)", call)
	}

	// The history turns ride the wire verbatim.
	fe.mu.Lock()
	msgs, _ := fe.lastChat["messages"].([]any)
	fe.mu.Unlock()
	if len(msgs) != 4 {
		t.Fatalf("wire messages = %d, want system+user+assistant+tool", len(msgs))
	}
	asst, _ := msgs[2].(map[string]any)
	tcs, _ := asst["tool_calls"].([]any)
	if len(tcs) != 1 {
		t.Fatalf("assistant tool_calls = %v", asst["tool_calls"])
	}
	wireCall, _ := tcs[0].(map[string]any)
	wireFn, _ := wireCall["function"].(map[string]any)
	if wireFn["name"] != "list_workouts" || wireCall["id"] != "call_0" {
		t.Errorf("assistant wire call = %v", wireCall)
	}
	toolTurn, _ := msgs[3].(map[string]any)
	if toolTurn["role"] != "tool" || toolTurn["tool_call_id"] != "call_0" || toolTurn["name"] != "list_workouts" {
		t.Errorf("tool wire turn = %v", toolTurn)
	}
}

// ---------- (d) non-200 ----------

func TestHomelabToolLoopNon200(t *testing.T) {
	fe := newSSEEngine(t)
	fe.chatCode = http.StatusBadGateway
	fe.chatBody = `{"error":{"message":"engine exploded"}}`
	p := newToolLoopTestProvider(t, fe)

	_, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
	if !errors.Is(err, ErrProviderDown) {
		t.Fatalf("err = %v, want ErrProviderDown", err)
	}
	// The provider's own words ride in the (log-only) detail —
	// coachOnce's shape.
	if !strings.Contains(err.Error(), "502") || !strings.Contains(err.Error(), "engine exploded") {
		t.Errorf("err = %q, want the status and the provider's body", err)
	}
	if reasonClass(err) != "provider_unavailable" {
		t.Errorf("reasonClass = %q", reasonClass(err))
	}
}

// ---------- (e) cancellation mid-stream ----------

func TestHomelabToolLoopCancelMidStream(t *testing.T) {
	fe := newSSEEngine(t)
	fe.frames = []string{
		sseContentDelta("Hello"),
		sseContentDelta(" world"),
		sseFinish("stop"),
	}
	fe.frameDelay = 300 * time.Millisecond // the cancel lands between frames
	p := newToolLoopTestProvider(t, fe)
	events := make(chan ToolLoopEvent, 16)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	type outcome struct {
		res ToolLoopResult
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		res, err := p.ToolLoop(ctx, toolLoopReqEvents(events))
		done <- outcome{res, err}
	}()

	first := <-events // frame 1 arrives; the engine then stalls
	cancel()
	out := <-done
	if !errors.Is(out.err, ErrProviderCanceled) {
		t.Fatalf("err = %v, want ErrProviderCanceled (ctx cancel unblocks the stream read)", out.err)
	}
	if first.Kind != "delta" || first.Text != "Hello" {
		t.Errorf("first event = %+v, want the delta the engine already sent", first)
	}
}

// ---------- (f) empty content: Answer's taxonomy ----------

func TestHomelabToolLoopEmptyContent(t *testing.T) {
	t.Run("stop with no content", func(t *testing.T) {
		fe := newSSEEngine(t)
		fe.frames = []string{sseFinish("stop")}
		p := newToolLoopTestProvider(t, fe)
		_, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
		if !errors.Is(err, ErrProviderBadResponse) || !strings.Contains(err.Error(), "empty content") {
			t.Fatalf("err = %v, want the bad-response empty-content shape", err)
		}
	})
	t.Run("length with no content", func(t *testing.T) {
		fe := newSSEEngine(t)
		fe.frames = []string{sseFinish("length")}
		p := newToolLoopTestProvider(t, fe)
		_, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
		if !errors.Is(err, ErrProviderBadResponse) || !strings.Contains(err.Error(), `finished with "length"`) {
			t.Fatalf("err = %v, want Answer's finished-with-<reason> shape", err)
		}
	})
	t.Run("stream ends without a frame", func(t *testing.T) {
		fe := newSSEEngine(t) // no frames at all: only [DONE]
		p := newToolLoopTestProvider(t, fe)
		_, err := p.ToolLoop(context.Background(), toolLoopReqEvents(nil))
		if !errors.Is(err, ErrProviderBadResponse) || !strings.Contains(err.Error(), "empty content") {
			t.Fatalf("err = %v, want the bad-response empty-content shape", err)
		}
	})
}

// ---------- parity: adapter vs the fake provider ----------

// TestHomelabToolLoopParityWithFake pins the two seam implementations
// together: for the same scripted round, the homelab adapter (against an
// equivalent fake engine) and the fakeToolLoop (harness_test.go) produce
// the same reassembled tool calls, finish reasons and content.
func TestHomelabToolLoopParityWithFake(t *testing.T) {
	ctx := context.Background()

	t.Run("split tool-call frames", func(t *testing.T) {
		// The scripted round: one call, its arguments split across two
		// frames (the M0 multi-frame contract).
		fake := &fakeToolLoop{rounds: []fakeRound{{
			frames: []fakeFrame{
				{Index: 0, ID: "call_9", Name: "weekly_summary", Args: `{"a":`},
				{Index: 0, Args: `1}`},
			},
			finish: "tool_calls",
		}}}
		fakeEvents := make(chan ToolLoopEvent, 16)
		fakeReq := toolLoopReqEvents(fakeEvents)
		fakeRes, err := fake.ToolLoop(ctx, fakeReq)
		if err != nil {
			t.Fatal(err)
		}

		fe := newSSEEngine(t)
		fe.frames = []string{
			sseRoleDelta(),
			sseToolCallDelta(0, "call_9", "weekly_summary", ""),
			sseToolCallDelta(0, "", "", `{"a":`),
			sseToolCallDelta(0, "", "", `1}`),
			sseFinish("tool_calls"),
		}
		p := newToolLoopTestProvider(t, fe)
		adapterEvents := make(chan ToolLoopEvent, 16)
		adapterRes, err := p.ToolLoop(ctx, toolLoopReqEvents(adapterEvents))
		if err != nil {
			t.Fatal(err)
		}

		if !reflect.DeepEqual(fakeRes, adapterRes) {
			t.Fatalf("results differ:\n fake = %+v\n adapter = %+v", fakeRes, adapterRes)
		}
		fakeCalls := toolLoopEventsOfKind(collectToolLoopEvents(t, fakeEvents), "tool_call")
		adapterAll := collectToolLoopEvents(t, adapterEvents)
		adapterCalls := toolLoopEventsOfKind(adapterAll, "tool_call")
		if !reflect.DeepEqual(fakeCalls, adapterCalls) {
			t.Fatalf("tool_call events differ:\n fake = %+v\n adapter = %+v", fakeCalls, adapterCalls)
		}
		// The adapter's honest extra: the finish frame (the seam's
		// vocabulary; the fake sends none).
		if finishes := toolLoopEventsOfKind(adapterAll, "finish"); len(finishes) != 1 || finishes[0].FinishReason != "tool_calls" {
			t.Errorf("adapter finish events = %+v", finishes)
		}
	})

	t.Run("text deltas", func(t *testing.T) {
		fake := &fakeToolLoop{rounds: []fakeRound{{
			deltas:  []string{"Hello", " ", "world"},
			content: "Hello world",
			finish:  "stop",
		}}}
		fakeEvents := make(chan ToolLoopEvent, 16)
		fakeRes, err := fake.ToolLoop(ctx, toolLoopReqEvents(fakeEvents))
		if err != nil {
			t.Fatal(err)
		}

		fe := newSSEEngine(t)
		fe.frames = []string{
			sseContentDelta("Hello"),
			sseContentDelta(" "),
			sseContentDelta("world"),
			sseFinish("stop"),
		}
		p := newToolLoopTestProvider(t, fe)
		adapterEvents := make(chan ToolLoopEvent, 16)
		adapterRes, err := p.ToolLoop(ctx, toolLoopReqEvents(adapterEvents))
		if err != nil {
			t.Fatal(err)
		}

		if !reflect.DeepEqual(fakeRes, adapterRes) {
			t.Fatalf("results differ:\n fake = %+v\n adapter = %+v", fakeRes, adapterRes)
		}
		fakeDeltas := toolLoopEventsOfKind(collectToolLoopEvents(t, fakeEvents), "delta")
		adapterDeltas := toolLoopEventsOfKind(collectToolLoopEvents(t, adapterEvents), "delta")
		if !reflect.DeepEqual(fakeDeltas, adapterDeltas) {
			t.Fatalf("delta events differ:\n fake = %+v\n adapter = %+v", fakeDeltas, adapterDeltas)
		}
	})
}

// ---------- live Pyroclast smoke ----------

// TestHomelabToolLoopLive runs one real round against the configured
// provider (AI_HARNESS_LIVE=1; AI_PROVIDER_BASE_URL defaults to
// http://127.0.0.1:8083). It asserts a coherent finish — a tool call, or
// a stop with content — and reports the model, finish reason and
// latency. The probe, the SSE reader and the reassembly all run for real.
func TestHomelabToolLoopLive(t *testing.T) {
	if os.Getenv("AI_HARNESS_LIVE") != "1" {
		t.Skip("live Pyroclast smoke: set AI_HARNESS_LIVE=1")
	}
	cfg, err := ConfigFromEnv(os.LookupEnv)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(cfg.BaseURL) == "" {
		cfg.BaseURL = "http://127.0.0.1:8083"
	}
	p, err := NewHomelabProvider(cfg)
	if err != nil {
		t.Fatal(err)
	}

	events := make(chan ToolLoopEvent, 256)
	collected := make(chan []ToolLoopEvent, 1)
	go func() {
		var out []ToolLoopEvent
		for ev := range events {
			out = append(out, ev)
		}
		collected <- out
	}()

	req := ToolLoopRequest{
		System: harnessSystemPrompt,
		Messages: []ToolLoopMessage{{
			Role: ToolLoopRoleUser,
			Content: "How was my training week? Call a tool when it helps, " +
				"otherwise answer in one short sentence.",
		}},
		Tools:      harnessDescriptors(),
		ToolChoice: ToolChoiceAuto,
		Events:     events,
	}
	start := time.Now()
	res, err := p.ToolLoop(context.Background(), req)
	latency := time.Since(start)
	close(events) // the round is over: the collector drains and closes
	gotEvents := <-collected

	if err != nil {
		t.Fatalf("live round against %s: %v", cfg.BaseURL, err)
	}
	var deltas, calls int
	contentChars := 0
	for _, ev := range gotEvents {
		switch ev.Kind {
		case "delta":
			deltas++
		case "tool_call":
			calls++
		}
	}
	for _, m := range res.Messages {
		contentChars += len([]rune(m.Content))
	}
	t.Logf("live smoke: model=%q finish_reason=%q latency=%s deltas=%d tool_calls=%d content_chars=%d",
		res.Model, res.FinishReason, latency.Round(time.Millisecond), deltas, calls, contentChars)

	if res.Model == "" {
		t.Error("the live round reported no model")
	}
	switch res.FinishReason {
	case "stop":
		coherent := false
		for _, m := range res.Messages {
			if strings.TrimSpace(m.Content) != "" {
				coherent = true
			}
		}
		if !coherent {
			t.Fatalf("stop without content: %+v", res.Messages)
		}
	case "tool_calls":
		if calls == 0 {
			t.Fatalf("tool_calls finish with no reassembled call: %+v", res.Messages)
		}
	default:
		t.Fatalf("finish_reason %q is neither stop nor tool_calls", res.FinishReason)
	}
}
