// homelab_toolloop.go — the HomelabProvider half of the ToolLoopProvider
// seam (ADR 0027 D3: "the provider seam is extended in implementation,
// not re-designed"). M0 evidence (docs/harness-m0-measurement.md) shapes
// the contract:
//
//   - the qwen4-tools shim speaks the OpenAI wire shape — tools carry
//     {type:"function", function:{name, description, parameters}}, NOT
//     the harness descriptor's input_schema key;
//   - streamed tool calls arrive as SSE `delta.tool_calls` frames with
//     index/id/type/function.name/JSON-string argument fragments — the
//     adapter reassembles them by index before the loop sees a call;
//   - cancelling the request connection frees the engine slot promptly,
//     so ctx cancellation is the runtime's cancel channel.
//
// Model resolution, the probe cooldown, the error taxonomy and the
// max_tokens fallback are Answer's exactly — one rule across the adapter.
package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
)

// The seam assertion: HomelabProvider IS a ToolLoopProvider (main.go
// wires it directly into the harness Runtime).
var _ ToolLoopProvider = (*HomelabProvider)(nil)

// toolLoopFrameCap bounds one SSE data line. Content deltas and tool-call
// argument fragments are small (the round's output is bounded by
// max_tokens); a line beyond the cap is a malformed stream, not a big
// one.
const toolLoopFrameCap = 1 << 20

// toolLoopBody is the /v1/chat/completions streaming request (the wire
// subset the shim reads). Messages are the harness's own turns:
// ToolLoopMessage already IS the OpenAI message shape (content
// omitempty, tool_calls omitempty, tool_call_id/name for tool turns),
// so they marshal verbatim.
type toolLoopBody struct {
	Model         string                 `json:"model"`
	Messages      []ToolLoopMessage      `json:"messages"`
	Tools         []toolLoopWireTool     `json:"tools,omitempty"`
	ToolChoice    string                 `json:"tool_choice,omitempty"`
	MaxTokens     int                    `json:"max_tokens,omitempty"`
	Stream        bool                   `json:"stream"`
	StreamOptions *toolLoopStreamOptions `json:"stream_options,omitempty"`
}

// toolLoopStreamOptions rides `stream_options`: the OpenAI-compatible
// request for the engine's token accounting in the stream's final
// frames (include_usage — the ADR 0032 D3 actuals). Engines that do
// not know the key ignore it: the usage simply stays unreported (the
// result's Usage stays nil — the honest NULL, never zero).
type toolLoopStreamOptions struct {
	IncludeUsage bool `json:"include_usage"`
}

// toolLoopWireTool is the OpenAI tool shape: the descriptor's
// InputSchema rides as `parameters` (the shim's key, not the harness's).
type toolLoopWireTool struct {
	Type     string                  `json:"type"`
	Function toolLoopWireToolRuntime `json:"function"`
}

type toolLoopWireToolRuntime struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}

