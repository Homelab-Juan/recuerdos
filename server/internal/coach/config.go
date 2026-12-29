// Package coach — ADR 0026 S4 (D4): the coach is ported, not proxied.
// The Go engine grows openGym's coach pipeline: a single-flight job queue,
// pending + history records, an allowlisted bounded payload builder, the
// embedded prompt corpus (system/user split for pyroclast's prefix cache),
// the compat ladder, the warmup ticker and the cadence scheduler — and the
// apply layer (the 20-type closed change list, per-change accept/reject,
// undo snapshots, plan-hash staleness) rewritten against the engine
// document this repo owns.
//
// The server never writes the state blob on the provider's behalf: a job
// produces a PENDING proposal, and the client (or this package's resolve
// route, on the owner's decision) applies it through the engine's write
// semantics. Their coach UI retires; the proposal-card UX is ours.
package coach

import (
	"errors"
	"strconv"
	"strings"
	"time"
)

// Config is the operator configuration for the coach. Env-driven and
// server-side; the coach is inert without a configured AI provider (the
// routes answer honestly 503, never a mock proposal).
type Config struct {
	// Enabled gates the feature (COACH_ENABLED, default true). The
	// provider's absence gates it just the same.
	Enabled bool
	// JobTimeout bounds one job, provider call included
	// (COACH_JOB_TIMEOUT, default 10m, never below 1m — a thinking model
	// can take several minutes and the UI polls).
	JobTimeout time.Duration
	// MaxOutputTokens is the provider's output budget
	// (COACH_MAX_OUTPUT_TOKENS, default 16000, clamped to 1024–65536).
	MaxOutputTokens int
	// MaxMessageLen clamps a chat/refine message or review note before it
	// reaches the payload builder (COACH_MAX_MESSAGE_LEN, default 1000,
	// clamped to 200–4000).
	MaxMessageLen int
	// PerProfileDaily caps jobs one principal may enqueue per UTC day
	// (COACH_PER_PROFILE_DAILY, default 10; 0 = unlimited).
	PerProfileDaily int
}

const (
	defaultJobTimeout      = 10 * time.Minute
	minJobTimeout          = time.Minute
	defaultMaxOutputTokens = 16000
	minMaxOutputTokens     = 1024
	maxMaxOutputTokens     = 65536
	defaultMaxMessageLen   = 1000
	minMaxMessageLen       = 200
	maxMaxMessageLen       = 4000
	defaultPerProfileDaily = 10
)

// DefaultConfig returns production defaults with the environment applied
// by the caller (mirrors ai/opengym Config posture).
func DefaultConfig() Config {
	return Config{
		Enabled:         true,
		JobTimeout:      defaultJobTimeout,
		MaxOutputTokens: defaultMaxOutputTokens,
		MaxMessageLen:   defaultMaxMessageLen,
		PerProfileDaily: defaultPerProfileDaily,
	}
}

// ConfigFromEnv parses and validates the COACH_* surface via lookup, for
// testability. Malformed values fail closed: startup is refused rather
// than a knob silently ignored.
func ConfigFromEnv(lookup func(string) (string, bool)) (Config, error) {
	cfg := DefaultConfig()
	get := func(name string) string {
		v, _ := lookup(name)
		return strings.TrimSpace(v)
	}
	if v := get("COACH_ENABLED"); v != "" {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return cfg, errors.New("COACH_ENABLED must be a boolean (1/0/true/false)")
		}
		cfg.Enabled = b
	}
	if v := get("COACH_JOB_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return cfg, errors.New("COACH_JOB_TIMEOUT must be a Go duration (e.g. 10m)")
		}
		cfg.JobTimeout = d
	}
	if cfg.JobTimeout < minJobTimeout {
		cfg.JobTimeout = minJobTimeout
	}
	if v := get("COACH_MAX_OUTPUT_TOKENS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			return cfg, errors.New("COACH_MAX_OUTPUT_TOKENS must be a non-negative integer")
		}
		cfg.MaxOutputTokens = n
	}
	cfg.MaxOutputTokens = clamp(cfg.MaxOutputTokens, minMaxOutputTokens, maxMaxOutputTokens)
	if v := get("COACH_MAX_MESSAGE_LEN"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			return cfg, errors.New("COACH_MAX_MESSAGE_LEN must be a non-negative integer")
		}
		cfg.MaxMessageLen = n
	}
	cfg.MaxMessageLen = clamp(cfg.MaxMessageLen, minMaxMessageLen, maxMaxMessageLen)
	if v := get("COACH_PER_PROFILE_DAILY"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			return cfg, errors.New("COACH_PER_PROFILE_DAILY must be a non-negative integer")
		}
		cfg.PerProfileDaily = n
	}
	return cfg, nil
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
