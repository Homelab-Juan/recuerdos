package opengym

import (
	"fmt"
	"net/url"
	"strings"
	"time"
)

// DefaultBaseURL is the house openGym instance (ADR 0022 D1, ADR 0025
// D2): the same-sidecar pod the PWA embeds.
const DefaultBaseURL = "https://opengym.juancasa.party"

// Config is the operator configuration for the inbound feed. Env-driven
// and server-side (the browser never holds the token); an empty token
// means "unconfigured" — the route answers honestly, never a mock.
type Config struct {
	// BaseURL is the openGym origin (OPENGYM_URL).
	BaseURL string
	// Token is a scoped access token (OPENGYM_TOKEN) created in openGym's
	// Settings with the workouts/bodyweight categories at `apply`.
	Token string
	// Timeout bounds one call (OPENGYM_TIMEOUT, default 15s).
	Timeout time.Duration
	// WebhookSecret is the signing secret openGym showed once when the
	// webhook connection was added (OPENGYM_WEBHOOK_SECRET); empty means
	// the receiver answers honestly 503.
	WebhookSecret string
}

// DefaultConfig returns production defaults with the environment applied
// by the caller (mirrors ai.Config posture).
func DefaultConfig() Config {
	return Config{BaseURL: DefaultBaseURL, Timeout: DefaultTimeout}
}

// ConfigFromEnv parses and validates the OPENGYM_* surface via lookup,
// for testability. Malformed values fail closed: startup is refused
// rather than silently half-configured.
func ConfigFromEnv(lookup func(string) (string, bool)) (Config, error) {
	cfg := DefaultConfig()
	get := func(name string) string {
		v, _ := lookup(name)
		return strings.TrimSpace(v)
	}
	if v := get("OPENGYM_URL"); v != "" {
		u, err := url.Parse(v)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return cfg, fmt.Errorf("OPENGYM_URL must be an http(s) URL with a host")
		}
		cfg.BaseURL = strings.TrimRight(v, "/")
	}
	cfg.Token = get("OPENGYM_TOKEN")
	cfg.WebhookSecret = get("OPENGYM_WEBHOOK_SECRET")
	if v := get("OPENGYM_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return cfg, fmt.Errorf("OPENGYM_TIMEOUT must be a Go duration (e.g. 15s): %w", err)
		}
		cfg.Timeout = d
	}
	if cfg.Timeout <= 0 {
		return cfg, fmt.Errorf("OPENGYM_TIMEOUT must be positive")
	}
	return cfg, nil
}
