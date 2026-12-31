// harness_provider.go — the ToolLoopProvider seam (ADR 0027 D3: "the
// provider seam is extended in implementation, not re-designed"). A NEW
// interface beside ProviderAdapter — deliberately not widening it: the
// request-shaped assistant (one ask, one answer) keeps its own seam, and
// the harness's multi-round tool loop gets its own contract.
//
// M0 evidence (docs/harness-m0-measurement.md) shapes the contract:
//   - the qwen4-tools shim validates neither the tool catalog nor the
//     tool arguments, so the harness validates its own catalog and every
//     model-provided argument set (harness_tools.go);
//   - streamed tool calls arrive as SSE `delta.tool_calls` frames
//     carrying index/id/type/function.name/JSON-string arguments — the
//     adapter reassembles them by index before the loop sees a call;
//   - cancellation propagates by closing the HTTP request connection and
//     frees the provider slot promptly, so ctx cancellation is the
//     runtime's cancel channel.
//
// Homelab adapter (implemented — homelab_toolloop.go): HomelabProvider.
// ToolLoop POSTs /v1/chat/completions with `tools` + `stream: true`,
// reassembles `delta.tool_calls` frames by index, forwards text deltas
// as ToolLoopEvent{Kind:"delta"} on the request's Events channel, emits
// the finish reason and the completed calls, and returns the
// reassembled assistant turns plus finish_reason. The M0 evidence above
// shaped the contract; TestHomelabToolLoopLive (AI_HARNESS_LIVE=1)
// proves it against the installed engine, and the parity test pins the
// adapter to the fake provider's reassembly. The fake stays the
// deterministic M1a acceptance seam.
package ai

import (
	"context"
	"encoding/json"
)

// ToolLoopRole is one message's role in the tool-loop conversation.
type ToolLoopRole string

const (
	ToolLoopRoleSystem    ToolLoopRole = "system"
	ToolLoopRoleUser      ToolLoopRole = "user"
	ToolLoopRoleAssistant ToolLoopRole = "assistant"
	ToolLoopRoleTool      ToolLoopRole = "tool"
)

// ToolLoopToolCall is one model-requested function call (the OpenAI
// wire shape the shim speaks: id, type "function", name, JSON-string
// arguments).
type ToolLoopToolCall struct {
	ID       string               `json:"id"`
	Type     string               `json:"type"` // "function" in M1a
	Function ToolLoopFunctionCall `json:"function"`
}

// ToolLoopFunctionCall is the name + arguments pair of a tool call.
// Arguments are the JSON object serialised as a string (the wire shape);
// the harness validates it against the catalog schema before execution.
type ToolLoopFunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// ToolLoopMessage is one conversation turn. An assistant turn carries
// Content and/or ToolCalls; a tool turn carries ToolCallID (the call it
// answers), Name and the serialized result Content.
type ToolLoopMessage struct {
	Role       ToolLoopRole       `json:"role"`
	Content    string             `json:"content,omitempty"`
	Name       string             `json:"name,omitempty"`
	ToolCallID string             `json:"tool_call_id,omitempty"`
	ToolCalls  []ToolLoopToolCall `json:"tool_calls,omitempty"`
}

