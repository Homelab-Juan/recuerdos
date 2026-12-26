package identity

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// --- Invitations ---

// CreateInvitation issues a single-use invitation token for the caller's
// household. The raw token is returned exactly once; only its digest is
// stored. Caller must be an active owner (enforced here and by middleware).
func (s *Service) CreateInvitation(ctx context.Context, p *Principal, userAgent, ip string) (inv Invitation, rawToken string, err error) {
	if p.Role != RoleOwner {
		return Invitation{}, "", ErrForbidden
	}
	raw, err := newToken()
	if err != nil {
		return Invitation{}, "", err
	}
	now := s.now()
	inv = Invitation{
		ID: newID(), HouseholdID: p.HouseholdID, CreatedBy: p.UserID,
		State: InvitePending, CreatedAt: now, ExpiresAt: now.Add(s.cfg.InvitationTTL),
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Invitation{}, "", err
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO invitations (id, household_id, created_by, token_digest, state, created_at, expires_at)
		VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
		inv.ID, inv.HouseholdID, inv.CreatedBy, digestOf(raw), fmtT(now), fmtT(inv.ExpiresAt)); err != nil {
		return Invitation{}, "", err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventInviteCreated, ActorUserID: p.UserID, SubjectUserID: p.UserID,
		HouseholdID: p.HouseholdID, MembershipID: p.MembershipID, IP: ip,
		Details: map[string]string{"invitationId": inv.ID}, CreatedAt: now,
	}); err != nil {
		return Invitation{}, "", err
	}
	if err := tx.Commit(); err != nil {
		return Invitation{}, "", err
	}
	return inv, raw, nil
}

