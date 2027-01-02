package training

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultTrainingSyncDays = 7
	maxTrainingSyncDays     = 3650
	// maxCurrentDays bounds the live "current" view's window: it is a
	// now-and-recently surface, not a history query (sync owns history).
	maxCurrentDays = 31
)

// Service owns the owner-scoped training domain and the Speediance boundary.
type Service struct {
	DB          *sql.DB
	Secrets     *TokenStore
	Credentials *CredentialStore
	Binaries    Binaries
	Now         func() time.Time
	Run         func(context.Context, string, []string, []string, []byte, time.Duration) (runResult, error)

	planMu            sync.Mutex
	provisionMu       sync.Mutex
	provisionAttempts map[string][]time.Time

	locksMu    sync.Mutex
	ownerLocks map[string]*sync.Mutex

	reauthMu       sync.Mutex
	reauthAttempts map[string]time.Time
}

func NewService(db *sql.DB, secrets *TokenStore, bins Binaries) (*Service, error) {
	if db == nil || secrets == nil {
		return nil, fmt.Errorf("%w: database and secret store required", ErrValidation)
	}
	if err := bins.validate(); err != nil {
		return nil, err
	}
	return &Service{
		DB: db, Secrets: secrets, Binaries: bins, Now: time.Now,
		provisionAttempts: map[string][]time.Time{},
		ownerLocks:        map[string]*sync.Mutex{},
		reauthAttempts:    map[string]time.Time{},
	}, nil
}

// lockOwner serializes provider operations for one owner without blocking
// other users. Different users' connection, sync, library, current and
// publish operations can run concurrently (ADR 0030).
func (s *Service) lockOwner(householdID, userID string) func() {
	key := householdID + "|" + userID
	s.locksMu.Lock()
	if s.ownerLocks == nil {
		s.ownerLocks = map[string]*sync.Mutex{}
	}
	m := s.ownerLocks[key]
	if m == nil {
		m = &sync.Mutex{}
		s.ownerLocks[key] = m
	}
	s.locksMu.Unlock()
	m.Lock()
	return m.Unlock
}

const reauthBackoff = 15 * time.Minute

func (s *Service) allowReauth(connID string) bool {
	now := s.now()
	s.reauthMu.Lock()
	defer s.reauthMu.Unlock()
	if s.reauthAttempts == nil {
		s.reauthAttempts = map[string]time.Time{}
	}
	if last, ok := s.reauthAttempts[connID]; ok && now.Sub(last) < reauthBackoff {
		return false
	}
	s.reauthAttempts[connID] = now
	return true
}

func (s *Service) credentialBinding(p Principal, c *Connection) CredentialBinding {
	return CredentialBinding{
		HouseholdID: p.HouseholdID, UserID: p.UserID,
		ConnectionID: c.ID, ExternalUserID: c.ExternalUserID,
	}
}

func (s *Service) deleteConnectionSecrets(id string) error {
	var first error
	if s.Credentials != nil {
		if err := s.Credentials.Delete(id); err != nil {
			first = err
		}
	}
	if s.Secrets != nil {
		if err := s.Secrets.Delete(id); err != nil && first == nil {
			first = err
		}
	}
	return first
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) run(ctx context.Context, binary string, args, env []string, stdin []byte, timeout time.Duration) (runResult, error) {
	if s.Run != nil {
		return s.Run(ctx, binary, args, env, stdin, timeout)
	}
	return run(ctx, binary, args, env, stdin, timeout)
}

func (s *Service) allowProvision(userID string) bool {
	now := s.now()
	s.provisionMu.Lock()
	defer s.provisionMu.Unlock()
	cutoff := now.Add(-15 * time.Minute)
	old := s.provisionAttempts[userID]
	kept := old[:0]
	for _, attempt := range old {
		if attempt.After(cutoff) {
			kept = append(kept, attempt)
		}
	}
	if len(kept) >= 5 {
		s.provisionAttempts[userID] = kept
		return false
	}
	s.provisionAttempts[userID] = append(kept, now)
	return true
}

func newID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	raw := hex.EncodeToString(b)
	return raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
}

