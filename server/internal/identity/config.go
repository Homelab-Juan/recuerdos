// Package identity implements M6 authentication and household foundation
// (ADR 0006): Argon2id passwords, opaque server-side SQLite sessions,
// CSRF protection, invitation-only account creation, owner-assisted
// recovery, and the single PrincipalFromRequest seam. It contains no
// finance-domain logic; household roles here are administrative only
// and grant no access to another member's private resources (that is a
// separate, future domain-authorization layer).
package identity

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// PasswordParams are the Argon2id parameters for newly written hashes.
// Production defaults follow OWASP Password Storage guidance (m=19456 KiB,
// t=2, p=1 — 19 MiB per hash, moderate memory for a low-memory N100-class
// host while keeping verification in the hundreds-of-milliseconds range;
// see AUTHENTICATION_AND_SESSIONS.md §12 for the benchmark evidence).
// Parameters are encoded in every stored hash, so raising them later only
// requires changing these defaults plus rehash-on-login (already wired).
type PasswordParams struct {
	MemoryKiB   uint32
	Iterations  uint32
	Parallelism uint8
	KeyLen      uint32
	SaltLen     uint32
}

// DefaultPasswordParams is the production Argon2id parameter set.
var DefaultPasswordParams = PasswordParams{
	MemoryKiB: 19456, Iterations: 2, Parallelism: 1, KeyLen: 32, SaltLen: 16,
}

// Environment values (APP_ENV).
const (
	EnvProduction  = "production"
	EnvDevelopment = "development"
	EnvTest        = "test"
)

// Config holds runtime-configurable identity settings. Every value that an
// operator may need to tune without a rebuild lives here and is populated
// from the environment in cmd/recuerdos.
type Config struct {
	// Environment is production|development|test (default production).
	Environment string
	// PocDevMode mirrors POC_DEV_MODE=1. Validate rejects it in production.
	PocDevMode bool

	// CookieSecure forces the Secure attribute (true in production).
	// The session cookie is __Host- prefixed exactly when Secure is set
	// (Path=/ and no Domain always hold, satisfying the prefix rules).
	CookieSecure bool

	// Session lifetimes (defaults: 14d idle / 30d absolute, U-12 resolved).
	SessionIdleTTL       time.Duration
	SessionAbsoluteTTL   time.Duration
	SessionRotationEvery time.Duration // 0 disables periodic rotation

	// InvitationTTL default 72h; RecoveryTTL default 24h.
	InvitationTTL time.Duration
	RecoveryTTL   time.Duration

	// AppOrigin, when set (e.g. https://recuerdos.example), is the only
	// accepted Origin for mutating requests. When empty, a present Origin
	// must match the request Host (same-origin check).
	AppOrigin string

	// TrustProxy honors X-Forwarded-For/Proto ONLY when true, i.e. the app
	// sits behind an explicitly configured trusted reverse proxy.
	TrustProxy bool

	// PasswordParams for new hashes (tests lower these for speed).
	PasswordParams PasswordParams

	// Login throttling (in-process, per account + per source IP).
	RateWindow     time.Duration
	RateMaxAccount int
	RateMaxIP      int
}

// DefaultConfig returns production defaults with environment applied by caller.
func DefaultConfig() Config {
	return Config{
		Environment:          EnvProduction,
		CookieSecure:         true,
		SessionIdleTTL:       14 * 24 * time.Hour,
		SessionAbsoluteTTL:   30 * 24 * time.Hour,
		SessionRotationEvery: 24 * time.Hour,
		InvitationTTL:        72 * time.Hour,
		RecoveryTTL:          24 * time.Hour,
		PasswordParams:       DefaultPasswordParams,
		RateWindow:           15 * time.Minute,
		RateMaxAccount:       10,
		RateMaxIP:            30,
	}
}

// CookieName is the wire-contract session cookie name.
func (c Config) CookieName() string {
	if c.CookieSecure {
		return "__Host-recuerdos_session"
	}
	return "recuerdos_session"
}

// Validate enforces fail-closed production rules.
func (c Config) Validate() error {
	switch c.Environment {
	case EnvProduction, EnvDevelopment, EnvTest, "":
	default:
		return fmt.Errorf("APP_ENV must be production, development or test, got %q", c.Environment)
	}
	if c.IsProduction() && c.PocDevMode {
		return errors.New("POC_DEV_MODE=1 is forbidden in production (APP_ENV=production): startup refused")
	}
	if c.IsProduction() && !c.CookieSecure {
		return errors.New("COOKIE_SECURE=false is forbidden in production: startup refused")
	}
	if c.SessionIdleTTL <= 0 {
		return errors.New("SESSION_IDLE_TTL must be positive")
	}
	if c.SessionAbsoluteTTL < c.SessionIdleTTL {
		return errors.New("SESSION_ABSOLUTE_TTL must be >= SESSION_IDLE_TTL")
	}
	if c.SessionRotationEvery < 0 {
		return errors.New("SESSION_ROTATION_INTERVAL must not be negative")
	}
	if c.InvitationTTL <= 0 {
		return errors.New("INVITATION_TTL must be positive")
	}
	if c.RecoveryTTL <= 0 {
		return errors.New("RECOVERY_TTL must be positive")
	}
	if c.AppOrigin != "" {
		u, err := url.Parse(c.AppOrigin)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.Path != "" {
			return fmt.Errorf("APP_ORIGIN must be a bare http(s) origin like https://recuerdos.example, got %q", c.AppOrigin)
		}
	}
	if c.PasswordParams.MemoryKiB == 0 || c.PasswordParams.Iterations == 0 || c.PasswordParams.Parallelism == 0 {
		return errors.New("argon2id parameters must be non-zero")
	}
	return nil
}

func (c Config) IsProduction() bool {
	return c.Environment == "" || c.Environment == EnvProduction
}

// --- validation helpers shared by service and CLI ---

const (
	MinPasswordLen = 12
	MaxPasswordLen = 128
	MinLoginLen    = 3
	MaxLoginLen    = 64
)

// NormalizeLogin canonicalizes a login identifier for storage/comparison.
func NormalizeLogin(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// ValidateLogin reports whether a normalized login is acceptable.
func ValidateLogin(normalized string) error {
	if len(normalized) < MinLoginLen || len(normalized) > MaxLoginLen {
		return fmt.Errorf("login identifier must be %d-%d characters", MinLoginLen, MaxLoginLen)
	}
	for i, r := range normalized {
		ok := (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-'
		if !ok || (i == 0 && !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')) {
			return errors.New("login identifier may contain only letters, digits, dot, underscore or hyphen, and must start with a letter or digit")
		}
	}
	return nil
}

// ValidatePasswordPolicy enforces the v1 length-only policy (no composition
// rules, no periodic rotation — modern OWASP/NIST guidance). Length is
// counted in runes.
func ValidatePasswordPolicy(pw string) error {
	n := len([]rune(pw))
	if n < MinPasswordLen {
		return fmt.Errorf("password must be at least %d characters", MinPasswordLen)
	}
	if n > MaxPasswordLen {
		return fmt.Errorf("password must be at most %d characters", MaxPasswordLen)
	}
	return nil
}