// ListInvitations returns the household's invitations (owner only).
func (s *Service) ListInvitations(ctx context.Context, p *Principal) ([]Invitation, error) {
	if p.Role != RoleOwner {
		return nil, ErrForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, household_id, created_by, state, created_at, expires_at, redeemed_at, revoked_at
		FROM invitations WHERE household_id = ? ORDER BY created_at DESC, id`, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Invitation{}
	for rows.Next() {
		var inv Invitation
		var ca, ea string
		var redeemed, revoked sql.NullString
		if err := rows.Scan(&inv.ID, &inv.HouseholdID, &inv.CreatedBy, &inv.State, &ca, &ea, &redeemed, &revoked); err != nil {
			return nil, err
		}
		if inv.CreatedAt, err = parseT(ca); err != nil {
			return nil, err
		}
		if inv.ExpiresAt, err = parseT(ea); err != nil {
			return nil, err
		}
		if inv.RedeemedAt, err = parseTOpt(redeemed); err != nil {
			return nil, err
		}
		if inv.RevokedAt, err = parseTOpt(revoked); err != nil {
			return nil, err
		}
		// Report expired pending invites as expired (state stays pending
		// in storage; expiry is derived, never a redemption path).
		if inv.State == InvitePending && s.now().After(inv.ExpiresAt) {
			inv.State = "expired"
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

// RevokeInvitation revokes a pending invitation in the caller's household.
// Unknown ids are indistinguishable from other households' ids (404).
func (s *Service) RevokeInvitation(ctx context.Context, p *Principal, invitationID, ip string) error {
	if p.Role != RoleOwner {
		return ErrForbidden
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	var state string
	err = tx.QueryRowContext(ctx,
		`SELECT state FROM invitations WHERE id = ? AND household_id = ?`, invitationID, p.HouseholdID).Scan(&state)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return ErrNotFound
		}
		return err
	}
	if state == InviteRedeemed {
		return ErrInvalidState
	}
	if state == InvitePending {
		if _, err := tx.ExecContext(ctx,
			`UPDATE invitations SET state = 'revoked', revoked_at = ? WHERE id = ? AND state = 'pending'`,
			fmtT(now), invitationID); err != nil {
			return err
		}
		if err := s.store.insertAudit(ctx, tx, auditEvent{
			Type: EventInviteRevoked, ActorUserID: p.UserID, SubjectUserID: p.UserID,
			HouseholdID: p.HouseholdID, MembershipID: p.MembershipID, IP: ip,
			Details: map[string]string{"invitationId": invitationID}, CreatedAt: now,
		}); err != nil {
			return err
		}
	}
	return tx.Commit() // already-revoked is idempotent success
}

// AcceptInvitationInput covers both modes: unauthenticated (token + new
// login/password) and authenticated (token only; LoginName/Password
// ignored when Principal is set).
type AcceptInvitationInput struct {
	Token     string
	LoginName string
	Password  string
	Principal *Principal // nil when unauthenticated
	UserAgent string
	IP        string
}

// AcceptInvitation atomically validates the token, creates or associates
// the user, creates/reactivates membership, consumes the single-use
// token, creates a session and audits — all-or-nothing. Concurrent or
// repeated acceptance cannot double-redeem (state re-checked inside the
// write transaction; single connection serializes writers in-process).
func (s *Service) AcceptInvitation(ctx context.Context, in AcceptInvitationInput) (Authenticated, error) {
	token := strings.TrimSpace(in.Token)
	if token == "" {
		return Authenticated{}, ErrInvalidInvitation
	}
	digest := digestOf(token)
	now := s.now()

	var newHash string
	login := NormalizeLogin(in.LoginName)
	if in.Principal == nil {
		if err := ValidateLogin(login); err != nil {
			return Authenticated{}, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		if err := ValidatePasswordPolicy(in.Password); err != nil {
			return Authenticated{}, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		h, err := HashPassword(in.Password, s.cfg.PasswordParams)
		if err != nil {
			return Authenticated{}, err
		}
		newHash = h
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Authenticated{}, err
	}
	defer tx.Rollback() //nolint:errcheck

	inv, err := s.store.invitationByDigest(ctx, tx, digest)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return Authenticated{}, ErrInvalidInvitation
		}
		return Authenticated{}, err
	}
	if inv.State != InvitePending || now.After(inv.ExpiresAt) {
		return Authenticated{}, ErrInvalidInvitation
	}

	var userID, membershipID string
	var userCreated bool
	if in.Principal != nil {
		userID = in.Principal.UserID
	} else {
		userID = newID()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO users (id, login_name, password_hash, password_algo, state, created_at, updated_at)
			 VALUES (?, ?, ?, 'argon2id', 'active', ?, ?)`, userID, login, newHash, fmtT(now), fmtT(now)); err != nil {
			if isUniqueViolation(err) {
				return Authenticated{}, ErrLoginTaken
			}
			return Authenticated{}, err
		}
		userCreated = true
	}

	// Membership: reactivate a revoked row for the same user+household,
	// reject a second active membership, else create as member.
	var existingID, existingState, existingRole string
	err = tx.QueryRowContext(ctx,
		`SELECT id, state, role FROM household_memberships WHERE user_id = ? AND household_id = ?`,
		userID, inv.HouseholdID).Scan(&existingID, &existingState, &existingRole)
	switch {
	case err == nil:
		if existingState == MemberActive {
			return Authenticated{}, ErrAlreadyMember
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE household_memberships SET state = 'active', role = 'member', revoked_at = NULL, updated_at = ? WHERE id = ?`,
			fmtT(now), existingID); err != nil {
			return Authenticated{}, err
		}
		membershipID = existingID
	case errors.Is(err, errNoRows):
		membershipID = newID()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
			 VALUES (?, ?, ?, 'member', 'active', ?, ?)`,
			membershipID, userID, inv.HouseholdID, fmtT(now), fmtT(now)); err != nil {
			if isUniqueViolation(err) {
				return Authenticated{}, ErrAlreadyMember
			}
			return Authenticated{}, err
		}
	default:
		return Authenticated{}, err
	}

	res, err := tx.ExecContext(ctx,
		`UPDATE invitations SET state = 'redeemed', redeemed_at = ?, redeemed_by_user_id = ?
		 WHERE id = ? AND state = 'pending'`, fmtT(now), userID, inv.ID)
	if err != nil {
		return Authenticated{}, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return Authenticated{}, ErrInvalidInvitation
	}

	// A pre-authenticated joiner keeps their old sessions (other
	// households); the new session's context is the joined household.
	auth, err := s.createSessionTx(ctx, tx, sessionSpec{
		userID: userID, membershipID: membershipID, householdID: inv.HouseholdID,
		userAgent: in.UserAgent, ip: in.IP,
	}, now)
	if err != nil {
		return Authenticated{}, err
	}
	auth.LoginName = login
	if in.Principal != nil {
		auth.LoginName = in.Principal.LoginName
	}
	auth.HouseholdID = inv.HouseholdID
	auth.MembershipID = membershipID
	auth.Role = RoleMember
	// Household name for the response.
	var hName string
	if err := tx.QueryRowContext(ctx, `SELECT name FROM households WHERE id = ?`, inv.HouseholdID).Scan(&hName); err != nil {
		return Authenticated{}, err
	}
	auth.HouseholdName = hName

	details := map[string]string{"invitationId": inv.ID, "userCreated": fmt.Sprint(userCreated)}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventInviteAccepted, ActorUserID: userID, SubjectUserID: userID,
		HouseholdID: inv.HouseholdID, MembershipID: membershipID, SessionID: auth.SessionID, IP: in.IP,
		Details: details, CreatedAt: now,
	}); err != nil {
		return Authenticated{}, err
	}
	if err := tx.Commit(); err != nil {
		return Authenticated{}, err
	}
	return auth, nil
}