func fmtTime(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

type auditExec interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func auditWith(ctx context.Context, ex auditExec, actor, household, event string, at time.Time) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO audit_events (id,event_type,actor_user_id,subject_user_id,household_id,details,created_at)
		VALUES (?,?,?,?,?,'{}',?)`, newID(), event, actor, actor, household, fmtTime(at))
	return err
}

func (s *Service) audit(ctx context.Context, actor, household, event string) error {
	return auditWith(ctx, s.DB, actor, household, event, s.now())
}

func parseTime(raw string) *time.Time {
	if raw == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return nil
	}
	u := t.UTC()
	return &u
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func (s *Service) activeConnection(ctx context.Context, p Principal) (*Connection, error) {
	var c Connection
	var lastSync sql.NullString
	var lastError sql.NullString
	var created string
	var remember int
	err := s.DB.QueryRowContext(ctx, `
		SELECT c.id, c.region, c.device_type, c.external_user_id, c.state, c.sync_state, c.remember_credentials, c.last_sync_at, c.last_error_class, c.created_at
		FROM training_connections c
		JOIN household_memberships m ON m.user_id=c.owner_user_id AND m.household_id=c.household_id AND m.state='active'
		JOIN users u ON u.id=c.owner_user_id AND u.state='active'
		WHERE c.household_id = ? AND c.owner_user_id = ? AND c.state = 'active'`,
		p.HouseholdID, p.UserID).
		Scan(&c.ID, &c.Region, &c.DeviceType, &c.ExternalUserID, &c.State, &c.SyncState, &remember, &lastSync, &lastError, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if (c.Region != "Global" && c.Region != "EU") || c.DeviceType < 1 || c.DeviceType > 99 {
		return nil, fmt.Errorf("%w: stored Speediance region or device type is invalid", ErrValidation)
	}
	if lastSync.Valid {
		c.LastSyncAt = parseTime(lastSync.String)
	}
	c.RememberCredentials = remember != 0
	if lastError.Valid {
		c.LastErrorClass = lastError.String
	}
	if t := parseTime(created); t != nil {
		c.CreatedAt = *t
	}
	return &c, nil
}

// RevokeOwner is called synchronously after a household membership revocation.
// It makes the connection unusable first, then deletes the protected token.
func (s *Service) RevokeOwner(ctx context.Context, userID, householdID string) error {
	unlock := s.lockOwner(householdID, userID)
	defer unlock()
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id FROM training_connections WHERE household_id=? AND owner_user_id=?`, householdID, userID)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	_ = rows.Close()
	if _, err := s.DB.ExecContext(ctx, `
		UPDATE training_connections SET state='disconnected',sync_state='idle',last_error_class='revoked',updated_at=?
		WHERE household_id=? AND owner_user_id=? AND state='active'`, fmtTime(s.now()), householdID, userID); err != nil {
		return err
	}
	for _, id := range ids {
		if err := s.deleteConnectionSecrets(id); err != nil {
			return err
		}
	}
	return auditWith(ctx, s.DB, userID, householdID, "training.speediance.membership_revoked", s.now())
}

type provisionedAccount struct {
	Token  string `json:"token"`
	UserID string `json:"user_id"`
	Region string `json:"region"`
}

// provisionAccount runs the capability-restricted provisioning binary with
// the credentials on stdin only. The request buffer is zeroed afterwards.
func (s *Service) provisionAccount(ctx context.Context, email, password, region string) (provisionedAccount, error) {
	req, err := json.Marshal(map[string]string{
		"email": email, "password": password, "region": region,
	})
	if err != nil {
		return provisionedAccount{}, err
	}
	defer func() {
		for i := range req {
			req[i] = 0
		}
	}()
	controlled, err := os.MkdirTemp("", "speediance-env-*")
	if err != nil {
		return provisionedAccount{}, err
	}
	defer func() { _ = os.RemoveAll(controlled) }()
	env := strictEnv("", "", "", controlled)
	res, err := s.run(ctx, s.Binaries.Provision, nil, env, req, defaultCommandTimeout)
	if err != nil {
		return provisionedAccount{}, err
	}
	if codeErr := classifyExit(res.Code); codeErr != nil {
		return provisionedAccount{}, codeErr
	}
	var acct provisionedAccount
	if err := json.Unmarshal(res.Stdout, &acct); err != nil || acct.Token == "" || acct.UserID == "" {
		return provisionedAccount{}, fmt.Errorf("%w: incomplete provisioning response", ErrAPI)
	}
	if acct.Region != region {
		return provisionedAccount{}, fmt.Errorf("%w: provisioning region mismatch", ErrValidation)
	}
	return acct, nil
}

