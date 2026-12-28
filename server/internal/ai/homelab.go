package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

// HomelabProvider is the operator-configured LAN model endpoint behind the
// same ProviderAdapter interface (ADR 0019 D1): OpenAI-compatible HTTP,
// credentials server-side only, no browser-held keys, payload-free audit.
// "LAN-only" is an operator configuration obligation verified at deployment,
// not a protocol guarantee (ADR 0019 D1) — the validated instance is the
// owner's pyroclast server (probe recorded in the ADR owner decision record).
//
// Capability negotiation: GET /health once per process (cached) reports the
// engine's tool support and context ceiling; the served model id resolves
// via GET /v1/models when AI_PROVIDER_MODEL is unset. StructuredOutput and
// Streaming are reported false in Slice 2a: both were probed live on
// pyroclast (json_schema + SSE), but per-endpoint negotiation lands with the
// 2b validator work rather than being claimed from one probe.
type HomelabProvider struct {
	cfg    Config
	client *http.Client

	mu     sync.Mutex
	caps   Capabilities
	model  string
	probed bool
}

// NewHomelabProvider builds the adapter; an empty/invalid BaseURL is
// ErrProviderUnconfigured (the orchestrator treats that as deterministic-only).
func NewHomelabProvider(cfg Config) (*HomelabProvider, error) {
	base := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if base == "" {
		return nil, ErrProviderUnconfigured
	}
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("%w: invalid base URL", ErrProviderUnconfigured)
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = defaultProviderTimeout
	}
	return &HomelabProvider{cfg: cfg, client: &http.Client{Timeout: cfg.Timeout}}, nil
}

func (p *HomelabProvider) Name() string { return "homelab-llm" }

// Capabilities probes once (best effort) and returns the cached result.
// A failed probe reports zero capabilities without caching, so a later
// Answer can retry; the status endpoint surfaces this honestly.
func (p *HomelabProvider) Capabilities() Capabilities {
	p.mu.Lock()
	defer p.mu.Unlock()
	_ = p.probeLocked(context.Background())
	return p.caps
}

func (p *HomelabProvider) modelName() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.model
}

// probeLocked negotiates capabilities + model id. Caller holds p.mu.
func (p *HomelabProvider) probeLocked(ctx context.Context) error {
	if p.probed {
		return nil
	}
	var health struct {
		Tools  bool `json:"tools"`
		MaxCtx int  `json:"max_ctx"`
	}
	if err := p.probeGet(ctx, "/health", &health); err != nil {
		return err
	}
	model := strings.TrimSpace(p.cfg.Model)
	if model == "" {
		var models struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := p.probeGet(ctx, "/v1/models", &models); err != nil {
			return err
		}
		if len(models.Data) == 0 || strings.TrimSpace(models.Data[0].ID) == "" {
			return fmt.Errorf("%w: endpoint reported no models", ErrProviderBadResponse)
		}
		model = models.Data[0].ID
	}
	p.caps = Capabilities{
		Chat:             true,
		ToolCalling:      health.Tools,
		MaxContextTokens: health.MaxCtx,
	}
	p.model = model
	p.probed = true
	return nil
}

// Answer sends one chat completion. The router pre-fetched the tool
// results (no model-invoked tool loop in Slice 2a); the model narrates
// them. reasoning_content is dropped: chain-of-thought is not user-facing.
func (p *HomelabProvider) Answer(ctx context.Context, req AnswerRequest) (Answer, error) {
	p.mu.Lock()
	err := p.probeLocked(ctx)
	model := p.model
	p.mu.Unlock()
	if err != nil {
		return Answer{}, err
	}
	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		maxTokens = 800
	}
	body := chatRequest{
		Model:     model,
		Messages:  assembleMessages(req),
		MaxTokens: maxTokens,
	}
	var out chatResponse
	if err := p.post(ctx, "/v1/chat/completions", body, &out); err != nil {
		return Answer{}, err
	}
	if len(out.Choices) == 0 {
		return Answer{}, fmt.Errorf("%w: no choices in response", ErrProviderBadResponse)
	}
	choice := out.Choices[0]
	text := strings.TrimSpace(choice.Message.Content)
	if text == "" {
		// A tool_calls/length finish without content is a real state the
		// orchestrator must label, not an empty success.
		if choice.FinishReason != "" && choice.FinishReason != "stop" {
			return Answer{}, fmt.Errorf("%w: finished with %q and no content", ErrProviderBadResponse, choice.FinishReason)
		}
		return Answer{}, fmt.Errorf("%w: empty content", ErrProviderBadResponse)
	}
	return Answer{
		Text:         text,
		Model:        model,
		UsageTokens:  out.Usage.TotalTokens,
		FinishReason: choice.FinishReason,
	}, nil
}

// assembleMessages builds the wire messages: the stable system prefix
// first (the engine prefix-caches repeated prompts), then one user turn
// carrying the question and the authoritative, scope-labelled tool results.
func assembleMessages(req AnswerRequest) []chatMessage {
	ctxJSON, err := json.Marshal(req.Context)
	if err != nil {
		ctxJSON = json.RawMessage("[]")
	}
	user := req.Question + "\n\nAuthoritative tool results (the only source of numbers):\n" + string(ctxJSON)
	const maxContextChars = 32_000
	if len(user) > maxContextChars {
		user = user[:maxContextChars] + "\n…(context truncated — completeness metadata below applies)"
	}
	return []chatMessage{
		{Role: "system", Content: req.System},
		{Role: "user", Content: user},
	}
}

// probeGet performs a GET against the provider base path. Caller holds p.mu
// (probe path) or calls directly (never both concurrently on the same call).
func (p *HomelabProvider) probeGet(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.cfg.BaseURL+path, nil)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrProviderDown, err)
	}
	p.authorize(req)
	return p.do(req, out)
}

func (p *HomelabProvider) post(ctx context.Context, path string, body any, out any) error {
	buf, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrProviderBadResponse, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.cfg.BaseURL+path, bytes.NewReader(buf))
	if err != nil {
		return fmt.Errorf("%w: %v", ErrProviderDown, err)
	}
	req.Header.Set("Content-Type", "application/json")
	p.authorize(req)
	return p.do(req, out)
}

func (p *HomelabProvider) authorize(req *http.Request) {
	if p.cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+p.cfg.APIKey)
	}
}

// do performs the request and maps failures onto the error taxonomy:
// timeouts (client deadline or context deadline) → ErrProviderTimeout;
// transport errors and non-200 → ErrProviderDown; undecodable bodies →
// ErrProviderBadResponse. Client-facing messages stay generic; the wrapped
// detail is log-only (SECURITY §8).
func (p *HomelabProvider) do(req *http.Request, out any) error {
	res, err := p.client.Do(req)
	if err != nil {
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			return fmt.Errorf("%w: %v", ErrProviderTimeout, err)
		}
		if ctxErr := req.Context().Err(); errors.Is(ctxErr, context.DeadlineExceeded) {
			return fmt.Errorf("%w: %v", ErrProviderTimeout, ctxErr)
		}
		return fmt.Errorf("%w: %v", ErrProviderDown, err)
	}
	defer func() { _ = res.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("%w: reading body: %v", ErrProviderDown, err)
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: status %d", ErrProviderDown, res.StatusCode)
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("%w: decoding body: %v", ErrProviderBadResponse, err)
	}
	return nil
}