// toolLoopChunk is one SSE data frame (a subset of the OpenAI streaming
// chunk): delta.content fragments, delta.tool_calls fragments, the
// choice's finish_reason and the usage frame (stream_options.
// include_usage — the final frame's `choices: []` + `usage` carry the
// round's token accounting; reasoning_content is deliberately absent —
// Answer's rule: chain-of-thought is not user-facing and never leaks
// into turns or logs).
type toolLoopChunk struct {
	Choices []struct {
		Delta struct {
			Content   string `json:"content"`
			ToolCalls []struct {
				Index    int    `json:"index"`
				ID       string `json:"id"`
				Type     string `json:"type"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"delta"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *chatUsage `json:"usage,omitempty"`
}

// ToolLoop answers one round of the harness's multi-round tool loop.
// One call is ONE model round (the runtime owns the loop: round cap,
// argument validation, tool execution, revalidation, commit).
func (p *HomelabProvider) ToolLoop(ctx context.Context, req ToolLoopRequest) (ToolLoopResult, error) {
	// Negotiation inherits the request context and is bounded
	// independently of the chat call (Answer's own rule, review M4).
	probeCtx, cancel := context.WithTimeout(ctx, probeBudget)
	p.mu.Lock()
	probeErr := p.probeLocked(probeCtx)
	model := p.model
	p.mu.Unlock()
	cancel()
	if probeErr != nil {
		return ToolLoopResult{}, probeErr
	}
	if pinned := strings.TrimSpace(req.Model); pinned != "" {
		model = pinned
	}

	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		// Answer's rule, verbatim: an unbounded round gets the ask
		// path's bounded default, never an unbounded engine default.
		maxTokens = answerMaxTokens
	}
	body := toolLoopBody{
		Model:     model,
		Messages:  toolLoopWireMessages(req),
		MaxTokens: maxTokens,
		Stream:    true,
		// The usage request (ADR 0032 D3): the engine reports the
		// round's token accounting in the stream's final frames; an
		// engine that ignores the key simply reports no usage.
		StreamOptions: &toolLoopStreamOptions{IncludeUsage: true},
	}
	if len(req.Tools) > 0 {
		body.Tools = toolLoopWireTools(req.Tools)
		body.ToolChoice = string(req.ToolChoice)
		if body.ToolChoice == "" {
			body.ToolChoice = string(ToolChoiceAuto)
		}
	}

	buf, err := json.Marshal(body)
	if err != nil {
		return ToolLoopResult{}, fmt.Errorf("%w: %v", ErrProviderBadResponse, err)
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost,
		p.baseURL.JoinPath("/v1/chat/completions").String(), bytes.NewReader(buf))
	if err != nil {
		return ToolLoopResult{}, fmt.Errorf("%w: %v", ErrProviderDown, err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	p.authorize(httpReq)

	res, err := p.client.Do(httpReq)
	if err != nil {
		return ToolLoopResult{}, toolLoopStreamError(ctx, err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		// The provider's own words, capped — coachOnce's shape: the
		// status and the body ride in the error detail (log-only; the
		// client-facing message stays generic).
		raw, rerr := io.ReadAll(io.LimitReader(res.Body, 2<<20))
		if rerr != nil {
			return ToolLoopResult{}, fmt.Errorf("%w: status %d: %v", ErrProviderDown, res.StatusCode, rerr)
		}
		return ToolLoopResult{}, fmt.Errorf("%w: status %d: %s", ErrProviderDown, res.StatusCode,
			capCoachString(strings.TrimSpace(string(raw)), coachBodyCap))
	}
	return p.toolLoopSSE(ctx, req, res.Body, model)
}

// toolLoopWireMessages maps the loop's conversation onto the wire: the
// stable system prefix first (prefix-cache friendly — it must not vary
// per request or per principal, ask.go's rule), then the runtime's turns
// verbatim.
func toolLoopWireMessages(req ToolLoopRequest) []ToolLoopMessage {
	if req.System == "" {
		return req.Messages
	}
	msgs := make([]ToolLoopMessage, 0, len(req.Messages)+1)
	msgs = append(msgs, ToolLoopMessage{Role: ToolLoopRoleSystem, Content: req.System})
	return append(msgs, req.Messages...)
}

// toolLoopWireTools converts the catalog descriptors to the OpenAI tool
// shape (InputSchema → parameters). An empty schema becomes the minimal
// object shape rather than null (the shim's posture).
func toolLoopWireTools(tools []ToolDescriptor) []toolLoopWireTool {
	out := make([]toolLoopWireTool, 0, len(tools))
	for _, t := range tools {
		params := t.InputSchema
		if len(params) == 0 {
			params = json.RawMessage(`{"type":"object","properties":{}}`)
		}
		out = append(out, toolLoopWireTool{
			Type: "function",
			Function: toolLoopWireToolRuntime{
				Name: t.Name, Description: t.Description, Parameters: params,
			},
		})
	}
	return out
}

// ---------- SSE streaming ----------

// toolCallAcc accumulates one tool call across frames (the M0 contract:
// first non-empty id/type/name wins — later frames repeat them or carry
// only argument fragments — and argument fragments concatenate in
// arrival order). The same posture as the fake's reassembleToolFrames:
// the parity test pins the two together.
type toolCallAcc struct {
	id    string
	ctype string
	name  string
	args  strings.Builder
}

type toolCallAccumulator struct {
	order   []int
	byIndex map[int]*toolCallAcc
}

func newToolCallAccumulator() *toolCallAccumulator {
	return &toolCallAccumulator{byIndex: map[int]*toolCallAcc{}}
}

func (a *toolCallAccumulator) add(index int, id, ctype, name, argsFragment string) {
	acc, ok := a.byIndex[index]
	if !ok {
		acc = &toolCallAcc{}
		a.byIndex[index] = acc
		a.order = append(a.order, index)
	}
	if acc.id == "" {
		acc.id = id
	}
	if acc.ctype == "" {
		acc.ctype = ctype
	}
	if acc.name == "" {
		acc.name = name
	}
	acc.args.WriteString(argsFragment)
}

// finish closes the accumulator into wire calls, in first-seen index
// order. A frame that omits the index lands on 0 (Go's zero value): the
// M0 frames and the shim's always carry it, so a multi-call round is
// only ambiguous on an engine that drops the field.
func (a *toolCallAccumulator) finish() []ToolLoopToolCall {
	if len(a.order) == 0 {
		return nil
	}
	out := make([]ToolLoopToolCall, 0, len(a.order))
	for _, idx := range a.order {
		acc := a.byIndex[idx]
		ctype := acc.ctype
		if ctype == "" {
			ctype = "function" // M1a: the shim only calls functions
		}
		out = append(out, ToolLoopToolCall{
			ID: acc.id, Type: ctype,
			Function: ToolLoopFunctionCall{Name: acc.name, Arguments: acc.args.String()},
		})
	}
	return out
}

// toolLoopTurnAcc accumulates one assistant turn: content fragments and
// its own tool-call accumulator. A finish_reason frame closes the turn;
// deltas after it open a new one (the faithful mapping when an engine
// interleaves content + tool_calls across finishes — the normal single-
// finish stream yields exactly one turn).
type toolLoopTurnAcc struct {
	content strings.Builder
	calls   *toolCallAccumulator
}

// toolLoopSSE reads the stream incrementally (post/do read the whole
// body; a streaming round cannot): one `data:` frame per line, `[DONE]`
// ends. Text deltas forward on req.Events as they arrive (the runtime
// persists them as durable message.delta events BEFORE the loop moves
// on); completed tool calls emit as tool_call events after the stream
// (the fake provider's frame order: deltas first, calls last); the
// finish reason emits once, when the engine claims it. The usage frame
// (stream_options.include_usage) is CAPTURED, not discarded: the last
// usage seen is the round's reported accounting (a nil result — the
// honest "not reported" — when the engine sent none).
func (p *HomelabProvider) toolLoopSSE(ctx context.Context, req ToolLoopRequest, body io.Reader, model string) (ToolLoopResult, error) {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 0, 64*1024), toolLoopFrameCap)

	var turns []*toolLoopTurnAcc
	cur := &toolLoopTurnAcc{calls: newToolCallAccumulator()}
	finish := ""
	finishSent := false
	var usage *ToolLoopUsage
	closeTurn := func() {
		if cur.content.Len() == 0 && len(cur.calls.order) == 0 {
			return // a repeated finish frame adds no empty turn
		}
		turns = append(turns, cur)
		cur = &toolLoopTurnAcc{calls: newToolCallAccumulator()}
	}

	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data:") {
			continue // comments, blank lines and other SSE fields
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" {
			continue
		}
		if payload == "[DONE]" {
			break
		}
		var chunk toolLoopChunk
		if err := json.Unmarshal([]byte(payload), &chunk); err != nil {
			return ToolLoopResult{}, fmt.Errorf("%w: decoding stream frame: %v", ErrProviderBadResponse, err)
		}
		if chunk.Usage != nil {
			// The usage frame: capture the round's reported accounting.
			// The LAST usage seen wins (engines that repeat it send the
			// cumulative figure); nil wire fields stay nil — not
			// reported, never zero.
			usage = toolLoopUsageFromWire(*chunk.Usage)
		}
		if len(chunk.Choices) == 0 {
			continue // usage-only or keep-alive chunks
		}
		choice := chunk.Choices[0]
		if choice.Delta.Content != "" {
			if err := toolLoopSend(ctx, req.Events, ToolLoopEvent{Kind: "delta", Text: choice.Delta.Content}); err != nil {
				return ToolLoopResult{}, err
			}
			cur.content.WriteString(choice.Delta.Content)
		}
		for _, tc := range choice.Delta.ToolCalls {
			cur.calls.add(tc.Index, tc.ID, tc.Type, tc.Function.Name, tc.Function.Arguments)
		}
		if choice.FinishReason != "" && finish == "" {
			// The first finish reason is this round's; later frames
			// (some engines repeat it) are noise.
			finish = choice.FinishReason
			closeTurn()
			if !finishSent {
				finishSent = true
				if err := toolLoopSend(ctx, req.Events, ToolLoopEvent{Kind: "finish", FinishReason: finish}); err != nil {
					return ToolLoopResult{}, err
				}
			}
		}
	}
	if err := scanner.Err(); err != nil {
		if errors.Is(err, bufio.ErrTooLong) {
			return ToolLoopResult{}, fmt.Errorf("%w: stream frame exceeds %d bytes", ErrProviderBadResponse, toolLoopFrameCap)
		}
		return ToolLoopResult{}, toolLoopStreamError(ctx, err)
	}
	closeTurn()

	var msgs []ToolLoopMessage
	for _, turn := range turns {
		content := strings.TrimSpace(turn.content.String())
		calls := turn.calls.finish()
		if content == "" && len(calls) == 0 {
			continue
		}
		msgs = append(msgs, ToolLoopMessage{Role: ToolLoopRoleAssistant, Content: content, ToolCalls: calls})
	}

	// Empty-content handling mirrors Answer — one taxonomy rule across
	// the adapter: a round with nothing to show (no content, no calls)
	// is a bad response, labelled by what the engine claimed. (The
	// runtime's own empty-final check stays for the other providers;
	// both paths label provider_bad_response.)
	if len(msgs) == 0 {
		if finish != "" && finish != "stop" {
			return ToolLoopResult{}, fmt.Errorf("%w: finished with %q and no content", ErrProviderBadResponse, finish)
		}
		return ToolLoopResult{}, fmt.Errorf("%w: empty content", ErrProviderBadResponse)
	}

	for _, m := range msgs {
		for i := range m.ToolCalls {
			call := m.ToolCalls[i]
			if err := toolLoopSend(ctx, req.Events, ToolLoopEvent{Kind: "tool_call", ToolCall: &call}); err != nil {
				return ToolLoopResult{}, err
			}
		}
	}
	return ToolLoopResult{Messages: msgs, FinishReason: finish, Model: model, Usage: usage}, nil
}

// toolLoopUsageFromWire maps the wire usage frame onto the seam's
// reported-usage shape: a nil wire field is "not reported" (stays nil —
// the accounting row's NULL, never zero); a zero total_tokens means the
// engine reported no total (nil).
func toolLoopUsageFromWire(u chatUsage) *ToolLoopUsage {
	out := &ToolLoopUsage{
		PromptTokens:     u.PromptTokens,
		CompletionTokens: u.CompletionTokens,
	}
	if u.Details != nil {
		out.CachedTokens = u.Details.CachedTokens
	}
	if u.TotalTokens > 0 {
		total := int64(u.TotalTokens)
		out.TotalTokens = &total
	}
	return out
}

// ---------- shim identity (ADR 0032 D3 accounting) ----------

// The seam assertion: HomelabProvider reports its serving shim's
// identity when the engine's /health does (the orchestrator records it
// per call; an unreported shim stays the honest empty/unknown).
var _ ToolLoopShimIdentity = (*HomelabProvider)(nil)

// ShimID reports the serving shim's id — the engine's reported shim (or
// engine) identity; "" when the engine reports neither.
func (p *HomelabProvider) ShimID() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.shimID
}

// ShimVersion reports the serving shim's version — the explicit
// ToolLoopShimVersionUnknown when the engine does not report one (the
// accounting record carries it as-is; blank is never a value).
func (p *HomelabProvider) ShimVersion() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.shimVersion != "" {
		return p.shimVersion
	}
	return ToolLoopShimVersionUnknown
}

// toolLoopSend forwards one frame; a nil channel means the caller
// consumes no frames (the deltas still accumulate into the result). A
// cancelled context aborts the send with the round's cancel error — the
// runtime's consumer drains until the channel closes, so the select is
// the honest backpressure for a gone caller.
func toolLoopSend(ctx context.Context, events chan<- ToolLoopEvent, ev ToolLoopEvent) error {
	if events == nil {
		return nil
	}
	select {
	case events <- ev:
		return nil
	case <-ctx.Done():
		return toolLoopStreamError(ctx, ctx.Err())
	}
}

// toolLoopStreamError maps the streaming read's failures onto the same
// taxonomy do() applies: cancellation labels the runtime's cancel
// channel, a deadline (client or context) is the provider timeout,
// anything else is the provider down.
func toolLoopStreamError(ctx context.Context, err error) error {
	if errors.Is(err, context.Canceled) {
		return fmt.Errorf("%w: %v", ErrProviderCanceled, err)
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return fmt.Errorf("%w: %v", ErrProviderTimeout, err)
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		if errors.Is(ctxErr, context.DeadlineExceeded) {
			return fmt.Errorf("%w: %v", ErrProviderTimeout, ctxErr)
		}
		return fmt.Errorf("%w: %v", ErrProviderCanceled, ctxErr)
	}
	return fmt.Errorf("%w: %v", ErrProviderDown, err)
}