// Connect authenticates once via the capability-restricted provisioning binary,
// stores the resulting token, and binds external_user_id to this owner.
// Email/password never leave this process and are never logged. With
// remember=true the credentials are also stored encrypted outside SQLite
// (AES-256-GCM with a per-connection HKDF-derived key) for opt-in automatic
// re-authentication; remember=false deletes any previously saved credentials.
func (s *Service) Connect(ctx context.Context, p Principal, email, password, region string, deviceType int, remember bool) (*Connection, error) {
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	if p.UserID == "" || p.HouseholdID == "" {
		return nil, fmt.Errorf("%w: resolved principal required", ErrValidation)
	}
	email = strings.TrimSpace(email)
	if email == "" || len(email) > 254 || !strings.Contains(email, "@") ||
		password == "" || len(password) > 256 || (region != "Global" && region != "EU") || deviceType < 1 || deviceType > 99 {
		return nil, fmt.Errorf("%w: email, password, exact region and valid cloud device type are required", ErrValidation)
	}
	if remember && (s.Credentials == nil || !s.Credentials.Configured()) {
		return nil, ErrCredentialStorage
	}
	if !s.allowProvision(p.UserID) {
		return nil, ErrProvisionLimited
	}
	provisioned, err := s.provisionAccount(ctx, email, password, region)
	if err != nil {
		return nil, err
	}
	creds := SpeedianceCredentials{Email: email, Password: password}
	password = ""
	defer func() { creds.Password = "" }()

	// One Speediance account belongs to at most one active Recuerdos owner.
	var other int
	if err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM training_connections
		WHERE external_user_id = ? AND state = 'active'
		  AND NOT (household_id = ? AND owner_user_id = ?)`,
		provisioned.UserID, p.HouseholdID, p.UserID).Scan(&other); err != nil {
		return nil, err
	}
	if other > 0 {
		return nil, fmt.Errorf("%w: external account already linked", ErrConflict)
	}

	old, err := s.activeConnection(ctx, p)
	if err != nil {
		return nil, err
	}
	if old != nil && old.ExternalUserID == provisioned.UserID {
		if remember {
			if err := s.Credentials.Put(s.credentialBinding(p, old), creds); err != nil {
				return nil, err
			}
		}
		if err := s.Secrets.Put(old.ID, Token{Token: provisioned.Token, UserID: provisioned.UserID}); err != nil {
			return nil, err
		}
		if !remember && s.Credentials != nil {
			if err := s.Credentials.Delete(old.ID); err != nil {
				return nil, err
			}
		}
		rememberInt := 0
		if remember {
			rememberInt = 1
		}
		now := fmtTime(s.now())
		if _, err := s.DB.ExecContext(ctx, `
			UPDATE training_connections SET region=?, device_type=?, remember_credentials=?, sync_state='idle', last_error_class=NULL, updated_at=?
			WHERE id=? AND household_id=? AND owner_user_id=? AND state='active'`,
			region, deviceType, rememberInt, now, old.ID, p.HouseholdID, p.UserID); err != nil {
			return nil, err
		}
		old.Region = region
		old.DeviceType = deviceType
		old.RememberCredentials = remember
		old.SyncState = "idle"
		old.LastErrorClass = ""
		old.LastSyncAt = nil
		if err := s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.reconnect"); err != nil {
			return nil, err
		}
		return old, nil
	}
	id := newID()
	cleanup := true
	defer func() {
		if cleanup {
			_ = s.deleteConnectionSecrets(id)
		}
	}()
	if remember {
		if err := s.Credentials.Put(s.credentialBinding(p, &Connection{ID: id, ExternalUserID: provisioned.UserID}), creds); err != nil {
			return nil, err
		}
	}
	if err := s.Secrets.Put(id, Token{Token: provisioned.Token, UserID: provisioned.UserID}); err != nil {
		return nil, err
	}
	rememberInt := 0
	if remember {
		rememberInt = 1
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	now := fmtTime(s.now())
	if old != nil {
		if _, err := tx.ExecContext(ctx, `UPDATE training_connections SET state='disconnected', updated_at=? WHERE id=?`,
			now, old.ID); err != nil {
			return nil, err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_connections
			(id, household_id, owner_user_id, region, device_type, external_user_id, state, sync_state, remember_credentials, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, 'active', 'idle', ?, ?, ?)`,
		id, p.HouseholdID, p.UserID, region, deviceType, provisioned.UserID, rememberInt, now, now); err != nil {
		return nil, err
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.speediance.connect", s.now()); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if old != nil {
		_ = s.deleteConnectionSecrets(old.ID)
	}
	cleanup = false
	return &Connection{
		ID: id, Region: region, DeviceType: deviceType, ExternalUserID: provisioned.UserID,
		State: "active", SyncState: "idle", RememberCredentials: remember, CreatedAt: s.now(),
	}, nil
}

// Disconnect stops sync and deletes the protected token while retaining
// imported canonical history under its owner (ADR 0012 D3).
func (s *Service) Disconnect(ctx context.Context, p Principal) error {
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	c, err := s.activeConnection(ctx, p)
	if err != nil || c == nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `
		UPDATE training_connections SET state='disconnected', sync_state='idle', last_error_class=NULL, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.speediance.disconnect", s.now()); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.deleteConnectionSecrets(c.ID)
}

func (s *Service) Status(ctx context.Context, p Principal) (Status, error) {
	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return Status{}, err
	}
	st := Status{
		SyncState:         "idle",
		CredentialStorage: s.Credentials != nil && s.Credentials.Configured(),
	}
	if c == nil {
		return st, nil
	}
	st.Connected = true
	st.Connection = c
	st.LastSyncAt = c.LastSyncAt
	st.SyncState = c.SyncState
	if c.SyncState == "auth_expired" {
		st.RequiresAction = "reconnect"
	}
	if c.RememberCredentials && s.Credentials != nil && s.Credentials.Configured() {
		if _, err := s.Credentials.Get(s.credentialBinding(p, c)); err == nil {
			st.CredentialsSaved = true
		}
	}
	_ = s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_sessions WHERE household_id=? AND owner_user_id=?`,
		p.HouseholdID, p.UserID).Scan(&st.SessionCount)
	_ = s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_covered_windows WHERE connection_id=?`, c.ID).Scan(&st.CoveredWindows)
	_ = s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_plans WHERE household_id=? AND owner_user_id=?`,
		p.HouseholdID, p.UserID).Scan(&st.PlanCount)
	_ = s.DB.QueryRowContext(ctx, `SELECT last_fetched,last_imported,last_updated,last_failed,last_skipped FROM training_connections WHERE id=? AND household_id=? AND owner_user_id=?`,
		c.ID, p.HouseholdID, p.UserID).Scan(&st.LastFetched, &st.LastImported, &st.LastUpdated, &st.LastFailed, &st.LastSkipped)
	return st, nil
}

