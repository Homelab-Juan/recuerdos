package training

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"recuerdos/internal/identity"
)

func addOutsider(t *testing.T, w *testWorld, suffix string) Principal {
	t.Helper()
	ctx := context.Background()
	userID := "outsider-" + suffix
	householdID := "household-" + suffix
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var hash, algo string
	if err := w.db.QueryRowContext(ctx, `SELECT password_hash, password_algo FROM users WHERE id=?`, w.otherID).Scan(&hash, &algo); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `INSERT INTO users (id,login_name,password_hash,password_algo,state,created_at,updated_at) VALUES (?,?,?,?,'active',?,?)`,
		userID, "outsider-"+suffix, hash, algo, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `INSERT INTO households (id,name,created_at,updated_at) VALUES (?,?,?,?)`,
		householdID, "Household "+suffix, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `INSERT INTO household_memberships (id,user_id,household_id,role,state,created_at,updated_at) VALUES (?,?,?,'owner','active',?,?)`,
		"link-"+suffix, userID, householdID, now, now); err != nil {
		t.Fatal(err)
	}
	return Principal{UserID: userID, HouseholdID: householdID}
}

func auditCount(t *testing.T, w *testWorld, event string) int {
	t.Helper()
	var n int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM audit_events WHERE event_type=?`, event).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func credentialPath(t *testing.T, w *testWorld, connID string) string {
	t.Helper()
	return filepath.Join(w.dataDir, "secrets", "speediance", connID, "credentials.enc")
}

func TestConnectRememberCredentialsEncryptedAndDeletion(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	conn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}
	if !conn.RememberCredentials {
		t.Fatal("connection did not record remember_credentials")
	}
	path := credentialPath(t, w, conn.ID)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("credential file permissions = %o, want 600", info.Mode().Perm())
	}
	raw, _ := os.ReadFile(path)
	if bytes.Contains(raw, []byte("owner@example.test")) || bytes.Contains(raw, []byte("ephemeral-password")) {
		t.Fatalf("credential file leaked plaintext: %s", raw)
	}
	saved, err := w.service.Credentials.Get(CredentialBinding{
		HouseholdID: w.household, UserID: w.ownerID, ConnectionID: conn.ID, ExternalUserID: conn.ExternalUserID,
	})
	if err != nil || saved.Email != "owner@example.test" || saved.Password != "ephemeral-password" {
		t.Fatalf("saved credentials = %+v, err=%v", saved, err)
	}

	status, err := w.service.Status(ctx, w.owner)
	if err != nil {
		t.Fatal(err)
	}
	if !status.CredentialStorage || !status.CredentialsSaved || status.Connection == nil || !status.Connection.RememberCredentials {
		t.Errorf("owner status flags = %+v conn=%+v", status, status.Connection)
	}
	dto, _ := json.Marshal(status)
	if strings.Contains(string(dto), "owner@example.test") || strings.Contains(string(dto), "ephemeral-password") || strings.Contains(string(dto), "token-owner") {
		t.Errorf("status DTO leaked credentials/token: %s", dto)
	}

	otherStatus, err := w.service.Status(ctx, w.other)
	if err != nil {
		t.Fatal(err)
	}
	if otherStatus.Connected || otherStatus.CredentialsSaved || !otherStatus.CredentialStorage || otherStatus.Connection != nil {
		t.Errorf("other principal status leaked owner credential state: %+v", otherStatus)
	}

	// Reconnect with remember=false deletes previously saved credentials.
	conn, err = w.service.Connect(ctx, w.owner, "owner@example.test", "new-password-2", "Global", 1, false)
	if err != nil {
		t.Fatal(err)
	}
	if conn.RememberCredentials {
		t.Error("reconnect remember=false still reported remember_credentials")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("reconnect remember=false retained credential file: %v", err)
	}
	status, err = w.service.Status(ctx, w.owner)
	if err != nil || status.CredentialsSaved {
		t.Errorf("status after forget = %+v err=%v, want credentials_saved=false", status, err)
	}

	// Reconnect with remember=true then disconnect deletes both secrets.
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "new-password-3", "Global", 1, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("remembered reconnect did not save creds: %v", err)
	}
	tokenPath, _ := w.service.Secrets.path(conn.ID)
	if err := w.service.Disconnect(ctx, w.owner); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("disconnect retained credential file: %v", err)
	}
	if _, err := os.Stat(tokenPath); !os.IsNotExist(err) {
		t.Errorf("disconnect retained token file: %v", err)
	}

	// Membership revocation deletes only the revoked member's secrets.
	conn, err = w.service.Connect(ctx, w.owner, "owner@example.test", "owner-pass", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}
	ownerCredPath := credentialPath(t, w, conn.ID)
	w.mu.Lock()
	w.providerUserID = "speediance-member-account"
	w.mu.Unlock()
	memberConn, err := w.service.Connect(ctx, w.other, "member@example.test", "member-pass", "EU", 2, true)
	if err != nil {
		t.Fatal(err)
	}
	memberCredPath := credentialPath(t, w, memberConn.ID)
	memberTokenPath, _ := w.service.Secrets.path(memberConn.ID)
	if err := w.service.RevokeOwner(ctx, w.otherID, w.household); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{memberCredPath, memberTokenPath} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Errorf("membership revocation retained %s: %v", p, err)
		}
	}
	if _, err := os.Stat(ownerCredPath); err != nil {
		t.Errorf("revocation deleted owner credentials: %v", err)
	}
	var auditDetails string
	if err := w.db.QueryRow(`SELECT COALESCE(group_concat(details,''),'') FROM audit_events`).Scan(&auditDetails); err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"ephemeral-password", "new-password-2", "new-password-3", "owner-pass", "member-pass", "@example.test"} {
		if strings.Contains(auditDetails, secret) {
			t.Errorf("audit details contain secret %q", secret)
		}
	}
}

func TestConnectRememberFailsClosedWithoutStorage(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	w.service.Credentials = nil
	before := len(w.commands)
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true); !errors.Is(err, ErrCredentialStorage) {
		t.Fatalf("remember without storage error = %v, want ErrCredentialStorage", err)
	}
	if len(w.commands) != before {
		t.Errorf("remember without storage invoked provider binary: %d→%d", before, len(w.commands))
	}
	status, err := w.service.Status(ctx, w.owner)
	if err != nil || status.CredentialStorage || status.CredentialsSaved {
		t.Errorf("unconfigured status = %+v err=%v", status, err)
	}
	// Connecting without remembering still works.
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatalf("connect without remember failed: %v", err)
	}

	// A store constructed without keys is also unconfigured.
	unconfigured, err := NewCredentialStore(filepath.Join(w.dataDir, "secrets"))
	if err != nil {
		t.Fatal(err)
	}
	w.service.Credentials = unconfigured
	if _, err := w.service.Connect(ctx, w.other, "member@example.test", "ephemeral-password", "Global", 1, true); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("unconfigured store error = %v, want ErrCredentialStorage", err)
	}
}

func TestAutoReauthOnMissingAndExpiredToken(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	var nowMu sync.Mutex
	setNow := func(tm time.Time) { nowMu.Lock(); now = tm; nowMu.Unlock() }
	w.service.Now = func() time.Time { nowMu.Lock(); defer nowMu.Unlock(); return now }
	conn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}
	if w.provision != 1 {
		t.Fatalf("initial provision count = %d, want 1", w.provision)
	}
	w.mu.Lock()
	w.providerUserID = "speediance-user-7"
	w.mu.Unlock()

	// Missing token file triggers one credential-backed login and a retry.
	if err := w.service.Secrets.Delete(conn.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.service.Sync(ctx, w.owner, 7); err != nil {
		t.Fatalf("sync after missing token = %v", err)
	}
	if w.provision != 2 {
		t.Errorf("provision calls after missing token = %d, want 2", w.provision)
	}
	if len(w.provisionEmails) < 2 || w.provisionEmails[1] != "owner@example.test" {
		t.Errorf("provision emails = %v, want saved email used", w.provisionEmails)
	}
	tok, err := w.service.Secrets.Get(conn.ID)
	if err != nil || tok.UserID != "speediance-user-7" || tok.Token != "token-owner-2" {
		t.Errorf("refreshed token = %+v err=%v", tok, err)
	}
	if got := auditCount(t, w, "training.speediance.reauth"); got != 1 {
		t.Errorf("reauth audit count = %d, want 1", got)
	}
	status, _ := w.service.Status(ctx, w.owner)
	if status.SyncState != "idle" || status.RequiresAction != "" {
		t.Errorf("status after reauth = %+v", status)
	}

	// An explicit auth rejection (exit 2) from the provider triggers reauth
	// and retries the same read-only command once.
	setNow(now.Add(20 * time.Minute))
	w.mu.Lock()
	w.syncAuthFailures = 1
	w.mu.Unlock()
	if _, err := w.service.Sync(ctx, w.owner, 7); err != nil {
		t.Fatalf("sync after exit-2 auth rejection = %v", err)
	}
	if w.provision != 3 {
		t.Errorf("provision calls after exit-2 = %d, want 3", w.provision)
	}
	if got := auditCount(t, w, "training.speediance.reauth"); got != 2 {
		t.Errorf("reauth audit count = %d, want 2", got)
	}

	// Library and Current use the same path.
	setNow(now.Add(40 * time.Minute))
	w.mu.Lock()
	w.syncAuthFailures = 1
	w.mu.Unlock()
	lib, err := w.service.Library(ctx, w.owner)
	if err != nil || len(lib) != 1 {
		t.Fatalf("library after reauth = %v err=%v", lib, err)
	}
	if w.provision != 4 {
		t.Errorf("provision calls after library = %d, want 4", w.provision)
	}
	setNow(now.Add(60 * time.Minute))
	w.mu.Lock()
	w.syncAuthFailures = 1
	w.mu.Unlock()
	if _, err := w.service.Current(ctx, w.owner, 7); err != nil {
		t.Fatalf("current after reauth = %v", err)
	}
	if w.provision != 5 {
		t.Errorf("provision calls after current = %d, want 5", w.provision)
	}

	// Within the 15-minute backoff another auth rejection parks instead of
	// calling provisioning again.
	w.mu.Lock()
	w.syncAuthFailures = 1
	w.mu.Unlock()
	if _, err := w.service.Current(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Errorf("rate-limited current error = %v, want ErrAuthExpired", err)
	}
	if w.provision != 5 {
		t.Errorf("rate-limited reauth called provisioning: count = %d, want 5", w.provision)
	}
	status, _ = w.service.Status(ctx, w.owner)
	if status.SyncState != "auth_expired" || status.RequiresAction != "reconnect" {
		t.Errorf("rate-limited status = %+v, want auth_expired", status)
	}
}

func TestAutoReauthFailureParksWithoutLoopAndRateLimits(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	var nowMu sync.Mutex
	w.service.Now = func() time.Time { nowMu.Lock(); defer nowMu.Unlock(); return now }
	advance := func(d time.Duration) { nowMu.Lock(); now = now.Add(d); nowMu.Unlock() }

	conn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}
	if err := w.service.Secrets.Delete(conn.ID); err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.provisionFail = true
	beforeSync := len(w.commands)
	w.mu.Unlock()
	if _, err := w.service.Sync(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Fatalf("failed reauth error = %v, want ErrAuthExpired", err)
	}
	if w.provision != 2 {
		t.Errorf("provision count after failed reauth = %d, want 2 (one connect + one attempt)", w.provision)
	}
	if got := auditCount(t, w, "training.speediance.reauth_failed"); got != 1 {
		t.Errorf("reauth_failed audit count = %d, want 1", got)
	}
	if got := auditCount(t, w, "training.speediance.auth_parked"); got < 1 {
		t.Errorf("auth_parked audit count = %d, want ≥1", got)
	}
	if len(w.commands) != beforeSync+1 {
		t.Errorf("failed reauth looped provider calls: %d→%d", beforeSync, len(w.commands))
	}
	status, _ := w.service.Status(ctx, w.owner)
	if status.SyncState != "auth_expired" || status.RequiresAction != "reconnect" || !status.CredentialsSaved {
		t.Errorf("status after failed reauth = %+v", status)
	}

	// A second request inside the backoff window does not retry provisioning.
	if _, err := w.service.Sync(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Fatalf("rate-limited error = %v, want ErrAuthExpired", err)
	}
	if w.provision != 2 {
		t.Errorf("rate-limited retry called provisioning: count = %d, want 2", w.provision)
	}
	if got := auditCount(t, w, "training.speediance.reauth_failed"); got != 1 {
		t.Errorf("rate-limited retry duplicated reauth_failed audit: %d", got)
	}

	// After the backoff, a successful login resumes sync.
	advance(16 * time.Minute)
	w.mu.Lock()
	w.provisionFail = false
	w.mu.Unlock()
	if _, err := w.service.Sync(ctx, w.owner, 7); err != nil {
		t.Fatalf("sync after backoff reauth = %v", err)
	}
	if w.provision != 3 {
		t.Errorf("provision count after backoff = %d, want 3", w.provision)
	}
	status, _ = w.service.Status(ctx, w.owner)
	if status.SyncState != "idle" || status.RequiresAction != "" {
		t.Errorf("status after recovered reauth = %+v", status)
	}
}

func TestAutoReauthRejectsAccountMismatchAndMissingCredentialFile(t *testing.T) {
	t.Run("account mismatch", func(t *testing.T) {
		w := newTestWorld(t)
		ctx := context.Background()
		conn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true)
		if err != nil {
			t.Fatal(err)
		}
		if err := w.service.Secrets.Delete(conn.ID); err != nil {
			t.Fatal(err)
		}
		w.mu.Lock()
		w.providerUserID = "speediance-other-account"
		w.mu.Unlock()
		if _, err := w.service.Sync(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
			t.Fatalf("mismatched reauth error = %v, want ErrAuthExpired", err)
		}
		if _, err := w.service.Secrets.Get(conn.ID); !errors.Is(err, ErrAuthExpired) {
			t.Errorf("mismatched account wrote a token: %v", err)
		}
		if got := auditCount(t, w, "training.speediance.reauth_failed"); got != 1 {
			t.Errorf("reauth_failed count = %d, want 1", got)
		}
	})
	t.Run("missing credential file", func(t *testing.T) {
		w := newTestWorld(t)
		ctx := context.Background()
		conn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true)
		if err != nil {
			t.Fatal(err)
		}
		if err := w.service.Secrets.Delete(conn.ID); err != nil {
			t.Fatal(err)
		}
		if err := w.service.Credentials.Delete(conn.ID); err != nil {
			t.Fatal(err)
		}
		beforeProvision := w.provision
		if _, err := w.service.Sync(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
			t.Fatalf("missing credential file error = %v, want ErrAuthExpired", err)
		}
		if w.provision != beforeProvision {
			t.Errorf("missing credential file invoked provisioning: %d→%d", beforeProvision, w.provision)
		}
		status, _ := w.service.Status(ctx, w.owner)
		if status.CredentialsSaved {
			t.Errorf("status reports credentials_saved with no readable file: %+v", status)
		}
		if got := auditCount(t, w, "training.speediance.reauth_failed"); got != 1 {
			t.Errorf("reauth_failed count = %d, want 1", got)
		}
	})
}

func TestPublishAuthRejectionReauthsOnceUnknownNeverRetries(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, true); err != nil {
		t.Fatal(err)
	}
	plan, err := w.service.CreatePlan(ctx, w.owner, Plan{
		Name: "Pull", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.publishAuthFailures = 1
	w.mu.Unlock()
	res, err := w.service.Publish(ctx, w.owner, plan.ID, "", plan.Revision, true)
	if err != nil {
		t.Fatalf("publish with auth rejection = %v", err)
	}
	if res.TemplateCode != "template-123" {
		t.Errorf("published template = %+v", res)
	}
	if w.provision != 2 {
		t.Errorf("provision calls after publish reauth = %d, want 2", w.provision)
	}
	if got := auditCount(t, w, "training.speediance.reauth"); got != 1 {
		t.Errorf("reauth audit count = %d, want 1", got)
	}
	var state string
	if err := w.db.QueryRow(`SELECT state FROM training_publish_attempts WHERE plan_id=? AND revision=?`, plan.ID, plan.Revision).Scan(&state); err != nil || state != "published" {
		t.Errorf("attempt state = %q err=%v, want published", state, err)
	}

	// An unknown publish outcome is never retried and never triggers reauth.
	plan2, err := w.service.CreatePlan(ctx, w.owner, Plan{
		Name: "Unknown", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.mode = "publish-unknown"
	beforeProvision := w.provision
	beforeCommands := len(w.commands)
	w.mu.Unlock()
	if _, err := w.service.Publish(ctx, w.owner, plan2.ID, "", plan2.Revision, true); !errors.Is(err, ErrPublishUnknown) {
		t.Fatalf("unknown publish error = %v, want ErrPublishUnknown", err)
	}
	if w.provision != beforeProvision {
		t.Errorf("unknown publish triggered reauth: %d→%d", beforeProvision, w.provision)
	}
	if _, err := w.service.Publish(ctx, w.owner, plan2.ID, "", plan2.Revision, true); !errors.Is(err, ErrPublishUnknown) {
		t.Errorf("retry unknown publish = %v, want ErrPublishUnknown", err)
	}
	if w.provision != beforeProvision {
		t.Errorf("retry unknown publish triggered reauth: %d→%d", beforeProvision, w.provision)
	}
	if len(w.commands) != beforeCommands+1 {
		t.Errorf("unknown publish retried remote create: commands %d→%d", beforeCommands, len(w.commands))
	}
}

func TestTwoPrincipalsCredentialIsolation(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	outsider := addOutsider(t, w, "3")

	ownerConn, err := w.service.Connect(ctx, w.owner, "owner@example.test", "owner-pass", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.providerUserID = "speediance-member"
	w.mu.Unlock()
	memberConn, err := w.service.Connect(ctx, w.other, "member@example.test", "member-pass", "EU", 2, true)
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.providerUserID = "speediance-outsider"
	w.mu.Unlock()
	outsiderConn, err := w.service.Connect(ctx, outsider, "outsider@example.test", "outsider-pass", "Global", 1, true)
	if err != nil {
		t.Fatal(err)
	}

	for name, tc := range map[string]struct {
		p      Principal
		connID string
		email  string
	}{
		"owner":    {w.owner, ownerConn.ID, "owner@example.test"},
		"member":   {w.other, memberConn.ID, "member@example.test"},
		"outsider": {outsider, outsiderConn.ID, "outsider@example.test"},
	} {
		st, err := w.service.Status(ctx, tc.p)
		if err != nil {
			t.Fatalf("%s status: %v", name, err)
		}
		if !st.Connected || !st.CredentialsSaved || st.Connection.ID != tc.connID {
			t.Errorf("%s status = %+v, want own saved connection %s", name, st, tc.connID)
		}
		creds, err := w.service.Credentials.Get(CredentialBinding{
			HouseholdID: tc.p.HouseholdID, UserID: tc.p.UserID, ConnectionID: tc.connID, ExternalUserID: st.Connection.ExternalUserID,
		})
		if err != nil || creds.Email != tc.email {
			t.Errorf("%s credentials = %+v err=%v, want %s", name, creds, err, tc.email)
		}
		// Copying another connection's ciphertext under this connection path
		// must fail decryption: the key and AAD are bound to the connection.
		if name != "owner" {
			otherRaw, err := os.ReadFile(credentialPath(t, w, ownerConn.ID))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(credentialPath(t, w, tc.connID), otherRaw, 0o600); err != nil {
				t.Fatal(err)
			}
			if _, err := w.service.Credentials.Get(CredentialBinding{
				HouseholdID: tc.p.HouseholdID, UserID: tc.p.UserID, ConnectionID: tc.connID, ExternalUserID: st.Connection.ExternalUserID,
			}); !errors.Is(err, ErrCredentialStorage) {
				t.Errorf("%s decrypted owner credential copy: %v", name, err)
			}
			// Restore own credentials for subsequent operations.
			email := tc.email
			password := strings.TrimSuffix(email, "@example.test") + "-pass"
			if tc.email == "outsider@example.test" {
				password = "outsider-pass"
			}
			if err := w.service.Credentials.Put(CredentialBinding{
				HouseholdID: tc.p.HouseholdID, UserID: tc.p.UserID, ConnectionID: tc.connID, ExternalUserID: st.Connection.ExternalUserID,
			}, SpeedianceCredentials{Email: email, Password: password}); err != nil {
				t.Fatal(err)
			}
		}
	}

	// A member's operation never reads or refreshes the owner's token/credentials.
	if err := w.service.Secrets.Delete(ownerConn.ID); err != nil {
		t.Fatal(err)
	}
	if err := w.service.Secrets.Delete(memberConn.ID); err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.providerUserID = "speediance-member"
	beforeProvisions := w.provision
	w.mu.Unlock()
	if _, err := w.service.Sync(ctx, w.other, 7); err != nil {
		t.Fatalf("member sync: %v", err)
	}
	if w.provision != beforeProvisions+1 {
		t.Errorf("member sync provision calls = %d, want %d", w.provision, beforeProvisions+1)
	}
	if _, err := w.service.Secrets.Get(ownerConn.ID); !errors.Is(err, ErrAuthExpired) {
		t.Errorf("member sync touched owner's token: %v", err)
	}
	if _, err := w.service.Secrets.Get(memberConn.ID); err != nil {
		t.Errorf("member sync did not refresh member token: %v", err)
	}
	lastEmail := w.provisionEmails[len(w.provisionEmails)-1]
	if lastEmail != "member@example.test" {
		t.Errorf("member sync used credentials for %q, want member email", lastEmail)
	}

	// Disconnect for the member leaves owner and outsider secrets intact.
	if err := w.service.Disconnect(ctx, w.other); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{credentialPath(t, w, ownerConn.ID), credentialPath(t, w, outsiderConn.ID)} {
		if _, err := os.Stat(p); err != nil {
			t.Errorf("member disconnect removed another user's credential file %s: %v", p, err)
		}
	}
	if _, err := os.Stat(credentialPath(t, w, memberConn.ID)); !os.IsNotExist(err) {
		t.Errorf("member disconnect retained member credentials: %v", err)
	}
	// Hidden cross-household state: outsider only sees its own connection.
	st, err := w.service.Status(ctx, outsider)
	if err != nil || !st.Connected || st.Connection.ID != outsiderConn.ID || st.CredentialsSaved != true {
		t.Errorf("outsider status = %+v err=%v", st, err)
	}
}

func TestTrainingUsersSyncConcurrentlyAndSameUserIsSerialized(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "owner-pass", "Global", 1, true); err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.providerUserID = "speediance-member"
	w.mu.Unlock()
	if _, err := w.service.Connect(ctx, w.other, "member@example.test", "member-pass", "Global", 1, true); err != nil {
		t.Fatal(err)
	}
	baseRun := w.service.Run
	entered := make(chan struct{}, 2)
	release := make(chan struct{})
	w.service.Run = func(ctx context.Context, binary string, args, env []string, stdin []byte, timeout time.Duration) (runResult, error) {
		if binary == "/pinned/speediance-sync" && len(args) > 0 && args[0] == "workouts" && containsArg(args, "--provider-raw") {
			entered <- struct{}{}
			select {
			case <-release:
			case <-time.After(2 * time.Second):
				return runResult{Code: 4}, fmt.Errorf("concurrent user was blocked by another user's sync")
			}
		}
		return baseRun(ctx, binary, args, env, stdin, timeout)
	}
	var wg sync.WaitGroup
	errs := make([]error, 2)
	principals := []Principal{w.owner, w.other}
	for i, p := range principals {
		wg.Add(1)
		go func(i int, p Principal) {
			defer wg.Done()
			_, errs[i] = w.service.Sync(ctx, p, 7)
		}(i, p)
	}
	for i := 0; i < 2; i++ {
		select {
		case <-entered:
		case <-time.After(2 * time.Second):
			t.Fatal("two different users did not reach the provider concurrently (global lock still present?)")
		}
	}
	close(release)
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Errorf("concurrent sync %d: %v", i, err)
		}
	}

	// Same user's parallel syncs are serialized by the owner lock; one wins,
	// the other sees the recent-sync busy state rather than running at once.
	w.service.Now = func() time.Time { return time.Date(2026, 12, 26, 13, 0, 0, 0, time.UTC) }
	var active, maxActive int32
	w.service.Run = func(ctx context.Context, binary string, args, env []string, stdin []byte, timeout time.Duration) (runResult, error) {
		if binary == "/pinned/speediance-sync" && len(args) > 0 && args[0] == "workouts" {
			cur := atomic.AddInt32(&active, 1)
			for {
				old := atomic.LoadInt32(&maxActive)
				if cur <= old || atomic.CompareAndSwapInt32(&maxActive, old, cur) {
					break
				}
			}
			time.Sleep(10 * time.Millisecond)
			atomic.AddInt32(&active, -1)
		}
		return baseRun(ctx, binary, args, env, stdin, timeout)
	}
	var wg2 sync.WaitGroup
	sameErrs := make([]error, 2)
	for i := 0; i < 2; i++ {
		wg2.Add(1)
		go func(i int) {
			defer wg2.Done()
			_, sameErrs[i] = w.service.Sync(ctx, w.owner, 7)
		}(i)
	}
	wg2.Wait()
	if maxActive > 1 {
		t.Errorf("same user's syncs ran concurrently: max active = %d", maxActive)
	}
	succeeded, busy := 0, 0
	for _, err := range sameErrs {
		switch {
		case err == nil:
			succeeded++
		case errors.Is(err, ErrSyncBusy):
			busy++
		default:
			t.Errorf("same-user parallel sync error = %v", err)
		}
	}
	if succeeded != 1 || busy != 1 {
		t.Errorf("same-user parallel sync outcomes succeeded=%d busy=%d, want 1/1", succeeded, busy)
	}
}

func containsArg(args []string, want string) bool {
	for _, a := range args {
		if a == want {
			return true
		}
	}
	return false
}

func TestTrainingHttpRememberCredentialsAndNoSecretLeak(t *testing.T) {
	w := newTestWorld(t)
	mux := http.NewServeMux()
	(&identity.Handler{Service: w.identity}).Register(mux)
	(&Handler{Service: w.service, Identity: w.identity}).Register(mux)
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx := context.Background()

	login := func(name, pw string) (cookie, csrf string) {
		auth, err := w.identity.Login(ctx, identity.LoginRequest{LoginName: name, Password: pw})
		if err != nil {
			t.Fatal(err)
		}
		return auth.SessionRaw, auth.CSRFraw
	}
	do := func(method, path, cookie, csrf, body string) (int, string) {
		var reader *strings.Reader
		if body == "" {
			reader = strings.NewReader("")
		} else {
			reader = strings.NewReader(body)
		}
		req, err := http.NewRequest(method, server.URL+path, reader)
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: cookie})
		req.Header.Set("Origin", server.URL)
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(res.Body)
		_ = res.Body.Close()
		return res.StatusCode, buf.String()
	}
	ownerCookie, ownerCSRF := login("training-owner", "VerySecurePass123!")
	memberCookie, memberCSRF := login("training-member", "VerySecurePass123!")

	code, body := do(http.MethodGet, "/api/v1/training/status", ownerCookie, "", "")
	if code != http.StatusOK || !strings.Contains(body, `"credential_storage":true`) || !strings.Contains(body, `"credentials_saved":false`) {
		t.Fatalf("initial status = %d %s", code, body)
	}
	code, body = do(http.MethodPost, "/api/v1/training/connect", ownerCookie, ownerCSRF,
		`{"email":"owner@example.test","password":"ephemeral-password","region":"Global","device_type":1,"remember":true}`)
	if code != http.StatusOK {
		t.Fatalf("connect remember = %d %s", code, body)
	}
	for _, leak := range []string{"owner@example.test", "ephemeral-password", "token-owner", "speediance-user-7"} {
		if strings.Contains(body, leak) {
			t.Errorf("connect response leaked %q: %s", leak, body)
		}
	}
	if !strings.Contains(body, `"remember_credentials":true`) {
		t.Errorf("connect response missing remember_credentials: %s", body)
	}
	code, statusBody := do(http.MethodGet, "/api/v1/training/status", ownerCookie, "", "")
	if code != http.StatusOK || !strings.Contains(statusBody, `"credentials_saved":true`) || !strings.Contains(statusBody, `"credential_storage":true`) {
		t.Fatalf("owner status after remember = %d %s", code, statusBody)
	}
	if strings.Contains(statusBody, "owner@example.test") || strings.Contains(statusBody, "ephemeral-password") || strings.Contains(statusBody, "token-owner") {
		t.Errorf("status response leaked secret material: %s", statusBody)
	}
	code, memberStatus := do(http.MethodGet, "/api/v1/training/status", memberCookie, "", "")
	if code != http.StatusOK || !strings.Contains(memberStatus, `"connected":false`) || !strings.Contains(memberStatus, `"credentials_saved":false`) {
		t.Errorf("member status = %d %s, want own hidden/disconnected state", code, memberStatus)
	}
	// Member disconnect is a no-op for the owner's credentials.
	if code, body := do(http.MethodDelete, "/api/v1/training/connection", memberCookie, memberCSRF, ""); code != http.StatusOK {
		t.Errorf("member disconnect = %d %s", code, body)
	}
	var ownerConnID string
	if err := w.db.QueryRow(`SELECT id FROM training_connections WHERE owner_user_id=? AND state='active'`, w.ownerID).Scan(&ownerConnID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(credentialPath(t, w, ownerConnID)); err != nil {
		t.Errorf("member disconnect removed owner credentials: %v", err)
	}
	code, body = do(http.MethodDelete, "/api/v1/training/connection", ownerCookie, ownerCSRF, "")
	if code != http.StatusOK {
		t.Fatalf("owner disconnect = %d %s", code, body)
	}
	if _, err := os.Stat(credentialPath(t, w, ownerConnID)); !os.IsNotExist(err) {
		t.Errorf("owner disconnect retained credentials: %v", err)
	}
}

func TestTrainingHttpRememberWithoutStorageReturns422(t *testing.T) {
	w := newTestWorld(t)
	w.service.Credentials = nil
	mux := http.NewServeMux()
	(&identity.Handler{Service: w.identity}).Register(mux)
	(&Handler{Service: w.service, Identity: w.identity}).Register(mux)
	server := httptest.NewServer(mux)
	defer server.Close()
	auth, err := w.identity.Login(context.Background(), identity.LoginRequest{LoginName: "training-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	before := len(w.commands)
	req, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/training/connect",
		strings.NewReader(`{"email":"owner@example.test","password":"ephemeral-password","region":"Global","device_type":1,"remember":true}`))
	req.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: auth.SessionRaw})
	req.Header.Set("Origin", server.URL)
	req.Header.Set("X-CSRF-Token", auth.CSRFraw)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusUnprocessableEntity || !strings.Contains(buf.String(), "credential_storage_unavailable") {
		t.Fatalf("remember without storage = %d %s, want 422 credential_storage_unavailable", res.StatusCode, buf.String())
	}
	if len(w.commands) != before {
		t.Errorf("remember without storage invoked provider binary: %d→%d", before, len(w.commands))
	}
}
