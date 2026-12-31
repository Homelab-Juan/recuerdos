// Package ai owns the AI foundation: one provider-adapter interface, the
// deterministic no-model baseline, an operator-configured homelab LLM
// provider, a deterministic intent router and the /api/v1/ai endpoints
// (ADR 0019 Accepted 2026-12-28; AI_ARCHITECTURE.md; AI Personal Trainer
// Slice 2a). Tools are typed and principal-scoped — scope is derived
// server-side, never a tool argument — and the model narrates pre-fetched
// tool results: it never composes SQL and never mutates records directly.
package ai

import (
	"context"
	"errors"
)

// Capabilities are negotiated per provider and surfaced in the UI/status
// endpoint; absence degrades honestly, it is never papered over by sending
// raw data instead (AI_ARCHITECTURE §3).
type Capabilities struct {
	Chat             bool `json:"chat"`
	ToolCalling      bool `json:"toolCalling"`
	StructuredOutput bool `json:"structuredOutput"`
	Streaming        bool `json:"streaming"`
	MaxContextTokens int  `json:"maxContextTokens,omitempty"`
}

// ToolResult is one typed, authorized tool output with its completeness
// metadata (the registry's {data, completeness} envelope, unwrapped).
type ToolResult struct {
	Name string         `json:"name"`
	Data any            `json:"data"`
	Meta map[string]any `json:"completeness,omitempty"`
}

// AnswerRequest carries the question plus the server-assembled, scope-
// labelled context. System is a stable prefix on purpose: the homelab
// engine prefix-caches repeated prompts (cached_tokens in its usage).
// Correction is the single bounded retry's instruction (Slice 2b
// validator) — appended as an extra user turn, never a system change.
type AnswerRequest struct {
	Question   string
	System     string
	Context    []ToolResult
	MaxTokens  int
	Correction string
}

// Answer is one provider response. Model/UsageTokens are metadata for the
// payload-free audit; FinishReason distinguishes stop/length/tool_calls.
type Answer struct {
	Text         string
	Model        string
	UsageTokens  int
	FinishReason string
}

// ProviderAdapter is the single seam behind which the deterministic
// baseline and the homelab LLM (and later, external providers) sit. One
// interface, no agent framework (AI_PERSONAL_TRAINER_ARCHITECTURE §8).
type ProviderAdapter interface {
	// Name identifies the provider class in responses and logs
	// ("homelab-llm" | "deterministic").
	Name() string
	Capabilities() Capabilities
	Answer(ctx context.Context, req AnswerRequest) (Answer, error)
}

// Error taxonomy. Handlers map these to generic client messages; detail
// stays in server logs and never contains protected data (SECURITY §8).
var (
	ErrValidation           = errors.New("ai: validation failed")
	ErrProviderUnconfigured = errors.New("ai: provider unconfigured")
	ErrProviderDown         = errors.New("ai: provider unreachable")
	ErrProviderTimeout      = errors.New("ai: provider timed out")
	ErrProviderBadResponse  = errors.New("ai: provider response invalid")
	ErrProviderCanceled     = errors.New("ai: provider call canceled")
)

// reasonClass maps adapter errors to the generic degradation labels
// surfaced in API responses and payload-free audit logs.
func reasonClass(err error) string {
	switch {
	case errors.Is(err, ErrProviderTimeout):
		return "provider_timeout"
	case errors.Is(err, ErrProviderDown):
		return "provider_unavailable"
	case errors.Is(err, ErrProviderBadResponse):
		return "provider_bad_response"
	case errors.Is(err, ErrProviderCanceled):
		return "provider_canceled"
	case errors.Is(err, ErrProviderUnconfigured):
		return "provider_unconfigured"
	default:
		return "provider_error"
	}
}

// chatMessage is the OpenAI-compatible wire shape (subset).
type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// chatRequest is the /v1/chat/completions body (subset of the wire spec).
type chatRequest struct {
	Model     string        `json:"model"`
	Messages  []chatMessage `json:"messages"`
	MaxTokens int           `json:"max_tokens,omitempty"`
	Stream    bool          `json:"stream,omitempty"`
}

// chatUsage is the OpenAI usage shape shared by the non-streaming reply
// and the streaming chunk's final usage frame (stream_options.
// include_usage): the provider's token accounting for one call. The
// pointer fields are the honest "not reported" — the accounting row
// stores NULL for them, never zero (ADR 0032 D3). TotalTokens stays a
// plain int: the historical wire field the ask/coach paths consume.
type chatUsage struct {
	PromptTokens     *int64            `json:"prompt_tokens,omitempty"`
	CompletionTokens *int64            `json:"completion_tokens,omitempty"`
	TotalTokens      int               `json:"total_tokens"`
	Details          *chatUsageDetails `json:"prompt_tokens_details,omitempty"`
}

// chatUsageDetails is the usage's prompt-details subset: the tokens the
// engine's prefix cache served (cached_tokens — the homelab engine
// reports it on the repeated system prefix, ask.go's rule).
type chatUsageDetails struct {
	CachedTokens *int64 `json:"cached_tokens,omitempty"`
}

// chatResponse is the /v1/chat/completions reply (subset). reasoning_content
// is deliberately absent: the engine's chain-of-thought is not user-facing
// and must not leak into answers or logs.
type chatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage chatUsage `json:"usage"`
}
