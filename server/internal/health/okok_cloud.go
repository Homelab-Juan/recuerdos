package health

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// OkOK cloud link/sync service (ADR 0016). Credentials live only
// in the SecretStore (0600 files outside SQLite in production);
// the DB stores the link/binding facts and sync bookkeeping —
// never credential material, tokens, or upstream payloads.

var (
	ErrSecretNotFound = errors.New("secret not found")
	ErrSyncBusy       = errors.New("sync already in progress")
	ErrRoleLinked     = errors.New("role linked to another account")
)

// OkokCredentials is the stored secret shape. It is never logged,
// never returned by any API, and only materializes in memory for
// the duration of a login.
type OkokCredentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// SecretStore persists per-link credentials outside SQLite.
type SecretStore interface {
	Put(id string, c OkokCredentials) error
	Get(id string) (OkokCredentials, error)
	Delete(id string) error
}

// FileSecretStore stores one 0600 JSON file per link id.
type FileSecretStore struct {
	Dir string
}

func (s *FileSecretStore) path(id string) (string, error) {
	if !isUUID(id) {
		return "", fmt.Errorf("secret id must be a UUID")
	}
	return filepath.Join(s.Dir, id+".json"), nil
}

func (s *FileSecretStore) Put(id string, c OkokCredentials) error {
	p, err := s.path(id)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.Dir, 0o750); err != nil {
		return err
	}
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func (s *FileSecretStore) Get(id string) (OkokCredentials, error) {
	p, err := s.path(id)
	if err != nil {
		return OkokCredentials{}, err
	}
	b, err := os.ReadFile(p) //nolint:gosec // path is Dir + validated UUID id
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return OkokCredentials{}, ErrSecretNotFound
		}
		return OkokCredentials{}, err
	}
	var c OkokCredentials
	if err := json.Unmarshal(b, &c); err != nil {
		return OkokCredentials{}, fmt.Errorf("secret corrupt")
	}
	return c, nil
}

func (s *FileSecretStore) Delete(id string) error {
	p, err := s.path(id)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// MemorySecretStore is the no-data-dir fallback (ephemeral dev).
type MemorySecretStore struct {
	mu sync.Mutex
	m  map[string]OkokCredentials
}

func NewMemorySecretStore() *MemorySecretStore {
	return &MemorySecretStore{m: map[string]OkokCredentials{}}
}

func (s *MemorySecretStore) Put(id string, c OkokCredentials) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.m[id] = c
	return nil
}

func (s *MemorySecretStore) Get(id string) (OkokCredentials, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.m[id]
	if !ok {
		return OkokCredentials{}, ErrSecretNotFound
	}
	return c, nil
}

func (s *MemorySecretStore) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, id)
	return nil
}

// CloudStatus is the owner-visible link state (no secrets, no
// other members' data).
type CloudStatus struct {
	Linked       bool
	RoleID       int64
	RoleNickname string
	LinkedAt     *time.Time
	LastSyncAt   *time.Time
	LastSync     *SyncCounts
}

// SyncCounts is the per-run accounting returned to the owner.
type SyncCounts struct {
	Fetched  int `json:"fetched"`
	Inserted int `json:"inserted"`
	Replayed int `json:"replayed"`
	Skipped  int `json:"skipped"`
	Failed   int `json:"failed"`
}

type cloudLinkRow struct {
	id           string
	bindingID    string
	roleID       int64
	roleNickname sql.NullString
	lastSyncAt   sql.NullString
	lastFetched  sql.NullInt64
	lastInserted sql.NullInt64
	lastReplayed sql.NullInt64
	lastSkipped  sql.NullInt64
	lastFailed   sql.NullInt64
	createdAt    string
}

