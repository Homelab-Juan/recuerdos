package health

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Device pairing and credential lifecycle (M10.6, ADR 0013 D3 /
// ADR 0014 D3+D4): a session-authenticated owner mints a short-lived,
// single-use pairing token; the native app exchanges it (plus a
// client-minted opaque deviceSlot) for a long-lived device credential.
// Only SHA-256 digests are ever persisted. Replacement pairing revokes
// the prior credential atomically on successful exchange only —
// issuing a token never revokes anything. Rotation has no grace period.
const (
	PairingTokenPrefix     = "hpair_"
	DeviceCredentialPrefix = "hdev_"
	// OwnerScopePrefix marks the stable opaque owner identifier
	// (M10.8): prefix + canonical RawURLEncoding of 32 random bytes,
	// exactly like the secret tokens above, but it is NOT a secret
	// and NOT a credential — see ExchangeResult.
	OwnerScopePrefix = "hscope_"
	PairingTokenTTL  = 10 * time.Minute

	// Implementation-constant throttles (ADR 0014 D4: numbers are
	// implementation constants with boundary tests).
	PairingCreateMaxPerWindow   = 5
	PairingCreateWindow         = 10 * time.Minute
	PairingExchangeMaxPerWindow = 10
	PairingExchangeWindow       = 10 * time.Minute
)

var (
	ErrInvalidPairing = errors.New("invalid pairing token")
	ErrRateLimited    = errors.New("rate limited")
)

// RateLimitError carries the retry-after hint for HTTP 429 mapping.
type RateLimitError struct{ RetryAfter time.Duration }

func (e *RateLimitError) Error() string { return ErrRateLimited.Error() }
func (e *RateLimitError) Unwrap() error { return ErrRateLimited }

func pairingDigest(token string) []byte {
	h := sha256.New()
	h.Write([]byte("recuerdos.health.pairing_token.v1\x00"))
	h.Write([]byte(token))
	return h.Sum(nil)
}

func credentialDigest(credential string) []byte {
	h := sha256.New()
	h.Write([]byte("recuerdos.health.device_credential.v1\x00"))
	h.Write([]byte(credential))
	return h.Sum(nil)
}

func newSecretToken(prefix string) (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + base64.RawURLEncoding.EncodeToString(b), nil
}

// validOwnerScopeFormat reports whether s is a well-formed owner
// scope (hscope_ + canonical RawURLEncoding of 32 random bytes). The
// scope is an opaque identifier, never accepted as a credential:
// parseBearerCredential requires the hdev_ prefix, so presenting a
// scope as a Bearer token fails closed like any other bad credential.
func validOwnerScopeFormat(s string) bool {
	return validSecretFormat(s, OwnerScopePrefix)
}

// validSecretFormat reports whether s is prefix + canonical RawURLEncoding
// of exactly 32 random bytes (43 chars).
func validSecretFormat(s, prefix string) bool {
	if !strings.HasPrefix(s, prefix) {
		return false
	}
	payload := s[len(prefix):]
	if len(payload) != 43 {
		return false
	}
	b, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil || len(b) != 32 {
		return false
	}
	return base64.RawURLEncoding.EncodeToString(b) == payload
}

// parseBearerHeader strictly parses `Authorization: Bearer <token>` —
// case-insensitive scheme, single space delimiter, non-empty token
// without whitespace — WITHOUT the device-credential format check: it
// returns the bearer token of any credential class. ADR 0036 §1 uses it
// to select the ingest auth path by header shape: an hdev_-prefixed
// token belongs to the device resolver; any other bearer token belongs
// to the session seam. parseBearerCredential builds on it, so the two
// parsers cannot drift apart.
func parseBearerHeader(header string) (string, bool) {
	i := strings.IndexByte(header, ' ')
	if i <= 0 {
		return "", false
	}
	if !strings.EqualFold(header[:i], "Bearer") {
		return "", false
	}
	token := header[i+1:]
	if token == "" || strings.ContainsAny(token, " \t") {
		return "", false
	}
	return token, true
}

// parseBearerCredential strictly parses `Authorization: Bearer hdev_…`:
// case-insensitive scheme, exactly one space, canonical token format.
func parseBearerCredential(header string) (string, bool) {
	token, ok := parseBearerHeader(header)
	if !ok {
		return "", false
	}
	if !validSecretFormat(token, DeviceCredentialPrefix) {
		return "", false
	}
	return token, true
}

// slidingLimiter is a bounded in-process sliding-window limiter
// (identity loginLimiter precedent: per-process memory is acceptable
// for the single-instance deployment; windows expire so no permanent
// lockout exists).
type slidingLimiter struct {
	mu     sync.Mutex
	window time.Duration
	max    int
	hits   map[string][]time.Time
}

func newSlidingLimiter(window time.Duration, max int) *slidingLimiter {
	return &slidingLimiter{window: window, max: max, hits: map[string][]time.Time{}}
}

// allow atomically records one attempt under the lock when the key
// is under its limit (record-at-gate): concurrent bursts cannot pass
// the check before hits are recorded. Blocked attempts are not
// recorded, so retry-after remains anchored to the oldest hit.
func (l *slidingLimiter) allow(key string, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	ts := pruneTimes(l.hits[key], now.Add(-l.window))
	if len(ts) >= l.max {
		if len(ts) == 0 {
			delete(l.hits, key)
		} else {
			l.hits[key] = ts
		}
		return false, ts[0].Add(l.window).Sub(now)
	}
	l.hits[key] = append(ts, now)
	if len(l.hits) > 10000 {
		for k, v := range l.hits {
			if len(pruneTimes(v, now.Add(-l.window))) == 0 {
				delete(l.hits, k)
			}
		}
	}
	return true, 0
}

func pruneTimes(ts []time.Time, cutoff time.Time) []time.Time {
	out := ts[:0]
	for _, t := range ts {
		if t.After(cutoff) {
			out = append(out, t)
		}
	}
	return out
}

// DeviceService owns pairing-token creation/exchange, device status
// and revocation, and Bearer credential resolution.
type DeviceService struct {
	DB  *sql.DB
	Now func() time.Time // nil => time.Now

	createLim   *slidingLimiter
	exchangeLim *slidingLimiter
}

func NewDeviceService(db *sql.DB) *DeviceService {
	return &DeviceService{
		DB:          db,
		createLim:   newSlidingLimiter(PairingCreateWindow, PairingCreateMaxPerWindow),
		exchangeLim: newSlidingLimiter(PairingExchangeWindow, PairingExchangeMaxPerWindow),
	}
}

func (s *DeviceService) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

func (s *DeviceService) limiters() (*slidingLimiter, *slidingLimiter) {
	if s.createLim == nil {
		s.createLim = newSlidingLimiter(PairingCreateWindow, PairingCreateMaxPerWindow)
	}
	if s.exchangeLim == nil {
		s.exchangeLim = newSlidingLimiter(PairingExchangeWindow, PairingExchangeMaxPerWindow)
	}
	return s.createLim, s.exchangeLim
}

// PairingCreated is returned exactly once from token creation.
type PairingCreated struct {
	ID        string
	Token     string
	ExpiresAt time.Time
}

// DeviceStatus is the owner-visible pairing state (no digests, no refs).
type DeviceStatus struct {
	Paired           bool
	BindingID        string
	OriginSystem     string
	SlotEnrolled     bool
	CredentialActive bool
	PairedAt         *time.Time
	LastUsedAt       *time.Time
}

// ExchangeResult carries the plaintext credential exactly once,
// plus the owner's stable opaque scope (M10.8).
//
// OwnerScope privacy semantics: a random identifier minted once per
// (household, owner) and stable across credential rotation and
// re-pairing; different for different owners/households; never
// derived from user/household IDs, email, names, or profiles. It is
// NOT a bearer credential and grants no authorization — it exists
// only so the native client can bind each queued outbox entry to the
// owner it was captured for and refuse cross-owner delivery after a
// re-pair. It is returned ONLY here, on successful exchange; never
// in device status or measurement reads, and never in audit rows.
type ExchangeResult struct {
	Credential string
	BindingID  string
	OwnerScope string
}

func (s *DeviceService) membershipActive(ctx context.Context, ex interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID, householdID string) (bool, error) {
	var one int
	err := ex.QueryRowContext(ctx, `
		SELECT 1 FROM household_memberships m
		JOIN users u ON u.id = m.user_id AND u.state = 'active'
		WHERE m.user_id = ? AND m.household_id = ? AND m.state = 'active'`,
		userID, householdID).Scan(&one)
	if errors.Is(err, errNoRows) {
		return false, nil
	}
	return err == nil, err
}

// CreatePairingToken mints a single-use pairing token for the
// session-resolved owner. Issuing a new token invalidates (revokes)
// any previous unconsumed token for that owner, but never touches an
// existing credential/binding.
func (s *DeviceService) CreatePairingToken(ctx context.Context, p Principal) (PairingCreated, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return PairingCreated{}, validationf("resolved principal required")
	}
	createLim, _ := s.limiters()
	now := s.now()
	if allowed, retry := createLim.allow("owner:"+p.UserID, now); !allowed {
		return PairingCreated{}, &RateLimitError{RetryAfter: retry}
	}
	active, err := s.membershipActive(ctx, s.DB, p.UserID, p.HouseholdID)
	if err != nil {
		return PairingCreated{}, err
	}
	if !active {
		return PairingCreated{}, validationf("membership is not active")
	}
	token, err := newSecretToken(PairingTokenPrefix)
	if err != nil {
		return PairingCreated{}, err
	}
	id := newUUIDv4()
	expires := now.Add(PairingTokenTTL)

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PairingCreated{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	nowStr := fmtTime(now)
	// Revoke by owner only, matching the partial unique index scope
	// (one active unconsumed token per owner, migration 00005): this
	// also sweeps expired-but-still-active rows so they can never
	// block insertion.
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_pairing_tokens SET state = 'revoked', revoked_at = ?
		WHERE owner_user_id = ? AND state = 'active'`,
		nowStr, p.UserID); err != nil {
		return PairingCreated{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_pairing_tokens (id, household_id, owner_user_id, token_digest,
			state, created_at, expires_at)
		VALUES (?, ?, ?, ?, 'active', ?, ?)`,
		id, p.HouseholdID, p.UserID, pairingDigest(token), nowStr, fmtTime(expires)); err != nil {
		return PairingCreated{}, err
	}
	if err := insertHealthAudit(ctx, tx, p.UserID, p.HouseholdID,
		"health.pairing_token.create", id, "created", now); err != nil {
		return PairingCreated{}, err
	}
	if err := tx.Commit(); err != nil {
		return PairingCreated{}, err
	}
	return PairingCreated{ID: id, Token: token, ExpiresAt: expires}, nil
}

