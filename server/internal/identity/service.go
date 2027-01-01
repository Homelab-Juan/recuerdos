package identity

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

// RateLimitError carries the time until the oldest failure leaves the
// window (used for the Retry-After header).
type RateLimitError struct{ RetryAfter time.Duration }

func (e *RateLimitError) Error() string { return ErrRateLimited.Error() }
func (e *RateLimitError) Unwrap() error { return ErrRateLimited }

// Sentinel errors mapped to stable HTTP codes by the HTTP layer.
var (
	ErrInvalidCredentials = errors.New("invalid login identifier or password")
	ErrRateLimited        = errors.New("too many failed attempts")
	ErrUnauthenticated    = errors.New("unauthenticated")
	ErrForbidden          = errors.New("forbidden")
	ErrNotFound           = errors.New("not found")
	ErrValidation         = errors.New("validation failed")
	ErrInvalidInvitation  = errors.New("invitation is invalid or expired")
	ErrInvalidToken       = errors.New("token is invalid or expired")
	ErrLoginTaken         = errors.New("login identifier already in use")
	ErrAlreadyMember      = errors.New("already a household member")
	ErrSelfRevoke         = errors.New("cannot revoke your own membership")
	ErrLastOwner          = errors.New("cannot revoke the last active owner")
	ErrInvalidState       = errors.New("invalid state for this operation")
	ErrBootstrapRefused   = errors.New("bootstrap refused: users or households already exist")
	ErrInvalidTarget      = errors.New("invalid target for this operation")
)

type Service struct {
	store               *Store
	db                  *sql.DB
	cfg                 Config
	lim                 *loginLimiter
	dummy               string
	now                 func() time.Time
	OnMembershipRevoked func(context.Context, string, string) error
}

func NewService(db *sql.DB, cfg Config) *Service {
	if cfg.PasswordParams.SaltLen == 0 {
		cfg.PasswordParams = DefaultPasswordParams
	}
	s := &Service{
		store: NewStore(db),
		db:    db,
		cfg:   cfg,
		lim:   newLoginLimiter(cfg.RateWindow, cfg.RateMaxAccount, cfg.RateMaxIP),
		now:   func() time.Time { return time.Now().UTC() },
	}
	s.dummy = dummyHash(cfg.PasswordParams)
	return s
}

func (s *Service) Config() Config { return s.cfg }
func (s *Service) Store() *Store  { return s.store }

func newID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err) // CSPRNG failure is unrecoverable
	}
	return hex.EncodeToString(b)
}

