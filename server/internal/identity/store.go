package identity

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

// Roles (household-administrative only — see package doc).
const (
	RoleOwner  = "owner"
	RoleMember = "member"
)

// Account / membership states.
const (
	UserActive   = "active"
	UserDisabled = "disabled"

	MemberActive  = "active"
	MemberRevoked = "revoked"

	InvitePending  = "pending"
	InviteRedeemed = "redeemed"
	InviteRevoked  = "revoked"
)

// Audit event types (AUTHENTICATION_AND_SESSIONS §12).
const (
	EventBootstrap        = "admin_bootstrap"
	EventLoginSuccess     = "login_success"
	EventLoginFailed      = "login_failed"
	EventLogout           = "logout"
	EventSessionsRevoked  = "sessions_revoked"
	EventPasswordChanged  = "password_changed"
	EventRecoveryIssued   = "recovery_issued"
	EventRecoveryRedeemed = "recovery_redeemed"
	EventAdminPwReset     = "admin_password_reset"
	EventInviteCreated    = "invitation_created"
	EventInviteAccepted   = "invitation_accepted"
	EventInviteRevoked    = "invitation_revoked"
	EventMemberRevoked    = "membership_revoked"
)

type User struct {
	ID           string
	LoginName    string
	PasswordHash string
	State        string
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

type Household struct {
	ID        string
	Name      string
	CreatedAt time.Time
	UpdatedAt time.Time
}

type Membership struct {
	ID          string
	UserID      string
	LoginName   string // joined, for listings
	HouseholdID string
	Role        string
	State       string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	RevokedAt   *time.Time
}

type Invitation struct {
	ID          string
	HouseholdID string
	CreatedBy   string
	State       string
	CreatedAt   time.Time
	ExpiresAt   time.Time
	RedeemedAt  *time.Time
	RevokedAt   *time.Time
}

type sessionRow struct {
	ID                     string
	TokenDigest            string
	CSRFDigest             string
	UserID                 string
	MembershipID           string
	HouseholdID            string
	CreatedAt              time.Time
	LastSeenAt             time.Time
	IdleExpiresAt          time.Time
	AbsoluteExpiresAt      time.Time
	RevokedAt              *time.Time
	TokenRotatedAt         time.Time
	PreviousTokenDigest    *string
	PreviousTokenExpiresAt *time.Time
	UserLogin              string
	UserState              string
	MemberRole             string
	MemberState            string
	HouseholdName          string
}

// SessionInfo is the safe, owner-scoped projection used by the session
// management API. It deliberately excludes token and CSRF digests.
type SessionInfo struct {
	ID                string
	UserAgent         string
	IPAddress         string
	CreatedAt         time.Time
	LastSeenAt        time.Time
	IdleExpiresAt     time.Time
	AbsoluteExpiresAt time.Time
}

// executor abstracts *sql.DB and *sql.Tx for transactional helpers.
type executor interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

type Store struct{ db *sql.DB }

func NewStore(db *sql.DB) *Store { return &Store{db: db} }

func fmtT(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func parseT(s string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

func parseTOpt(s sql.NullString) (*time.Time, error) {
	if !s.Valid {
		return nil, nil
	}
	t, err := parseT(s.String)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

var errNoRows = sql.ErrNoRows

func (s *Store) userByLogin(ctx context.Context, ex executor, login string) (User, error) {
	var u User
	var ca, ua string
	err := ex.QueryRowContext(ctx,
		`SELECT id, login_name, password_hash, state, created_at, updated_at FROM users WHERE login_name = ?`, login,
	).Scan(&u.ID, &u.LoginName, &u.PasswordHash, &u.State, &ca, &ua)
	if err != nil {
		return User{}, err
	}
	if u.CreatedAt, err = parseT(ca); err != nil {
		return User{}, err
	}
	if u.UpdatedAt, err = parseT(ua); err != nil {
		return User{}, err
	}
	return u, nil
}

// activeMembershipForUser returns the user's earliest active membership
// joined with household/user fields (session context for v1 single-
// household users; multi-household switching is a future milestone).
func (s *Store) activeMembershipForUser(ctx context.Context, ex executor, userID string) (Membership, Household, error) {
	var m Membership
	var h Household
	var mca, mua, hca, hua string
	var revoked sql.NullString
	err := ex.QueryRowContext(ctx, `
		SELECT m.id, m.user_id, u.login_name, m.household_id, m.role, m.state,
		       m.created_at, m.updated_at, m.revoked_at,
		       h.id, h.name, h.created_at, h.updated_at
		FROM household_memberships m
		JOIN users u ON u.id = m.user_id
		JOIN households h ON h.id = m.household_id
		WHERE m.user_id = ? AND m.state = 'active'
		ORDER BY m.created_at, m.id LIMIT 1`, userID,
	).Scan(&m.ID, &m.UserID, &m.LoginName, &m.HouseholdID, &m.Role, &m.State,
		&mca, &mua, &revoked, &h.ID, &h.Name, &hca, &hua)
	if err != nil {
		return Membership{}, Household{}, err
	}
	if m.CreatedAt, err = parseT(mca); err != nil {
		return Membership{}, Household{}, err
	}
	if m.UpdatedAt, err = parseT(mua); err != nil {
		return Membership{}, Household{}, err
	}
	if m.RevokedAt, err = parseTOpt(revoked); err != nil {
		return Membership{}, Household{}, err
	}
	if h.CreatedAt, err = parseT(hca); err != nil {
		return Membership{}, Household{}, err
	}
	if h.UpdatedAt, err = parseT(hua); err != nil {
		return Membership{}, Household{}, err
	}
	return m, h, nil
}

func (s *Store) sessionByDigest(ctx context.Context, digest string) (sessionRow, error) {
	var r sessionRow
	var ca, ls, ie, ae string
	var revoked, prevDigest, prevExpires, rotated sql.NullString
	err := s.db.QueryRowContext(ctx, `
		SELECT s.id, s.token_digest, s.csrf_digest, s.user_id, s.membership_id, s.household_id,
		       s.created_at, s.last_seen_at, s.idle_expires_at, s.absolute_expires_at, s.revoked_at,
		       s.token_rotated_at, s.previous_token_digest, s.previous_token_expires_at,
		       u.login_name, u.state, m.role, m.state, h.name
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		JOIN household_memberships m ON m.id = s.membership_id
		JOIN households h ON h.id = s.household_id
		WHERE s.token_digest = ? OR s.previous_token_digest = ?`, digest, digest,
	).Scan(&r.ID, &r.TokenDigest, &r.CSRFDigest, &r.UserID, &r.MembershipID, &r.HouseholdID,
		&ca, &ls, &ie, &ae, &revoked, &rotated, &prevDigest, &prevExpires,
		&r.UserLogin, &r.UserState, &r.MemberRole, &r.MemberState, &r.HouseholdName)
	if err != nil {
		return sessionRow{}, err
	}
	for _, p := range []struct {
		s *string
		d *time.Time
	}{{&ca, &r.CreatedAt}, {&ls, &r.LastSeenAt}, {&ie, &r.IdleExpiresAt}, {&ae, &r.AbsoluteExpiresAt}} {
		t, err := parseT(*p.s)
		if err != nil {
			return sessionRow{}, err
		}
		*p.d = t
	}
	if r.RevokedAt, err = parseTOpt(revoked); err != nil {
		return sessionRow{}, err
	}
	if rotated.Valid {
		if r.TokenRotatedAt, err = parseT(rotated.String); err != nil {
			return sessionRow{}, err
		}
	} else {
		r.TokenRotatedAt = r.CreatedAt
	}
	if prevDigest.Valid {
		v := prevDigest.String
		r.PreviousTokenDigest = &v
	}
	if r.PreviousTokenExpiresAt, err = parseTOpt(prevExpires); err != nil {
		return sessionRow{}, err
	}
	return r, nil
}

func (s *Store) touchSession(ctx context.Context, id string, lastSeen, idleExpires time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ? AND revoked_at IS NULL`,
		fmtT(lastSeen), fmtT(idleExpires), id)
	return err
}

func (s *Store) listUserSessions(ctx context.Context, userID string) ([]SessionInfo, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id,
		       COALESCE(user_agent, ''), COALESCE(ip_address, ''),
		       created_at, last_seen_at, idle_expires_at, absolute_expires_at
		FROM sessions
		WHERE user_id = ? AND revoked_at IS NULL
		ORDER BY created_at DESC, id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SessionInfo{}
	for rows.Next() {
		var info SessionInfo
		var ca, ls, ie, ae string
		if err := rows.Scan(&info.ID, &info.UserAgent, &info.IPAddress, &ca, &ls, &ie, &ae); err != nil {
			return nil, err
		}
		if info.CreatedAt, err = parseT(ca); err != nil {
			return nil, err
		}
		if info.LastSeenAt, err = parseT(ls); err != nil {
			return nil, err
		}
		if info.IdleExpiresAt, err = parseT(ie); err != nil {
			return nil, err
		}
		if info.AbsoluteExpiresAt, err = parseT(ae); err != nil {
			return nil, err
		}
		out = append(out, info)
	}
	return out, rows.Err()
}

// rotateSessionToken atomically replaces the current digest only if it still
// matches oldDigest. The old digest remains valid until graceUntil so
// concurrent requests and other tabs carrying it do not fail with 401.
// The boolean reports whether this caller won the rotation.
func (s *Store) rotateSessionToken(ctx context.Context, id, oldDigest, newDigest string, now, graceUntil time.Time) (bool, error) {
	res, err := s.db.ExecContext(ctx,
		`UPDATE sessions
		 SET previous_token_digest = token_digest,
		     previous_token_expires_at = ?,
		     token_digest = ?,
		     token_rotated_at = ?
		 WHERE id = ? AND token_digest = ? AND revoked_at IS NULL`,
		fmtT(graceUntil), newDigest, fmtT(now), id, oldDigest)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Store) setSessionCSRF(ctx context.Context, id, digest string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE sessions SET csrf_digest = ? WHERE id = ? AND revoked_at IS NULL`, digest, id)
	return err
}

func (s *Store) revokeSession(ctx context.Context, ex executor, id, reason string, now time.Time) error {
	_, err := ex.ExecContext(ctx,
		`UPDATE sessions SET revoked_at = ?, revoke_reason = ? WHERE id = ? AND revoked_at IS NULL`,
		fmtT(now), reason, id)
	return err
}

func (s *Store) revokeOwnedSession(ctx context.Context, userID, sessionID, reason string, now time.Time) (bool, error) {
	return s.revokeOwnedSessionTx(ctx, s.db, userID, sessionID, reason, now)
}

func (s *Store) revokeOwnedSessionTx(ctx context.Context, ex executor, userID, sessionID, reason string, now time.Time) (bool, error) {
	res, err := ex.ExecContext(ctx,
		`UPDATE sessions SET revoked_at = ?, revoke_reason = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
		fmtT(now), reason, sessionID, userID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Store) revokeUserSessions(ctx context.Context, ex executor, userID, reason string, exceptSessionID string, now time.Time) (int64, error) {
	res, err := ex.ExecContext(ctx,
		`UPDATE sessions SET revoked_at = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL AND id <> ?`,
		fmtT(now), reason, userID, exceptSessionID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) revokeMembershipSessions(ctx context.Context, ex executor, userID, householdID, reason string, now time.Time) error {
	_, err := ex.ExecContext(ctx,
		`UPDATE sessions SET revoked_at = ?, revoke_reason = ? WHERE user_id = ? AND household_id = ? AND revoked_at IS NULL`,
		fmtT(now), reason, userID, householdID)
	return err
}

func (s *Store) insertSession(ctx context.Context, ex executor, row sessionRow, ua, ip string) error {
	var uaArg, ipArg any
	if ua != "" {
		uaArg = ua
	}
	if ip != "" {
		ipArg = ip
	}
	rotated := row.TokenRotatedAt
	if rotated.IsZero() {
		rotated = row.CreatedAt
	}
	_, err := ex.ExecContext(ctx, `
		INSERT INTO sessions (id, token_digest, csrf_digest, user_id, membership_id, household_id,
			created_at, last_seen_at, idle_expires_at, absolute_expires_at, token_rotated_at, user_agent, ip_address)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		row.ID, row.TokenDigest, row.CSRFDigest, row.UserID, row.MembershipID, row.HouseholdID,
		fmtT(row.CreatedAt), fmtT(row.LastSeenAt), fmtT(row.IdleExpiresAt), fmtT(row.AbsoluteExpiresAt), fmtT(rotated), uaArg, ipArg)
	return err
}

func (s *Store) deleteExpiredSessions(ctx context.Context, now time.Time) (int64, error) {
	res, err := s.db.ExecContext(ctx,
		`DELETE FROM sessions WHERE absolute_expires_at < ? OR idle_expires_at < ?`, fmtT(now), fmtT(now))
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

type auditEvent struct {
	Type          string
	ActorUserID   string
	SubjectUserID string
	HouseholdID   string
	MembershipID  string
	SessionID     string
	IP            string
	Details       map[string]string
	CreatedAt     time.Time
}

func (s *Store) insertAudit(ctx context.Context, ex executor, ev auditEvent) error {
	details := ev.Details
	if details == nil {
		details = map[string]string{}
	}
	b, err := json.Marshal(details)
	if err != nil {
		return err
	}
	nullIfEmpty := func(v string) any {
		if v == "" {
			return nil
		}
		return v
	}
	_, err = ex.ExecContext(ctx, `
		INSERT INTO audit_events (id, event_type, actor_user_id, subject_user_id, household_id,
			membership_id, session_id, ip_address, details, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		newID(), ev.Type, nullIfEmpty(ev.ActorUserID), nullIfEmpty(ev.SubjectUserID),
		nullIfEmpty(ev.HouseholdID), nullIfEmpty(ev.MembershipID), nullIfEmpty(ev.SessionID),
		nullIfEmpty(ev.IP), string(b), fmtT(ev.CreatedAt))
	return err
}

func (s *Store) countUsersAndHouseholds(ctx context.Context) (users, households int, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM households)`).
		Scan(&users, &households)
	return users, households, err
}

func (s *Store) invitationByDigest(ctx context.Context, ex executor, digest string) (Invitation, error) {
	var inv Invitation
	var ca, ea string
	var redeemed, revoked sql.NullString
	err := ex.QueryRowContext(ctx, `
		SELECT id, household_id, created_by, state, created_at, expires_at, redeemed_at, revoked_at
		FROM invitations WHERE token_digest = ?`, digest,
	).Scan(&inv.ID, &inv.HouseholdID, &inv.CreatedBy, &inv.State, &ca, &ea, &redeemed, &revoked)
	if err != nil {
		return Invitation{}, err
	}
	if inv.CreatedAt, err = parseT(ca); err != nil {
		return Invitation{}, err
	}
	if inv.ExpiresAt, err = parseT(ea); err != nil {
		return Invitation{}, err
	}
	if inv.RedeemedAt, err = parseTOpt(redeemed); err != nil {
		return Invitation{}, err
	}
	if inv.RevokedAt, err = parseTOpt(revoked); err != nil {
		return Invitation{}, err
	}
	return inv, nil
}

type recoveryRow struct {
	ID          string
	UserID      string
	HouseholdID string
	CreatedBy   string
	State       string // derived: pending | redeemed | revoked
	ExpiresAt   time.Time
}

func (s *Store) recoveryByDigest(ctx context.Context, ex executor, digest string) (recoveryRow, error) {
	var r recoveryRow
	var ea string
	var redeemed, revoked sql.NullString
	err := ex.QueryRowContext(ctx, `
		SELECT id, user_id, household_id, created_by, expires_at, redeemed_at, revoked_at
		FROM password_recovery_tokens WHERE token_digest = ?`, digest,
	).Scan(&r.ID, &r.UserID, &r.HouseholdID, &r.CreatedBy, &ea, &redeemed, &revoked)
	if err != nil {
		return recoveryRow{}, err
	}
	if r.ExpiresAt, err = parseT(ea); err != nil {
		return recoveryRow{}, err
	}
	switch {
	case redeemed.Valid:
		r.State = "redeemed"
	case revoked.Valid:
		r.State = "revoked"
	default:
		r.State = "pending"
	}
	return r, nil
}

func isUniqueViolation(err error) bool {
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "unique constraint failed")
}
