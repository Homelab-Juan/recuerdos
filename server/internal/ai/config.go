package ai

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Config is the operator configuration for the AI foundation (ADR 0019
// owner decision record, 2026-12-28). Everything is env-driven and
// server-side; the browser never holds provider credentials. An empty
// BaseURL means "unconfigured": the foundation then serves deterministic
// answers only — the honest AI-disabled state, never an error.
type Config struct {
	// Enabled gates model calls (AI_ENABLED, default true). With a
	// configured provider, false forces the deterministic baseline.
	Enabled bool
	// BaseURL is the homelab OpenAI-compatible endpoint
	// (AI_PROVIDER_BASE_URL; empty = unconfigured).
	BaseURL string
	// Model overrides the served model id (AI_PROVIDER_MODEL). Empty
	// resolves the first model reported by /v1/models.
	Model string
	// APIKey is an optional Bearer token (AI_PROVIDER_API_KEY); the
	// validated pyroclast instance requires none.
	APIKey string
	// Timeout bounds one provider call (AI_PROVIDER_TIMEOUT, default 90s).
	Timeout time.Duration
}

const defaultProviderTimeout = 90 * time.Second

// DefaultConfig returns production defaults with the environment applied
// by the caller (mirrors identity.DefaultConfig posture).
func DefaultConfig() Config {
	return Config{Enabled: true, Timeout: defaultProviderTimeout}
}

// ConfigFromEnv parses and validates the AI_* surface via lookup, for
// testability (same shape as cmd/recuerdos parseConfig). Malformed values
// fail closed: startup is refused rather than silently half-configured.
func ConfigFromEnv(lookup func(string) (string, bool)) (Config, error) {
	cfg := DefaultConfig()
	get := func(name string) string {
		v, _ := lookup(name)
		return strings.TrimSpace(v)
	}
	if v, ok := lookup("AI_ENABLED"); ok && strings.TrimSpace(v) != "" {
		b, err := parseBool("AI_ENABLED", strings.TrimSpace(v))
		if err != nil {
			return cfg, err
		}
		cfg.Enabled = b
	}
	cfg.BaseURL = get("AI_PROVIDER_BASE_URL")
	cfg.Model = get("AI_PROVIDER_MODEL")
	cfg.APIKey = get("AI_PROVIDER_API_KEY")
	if v := get("AI_PROVIDER_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return cfg, fmt.Errorf("AI_PROVIDER_TIMEOUT must be a Go duration (e.g. 90s): %w", err)
		}
		cfg.Timeout = d
	}
	if cfg.Timeout <= 0 {
		return cfg, errors.New("AI_PROVIDER_TIMEOUT must be positive")
	}
	if cfg.BaseURL != "" {
		u, err := url.Parse(cfg.BaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return cfg, fmt.Errorf("AI_PROVIDER_BASE_URL must be an http(s) URL with a host")
		}
	}
	return cfg, nil
}

func parseBool(name, v string) (bool, error) {
	switch strings.ToLower(v) {
	case "1", "true", "yes":
		return true, nil
	case "0", "false", "no":
		return false, nil
	default:
		return false, fmt.Errorf("%s must be a boolean (1/0/true/false)", name)
	}
}
