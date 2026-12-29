// coach.go — ADR 0026 S4: the coach's provider call on the house AI
// foundation. The foundation's Answer() serves the deterministic-backed
// chat (question + tool context); the coach needs a different shape: a
// byte-identical system prefix and a JSON payload as two messages (the
// prefix-cache split, api/coach/core/prompt.js), one schema-constrained
// JSON answer (no tool loop), and the compatibility ladder their http
// adapter walks (COMPAT_STEPS) narrowed to the axis that matters here:
// response_format json_schema → json_object → plain.
//
// Skipped from their ladder on purpose (documented, S4 scope): the
// max-tokens field swap (reasoning models), the temperature drop, the
// stream rungs (the UI polls — one folded answer per call) and the
// model-substitution rung (the endpoint serves the negotiated model).
// The rungs that worked are remembered per model, like their
// compatProfiles, so a gateway that refuses the schema once is not asked
// again on the next job.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
)

// CoachRequest is one schema-constrained coach completion: the system
// rules and the user payload as separate messages, the task's JSON schema
// for response_format (nil → the plain rung), and the output budget.
type CoachRequest struct {
	System    string
	User      string
	Schema    json.RawMessage
	MaxTokens int
}

// CoachAnswer is the accepted answer: the folded text plus provenance for
// the payload-free log.
type CoachAnswer struct {
	Text         string
	Model        string
	UsageTokens  int
	FinishReason string
}

// CoachError carries the HTTP status and the provider's own words so the
// coach's failure taxonomy (core/failure.js port) can sort auth, quota,
// schema, outage and everything else out of them. Err is the wrapped
// foundation sentinel.
type CoachError struct {
	Status int    // 0 when no answer ever arrived
	Body   string // the provider's words, capped (redaction is the coach's job)
	Err    error
}

func (e *CoachError) Error() string {
	if e.Status > 0 {
		return fmt.Sprintf("ai: coach provider error %d: %s", e.Status, e.Body)
	}
	return fmt.Sprintf("ai: coach provider error: %v", e.Err)
}

func (e *CoachError) Unwrap() error { return e.Err }

// coachSchemaWords mirrors failure.js SCHEMA_WORDS: the shapes a
// schema-constrained request is refused with. A 400 carrying one of them
// walks the ladder down a rung.
var coachSchemaWords = regexp.MustCompile(`(?i)\b(response_format|json_schema|json_object|json mode|structured output|schema|additionalproperties|grammar|constrained decoding|optional parameters)\b`)

const coachBodyCap = 400

// DefaultCoachMaxTokens is openGym's MAX_OUTPUT_TOKENS (http.js): the
// output budget a coach call runs with when nothing configures one.
const DefaultCoachMaxTokens = 16000

// CoachComplete sends one chat completion with the compat ladder. The
// probe (health + model negotiation) runs first, exactly as Answer does:
// a black-holed endpoint fails the job's classification, not the ladder.
func (p *HomelabProvider) CoachComplete(ctx context.Context, req CoachRequest) (CoachAnswer, error) {
	probeCtx, cancel := context.WithTimeout(ctx, probeBudget)
	p.mu.Lock()
	probeErr := p.probeLocked(probeCtx)
	model := p.model
	p.mu.Unlock()
	cancel()
	if probeErr != nil {
		return CoachAnswer{}, &CoachError{Err: probeErr}
	}
	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		maxTokens = DefaultCoachMaxTokens
	}

	// The rung ladder: with a schema, [json_schema, json_object, plain];
	// without one, plain only (the warmup ping sends no schema). A
	// remembered rung (the last refusal's successor) is the starting
	// point, so a gateway that refused the schema once is not asked again.
	rungs := []string{"plain"}
	if len(req.Schema) > 0 {
		rungs = []string{"json_schema", "json_object", "plain"}
		p.mu.Lock()
		start := p.coachRungs[model]
		p.mu.Unlock()
		if start > 0 && start < len(rungs) {
			rungs = rungs[start:]
		}
	}

	for i, rung := range rungs {
		ans, err := p.coachOnce(ctx, model, req, rung, maxTokens)
		if err == nil {
			// Remember where the ladder settled (only when the schema was
			// on the table and a lower rung was available).
			if len(req.Schema) > 0 && i > 0 {
				p.mu.Lock()
				if cur, ok := p.coachRungs[model]; !ok || i < cur {
					p.coachRungs[model] = i
				}
				p.mu.Unlock()
			}
			return ans, nil
		}
		ce, ok := err.(*CoachError)
		if !ok {
			return CoachAnswer{}, err
		}
		// Only a schema-shaped 400 walks down; anything else is this
		// rung's answer (auth, quota, outage, a bad body).
		if ce.Status != 400 || !coachSchemaWords.MatchString(ce.Body) || i == len(rungs)-1 {
			return CoachAnswer{}, err
		}
	}
	return CoachAnswer{}, fmt.Errorf("%w: the ladder was exhausted", ErrProviderBadResponse)
}