func (s *Service) CoverageWindows(ctx context.Context, p Principal) ([]CoveredWindow, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT w.start_date,w.end_date FROM training_covered_windows w
		JOIN training_connections c ON c.id=w.connection_id
		WHERE c.household_id=? AND c.owner_user_id=?
		ORDER BY w.start_date,w.end_date`, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []CoveredWindow
	for rows.Next() {
		var w CoveredWindow
		if err := rows.Scan(&w.From, &w.To); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *Service) UnreadableSessionCount(ctx context.Context, p Principal) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_sessions WHERE household_id=? AND owner_user_id=? AND detail_disposition='unreadable'`, p.HouseholdID, p.UserID).Scan(&n)
	return n, err
}

func (s *Service) parkAuthExpired(ctx context.Context, p Principal, c *Connection, class string) {
	_ = s.setSyncState(ctx, c.ID, p, "auth_expired", class)
	_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.auth_parked")
}

// currentToken resolves the connection token, automatically refreshing it
// once from saved encrypted credentials when the token file is missing or
// bound to a different provider account.
func (s *Service) currentToken(ctx context.Context, p Principal, c *Connection) (Token, error) {
	class := "auth"
	tok, err := s.Secrets.Get(c.ID)
	if err == nil && tok.UserID != c.ExternalUserID {
		class = "identity_mismatch"
		err = ErrAuthExpired
	}
	if err == nil {
		return tok, nil
	}
	if refreshed, ok := s.tryReauth(ctx, p, c); ok {
		return refreshed, nil
	}
	s.parkAuthExpired(ctx, p, c, class)
	return Token{}, ErrAuthExpired
}

// tryReauth runs at most one credential-backed provisioning login per
// connection per backoff window. The decrypted password is only forwarded to
// the provisioning binary on stdin and is never logged or audited.
func (s *Service) tryReauth(ctx context.Context, p Principal, c *Connection) (Token, bool) {
	if s.Credentials == nil || !s.Credentials.Configured() || !c.RememberCredentials {
		return Token{}, false
	}
	if !s.allowReauth(c.ID) {
		return Token{}, false
	}
	creds, err := s.Credentials.Get(s.credentialBinding(p, c))
	if err != nil {
		_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.reauth_failed")
		return Token{}, false
	}
	acct, err := s.provisionAccount(ctx, creds.Email, creds.Password, c.Region)
	creds.Password = ""
	if err == nil && (acct.UserID != c.ExternalUserID || acct.Region != c.Region) {
		err = fmt.Errorf("%w: reauthentication account or region mismatch", ErrValidation)
	}
	if err != nil {
		_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.reauth_failed")
		return Token{}, false
	}
	tok := Token{Token: acct.Token, UserID: acct.UserID}
	if err := s.Secrets.Put(c.ID, tok); err != nil {
		_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.reauth_failed")
		return Token{}, false
	}
	if _, err := s.DB.ExecContext(ctx, `
		UPDATE training_connections SET sync_state=CASE WHEN sync_state='running' THEN 'running' ELSE 'idle' END, last_error_class=NULL, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND state='active'`,
		fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID); err == nil && c.SyncState != "running" {
		c.SyncState = "idle"
		c.LastErrorClass = ""
	}
	_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.reauth")
	return tok, true
}

// runAuthedSyncCommand runs a read-only provider sync command. On an explicit
// authentication rejection (exit 2) it attempts one credential-backed
// reauthentication, refreshes the temporary token file, and retries the same
// read-only command once. The final result is classified by the caller.
func (s *Service) runAuthedSyncCommand(ctx context.Context, p Principal, c *Connection, args, env []string, tokenPath string, tok *Token, timeout time.Duration) (runResult, error) {
	res, err := s.run(ctx, s.Binaries.Sync, args, env, nil, timeout)
	if err != nil {
		return res, err
	}
	if !errors.Is(classifyExit(res.Code), ErrAuthExpired) {
		return res, nil
	}
	refreshed, ok := s.tryReauth(ctx, p, c)
	if !ok {
		return res, nil
	}
	*tok = refreshed
	if err := (&TokenStore{}).putAt(tokenPath, refreshed); err != nil {
		return runResult{}, err
	}
	return s.run(ctx, s.Binaries.Sync, args, env, nil, timeout)
}

type cliSummary struct {
	TrainingID     json.Number `json:"trainingId"`
	ID             json.Number `json:"id"`
	Title          string      `json:"title"`
	CourseTypeStr  string      `json:"courseTypeStr"`
	CategoryName   string      `json:"courseCategoryName"`
	StartTimestamp json.Number `json:"startTimestamp"`
	EndTimestamp   json.Number `json:"endTimestamp"`
	TrainingTime   json.Number `json:"trainingTime"`
	Calories       json.Number `json:"calorie"`
	Volume         json.Number `json:"totalCapacity"`
	SessionType    json.Number `json:"type"`
}