// --- Members ---

// ListMembers returns every membership of the caller's household
// (active and revoked, so owners can see revocation history).
func (s *Service) ListMembers(ctx context.Context, p *Principal) ([]Membership, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT m.id, m.user_id, u.login_name, m.household_id, m.role, m.state,
		       m.created_at, m.updated_at, m.revoked_at
		FROM household_memberships m JOIN users u ON u.id = m.user_id
		WHERE m.household_id = ? ORDER BY m.created_at, m.id`, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Membership{}
	for rows.Next() {
		var m Membership
		var ca, ua string
		var revoked sql.NullString
		if err := rows.Scan(&m.ID, &m.UserID, &m.LoginName, &m.HouseholdID, &m.Role, &m.State, &ca, &ua, &revoked); err != nil {
			return nil, err
		}
		if m.CreatedAt, err = parseT(ca); err != nil {
			return nil, err
		}
		if m.UpdatedAt, err = parseT(ua); err != nil {
			return nil, err
		}
		if m.RevokedAt, err = parseTOpt(revoked); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// GetHousehold returns the caller's household row.
func (s *Service) GetHousehold(ctx context.Context, p *Principal) (Household, error) {
	var h Household
	var ca, ua string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, name, created_at, updated_at FROM households WHERE id = ?`, p.HouseholdID).
		Scan(&h.ID, &h.Name, &ca, &ua)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return Household{}, ErrNotFound
		}
		return Household{}, err
	}
	if h.CreatedAt, err = parseT(ca); err != nil {
		return Household{}, err
	}
	if h.UpdatedAt, err = parseT(ua); err != nil {
		return Household{}, err
	}
	return h, nil
}

// RevokeMember revokes another active membership (owner only). It kills
// the target's sessions in this household immediately, never deletes the
// user or their data (U-4 disposition remains a future decision), and
// refuses self-revocation and revoking the last active owner.
func (s *Service) RevokeMember(ctx context.Context, p *Principal, membershipID, ip string) error {
	if p.Role != RoleOwner {
		return ErrForbidden
	}
	if membershipID == p.MembershipID {
		return ErrSelfRevoke
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	var targetUserID, targetRole, targetState string
	err = tx.QueryRowContext(ctx,
		`SELECT user_id, role, state FROM household_memberships WHERE id = ? AND household_id = ?`,
		membershipID, p.HouseholdID).Scan(&targetUserID, &targetRole, &targetState)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return ErrNotFound
		}
		return err
	}
	if targetState != MemberActive {
		return ErrInvalidState
	}
	if targetRole == RoleOwner {
		var owners int
		if err := tx.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM household_memberships WHERE household_id = ? AND role = 'owner' AND state = 'active'`,
			p.HouseholdID).Scan(&owners); err != nil {
			return err
		}
		if owners <= 1 {
			return ErrLastOwner
		}
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE household_memberships SET state = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ?`,
		fmtT(now), fmtT(now), membershipID); err != nil {
		return err
	}
	if err := s.store.revokeMembershipSessions(ctx, tx, targetUserID, p.HouseholdID, "membership_revoked", now); err != nil {
		return err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventMemberRevoked, ActorUserID: p.UserID, SubjectUserID: targetUserID,
		HouseholdID: p.HouseholdID, MembershipID: membershipID, IP: ip, CreatedAt: now,
	}); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if s.OnMembershipRevoked != nil {
		return s.OnMembershipRevoked(ctx, targetUserID, p.HouseholdID)
	}
	return nil
}

// --- Password recovery (owner-issued, single-use) ---