// ExchangePairingToken atomically consumes a pairing token and either
// creates the owner's active binding+credential or replaces the
// existing installation (revoking its credential) in the same
// transaction. Every token/membership/slot failure is the same generic
// ErrInvalidPairing (no oracle); failures feed the per-IP limiter.
func (s *DeviceService) ExchangePairingToken(ctx context.Context, pairingToken, deviceSlot, ip string) (ExchangeResult, error) {
	if !isUUID(deviceSlot) {
		return ExchangeResult{}, validationf("deviceSlot must be an opaque UUID label")
	}
	_, exchangeLim := s.limiters()
	now := s.now()
	ipKey := "ip:" + ip
	if ip != "" {
		if allowed, retry := exchangeLim.allow(ipKey, now); !allowed {
			return ExchangeResult{}, &RateLimitError{RetryAfter: retry}
		}
	}
	// Every attempt past the gate is already recorded; failures are
	// not refunded (a success from a shared source IP must not reset
	// an attacker's accumulated failures).
	fail := func() (ExchangeResult, error) {
		return ExchangeResult{}, ErrInvalidPairing
	}
	if !validSecretFormat(pairingToken, PairingTokenPrefix) {
		return fail()
	}
	digest := pairingDigest(pairingToken)
	slotSum := slotDigestBytes(deviceSlot)

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ExchangeResult{}, err
	}
	defer tx.Rollback() //nolint:errcheck

	var tokenID, householdID, ownerID string
	var expiresStr string
	var state string
	err = tx.QueryRowContext(ctx, `
		SELECT id, household_id, owner_user_id, state, expires_at
		FROM health_pairing_tokens WHERE token_digest = ?`, digest,
	).Scan(&tokenID, &householdID, &ownerID, &state, &expiresStr)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return fail()
		}
		return ExchangeResult{}, err
	}
	expires, perr := parseTime(expiresStr)
	if perr != nil || state != "active" || !now.Before(expires) {
		return fail()
	}
	active, err := s.membershipActive(ctx, tx, ownerID, householdID)
	if err != nil {
		return ExchangeResult{}, err
	}
	if !active {
		return fail()
	}
	// Slot must not be actively bound to another owner (reverse uniqueness).
	var holder string
	err = tx.QueryRowContext(ctx, `
		SELECT owner_user_id FROM health_bindings
		WHERE household_id = ? AND origin_system = 'okok' AND slot_digest = ? AND state = 'active'`,
		householdID, slotSum[:]).Scan(&holder)
	if err == nil && holder != ownerID {
		return fail()
	}
	if err != nil && !errors.Is(err, errNoRows) {
		return ExchangeResult{}, err
	}
	// Atomic single-use claim.
	nowStr := fmtTime(now)
	res, err := tx.ExecContext(ctx, `
		UPDATE health_pairing_tokens SET state = 'consumed', consumed_at = ?
		WHERE id = ? AND state = 'active' AND expires_at > ?`,
		nowStr, tokenID, nowStr)
	if err != nil {
		return ExchangeResult{}, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return fail()
	}
	// Replace any existing installation: revoke its credential and end
	// its binding segment in this same transaction.
	var oldBinding string
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM health_bindings
		WHERE household_id = ? AND owner_user_id = ? AND origin_system = 'okok' AND state = 'active'`,
		householdID, ownerID).Scan(&oldBinding)
	if err != nil && !errors.Is(err, errNoRows) {
		return ExchangeResult{}, err
	}
	if err == nil {
		if _, err := tx.ExecContext(ctx, `
			UPDATE health_device_credentials SET state = 'revoked', revoked_at = ?
			WHERE binding_id = ? AND state = 'active'`, nowStr, oldBinding); err != nil {
			return ExchangeResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE health_bindings SET state = 'unmapped', revoked_at = ?, updated_at = ?
			WHERE id = ? AND state = 'active'`, nowStr, nowStr, oldBinding); err != nil {
			return ExchangeResult{}, err
		}
	}
	bindingID := newUUIDv4()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system,
			slot_digest, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok', ?, 'active', ?, ?)`,
		bindingID, householdID, ownerID, slotSum[:], nowStr, nowStr); err != nil {
		return fail()
	}
	credential, err := newSecretToken(DeviceCredentialPrefix)
	if err != nil {
		return ExchangeResult{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_device_credentials (id, household_id, owner_user_id, binding_id,
			credential_digest, state, created_at)
		VALUES (?, ?, ?, ?, ?, 'active', ?)`,
		newUUIDv4(), householdID, ownerID, bindingID, credentialDigest(credential), nowStr); err != nil {
		return ExchangeResult{}, err
	}
	// Owner scope (M10.8): create on first successful pairing for
	// this (household, owner), reuse verbatim afterwards. Insert
	// attempts happen only inside this transaction, after every
	// token/membership/slot check passed, so a failed exchange can
	// never mint or reveal a scope; a rollback discards a just-minted
	// candidate with everything else. The scope is deliberately not
	// part of the audit row (payload-free audit: entity + outcome).
	ownerScope, err := ensureOwnerScope(ctx, tx, householdID, ownerID, nowStr)
	if err != nil {
		return ExchangeResult{}, err
	}
	if err := insertHealthAudit(ctx, tx, ownerID, householdID,
		"health.device_pair", bindingID, "paired", now); err != nil {
		return ExchangeResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return ExchangeResult{}, err
	}
	return ExchangeResult{Credential: credential, BindingID: bindingID, OwnerScope: ownerScope}, nil
}

// ensureOwnerScope returns the stable scope for (household, owner),
// minting a random one on first use. Race-safe: the INSERT is
// conflict-ignored on the primary key and the stored value is then
// read back inside the same transaction, so concurrent first
// pairings for one owner converge on a single scope.
func ensureOwnerScope(ctx context.Context, tx *sql.Tx, householdID, ownerID, nowStr string) (string, error) {
	candidate, err := newSecretToken(OwnerScopePrefix)
	if err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_owner_scopes (household_id, owner_user_id, owner_scope, created_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (household_id, owner_user_id) DO NOTHING`,
		householdID, ownerID, candidate, nowStr); err != nil {
		return "", err
	}
	var scope string
	if err := tx.QueryRowContext(ctx, `
		SELECT owner_scope FROM health_owner_scopes
		WHERE household_id = ? AND owner_user_id = ?`,
		householdID, ownerID).Scan(&scope); err != nil {
		return "", err
	}
	if !validOwnerScopeFormat(scope) {
		return "", errors.New("health owner scope corrupted")
	}
	return scope, nil
}