func (l cloudLinkRow) status() CloudStatus {
	st := CloudStatus{Linked: true, RoleID: l.roleID, RoleNickname: l.roleNickname.String}
	if t, err := parseTime(l.createdAt); err == nil {
		tt := t
		st.LinkedAt = &tt
	}
	if l.lastSyncAt.Valid {
		if t, err := parseTime(l.lastSyncAt.String); err == nil {
			tt := t
			st.LastSyncAt = &tt
			st.LastSync = &SyncCounts{
				Fetched:  int(l.lastFetched.Int64),
				Inserted: int(l.lastInserted.Int64),
				Replayed: int(l.lastReplayed.Int64),
				Skipped:  int(l.lastSkipped.Int64),
				Failed:   int(l.lastFailed.Int64),
			}
		}
	}
	return st
}

// CloudService owns link lifecycle and manual sync.
type CloudService struct {
	DB      *sql.DB
	Secrets SecretStore
	Ingest  *IngestService
	// NewClient mints a fresh logged-out client per operation.
	NewClient func() OkokClient
	Now       func() time.Time

	mu      sync.Mutex
	syncing map[string]bool
}

func NewCloudService(db *sql.DB, secrets SecretStore, ingest *IngestService) *CloudService {
	return &CloudService{
		DB: db, Secrets: secrets, Ingest: ingest,
		NewClient: func() OkokClient { return &HTTPOkokClient{} },
		syncing:   map[string]bool{},
	}
}

func (s *CloudService) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *CloudService) client() OkokClient {
	if s.NewClient != nil {
		return s.NewClient()
	}
	return &HTTPOkokClient{}
}

func validateOkokCredsInput(email, password string) error {
	email = strings.TrimSpace(email)
	if email == "" || len(email) > 254 || !strings.Contains(email, "@") ||
		password == "" || len(password) > 256 {
		return validationf("email and password required")
	}
	return nil
}

// PreviewRoles verifies credentials against OkOK and lists roles.
// Nothing is persisted (ADR 0016 D3: link confirms afterwards).
func (s *CloudService) PreviewRoles(ctx context.Context, email, password string) ([]OkokRole, error) {
	if err := validateOkokCredsInput(email, password); err != nil {
		return nil, err
	}
	return s.client().Login(ctx, strings.TrimSpace(email), password)
}

const cloudLinkCols = `id, binding_id, external_role_id, external_role_nickname,
	last_sync_at, last_fetched, last_inserted, last_replayed, last_skipped, last_failed, created_at`

func scanCloudLink(sc interface{ Scan(...any) error }) (cloudLinkRow, error) {
	var l cloudLinkRow
	err := sc.Scan(&l.id, &l.bindingID, &l.roleID, &l.roleNickname,
		&l.lastSyncAt, &l.lastFetched, &l.lastInserted, &l.lastReplayed,
		&l.lastSkipped, &l.lastFailed, &l.createdAt)
	return l, err
}

func (s *CloudService) activeLink(ctx context.Context, p Principal) (cloudLinkRow, bool, error) {
	row := s.DB.QueryRowContext(ctx, `
		SELECT `+cloudLinkCols+` FROM health_cloud_links
		WHERE household_id = ? AND owner_user_id = ? AND provider = 'okok_cloud' AND state = 'active'`,
		p.HouseholdID, p.UserID)
	l, err := scanCloudLink(row)
	if errors.Is(err, sql.ErrNoRows) {
		return cloudLinkRow{}, false, nil
	}
	if err != nil {
		return cloudLinkRow{}, false, err
	}
	return l, true, nil
}

// Status reports the owner's own link state.
func (s *CloudService) Status(ctx context.Context, p Principal) (CloudStatus, error) {
	l, found, err := s.activeLink(ctx, p)
	if err != nil {
		return CloudStatus{}, err
	}
	if !found {
		return CloudStatus{Linked: false}, nil
	}
	return l.status(), nil
}