// coachOnce performs one rung of the ladder and maps the answer onto the
// taxonomy.
func (p *HomelabProvider) coachOnce(ctx context.Context, model string, req CoachRequest, rung string, maxTokens int) (CoachAnswer, error) {
	body := coachBody{
		Model:     model,
		Messages:  []chatMessage{{Role: "system", Content: req.System}, {Role: "user", Content: req.User}},
		MaxTokens: maxTokens,
	}
	switch rung {
	case "json_schema":
		body.ResponseFormat = &coachResponseFormat{
			Type:       "json_schema",
			JSONSchema: &coachSchemaSpec{Name: "coach_answer", Schema: req.Schema},
		}
	case "json_object":
		body.ResponseFormat = &coachResponseFormat{Type: "json_object"}
	}
	buf, err := json.Marshal(body)
	if err != nil {
		return CoachAnswer{}, &CoachError{Err: fmt.Errorf("%w: %v", ErrProviderBadResponse, err)}
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL.JoinPath("/v1/chat/completions").String(), bytes.NewReader(buf))
	if err != nil {
		return CoachAnswer{}, &CoachError{Err: fmt.Errorf("%w: %v", ErrProviderDown, err)}
	}
	httpReq.Header.Set("Content-Type", "application/json")
	p.authorize(httpReq)

	res, err := p.client.Do(httpReq)
	if err != nil {
		return CoachAnswer{}, &CoachError{Err: coachTransportError(ctx, err)}
	}
	defer func() { _ = res.Body.Close() }()
	raw, rerr := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if rerr != nil {
		return CoachAnswer{}, &CoachError{Status: res.StatusCode, Body: rerr.Error(), Err: ErrProviderDown}
	}
	text := strings.TrimSpace(string(raw))
	if res.StatusCode != http.StatusOK {
		return CoachAnswer{}, &CoachError{Status: res.StatusCode, Body: capCoachString(text, coachBodyCap), Err: ErrProviderDown}
	}
	var out chatResponse
	if uerr := json.Unmarshal(raw, &out); uerr != nil {
		return CoachAnswer{}, &CoachError{Status: 200, Body: capCoachString(text, coachBodyCap), Err: ErrProviderBadResponse}
	}
	if len(out.Choices) == 0 {
		return CoachAnswer{}, &CoachError{Status: 200, Body: "no choices in response", Err: ErrProviderBadResponse}
	}
	choice := out.Choices[0]
	content := strings.TrimSpace(choice.Message.Content)
	if content == "" {
		if choice.FinishReason != "" && choice.FinishReason != "stop" {
			return CoachAnswer{}, &CoachError{Status: 200,
				Body: fmt.Sprintf("finished with %q and no content", choice.FinishReason), Err: ErrProviderBadResponse}
		}
		return CoachAnswer{}, &CoachError{Status: 200, Body: "empty content", Err: ErrProviderBadResponse}
	}
	return CoachAnswer{Text: content, Model: model, UsageTokens: out.Usage.TotalTokens, FinishReason: choice.FinishReason}, nil
}

// Model reports the negotiated model id (best effort: the configured
// override, or the first model the endpoint serves once probed). It is the
// disclosure's answer to "which model is this", never a credential.
func (p *HomelabProvider) Model() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.model != "" {
		return p.model
	}
	return strings.TrimSpace(p.cfg.Model)
}

// coachTransportError is the taxonomy do() applies, for the coach's own
// execution path: cancellation, deadline, transport.
func coachTransportError(ctx context.Context, err error) error {
	if ctxErr := ctx.Err(); ctxErr != nil {
		if ctxErr == context.DeadlineExceeded {
			return fmt.Errorf("%w: %v", ErrProviderTimeout, ctxErr)
		}
		return fmt.Errorf("%w: %v", ErrProviderCanceled, ctxErr)
	}
	return fmt.Errorf("%w: %v", ErrProviderDown, err)
}

func capCoachString(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

type coachBody struct {
	Model          string               `json:"model"`
	Messages       []chatMessage        `json:"messages"`
	MaxTokens      int                  `json:"max_tokens"`
	ResponseFormat *coachResponseFormat `json:"response_format,omitempty"`
}

type coachResponseFormat struct {
	Type       string           `json:"type"`
	JSONSchema *coachSchemaSpec `json:"json_schema,omitempty"`
}

type coachSchemaSpec struct {
	Name   string          `json:"name"`
	Schema json.RawMessage `json:"schema"`
}
