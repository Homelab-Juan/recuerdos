package identity

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net"
	"net/http"
	"strings"
	"time"
)

// Principal is the validated identity + household context derived solely
// from a server-side session. Handlers and services receive it via
// request context (PrincipalFromContext) — never from headers, query
// parameters, or caller-supplied IDs.
type Principal struct {
	UserID        string
	LoginName     string
	HouseholdID   string
	HouseholdName string
	MembershipID  string
	Role          string // owner | member (administrative)
	SessionID     string
	AuthMethod    string // cookie | bearer

	csrfDigest string
}

const (
	// AuthMethodCookie identifies a principal resolved from the session cookie.
	AuthMethodCookie = "cookie"
	// AuthMethodBearer identifies a principal resolved from an Authorization: Bearer token.
	AuthMethodBearer = "bearer"
)

const (
	sessionRotationGrace = 2 * time.Minute
	sessionTokenHeader   = "X-Recuerdos-Session-Token"
)

type principalCtxKey struct{}

// PrincipalFromContext returns the principal set by RequirePrincipal.
func PrincipalFromContext(ctx context.Context) *Principal {
	p, _ := ctx.Value(principalCtxKey{}).(*Principal)
	return p
}

// ClientIP returns the source IP honoring X-Forwarded-For only when a
// trusted proxy is configured; otherwise the TCP peer address. Forwarded
// headers are never trusted by default.
//
// The proxy appends the address it observed to the right of any
// client-supplied entries, so only the rightmost entry is trusted. Using
// the leftmost entry would let a client forge X-Forwarded-For and evade
// per-IP throttling.
func (s *Service) ClientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			rightmost := strings.TrimSpace(parts[len(parts)-1])
			if ip := net.ParseIP(rightmost); ip != nil {
				return ip.String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// requestIsHTTPS reports TLS termination as configured: direct TLS, or a
// trusted proxy asserting https. Used only for diagnostics/origin logic;
// cookie Secure is configuration-driven, never header-driven.
func (s *Service) requestIsHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	if s.cfg.TrustProxy && strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https") {
		return true
	}
	return false
}

// PrincipalFromRequest resolves the principal from the exclusive
// Authorization: Bearer transport when present, otherwise from the session
// cookie. It validates the session digest, user state, membership state,
// idle and absolute expiry; slides idle expiry (throttled writes); and
// rotates the session token when due. r.Context() is not modified; the
// RequirePrincipal middleware stores the result. X-Poc-Principal or any
// other identity header is ignored here by construction.
func (s *Service) PrincipalFromRequest(w http.ResponseWriter, r *http.Request) (*Principal, error) {
	authMethod := AuthMethodCookie
	var raw string
	if authHeaders := r.Header.Values("Authorization"); len(authHeaders) > 0 {
		authMethod = AuthMethodBearer
		if len(authHeaders) != 1 {
			return nil, ErrUnauthenticated
		}
		fields := strings.Fields(strings.TrimSpace(authHeaders[0]))
		if len(fields) != 2 || !strings.EqualFold(fields[0], "Bearer") || fields[1] == "" {
			return nil, ErrUnauthenticated
		}
		raw = fields[1]
	} else {
		cookie, err := r.Cookie(s.cfg.CookieName())
		if err != nil || strings.TrimSpace(cookie.Value) == "" {
			return nil, ErrUnauthenticated
		}
		raw = strings.TrimSpace(cookie.Value)
	}
	digest := digestOf(raw)
	row, err := s.store.sessionByDigest(r.Context(), digest)
	if err != nil {
		return nil, ErrUnauthenticated
	}
	now := s.now()
	if row.RevokedAt != nil || row.UserState != UserActive || row.MemberState != MemberActive {
		return nil, ErrUnauthenticated
	}
	if now.After(row.AbsoluteExpiresAt) || now.After(row.IdleExpiresAt) {
		return nil, ErrUnauthenticated
	}
	matchedCurrent := row.TokenDigest == digest
	if !matchedCurrent {
		// Previous token within the rotation grace window (in-flight request
		// or another client still holding the old credential). Accept it, but
		// do not rotate again from it.
		if row.PreviousTokenDigest == nil || *row.PreviousTokenDigest != digest ||
			row.PreviousTokenExpiresAt == nil || !now.Before(*row.PreviousTokenExpiresAt) {
			return nil, ErrUnauthenticated
		}
	}
	p := &Principal{
		UserID: row.UserID, LoginName: row.UserLogin,
		HouseholdID: row.HouseholdID, HouseholdName: row.HouseholdName,
		MembershipID: row.MembershipID, Role: row.MemberRole, SessionID: row.ID,
		AuthMethod: authMethod, csrfDigest: row.CSRFDigest,
	}
	// Slide idle expiry, at most one write per minute, capped at the
	// absolute expiry. Failure is non-fatal (next request retries).
	if now.Sub(row.LastSeenAt) >= time.Minute {
		idle := now.Add(s.cfg.SessionIdleTTL)
		if idle.After(row.AbsoluteExpiresAt) {
			idle = row.AbsoluteExpiresAt
		}
		_ = s.store.touchSession(r.Context(), row.ID, now, idle)
	}
	// Periodic rotation at most once per interval, measured from when the
	// current token was minted (not from session creation). The store update
	// is conditional on the digest this request presented so concurrent
	// requests cannot rotate twice; only the winner emits the new transport
	// credential.
	if matchedCurrent && s.cfg.SessionRotationEvery > 0 &&
		now.Sub(row.TokenRotatedAt) >= s.cfg.SessionRotationEvery {
		if raw, err := newToken(); err == nil {
			graceUntil := now.Add(sessionRotationGrace)
			if graceUntil.After(row.AbsoluteExpiresAt) {
				graceUntil = row.AbsoluteExpiresAt
			}
			if rotated, err := s.store.rotateSessionToken(r.Context(), row.ID, row.TokenDigest, digestOf(raw), now, graceUntil); err == nil && rotated {
				if authMethod == AuthMethodBearer {
					w.Header().Set(sessionTokenHeader, raw)
				} else {
					s.SetSessionCookie(w, raw, row.AbsoluteExpiresAt)
				}
			}
		}
	}
	return p, nil
}