func (s *Service) Library(ctx context.Context, p Principal) ([]LibraryExercise, error) {
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return nil, err
	}
	if c == nil {
		return nil, ErrNotConnected
	}
	tok, err := s.currentToken(ctx, p, c)
	if err != nil {
		return nil, err
	}
	controlled, err := os.MkdirTemp("", "speediance-library-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(controlled) }()
	tokenPath := filepath.Join(controlled, "token.json")
	if err := (&TokenStore{}).putAt(tokenPath, tok); err != nil {
		return nil, err
	}
	env := strictEnv(tokenPath, c.Region, strconv.Itoa(c.DeviceType), controlled)
	res, err := s.runAuthedSyncCommand(ctx, p, c, []string{"library", "--json", "--out", filepath.Join(controlled, "library.json")}, env, tokenPath, &tok, timeoutExtended)
	if err != nil {
		return nil, err
	}
	if codeErr := classifyExit(res.Code); codeErr != nil {
		if errors.Is(codeErr, ErrAuthExpired) {
			_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		}
		return nil, codeErr
	}
	var rows []LibraryExercise
	if err := json.Unmarshal(res.Stdout, &rows); err != nil {
		return nil, fmt.Errorf("%w: malformed library response", ErrAPI)
	}
	return rows, nil
}

