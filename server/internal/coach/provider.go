// provider.go — the seam behind which the coach's provider calls sit
// (ADR 0019's foundation, extended for the coach's shape in ai/coach.go):
// one schema-constrained JSON answer per call, the compat ladder inside,
// no tool loop. The house endpoint is pyroclast (ADR 0019); the service is
// configured from the same ai.Config the foundation uses, and the
// deterministic baseline has no place here — a coach job without a
// provider is an honest 503, never a mock proposal.
package coach

import (
	"context"
	"encoding/json"
	"errors"

	"recuerdos/internal/ai"
)

// CompletionRequest is one coach completion: the system rules and the user
// payload as separate messages (the prefix-cache split), the task's JSON
// schema (nil → the plain rung), and the output budget.
type CompletionRequest struct {
	System    string
	User      string
	Schema    json.RawMessage
	MaxTokens int
}

// Completion is the accepted answer, folded back into one text (streaming
// is skipped on purpose: the UI polls).
type Completion struct {
	Text         string
	Model        string
	UsageTokens  int
	FinishReason string
}

// Provider answers coach completions. *ai.HomelabProvider satisfies it
// through NewAIProvider; tests fake it.
type Provider interface {
	Name() string
	Model() string
	Complete(ctx context.Context, req CompletionRequest) (Completion, error)
}

// aiAdapter adapts the foundation's provider to the coach seam.
type aiAdapter struct{ p *ai.HomelabProvider }

// NewAIProvider wires the foundation's HomelabProvider as the coach's
// provider.
func NewAIProvider(p *ai.HomelabProvider) Provider { return &aiAdapter{p: p} }

func (a *aiAdapter) Name() string { return "homelab-llm" }

func (a *aiAdapter) Model() string { return a.p.Model() }

func (a *aiAdapter) Complete(ctx context.Context, req CompletionRequest) (Completion, error) {
	ans, err := a.p.CoachComplete(ctx, ai.CoachRequest{
		System:    req.System,
		User:      req.User,
		Schema:    req.Schema,
		MaxTokens: req.MaxTokens,
	})
	if err != nil {
		return Completion{}, err
	}
	return Completion{Text: ans.Text, Model: ans.Model, UsageTokens: ans.UsageTokens, FinishReason: ans.FinishReason}, nil
}

// classifyComplete maps a Complete error onto the failure taxonomy: the
// provider's own status and words when it has them (a *ai.CoachError), the
// foundation's sentinels otherwise.
func classifyComplete(err error) (ErrorClass, string) {
	var ce *ai.CoachError
	if errors.As(err, &ce) {
		timedOut := errors.Is(err, ai.ErrProviderTimeout)
		return ClassifyFailure(ce.Status, ce.Body, timedOut), ce.Body
	}
	switch {
	case errors.Is(err, ai.ErrProviderTimeout):
		return ClassTimeout, err.Error()
	case errors.Is(err, ai.ErrProviderCanceled):
		// The job budget ran out or the process is going down: the same
		// line the reader gets for a timeout.
		return ClassTimeout, err.Error()
	case errors.Is(err, ai.ErrProviderUnconfigured):
		return ClassMissing, err.Error()
	default:
		return ClassProvider, err.Error()
	}
}