// EnsureSessionBinding provisions the owner's active 'okok' binding
// on behalf of a session-authenticated ingest (ADR 0036 §1: a valid
// server-side session IS the subject confirmation the pairing flow
// used, one step earlier — first-party clients log in and ingest with
// no pairing ceremony). The net effect on attribution is exactly the
// pairing flow's: one active binding row — but WITHOUT a device slot,
// so session-path events attribute by bound-profile assertion
// (attribution_status 'bound_profile_asserted', the accepted T-21
// residual path), and a presented deviceSlot against a NULL-slot
// binding still fails attribution closed.
//
// Idempotent: an existing active binding (device pairing or an
// earlier session ingest) is never clobbered — the partial unique
// index ux_health_bindings_active_owner allows only one active
// binding per owner+origin anyway. The INSERT conflict-ignores the
// concurrent-provision race on that index and the stored row is
// re-read to confirm; still absent, the error is returned (the
// handler fails the request closed).
func (s *DeviceService) EnsureSessionBinding(ctx context.Context, p Principal) error {
	if p.UserID == "" || p.HouseholdID == "" {
		return validationf("resolved principal required")
	}
	// Existing active binding: idempotent no-op.
	var existing string
	err := s.DB.QueryRowContext(ctx, `
		SELECT id FROM health_bindings
		WHERE household_id = ? AND owner_user_id = ? AND origin_system = 'okok' AND state = 'active'`,
		p.HouseholdID, p.UserID).Scan(&existing)
	if err == nil {
		return nil
	}
	if !errors.Is(err, errNoRows) {
		return err
	}
	// First session ingest for this owner: provision the binding the
	// pairing flow would have created, minus the device slot.
	nowStr := fmtTime(s.now())
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system,
			slot_digest, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok', NULL, 'active', ?, ?)
		ON CONFLICT DO NOTHING`,
		newUUIDv4(), p.HouseholdID, p.UserID, nowStr, nowStr); err != nil {
		return err
	}
	// Re-read to confirm: a concurrent first provision may have won
	// the race the conflict-ignored INSERT converged on.
	err = s.DB.QueryRowContext(ctx, `
		SELECT id FROM health_bindings
		WHERE household_id = ? AND owner_user_id = ? AND origin_system = 'okok' AND state = 'active'`,
		p.HouseholdID, p.UserID).Scan(&existing)
	if err != nil {
		return err
	}
	return nil
}

// Status reports the owner's own pairing state (no digests or refs).
func (s *DeviceService) Status(ctx context.Context, p Principal) (DeviceStatus, error) {
	var st DeviceStatus
	var createdStr string
	var slot []byte
	var credState sql.NullString
	var lastUsed sql.NullString
	err := s.DB.QueryRowContext(ctx, `
		SELECT b.id, b.origin_system, b.slot_digest, b.created_at, c.state, c.last_used_at
		FROM health_bindings b
		LEFT JOIN health_device_credentials c
			ON c.binding_id = b.id AND c.state = 'active'
		WHERE b.household_id = ? AND b.owner_user_id = ? AND b.origin_system = 'okok' AND b.state = 'active'`,
		p.HouseholdID, p.UserID).Scan(&st.BindingID, &st.OriginSystem, &slot, &createdStr, &credState, &lastUsed)
	if errors.Is(err, errNoRows) {
		return DeviceStatus{Paired: false, OriginSystem: "okok"}, nil
	}
	if err != nil {
		return DeviceStatus{}, err
	}
	st.Paired = true
	st.SlotEnrolled = len(slot) > 0
	st.CredentialActive = credState.Valid && credState.String == "active"
	if t, err := parseTime(createdStr); err == nil {
		st.PairedAt = &t
	}
	if lastUsed.Valid && lastUsed.String != "" {
		if t, err := parseTime(lastUsed.String); err == nil {
			st.LastUsedAt = &t
		}
	}
	return st, nil
}

// RevokeDevice unmaps the owner's active binding and revokes its
// credential immediately. Idempotent when nothing is paired.
func (s *DeviceService) RevokeDevice(ctx context.Context, p Principal) error {
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	var bindingID string
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM health_bindings
		WHERE household_id = ? AND owner_user_id = ? AND origin_system = 'okok' AND state = 'active'`,
		p.HouseholdID, p.UserID).Scan(&bindingID)
	if errors.Is(err, errNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_device_credentials SET state = 'revoked', revoked_at = ?
		WHERE binding_id = ? AND state = 'active'`, nowStr, bindingID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_bindings SET state = 'unmapped', revoked_at = ?, updated_at = ?
		WHERE id = ? AND state = 'active'`, nowStr, nowStr, bindingID); err != nil {
		return err
	}
	if err := insertHealthAudit(ctx, tx, p.UserID, p.HouseholdID,
		"health.device_revoke", bindingID, "revoked", now); err != nil {
		return err
	}
	return tx.Commit()
}