// newToken returns a raw token with 256 bits of entropy (base64url).
func newToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func digestOf(raw string) string {
	h := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(h[:])
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// Authenticated bundles what a successful authentication returns: the
// principal fields plus the raw session/CSRF tokens (session raw goes
// only into the HttpOnly cookie; CSRF raw only into the login response
// body for in-memory JS use). Raw values are never persisted.
type Authenticated struct {
	UserID        string
	LoginName     string
	HouseholdID   string
	HouseholdName string
	MembershipID  string
	Role          string
	SessionID     string
	SessionRaw    string
	CSRFraw       string
	ExpiresAt     time.Time // absolute session expiry
}

func (a Authenticated) principal() *Principal {
	return &Principal{
		UserID: a.UserID, LoginName: a.LoginName,
		HouseholdID: a.HouseholdID, HouseholdName: a.HouseholdName,
		MembershipID: a.MembershipID, Role: a.Role, SessionID: a.SessionID,
	}
}

type sessionSpec struct {
	userID, membershipID, householdID string
	userAgent, ip                     string
}

// createSessionTx inserts a session row inside tx and returns raw tokens.
func (s *Service) createSessionTx(ctx context.Context, ex executor, spec sessionSpec, now time.Time) (Authenticated, error) {
	raw, err := newToken()
	if err != nil {
		return Authenticated{}, err
	}
	csrf, err := newToken()
	if err != nil {
		return Authenticated{}, err
	}
	row := sessionRow{
		ID: newID(), TokenDigest: digestOf(raw), CSRFDigest: digestOf(csrf),
		UserID: spec.userID, MembershipID: spec.membershipID, HouseholdID: spec.householdID,
		CreatedAt: now, LastSeenAt: now,
		IdleExpiresAt:     now.Add(s.cfg.SessionIdleTTL),
		AbsoluteExpiresAt: now.Add(s.cfg.SessionAbsoluteTTL),
	}
	if err := s.store.insertSession(ctx, ex, row, truncate(spec.userAgent, 256), spec.ip); err != nil {
		return Authenticated{}, err
	}
	return Authenticated{
		UserID: spec.userID, MembershipID: spec.membershipID, HouseholdID: spec.householdID,
		SessionID: row.ID, SessionRaw: raw, CSRFraw: csrf,
		ExpiresAt: row.AbsoluteExpiresAt,
	}, nil
}

// fillPrincipalFields loads display fields (login, household name, role).
func (s *Service) fillPrincipalFields(ctx context.Context, ex executor, a *Authenticated) error {
	m, h, err := s.store.activeMembershipForUser(ctx, ex, a.UserID)
	if err != nil {
		return err
	}
	a.LoginName = m.LoginName
	a.HouseholdID = h.ID
	a.HouseholdName = h.Name
	a.MembershipID = m.ID
	a.Role = m.Role
	return nil
}

// --- Bootstrap (CLI only; never exposed over HTTP) ---

// Bootstrap creates the first user + household + owner membership
// atomically, refusing when any user or household already exists.
func (s *Service) Bootstrap(ctx context.Context, loginName, householdName, password string) (userID, householdID string, err error) {
	login := NormalizeLogin(loginName)
	if err := ValidateLogin(login); err != nil {
		return "", "", fmt.Errorf("%w: %v", ErrValidation, err)
	}
	if err := ValidatePasswordPolicy(password); err != nil {
		return "", "", fmt.Errorf("%w: %v", ErrValidation, err)
	}
	householdName = strings.TrimSpace(householdName)
	if householdName == "" {
		householdName = "Household"
	}
	if len([]rune(householdName)) > 128 {
		return "", "", fmt.Errorf("%w: household name too long", ErrValidation)
	}
	hash, err := HashPassword(password, s.cfg.PasswordParams)
	if err != nil {
		return "", "", err
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback() //nolint:errcheck
	var users, households int
	if err := tx.QueryRowContext(ctx,
		`SELECT (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM households)`).Scan(&users, &households); err != nil {
		return "", "", err
	}
	if users > 0 || households > 0 {
		return "", "", ErrBootstrapRefused
	}
	userID, householdID = newID(), newID()
	membershipID := newID()
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO users (id, login_name, password_hash, password_algo, state, created_at, updated_at)
		 VALUES (?, ?, ?, 'argon2id', 'active', ?, ?)`, userID, login, hash, fmtT(now), fmtT(now)); err != nil {
		return "", "", err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO households (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`,
		householdID, householdName, fmtT(now), fmtT(now)); err != nil {
		return "", "", err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
		 VALUES (?, ?, ?, 'owner', 'active', ?, ?)`, membershipID, userID, householdID, fmtT(now), fmtT(now)); err != nil {
		return "", "", err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventBootstrap, SubjectUserID: userID, HouseholdID: householdID, MembershipID: membershipID,
		Details: map[string]string{"role": RoleOwner}, CreatedAt: now,
	}); err != nil {
		return "", "", err
	}
	if err := tx.Commit(); err != nil {
		if isUniqueViolation(err) {
			return "", "", ErrBootstrapRefused
		}
		return "", "", err
	}
	return userID, householdID, nil
}

// AdminResetPassword is the emergency host-local CLI recovery: sets a new
// password for an existing user and revokes all of their sessions.
func (s *Service) AdminResetPassword(ctx context.Context, loginName, newPassword string) error {
	if err := ValidatePasswordPolicy(newPassword); err != nil {
		return fmt.Errorf("%w: %v", ErrValidation, err)
	}
	hash, err := HashPassword(newPassword, s.cfg.PasswordParams)
	if err != nil {
		return err
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	user, err := s.store.userByLogin(ctx, tx, NormalizeLogin(loginName))
	if err != nil {
		if errors.Is(err, errNoRows) {
			return ErrNotFound
		}
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, hash, fmtT(now), user.ID); err != nil {
		return err
	}
	if _, err := s.store.revokeUserSessions(ctx, tx, user.ID, "admin_password_reset", "", now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE password_recovery_tokens SET revoked_at = ? WHERE user_id = ? AND redeemed_at IS NULL AND revoked_at IS NULL`,
		fmtT(now), user.ID); err != nil {
		return err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventAdminPwReset, ActorUserID: user.ID, SubjectUserID: user.ID,
		Details: map[string]string{"via": "cli"}, CreatedAt: now,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

// --- Login / logout ---

type LoginRequest struct {
	LoginName string
	Password  string
	UserAgent string
	IP        string
}

// Login authenticates and creates a fresh session. All credential failures
// return the same generic ErrInvalidCredentials.
func (s *Service) Login(ctx context.Context, req LoginRequest) (Authenticated, error) {
	now := s.now()
	login := NormalizeLogin(req.LoginName)
	if blocked, retryAfter := s.lim.blocked(login, req.IP, now); blocked {
		return Authenticated{}, &RateLimitError{RetryAfter: retryAfter}
	}
	fail := func(subjectID, reason string) (Authenticated, error) {
		s.lim.recordFailure(login, req.IP, now)
		_ = s.store.insertAudit(ctx, s.db, auditEvent{
			Type: EventLoginFailed, SubjectUserID: subjectID, IP: req.IP,
			Details: map[string]string{"reason": reason}, CreatedAt: now,
		})
		return Authenticated{}, ErrInvalidCredentials
	}
	user, err := s.store.userByLogin(ctx, s.db, login)
	if err != nil {
		if errors.Is(err, errNoRows) {
			_ = VerifyPassword(req.Password, s.dummy) // timing equalization
			return fail("", "unknown_login")
		}
		return Authenticated{}, err
	}
	ok := VerifyPassword(req.Password, user.PasswordHash)
	if user.State != UserActive {
		return fail(user.ID, "disabled")
	}
	if !ok {
		return fail(user.ID, "wrong_password")
	}
	// Authenticated password: open the write transaction.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Authenticated{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	m, h, err := s.store.activeMembershipForUser(ctx, tx, user.ID)
	if err != nil {
		if errors.Is(err, errNoRows) {
			// Roll back first: fail() audits via the pool's single
			// connection, which the open tx currently holds.
			_ = tx.Rollback()
			return fail(user.ID, "no_membership")
		}
		return Authenticated{}, err
	}
	auth, err := s.createSessionTx(ctx, tx, sessionSpec{
		userID: user.ID, membershipID: m.ID, householdID: h.ID,
		userAgent: req.UserAgent, ip: req.IP,
	}, now)
	if err != nil {
		return Authenticated{}, err
	}
	auth.LoginName, auth.HouseholdName, auth.Role = m.LoginName, h.Name, m.Role
	auth.MembershipID, auth.HouseholdID = m.ID, h.ID
	if NeedsRehash(user.PasswordHash, s.cfg.PasswordParams) {
		newHash, err := HashPassword(req.Password, s.cfg.PasswordParams)
		if err != nil {
			return Authenticated{}, err
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, newHash, fmtT(now), user.ID); err != nil {
			return Authenticated{}, err
		}
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventLoginSuccess, ActorUserID: user.ID, SubjectUserID: user.ID,
		HouseholdID: h.ID, MembershipID: m.ID, SessionID: auth.SessionID, IP: req.IP,
		CreatedAt: now,
	}); err != nil {
		return Authenticated{}, err
	}
	if err := tx.Commit(); err != nil {
		return Authenticated{}, err
	}
	_, _ = s.store.deleteExpiredSessions(ctx, now) // lazy sweep, best-effort
	s.lim.recordSuccess(login)
	return auth, nil
}

// Logout revokes the current session immediately.
func (s *Service) Logout(ctx context.Context, p *Principal, ip string) error {
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.store.revokeSession(ctx, tx, p.SessionID, "logout", now); err != nil {
		return err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventLogout, ActorUserID: p.UserID, SubjectUserID: p.UserID,
		HouseholdID: p.HouseholdID, MembershipID: p.MembershipID, SessionID: p.SessionID, IP: ip, CreatedAt: now,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

// ListSessions returns the principal's non-revoked sessions, newest first.
func (s *Service) ListSessions(ctx context.Context, p *Principal) ([]SessionInfo, error) {
	return s.store.listUserSessions(ctx, p.UserID)
}

// RevokeSession revokes one of the principal's active sessions and writes a
// payload-free audit event in the same transaction. Sessions owned by another
// user are indistinguishable from missing sessions.
func (s *Service) RevokeSession(ctx context.Context, p *Principal, sessionID, ip string) error {
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	revoked, err := s.store.revokeOwnedSessionTx(ctx, tx, p.UserID, sessionID, "user_revoke", now)
	if err != nil {
		return err
	}
	if !revoked {
		return ErrNotFound
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventSessionsRevoked, ActorUserID: p.UserID, SubjectUserID: p.UserID,
		HouseholdID: p.HouseholdID, MembershipID: p.MembershipID, SessionID: sessionID, IP: ip,
		Details: map[string]string{"reason": "user_revoke"}, CreatedAt: now,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

// ChangePassword verifies the current password, sets a new one, revokes
// all other sessions and rotates the current session token.
func (s *Service) ChangePassword(ctx context.Context, p *Principal, currentPW, newPW, userAgent, ip string) (Authenticated, error) {
	if err := ValidatePasswordPolicy(newPW); err != nil {
		return Authenticated{}, fmt.Errorf("%w: %v", ErrValidation, err)
	}
	now := s.now()
	user, err := s.store.userByLogin(ctx, s.db, p.LoginName)
	if err != nil {
		return Authenticated{}, ErrInvalidCredentials
	}
	if !VerifyPassword(currentPW, user.PasswordHash) {
		return Authenticated{}, ErrInvalidCredentials
	}
	hash, err := HashPassword(newPW, s.cfg.PasswordParams)
	if err != nil {
		return Authenticated{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Authenticated{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, hash, fmtT(now), user.ID); err != nil {
		return Authenticated{}, err
	}
	if _, err := s.store.revokeUserSessions(ctx, tx, user.ID, "password_changed", p.SessionID, now); err != nil {
		return Authenticated{}, err
	}
	if err := s.store.revokeSession(ctx, tx, p.SessionID, "rotation", now); err != nil {
		return Authenticated{}, err
	}
	auth, err := s.createSessionTx(ctx, tx, sessionSpec{
		userID: user.ID, membershipID: p.MembershipID, householdID: p.HouseholdID, userAgent: userAgent, ip: ip,
	}, now)
	if err != nil {
		return Authenticated{}, err
	}
	if err := s.fillPrincipalFields(ctx, tx, &auth); err != nil {
		return Authenticated{}, err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventPasswordChanged, ActorUserID: user.ID, SubjectUserID: user.ID,
		HouseholdID: p.HouseholdID, MembershipID: p.MembershipID, SessionID: auth.SessionID, IP: ip, CreatedAt: now,
	}); err != nil {
		return Authenticated{}, err
	}
	if err := tx.Commit(); err != nil {
		return Authenticated{}, err
	}
	return auth, nil
}

// CleanupExpiredSessions deletes expired session rows (single statement,
// no long transaction). Safe to call lazily and at startup.
func (s *Service) CleanupExpiredSessions(ctx context.Context) error {
	_, err := s.store.deleteExpiredSessions(ctx, s.now())
	return err
}

// RotateCSRF issues a fresh CSRF token for the session (the previous one
// stops working) and returns its raw value.
func (s *Service) RotateCSRF(ctx context.Context, p *Principal) (string, error) {
	raw, err := newToken()
	if err != nil {
		return "", err
	}
	if err := s.store.setSessionCSRF(ctx, p.SessionID, digestOf(raw)); err != nil {
		return "", err
	}
	return raw, nil
}