// Current reads the owner's live "current" view on demand (the Library
// pattern: no cache, no coverage, bounded window). Two halves:
//   - a digest of the account's recent completed sessions (`workouts
//     --days N --json` — the window includes today), and
//   - the templates this account reserved on the machine calendar for a
//     day from today on. The cloud exposes no calendar-list endpoint, so
//     "reserved" is exactly what Recuerdos published with a date (ADR
//     0021); programs scheduled inside the Speediance app stay invisible.
func (s *Service) Current(ctx context.Context, p Principal, days int) (CurrentFeed, error) {
	if days < 1 {
		days = defaultTrainingSyncDays
	}
	if days > maxCurrentDays {
		days = maxCurrentDays
	}
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return CurrentFeed{}, err
	}
	if c == nil {
		return CurrentFeed{}, ErrNotConnected
	}
	tok, err := s.currentToken(ctx, p, c)
	if err != nil {
		return CurrentFeed{}, err
	}
	controlled, err := os.MkdirTemp("", "speediance-current-*")
	if err != nil {
		return CurrentFeed{}, err
	}
	defer func() { _ = os.RemoveAll(controlled) }()
	tokenPath := filepath.Join(controlled, "token.json")
	if err := (&TokenStore{}).putAt(tokenPath, tok); err != nil {
		return CurrentFeed{}, err
	}
	env := strictEnv(tokenPath, c.Region, strconv.Itoa(c.DeviceType), controlled)
	res, err := s.runAuthedSyncCommand(ctx, p, c, []string{"workouts", "--days", strconv.Itoa(days), "--json"}, env, tokenPath, &tok, timeoutExtended)
	if err != nil {
		return CurrentFeed{}, err
	}
	if codeErr := classifyExit(res.Code); codeErr != nil {
		if errors.Is(codeErr, ErrAuthExpired) {
			_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		}
		return CurrentFeed{}, codeErr
	}
	feed := CurrentFeed{AsOf: s.now(), Days: days}
	if err := json.Unmarshal(res.Stdout, &feed.Sessions); err != nil {
		return CurrentFeed{}, fmt.Errorf("%w: malformed digest response", ErrAPI)
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT pa.plan_id, pl.name, COALESCE(pa.template_code, ''), pa.scheduled_date, pa.state, pa.revision
		FROM training_publish_attempts pa
		JOIN training_plans pl ON pl.id = pa.plan_id
		WHERE pa.household_id = ? AND pa.owner_user_id = ?
		  AND pa.scheduled_date IS NOT NULL AND pa.scheduled_date >= ?
		ORDER BY pa.scheduled_date ASC`,
		p.HouseholdID, p.UserID, s.now().Format(time.DateOnly))
	if err != nil {
		return CurrentFeed{}, err
	}
	feed.Reserved = []CurrentReserve{}
	for rows.Next() {
		var r CurrentReserve
		if err := rows.Scan(&r.PlanID, &r.PlanName, &r.TemplateCode, &r.ScheduledDate, &r.State, &r.Revision); err != nil {
			return CurrentFeed{}, err
		}
		feed.Reserved = append(feed.Reserved, r)
	}
	if err := rows.Err(); err != nil {
		return CurrentFeed{}, err
	}
	return feed, nil
}

// Sync performs a bounded, idempotent, covered-window import for the owner's
// active connection. A failed or incomplete call never records coverage.
func (s *Service) Sync(ctx context.Context, p Principal, days int) (SyncResult, error) {
	if days < 1 {
		days = defaultTrainingSyncDays
	}
	if days > maxTrainingSyncDays {
		days = maxTrainingSyncDays
	}
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()

	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return SyncResult{}, err
	}
	if c == nil {
		return SyncResult{}, ErrNotConnected
	}
	tok, err := s.currentToken(ctx, p, c)
	if err != nil {
		return SyncResult{}, err
	}
	if c.LastSyncAt != nil && s.now().Sub(*c.LastSyncAt) < time.Minute {
		return SyncResult{}, ErrSyncBusy
	}
	leaseUntil := s.now().Add(15 * time.Minute)
	lease, err := s.DB.ExecContext(ctx, `
		UPDATE training_connections SET sync_state='running',sync_lease_until=?,last_error_class=NULL,last_attempt_at=?,last_fetched=0,last_imported=0,last_updated=0,last_skipped=0,updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND state='active'
		AND (sync_state!='running' OR sync_lease_until IS NULL OR sync_lease_until < ?)`,
		fmtTime(leaseUntil), fmtTime(s.now()), fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID, fmtTime(s.now()))
	if err != nil {
		return SyncResult{}, err
	}
	leaseCount, _ := lease.RowsAffected()
	if leaseCount != 1 {
		return SyncResult{}, ErrSyncBusy
	}
	completed := false
	defer func() {
		if !completed {
			_, _ = s.DB.ExecContext(context.Background(), `
			UPDATE training_connections SET sync_state='failed',sync_lease_until=NULL,last_error_class='internal',updated_at=?
				WHERE id=? AND household_id=? AND owner_user_id=? AND sync_state='running'`,
				fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID)
		}
	}()

	out := SyncResult{Status: "idle"}
	now := s.now()
	start := now.AddDate(0, 0, -days+1).Format(time.DateOnly)
	end := now.Format(time.DateOnly)
	out.CoveredFrom, out.CoveredTo = start, end
	controlled, err := os.MkdirTemp("", "speediance-env-*")
	if err != nil {
		return SyncResult{}, err
	}
	defer func() { _ = os.RemoveAll(controlled) }()
	tokenPath := filepath.Join(controlled, "token.json")
	if err := (&TokenStore{}).putAt(tokenPath, tok); err != nil {
		return SyncResult{}, err
	}
	env := strictEnv(tokenPath, c.Region, strconv.Itoa(c.DeviceType), controlled)
	windows, err := monthlyWindows(start, end)
	if err != nil {
		return SyncResult{}, err
	}
	for _, window := range windows {
		if err := s.renewLease(ctx, c.ID, p); err != nil {
			return out, err
		}
		listArgs := []string{"workouts", "--from", window[0], "--to", window[1], "--provider-raw", "--json"}
		res, err := s.runAuthedSyncCommand(ctx, p, c, listArgs, env, tokenPath, &tok, timeoutExtended)
		if err != nil {
			_ = s.setSyncState(ctx, c.ID, p, "failed", "internal")
			return out, err
		}
		if codeErr := classifyExit(res.Code); codeErr != nil {
			state, class := "failed", "api"
			if errors.Is(codeErr, ErrAuthExpired) {
				state, class = "auth_expired", "auth"
				_ = s.audit(ctx, p.UserID, p.HouseholdID, "training.speediance.auth_parked")
			}
			_ = s.setSyncState(ctx, c.ID, p, state, class)
			return out, codeErr
		}
		var rawRows []json.RawMessage
		if err := json.Unmarshal(res.Stdout, &rawRows); err != nil {
			_ = s.setSyncState(ctx, c.ID, p, "failed", "api")
			return out, fmt.Errorf("%w: malformed list response", ErrAPI)
		}
		if len(rawRows) > 5000 {
			_ = s.setSyncState(ctx, c.ID, p, "failed", "oversized")
			return out, fmt.Errorf("%w: window exceeds import safety cap", ErrAPI)
		}
		fetched, imported, updated, replayed, details, skipped := 0, 0, 0, 0, 0, 0
		for _, rawRow := range rawRows {
			var row cliSummary
			if err := json.Unmarshal(rawRow, &row); err != nil {
				_ = s.setSyncState(ctx, c.ID, p, "failed", "contract")
				return out, fmt.Errorf("%w: malformed list row", ErrAPI)
			}
			externalID := parseNumber(row.TrainingID)
			if externalID == 0 {
				externalID = parseNumber(row.ID)
			}
			if externalID <= 0 {
				// Watch/Apple-Fitness-style records arrive in the same cloud
				// list without a trainingId/id and have no detail endpoint.
				// They are not machine workouts (owner decision: Apple HealthKit
				// is the source for that activity, never Speediance), so skip
				// and count them instead of failing the window.
				skipped++
				continue
			}
			row.TrainingID = json.Number(strconv.FormatInt(externalID, 10))
			listHash := sha256Hex(rawRow)
			inserted, changed, err := s.upsertSession(ctx, p, c.ID, row, listHash, rawRow)
			if err != nil {
				_ = s.setSyncState(ctx, c.ID, p, "failed", "api")
				return out, err
			}
			fetched++
			if inserted {
				imported++
			} else if changed {
				updated++
			} else {
				replayed++
			}
			detailArgs := []string{"session", strconv.FormatInt(externalID, 10), "--json"}
			if err := s.renewLease(ctx, c.ID, p); err != nil {
				return out, err
			}
			dres, err := s.runAuthedSyncCommand(ctx, p, c, detailArgs, env, tokenPath, &tok, defaultCommandTimeout)
			if err != nil {
				_ = s.setSyncState(ctx, c.ID, p, "failed", "api")
				return out, err
			}
			if codeErr := classifyExit(dres.Code); codeErr != nil {
				state, class := "failed", "api"
				if errors.Is(codeErr, ErrAuthExpired) {
					state, class = "auth_expired", "auth"
				}
				_ = s.setSyncState(ctx, c.ID, p, state, class)
				return out, codeErr
			}
			if err := s.storeDetail(ctx, p, c.ID, externalID, dres.Stdout); err != nil {
				_ = s.setSyncState(ctx, c.ID, p, "failed", "api")
				return out, err
			}
			details++
		}
		tx, err := s.DB.BeginTx(ctx, nil)
		if err != nil {
			return out, err
		}
		if _, err := tx.ExecContext(ctx, `
		INSERT OR IGNORE INTO training_covered_windows (connection_id, start_date, end_date, created_at)
		VALUES (?, ?, ?, ?)`, c.ID, window[0], window[1], fmtTime(s.now())); err != nil {
			_ = tx.Rollback()
			return out, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE training_connections SET last_sync_at=?,last_fetched=?,last_imported=last_imported+?,last_updated=last_updated+?,sync_lease_until=?,updated_at=?
			WHERE id=? AND household_id=? AND owner_user_id=?`,
			fmtTime(s.now()), fetched, imported, updated, fmtTime(s.now().Add(15*time.Minute)), fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID); err != nil {
			_ = tx.Rollback()
			return out, err
		}
		if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.sync.window_complete", s.now()); err != nil {
			_ = tx.Rollback()
			return out, err
		}
		if err := tx.Commit(); err != nil {
			return out, err
		}
		out.Imported += imported
		out.Updated += updated
		out.Replayed += replayed
		out.Details += details
		out.Skipped += skipped
		out.LastSyncAt = s.now()
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE training_connections SET sync_state='idle',last_error_class=NULL,sync_lease_until=NULL,last_fetched=?,last_imported=?,last_updated=?,last_skipped=?,last_failed=0,updated_at=? WHERE id=? AND household_id=? AND owner_user_id=?`,
		out.Imported+out.Updated+out.Replayed, out.Imported, out.Updated, out.Skipped, fmtTime(s.now()), c.ID, p.HouseholdID, p.UserID); err != nil {
		return out, err
	}
	completed = true
	return out, nil
}

func monthlyWindows(start, end string) ([][2]string, error) {
	from, err := time.Parse(time.DateOnly, start)
	if err != nil {
		return nil, err
	}
	through, err := time.Parse(time.DateOnly, end)
	if err != nil {
		return nil, err
	}
	if through.Before(from) {
		return nil, fmt.Errorf("%w: invalid date range", ErrValidation)
	}
	var windows [][2]string
	for !from.After(through) {
		monthEnd := time.Date(from.Year(), from.Month()+1, 0, 0, 0, 0, 0, time.UTC)
		if monthEnd.After(through) {
			monthEnd = through
		}
		windows = append(windows, [2]string{from.Format(time.DateOnly), monthEnd.Format(time.DateOnly)})
		from = monthEnd.AddDate(0, 0, 1)
	}
	return windows, nil
}

func (s *Service) renewLease(ctx context.Context, connID string, p Principal) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE training_connections SET sync_lease_until=?,updated_at=? WHERE id=? AND household_id=? AND owner_user_id=? AND state='active' AND sync_state='running'`,
		fmtTime(s.now().Add(15*time.Minute)), fmtTime(s.now()), connID, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrSyncBusy
	}
	return nil
}