// SetSessionCookie writes the session cookie with production attributes:
// HttpOnly, SameSite=Lax, Path=/, no Domain; Secure (and the __Host-
// prefix) exactly when configured. MaxAge runs to absolute expiry.
func (s *Service) SetSessionCookie(w http.ResponseWriter, raw string, absoluteExpires time.Time) {
	maxAge := int(time.Until(absoluteExpires).Seconds())
	if maxAge < 0 {
		maxAge = 0
	}
	http.SetCookie(w, &http.Cookie{
		Name: s.cfg.CookieName(), Value: raw,
		Path: "/", HttpOnly: true, Secure: s.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode, MaxAge: maxAge,
	})
}

// ClearSessionCookie expires the session cookie (matching attributes).
func (s *Service) ClearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name: s.cfg.CookieName(), Value: "",
		Path: "/", HttpOnly: true, Secure: s.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode, MaxAge: -1,
		Expires: time.Unix(0, 0),
	})
}

// --- middleware ---

func writeAPIErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(`{"code":"` + code + `","message":"` + strings.ReplaceAll(message, `"`, `'`) + `"}` + "\n"))
}

// RequirePrincipal authenticates via PrincipalFromRequest and stores the
// principal in the request context. ownerOnly additionally requires an
// active owner membership.
func (s *Service) RequirePrincipal(ownerOnly bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			p, err := s.PrincipalFromRequest(w, r)
			if err != nil {
				writeAPIErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
				return
			}
			if ownerOnly && p.Role != RoleOwner {
				writeAPIErr(w, http.StatusForbidden, "forbidden", "household owner role required")
				return
			}
			ctx := context.WithValue(r.Context(), principalCtxKey{}, p)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequireCSRF validates the session-bound synchronizer token on unsafe
// methods. Must run after RequirePrincipal. GET/HEAD/OPTIONS pass.
func (s *Service) RequireCSRF(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}
		p := PrincipalFromContext(r.Context())
		if p == nil {
			writeAPIErr(w, http.StatusUnauthorized, "unauthenticated", "authentication required")
			return
		}
		// Bearer credentials are not ambient browser credentials and cannot be
		// replayed by a cross-site form submission; cookie sessions retain the
		// synchronizer-token requirement below.
		if p.AuthMethod == AuthMethodBearer {
			next.ServeHTTP(w, r)
			return
		}
		token := strings.TrimSpace(r.Header.Get("X-CSRF-Token"))
		stored, err := hex.DecodeString(p.csrfDigest)
		if token == "" || err != nil {
			writeAPIErr(w, http.StatusForbidden, "csrf_invalid", "missing or invalid CSRF token")
			return
		}
		sumArr := sha256.Sum256([]byte(token))
		sum := sumArr[:]
		if subtle.ConstantTimeCompare(sum, stored) != 1 {
			writeAPIErr(w, http.StatusForbidden, "csrf_invalid", "missing or invalid CSRF token")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireOrigin validates Origin on unsafe methods: when APP_ORIGIN is
// configured it must match exactly; otherwise a present Origin's host
// must equal the request Host. Absent Origin (non-browser clients) is
// allowed here — protected routes still require a valid CSRF token.
func (s *Service) RequireOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}
		if !s.originOK(r) {
			writeAPIErr(w, http.StatusForbidden, "origin_invalid", "request origin is not allowed")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Service) originOK(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	if s.cfg.AppOrigin != "" {
		return origin == s.cfg.AppOrigin
	}
	// Parse scheme://host[:port] and compare hosts (ignore scheme).
	rest := origin
	if i := strings.Index(rest, "://"); i >= 0 {
		rest = rest[i+3:]
	}
	if i := strings.Index(rest, "/"); i >= 0 {
		rest = rest[:i]
	}
	return strings.EqualFold(rest, r.Host)
}