// ToolDescriptor is one catalog entry the provider may call (name +
// description + JSON Schema). The harness builds these from its own
// catalog — the provider never invents tools (M0: the shim does not
// validate the catalog, so the harness owns it).
type ToolDescriptor struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"input_schema"`
}

// ToolChoice is the tool-choice policy for one round. M1a uses auto
// (the model decides when to call a tool) or none (a round without
// tools, e.g. a pure narration retry).
type ToolChoice string

const (
	ToolChoiceAuto ToolChoice = "auto"
	ToolChoiceNone ToolChoice = "none"
)

// ToolLoopEvent is one streamed frame the provider forwards while a
// round executes: text deltas, completed (index-reassembled) tool calls
// and the finish reason. The runtime persists deltas as durable run
// events (message.delta) so the app SSE replay never loses them.
type ToolLoopEvent struct {
	// Kind is "delta", "tool_call" or "finish".
	Kind         string
	Text         string
	ToolCall     *ToolLoopToolCall
	FinishReason string
}

// ToolLoopRequest is one round of the tool loop: the conversation so
// far, the tool catalog and the choice policy. Events is the provider's
// streaming channel — buffered by the runtime; the provider closes it
// when the round ends (a nil Events means the round is non-streaming).
//
// One ToolLoop call is ONE model round (like ProviderAdapter.Answer is
// one chat completion): the runtime owns the loop — round cap, argument
// validation, tool execution, revalidation and the final commit.
type ToolLoopRequest struct {
	// Model optionally pins the model id; empty means the provider's
	// resolved model.
	Model string
	// System is the stable system prefix (prefix-cache friendly: it must
	// not vary per request or per principal — ask.go's rule).
	System string
	// Messages is the conversation so far (system first, then the user
	// and assistant/tool turns).
	Messages []ToolLoopMessage
	// Tools is the catalog the provider may call this round.
	Tools []ToolDescriptor
	// ToolChoice is the choice policy (auto in M1a).
	ToolChoice ToolChoice
	// MaxTokens bounds one round's output (0 = answerMaxTokens, the ask
	// path's bounded default — Answer's own fallback rule).
	MaxTokens int
	// Events receives streamed deltas/tool-call/finish frames; the
	// runtime closes it when the round ends. nil = the caller consumes
	// no frames (the deltas still accumulate into the result).
	Events chan<- ToolLoopEvent
}

// ToolLoopUsage is the provider-reported token usage for one round (the
// OpenAI usage shape the streaming adapter captures from the engine's
// usage frames — stream_options.include_usage). A nil field is the
// honest "not reported": the accounting row stores NULL for it, never
// zero (ADR 0032 D3).
type ToolLoopUsage struct {
	PromptTokens     *int64
	CompletionTokens *int64
	CachedTokens     *int64
	TotalTokens      *int64
}

// ToolLoopShimVersionUnknown is the explicit unknown for the shim
// version when the engine does not report one (ADR 0032 D3: the
// accounting record carries it as-is — blank is never a value).
const ToolLoopShimVersionUnknown = "unknown"

// ToolLoopShimIdentity is the OPTIONAL identity seam (ADR 0032 D3): a
// provider that knows its serving shim reports the shim's id and
// version for the per-call accounting record. Providers that do not
// implement it are recorded with the honest unknowns ("" /
// ToolLoopShimVersionUnknown). HomelabProvider implements it (the
// engine's /health report); the fake seam does not.
type ToolLoopShimIdentity interface {
	// ShimID reports the serving shim's id ("" = not reported).
	ShimID() string
	// ShimVersion reports the shim's version
	// (ToolLoopShimVersionUnknown when the engine does not report one).
	ShimVersion() string
}

// ToolLoopResult is one round's outcome: the assistant turns produced
// (content and/or tool_calls), the finish reason (stop/tool_calls/
// length/…), the model that answered and the provider-reported usage
// (nil / nil fields = not reported).
type ToolLoopResult struct {
	Messages     []ToolLoopMessage
	FinishReason string
	Model        string
	Usage        *ToolLoopUsage
}

// ToolLoopProvider is the harness's provider seam (ADR 0027 D3). One
// interface, no agent framework: the runtime drives the loop, the
// provider answers one round per call.
type ToolLoopProvider interface {
	// Name identifies the provider class in responses and logs.
	Name() string
	// ToolLoop answers one round of the tool loop. Cancelling ctx
	// cancels the round (the provider's HTTP connection closes and the
	// engine frees the slot — M0 measured).
	ToolLoop(ctx context.Context, req ToolLoopRequest) (ToolLoopResult, error)
}
