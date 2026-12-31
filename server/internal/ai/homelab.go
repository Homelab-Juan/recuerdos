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
	"time"
	"unicode/utf8"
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
// Negotiation bounds: the capability/model probe is bounded independently
// of the chat timeout, and a recent failure is briefly cached, so a
// black-holed endpoint cannot make every ask (and status) re-pay the full
// probe cost (Slice 2a review M4).
const (
	probeBudget   = 10 * time.Second
	probeCooldown = 10 * time.Second
)

type HomelabProvider struct {
	cfg     Config
	baseURL *url.URL // validated + trimmed; JoinPath-safe against endpoint paths
	client  *http.Client

	mu             sync.Mutex
	caps           Capabilities
	model          string
	probed         bool
	probeFailUntil time.Time
	lastProbeErr   error
	// shimID/shimVersion are the serving shim's identity when the
	// engine's /health reports it (the ADR 0032 D3 accounting); empty =
	// not reported (ShimID stays ""; ShimVersion reports the explicit
	// unknown). Written only by probeNow, under p.mu.
	shimID      string
	shimVersion string
	// coachRungs remembers, per model, where the coach's compat ladder
	// settled (ai/coach.go): the rung index a schema-constrained request
	// may start from. Absent = the top rung.
	coachRungs map[string]int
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
	// Store the validated URL: a trailing slash or path prefix in the env
	// value must not double the path on every request (Slice 2a review M2).
	return &HomelabProvider{cfg: cfg, baseURL: u, client: &http.Client{Timeout: cfg.Timeout}, coachRungs: map[string]int{}}, nil
}

func (p *HomelabProvider) Name() string { return "homelab-llm" }

// Capabilities probes once (best effort) and returns the cached result.
// A failed probe reports zero capabilities without caching, so a later
// Answer can retry; the status endpoint surfaces this honestly.
func (p *HomelabProvider) Capabilities() Capabilities {
	// Bounded, cancellable probe: a black-holed endpoint must not hang the
	// status endpoint for the full provider timeout; a recent failure is
	// briefly cached so repeated calls stay cheap (review M1/M4).
	probeCtx, cancel := context.WithTimeout(context.Background(), probeBudget)
	defer cancel()
	p.mu.Lock()
	defer p.mu.Unlock()
	_ = p.probeLocked(probeCtx)
	return p.caps
}

func (p *HomelabProvider) modelName() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.model
}

// probeLocked negotiates capabilities + model id, with a short failure
// cooldown. Caller holds p.mu.
func (p *HomelabProvider) probeLocked(ctx context.Context) error {
	if p.probed {
		return nil
	}
	if p.lastProbeErr != nil && time.Now().Before(p.probeFailUntil) {
		return p.lastProbeErr // cooldown: a recent failure still stands
	}
	err := p.probeNow(ctx)
	if err != nil {
		p.lastProbeErr = err
		p.probeFailUntil = time.Now().Add(probeCooldown)
		return err
	}
	p.lastProbeErr = nil
	return nil
}

// probeNow performs the actual negotiation. Caller holds p.mu.
func (p *HomelabProvider) probeNow(ctx context.Context) error {
	var health struct {
		Tools  bool `json:"tools"`
		MaxCtx int  `json:"max_ctx"`
		// The shim identity (the ADR 0032 D3 accounting): the engine's
		// reported shim/engine name and version, all optional — an
		// absent key is the honest unknown, never a guess.
		Engine      string `json:"engine"`
		Version     string `json:"version"`
		Shim        string `json:"shim"`
		ShimVersion string `json:"shim_version"`
	}
	if err := p.get(ctx, "/health", &health); err != nil {
		return err
	}
	model := strings.TrimSpace(p.cfg.Model)
	if model == "" {
		var models struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := p.get(ctx, "/v1/models", &models); err != nil {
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
	// The shim identity: the reported shim when present, else the
	// engine's own identity; the version likewise (the explicit unknown
	// is ShimVersion()'s job, homelab_toolloop.go).
	p.shimID = strings.TrimSpace(health.Shim)
	if p.shimID == "" {
		p.shimID = strings.TrimSpace(health.Engine)
	}
	p.shimVersion = strings.TrimSpace(health.ShimVersion)
	if p.shimVersion == "" {
		p.shimVersion = strings.TrimSpace(health.Version)
	}
	p.probed = true
	return nil
}

// Answer sends one chat completion. The router pre-fetched the tool
// results (no model-invoked tool loop in Slice 2a); the model narrates
// them. reasoning_content is dropped: chain-of-thought is not user-facing.
func (p *HomelabProvider) Answer(ctx context.Context, req AnswerRequest) (Answer, error) {
	// Negotiation inherits the request context and is bounded
	// independently of the chat call (review M4).
	probeCtx, cancel := context.WithTimeout(ctx, probeBudget)
	p.mu.Lock()
	err := p.probeLocked(probeCtx)
	model := p.model
	p.mu.Unlock()
	cancel()
	if err != nil {
		return Answer{}, err
	}
	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		maxTokens = answerMaxTokens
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
		// Truncate at a rune boundary and say where the metadata lives:
		// the note lands after the cut, so "below" would be a lie.
		cut := maxContextChars
		for cut > 0 && !utf8.RuneStart(user[cut]) {
			cut--
		}
		user = user[:cut] + "\n…(context truncated — the completeness metadata is included above)"
	}
	msgs := []chatMessage{{Role: "system", Content: req.System}}
	msgs = append(msgs, chatMessage{Role: "user", Content: user})
	if c := strings.TrimSpace(req.Correction); c != "" {
		msgs = append(msgs, chatMessage{Role: "user", Content: c})
	}
	return msgs
}

// get performs a GET against the provider base path. Only reached from
// probeLocked, which holds p.mu for the whole negotiation.
func (p *HomelabProvider) get(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.baseURL.JoinPath(path).String(), nil)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrProviderDown, err)
	}
	p.authorize(req)
	return p.do(req, out)
}

// post performs the chat POST. It touches no mutable shared state (the
// config and client are immutable after construction), so it runs
// without p.mu.
func (p *HomelabProvider) post(ctx context.Context, path string, body any, out any) error {
	buf, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrProviderBadResponse, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL.JoinPath(path).String(), bytes.NewReader(buf))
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
		if errors.Is(err, context.Canceled) {
			// Client gone mid-call: label it; don't call the provider down.
			return fmt.Errorf("%w: %v", ErrProviderCanceled, err)
		}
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