func (s *Service) setSyncState(ctx context.Context, connID string, p Principal, state, class string) error {
	_, err := s.DB.ExecContext(ctx, `
		UPDATE training_connections SET sync_state=?,last_error_class=?,sync_lease_until=CASE WHEN ?='running' THEN sync_lease_until ELSE NULL END,last_failed=CASE WHEN ? IN ('failed','auth_expired') THEN last_failed+1 ELSE last_failed END,updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND state='active'`,
		state, nullStr(class), state, state, fmtTime(s.now()), connID, p.HouseholdID, p.UserID)
	return err
}

func (s *Service) upsertSession(ctx context.Context, p Principal, connID string, row cliSummary, listHash string, listJSON []byte) (bool, bool, error) {
	if !s.connectionOwnedAndActive(ctx, p, connID) {
		return false, false, ErrNotConnected
	}
	extID := strconv.FormatInt(parseNumber(row.TrainingID), 10)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, false, err
	}
	defer func() { _ = tx.Rollback() }()
	var existingID, existingHash string
	err = tx.QueryRowContext(ctx, `
		SELECT id, raw_list_hash FROM training_sessions
		WHERE household_id=? AND owner_user_id=? AND connection_id=? AND external_id=?`,
		p.HouseholdID, p.UserID, connID, extID).Scan(&existingID, &existingHash)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, false, err
	}
	now := fmtTime(s.now())
	if err == nil {
		if existingHash != listHash {
			if _, err := tx.ExecContext(ctx, `
				UPDATE training_sessions SET session_type=?, title=?, workout_type=?, kind=?, start_ts=?, end_ts=?,
					duration_secs=?, calories=?, volume=?, local_date=NULL, raw_list_hash=?, detail_disposition='pending', updated_at=?
				WHERE id=? AND household_id=? AND owner_user_id=?`,
				int(parseNumber(row.SessionType)), row.Title, workoutType(row), kindForType(int(parseNumber(row.SessionType))),
				epochSeconds(row.StartTimestamp), epochSeconds(row.EndTimestamp), parseNumber(row.TrainingTime),
				parseNumber(row.Calories), volumeString(row.Volume), listHash, now,
				existingID, p.HouseholdID, p.UserID); err != nil {
				return false, false, err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO training_raw_payloads (id,household_id,owner_user_id,session_id,kind,schema_version,sha256,payload,created_at)
				VALUES (?,?,?,?,'list',1,?,?,?)
				ON CONFLICT(session_id,kind) DO UPDATE SET sha256=excluded.sha256,payload=excluded.payload,created_at=excluded.created_at`,
				newID(), p.HouseholdID, p.UserID, existingID, listHash, string(listJSON), now); err != nil {
				return false, false, err
			}
			if err := tx.Commit(); err != nil {
				return false, false, err
			}
			return false, true, nil
		}
		// Repair an archive row missing from an older interrupted import even
		// when the normalized list hash already matches.
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO training_raw_payloads (id,household_id,owner_user_id,session_id,kind,schema_version,sha256,payload,created_at)
			VALUES (?,?,?,?,'list',1,?,?,?)
			ON CONFLICT(session_id,kind) DO NOTHING`,
			newID(), p.HouseholdID, p.UserID, existingID, listHash, string(listJSON), now); err != nil {
			return false, false, err
		}
		if err := tx.Commit(); err != nil {
			return false, false, err
		}
		return false, false, nil
	}
	id := newID()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_sessions
		(id, household_id, owner_user_id, connection_id, source_account_id, origin_system, acquired_via, contract_version, external_id, source_ref, session_type, kind, title, workout_type,
		 start_ts, end_ts, duration_secs, calories, volume, local_date, raw_list_hash, detail_disposition, first_seen_at, updated_at)
	VALUES (?, ?, ?, ?, ?, 'speediance', 'speediance_cli', 'speediance-cli/a4b5ed2f219f863145c590563d56765b6a052763', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'pending', ?, ?)`,
		id, p.HouseholdID, p.UserID, connID, connID, extID, "speediance:"+extID, int(parseNumber(row.SessionType)),
		kindForType(int(parseNumber(row.SessionType))), row.Title, workoutType(row),
		epochSeconds(row.StartTimestamp), epochSeconds(row.EndTimestamp), parseNumber(row.TrainingTime),
		parseNumber(row.Calories), volumeString(row.Volume), listHash, now, now); err != nil {
		return false, false, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_raw_payloads (id, household_id, owner_user_id, session_id, kind, schema_version, sha256, payload, created_at)
		VALUES (?, ?, ?, ?, 'list', 1, ?, ?, ?)`,
		newID(), p.HouseholdID, p.UserID, id, listHash, string(listJSON), now); err != nil {
		return false, false, err
	}
	if err := tx.Commit(); err != nil {
		return false, false, err
	}
	return true, false, nil
}