// IssueRecovery creates a single-use recovery token for another active
// member of the caller's household. Raw token returned once.
func (s *Service) IssueRecovery(ctx context.Context, p *Principal, membershipID, ip string) (raw string, expiresAt time.Time, err error) {
	if p.Role != RoleOwner {
		return "", time.Time{}, ErrForbidden
	}
	if membershipID == p.MembershipID {
		return "", time.Time{}, ErrInvalidTarget
	}
	now := s.now()
	raw, err = newToken()
	if err != nil {
		return "", time.Time{}, err
	}
	expiresAt = now.Add(s.cfg.RecoveryTTL)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", time.Time{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	var targetUserID, targetState string
	err = tx.QueryRowContext(ctx,
		`SELECT user_id, state FROM household_memberships WHERE id = ? AND household_id = ?`,
		membershipID, p.HouseholdID).Scan(&targetUserID, &targetState)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return "", time.Time{}, ErrNotFound
		}
		return "", time.Time{}, err
	}
	if targetState != MemberActive {
		return "", time.Time{}, ErrInvalidState
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO password_recovery_tokens (id, user_id, household_id, created_by, token_digest, created_at, expires_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newID(), targetUserID, p.HouseholdID, p.UserID, digestOf(raw), fmtT(now), fmtT(expiresAt)); err != nil {
		return "", time.Time{}, err
	}
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventRecoveryIssued, ActorUserID: p.UserID, SubjectUserID: targetUserID,
		HouseholdID: p.HouseholdID, MembershipID: membershipID, IP: ip, CreatedAt: now,
	}); err != nil {
		return "", time.Time{}, err
	}
	if err := tx.Commit(); err != nil {
		return "", time.Time{}, err
	}
	return raw, expiresAt, nil
}

// RedeemRecovery sets a new password via a valid single-use token,
// revokes ALL of the user's sessions and other pending tokens, audits,
// and creates a fresh session. Bad/expired/reused tokens fail generically.
func (s *Service) RedeemRecovery(ctx context.Context, rawToken, newPassword, userAgent, ip string) (Authenticated, error) {
	token := strings.TrimSpace(rawToken)
	if token == "" {
		return Authenticated{}, ErrInvalidToken
	}
	if err := ValidatePasswordPolicy(newPassword); err != nil {
		return Authenticated{}, fmt.Errorf("%w: %v", ErrValidation, err)
	}
	hash, err := HashPassword(newPassword, s.cfg.PasswordParams)
	if err != nil {
		return Authenticated{}, err
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Authenticated{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	rec, err := s.store.recoveryByDigest(ctx, tx, digestOf(token))
	if err != nil {
		if errors.Is(err, errNoRows) {
			return Authenticated{}, ErrInvalidToken
		}
		return Authenticated{}, err
	}
	if rec.State != "pending" || now.After(rec.ExpiresAt) {
		return Authenticated{}, ErrInvalidToken
	}
	// Target must still be an active member of that household.
	var memberState string
	if err := tx.QueryRowContext(ctx,
		`SELECT state FROM household_memberships WHERE user_id = ? AND household_id = ?`,
		rec.UserID, rec.HouseholdID).Scan(&memberState); err != nil || memberState != MemberActive {
		return Authenticated{}, ErrInvalidToken
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, hash, fmtT(now), rec.UserID); err != nil {
		return Authenticated{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE password_recovery_tokens SET redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL AND revoked_at IS NULL`,
		fmtT(now), rec.ID); err != nil {
		return Authenticated{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE password_recovery_tokens SET revoked_at = ? WHERE user_id = ? AND id <> ? AND redeemed_at IS NULL AND revoked_at IS NULL`,
		fmtT(now), rec.UserID, rec.ID); err != nil {
		return Authenticated{}, err
	}
	if _, err := s.store.revokeUserSessions(ctx, tx, rec.UserID, "password_recovery", "", now); err != nil {
		return Authenticated{}, err
	}
	m, h, err := s.store.activeMembershipForUser(ctx, tx, rec.UserID)
	if err != nil {
		return Authenticated{}, ErrInvalidToken
	}
	auth, err := s.createSessionTx(ctx, tx, sessionSpec{
		userID: rec.UserID, membershipID: m.ID, householdID: h.ID, userAgent: userAgent, ip: ip,
	}, now)
	if err != nil {
		return Authenticated{}, err
	}
	auth.LoginName = m.LoginName
	auth.HouseholdName = h.Name
	auth.Role = m.Role
	if err := s.store.insertAudit(ctx, tx, auditEvent{
		Type: EventRecoveryRedeemed, ActorUserID: rec.UserID, SubjectUserID: rec.UserID,
		HouseholdID: h.ID, MembershipID: m.ID, SessionID: auth.SessionID, IP: ip,
		Details: map[string]string{"issuedBy": rec.CreatedBy}, CreatedAt: now,
	}); err != nil {
		return Authenticated{}, err
	}
	if err := tx.Commit(); err != nil {
		return Authenticated{}, err
	}
	return auth, nil
}