// ResolveCredential strictly parses the Bearer credential, resolves
// its digest to an active credential + active binding + active
// membership/user, and returns the server-resolved owner principal.
// Every failure is indistinguishable to callers (generic error).
func (s *DeviceService) ResolveCredential(ctx context.Context, r *http.Request) (Principal, error) {
	token, ok := parseBearerCredential(r.Header.Get("Authorization"))
	if !ok {
		return Principal{}, errors.New("invalid device credential")
	}
	digest := credentialDigest(token)
	var p Principal
	err := s.DB.QueryRowContext(ctx, `
		SELECT c.owner_user_id, c.household_id
		FROM health_device_credentials c
		JOIN health_bindings b ON b.id = c.binding_id
			AND b.household_id = c.household_id AND b.owner_user_id = c.owner_user_id
		JOIN users u ON u.id = c.owner_user_id AND u.state = 'active'
		JOIN household_memberships m ON m.user_id = c.owner_user_id
			AND m.household_id = c.household_id AND m.state = 'active'
		WHERE c.credential_digest = ? AND c.state = 'active'
			AND b.state = 'active' AND b.origin_system = 'okok'`,
		digest).Scan(&p.UserID, &p.HouseholdID)
	if err != nil {
		return Principal{}, errors.New("invalid device credential")
	}
	// Best-effort last-used telemetry; resolution already succeeded.
	_, _ = s.DB.ExecContext(ctx, `
		UPDATE health_device_credentials SET last_used_at = ?
		WHERE credential_digest = ? AND state = 'active'`, fmtTime(s.now()), digest)
	return p, nil
}

// Authenticate adapts ResolveCredential to the ingestion Handler seam.
func (s *DeviceService) Authenticate(r *http.Request) (Principal, error) {
	return s.ResolveCredential(r.Context(), r)
}