func (s *Service) connectionOwnedAndActive(ctx context.Context, p Principal, connID string) bool {
	var n int
	err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM training_connections c
		JOIN household_memberships m ON m.household_id=c.household_id AND m.user_id=c.owner_user_id AND m.state='active'
	JOIN users u ON u.id=c.owner_user_id AND u.state='active'
	WHERE c.id=? AND c.household_id=? AND c.owner_user_id=? AND c.state='active'`,
		connID, p.HouseholdID, p.UserID).Scan(&n)
	return err == nil && n == 1
}

func parseNumber(n json.Number) int64 {
	if n == "" {
		return 0
	}
	if i, err := n.Int64(); err == nil {
		return i
	}
	if f, err := n.Float64(); err == nil {
		return int64(f)
	}
	return 0
}

func epochSeconds(n json.Number) int64 {
	value := parseNumber(n)
	if value > 1_000_000_000_000 {
		return value / 1000
	}
	return value
}

func volumeString(n json.Number) string {
	if n == "" {
		return "0.0"
	}
	return n.String()
}

func workoutType(row cliSummary) string {
	if row.CourseTypeStr != "" {
		return row.CourseTypeStr
	}
	return row.CategoryName
}

func kindForType(n int) string {
	switch {
	case n == 5:
		return "program"
	case n == 2 || n == 6:
		return "course"
	case n >= 1:
		return "free"
	default:
		return ""
	}
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// sortedDates returns the owner's distinct local dates for coverage reporting.
func (s *Service) sortedDates(ctx context.Context, p Principal) []string {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT DISTINCT local_date FROM training_sessions
		WHERE household_id=? AND owner_user_id=? AND local_date IS NOT NULL
		ORDER BY local_date`, p.HouseholdID, p.UserID)
	if err != nil {
		return nil
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var d string
		if rows.Scan(&d) == nil {
			out = append(out, d)
		}
	}
	sort.Strings(out)
	return out
}