// Link verifies credentials, resolves the selected role, stores the
// secret, and (atomically) replaces any existing link+binding.
func (s *CloudService) Link(ctx context.Context, p Principal, email, password string, roleID int64) (CloudStatus, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return CloudStatus{}, validationf("resolved principal required")
	}
	email = strings.TrimSpace(email)
	if err := validateOkokCredsInput(email, password); err != nil {
		return CloudStatus{}, err
	}
	roles, err := s.client().Login(ctx, email, password)
	if err != nil {
		return CloudStatus{}, err
	}
	var chosen *OkokRole
	if roleID == 0 {
		if len(roles) == 1 {
			chosen = &roles[0]
		} else {
			return CloudStatus{}, validationf("role selection required")
		}
	} else {
		for i := range roles {
			if roles[i].ID == roleID {
				chosen = &roles[i]
				break
			}
		}
		if chosen == nil {
			return CloudStatus{}, validationf("role not found")
		}
	}

	// A role belongs to exactly one Recuerdos account at a time.
	var other int
	err = s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM health_cloud_links
		WHERE provider = 'okok_cloud' AND external_role_id = ? AND state = 'active'
		  AND NOT (household_id = ? AND owner_user_id = ?)`,
		chosen.ID, p.HouseholdID, p.UserID).Scan(&other)
	if err != nil {
		return CloudStatus{}, err
	}
	if other > 0 {
		return CloudStatus{}, fmt.Errorf("%w: role already linked", ErrValidation)
	}

	oldLink, _, _ := s.activeLink(ctx, p)
	linkID := newUUIDv4()
	bindingID := newUUIDv4()
	nowStr := fmtTime(s.now())
	creds := OkokCredentials{Email: email, Password: password}
	if err := s.Secrets.Put(linkID, creds); err != nil {
		return CloudStatus{}, fmt.Errorf("secret store: %w", err)
	}
	cleanupSecret := true
	defer func() {
		if cleanupSecret {
			_ = s.Secrets.Delete(linkID)
		}
	}()

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return CloudStatus{}, err
	}
	defer tx.Rollback() //nolint:errcheck

	// Revoke prior link+binding for this owner (replace semantics).
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_cloud_links SET state = 'revoked', revoked_at = ?, updated_at = ?
		WHERE household_id = ? AND owner_user_id = ? AND provider = 'okok_cloud' AND state = 'active'`,
		nowStr, nowStr, p.HouseholdID, p.UserID); err != nil {
		return CloudStatus{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_bindings SET state = 'revoked', revoked_at = ?, updated_at = ?
		WHERE household_id = ? AND owner_user_id = ? AND origin_system = 'okok_cloud' AND state = 'active'`,
		nowStr, nowStr, p.HouseholdID, p.UserID); err != nil {
		return CloudStatus{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok_cloud', NULL, 'active', ?, ?)`,
		bindingID, p.HouseholdID, p.UserID, nowStr, nowStr); err != nil {
		return CloudStatus{}, err
	}
	var nickname any
	if chosen.Nickname != "" {
		nickname = chosen.Nickname
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO health_cloud_links (id, household_id, owner_user_id, provider, binding_id,
			external_role_id, external_role_nickname, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok_cloud', ?, ?, ?, 'active', ?, ?)`,
		linkID, p.HouseholdID, p.UserID, bindingID, chosen.ID, nickname, nowStr, nowStr); err != nil {
		return CloudStatus{}, err
	}
	if err := tx.Commit(); err != nil {
		return CloudStatus{}, err
	}
	cleanupSecret = false
	if oldLink.id != "" && oldLink.id != linkID {
		_ = s.Secrets.Delete(oldLink.id)
	}
	return CloudStatus{
		Linked: true, RoleID: chosen.ID, RoleNickname: chosen.Nickname,
		LinkedAt: ptrTime(s.now()),
	}, nil
}

func ptrTime(t time.Time) *time.Time { return &t }

// Unlink revokes the link+binding and deletes the secret. Imported
// rows stay with their owner. Idempotent.
func (s *CloudService) Unlink(ctx context.Context, p Principal) error {
	l, found, err := s.activeLink(ctx, p)
	if err != nil {
		return err
	}
	if !found {
		return nil
	}
	nowStr := fmtTime(s.now())
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_cloud_links SET state = 'revoked', revoked_at = ?, updated_at = ?
		WHERE id = ? AND household_id = ? AND owner_user_id = ?`,
		nowStr, nowStr, l.id, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE health_bindings SET state = 'revoked', revoked_at = ?, updated_at = ?
		WHERE id = ? AND household_id = ?`,
		nowStr, nowStr, l.bindingID, p.HouseholdID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.Secrets.Delete(l.id)
}

const (
	okokInitialBackfillDays = 365
	okokOverlapDays         = 7
)

// Sync fetches the bounded window for the linked role and ingests
// each record through the canonical pipeline (ADR 0016 D6).
func (s *CloudService) Sync(ctx context.Context, p Principal) (SyncCounts, error) {
	l, found, err := s.activeLink(ctx, p)
	if err != nil {
		return SyncCounts{}, err
	}
	if !found {
		return SyncCounts{}, ErrNoBinding
	}
	s.mu.Lock()
	if s.syncing == nil {
		s.syncing = map[string]bool{}
	}
	if s.syncing[l.id] {
		s.mu.Unlock()
		return SyncCounts{}, ErrSyncBusy
	}
	s.syncing[l.id] = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.syncing, l.id)
		s.mu.Unlock()
	}()

	creds, err := s.Secrets.Get(l.id)
	if err != nil {
		return SyncCounts{}, fmt.Errorf("%w: secret unavailable", ErrOkokAuth)
	}
	client := s.client()
	if _, err := client.Login(ctx, creds.Email, creds.Password); err != nil {
		return SyncCounts{}, err
	}
	now := s.now()
	start := now.AddDate(0, 0, -okokInitialBackfillDays)
	if l.lastSyncAt.Valid {
		if t, err := parseTime(l.lastSyncAt.String); err == nil {
			start = t.AddDate(0, 0, -okokOverlapDays)
		}
	}
	rows, err := client.FetchMeasurements(ctx, l.roleID, start.UnixMilli(), now.UnixMilli())
	if err != nil {
		return SyncCounts{}, err
	}

	// Naive vendor wall times derive UTC via the household zone
	// (recorded basis; ADR 0016 addendum). Unknown/empty zone
	// leaves them unzoned rather than guessing.
	var householdTZ string
	_ = s.DB.QueryRowContext(ctx, `SELECT COALESCE(timezone, '') FROM households WHERE id = ?`, p.HouseholdID).Scan(&householdTZ)

	counts := SyncCounts{Fetched: len(rows)}
	for _, raw := range rows {
		req, skip := MapOkokMeasurement(raw, l.roleID, householdTZ)
		if skip != "" {
			counts.Skipped++
			continue
		}
		res, err := s.Ingest.IngestFromProvider(ctx, p, req, OriginOkokCloud, AcquiredOkokCloudAPI)
		switch {
		case err != nil:
			counts.Failed++
		case res.Replayed:
			counts.Replayed++
		default:
			counts.Inserted++
		}
	}

	// Cursor advances only after the batch processed (per-record
	// atomicity inside the pipeline).
	nowStr := fmtTime(now)
	if _, err := s.DB.ExecContext(ctx, `
		UPDATE health_cloud_links SET last_sync_at = ?, last_fetched = ?, last_inserted = ?,
			last_replayed = ?, last_skipped = ?, last_failed = ?, updated_at = ?
		WHERE id = ? AND household_id = ? AND owner_user_id = ?`,
		nowStr, counts.Fetched, counts.Inserted, counts.Replayed, counts.Skipped, counts.Failed,
		nowStr, l.id, p.HouseholdID, p.UserID); err != nil {
		return counts, err
	}
	return counts, nil
}
