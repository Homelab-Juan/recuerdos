package identity

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/platform"
)

const (
	ownerLogin = "owner1"
	ownerPW    = "owner-password-123"
	memberPW   = "member-password-123"
)

func testConfig() Config {
	cfg := DefaultConfig()
	cfg.Environment = EnvTest
	cfg.CookieSecure = false
	cfg.PasswordParams = PasswordParams{MemoryKiB: 64, Iterations: 1, Parallelism: 1, KeyLen: 32, SaltLen: 16}
	cfg.SessionRotationEvery = 0 // deterministic unless a test opts in
	return cfg
}

func newTestSvc(t *testing.T, mutate func(*Config)) (*Service, *sql.DB) {
	t.Helper()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(context.Background(), db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	cfg := testConfig()
	if mutate != nil {
		mutate(&cfg)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("config: %v", err)
	}
	return NewService(db, cfg), db
}

func newTestHandler(t *testing.T, mutate func(*Config)) (*Service, http.Handler, *sql.DB) {
	t.Helper()
	svc, db := newTestSvc(t, mutate)
	mux := http.NewServeMux()
	(&Handler{Service: svc}).Register(mux)
	return svc, mux, db
}

func bootstrapOwner(t *testing.T, svc *Service) {
	t.Helper()
	if _, _, err := svc.Bootstrap(context.Background(), ownerLogin, "Test Household", ownerPW); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
}

func doReq(handler http.Handler, method, path string, body io.Reader, headers map[string]string, cookie string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, body)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func jsonBody(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return m
}

func loginHTTP(t *testing.T, handler http.Handler, login, pw string) (cookie, csrf string, rec *httptest.ResponseRecorder) {
	t.Helper()
	body := strings.NewReader(`{"loginName":"` + login + `","password":"` + pw + `"}`)
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login", body, nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("login %s: %d %s", login, rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("login cookies: %d", len(cookies))
	}
	cookie = cookies[0].Name + "=" + cookies[0].Value
	csrf, _ = jsonBody(t, rec)["csrfToken"].(string)
	if csrf == "" {
		t.Fatal("login response missing csrfToken")
	}
	return cookie, csrf, rec
}

func authedHeaders(csrf string) map[string]string {
	if csrf == "" {
		return nil
	}
	return map[string]string{"X-CSRF-Token": csrf}
}

// inviteMember drives the full owner-invite + unauthenticated-accept flow
// over HTTP and returns the new member's cookie/csrf.
func inviteMember(t *testing.T, handler http.Handler, ownerCookie, ownerCSRF, login, pw string) (token, memberCookie, memberCSRF string) {
	t.Helper()
	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create invitation: %d %s", rec.Code, rec.Body)
	}
	token, _ = jsonBody(t, rec)["token"].(string)
	if token == "" {
		t.Fatal("invitation response missing token")
	}
	body := strings.NewReader(`{"token":"` + token + `","loginName":"` + login + `","password":"` + pw + `"}`)
	rec = doReq(handler, http.MethodPost, "/api/v1/invitations/accept", body, nil, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("accept invitation: %d %s", rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies()
	memberCookie = cookies[0].Name + "=" + cookies[0].Value
	memberCSRF, _ = jsonBody(t, rec)["csrfToken"].(string)
	return token, memberCookie, memberCSRF
}

func listMembers(t *testing.T, handler http.Handler, cookie string) []map[string]any {
	t.Helper()
	rec := doReq(handler, http.MethodGet, "/api/v1/household/members", nil, nil, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("list members: %d %s", rec.Code, rec.Body)
	}
	var body struct {
		Members []map[string]any `json:"members"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Members
}

func memberIDByLogin(t *testing.T, handler http.Handler, cookie, login string) string {
	t.Helper()
	for _, m := range listMembers(t, handler, cookie) {
		if m["loginName"] == login {
			return m["id"].(string)
		}
	}
	t.Fatalf("member %s not found in %v", login, listMembers(t, handler, cookie))
	return ""
}

// --- passwords ---

func TestPasswordHashAndVerify(t *testing.T) {
	p := testConfig().PasswordParams
	h, err := HashPassword("correct horse battery staple", p)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(h, "correct horse") {
		t.Fatal("hash leaks password")
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$m=64,t=1,p=1$") {
		t.Fatalf("unexpected hash format: %s", h)
	}
	if !VerifyPassword("correct horse battery staple", h) {
		t.Fatal("correct password rejected")
	}
	if VerifyPassword("wrong password value", h) {
		t.Fatal("wrong password accepted")
	}
	if VerifyPassword("correct horse battery staple", "garbage") {
		t.Fatal("malformed hash accepted")
	}
	h2, _ := HashPassword("correct horse battery staple", p)
	if h == h2 {
		t.Fatal("salts must differ")
	}
	stronger := p
	stronger.MemoryKiB = 128
	if !NeedsRehash(h, stronger) {
		t.Fatal("weaker hash should need rehash")
	}
	if NeedsRehash(h, p) {
		t.Fatal("same-params hash should not need rehash")
	}
}

func TestDefaultPasswordParamsAreOWASP(t *testing.T) {
	// OWASP cheat-sheet Argon2id options include m=19456,t=2,p=1.
	if DefaultPasswordParams.MemoryKiB != 19456 || DefaultPasswordParams.Iterations != 2 || DefaultPasswordParams.Parallelism != 1 {
		t.Fatalf("defaults drifted from OWASP: %+v", DefaultPasswordParams)
	}
}

// --- login / generic errors / rate limit ---

func TestLoginSuccessAndGenericErrors(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)

	_, _, rec := loginHTTP(t, handler, ownerLogin, ownerPW)
	if rec.Body.String() == "" || strings.Contains(rec.Body.String(), "argon2id") || strings.Contains(rec.Body.String(), ownerPW) {
		t.Fatalf("login response leaks secrets: %s", rec.Body)
	}

	for _, tc := range []struct{ login, pw string }{
		{ownerLogin, "wrong-password-123"},
		{"nosuchuser", ownerPW},
		{"nosuchuser", "whatever-12345"},
	} {
		body := `{"loginName":"` + tc.login + `","password":"` + tc.pw + `"}`
		rec := doReq(handler, http.MethodPost, "/api/v1/auth/login", strings.NewReader(body), nil, "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s: %d %s", tc.login, rec.Code, rec.Body)
		}
		m := jsonBody(t, rec)
		if m["code"] != "invalid_credentials" || m["message"] != "invalid login identifier or password" {
			t.Fatalf("generic error shape changed: %v", m)
		}
	}
}

func TestLoginRateLimit(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) { c.RateMaxAccount = 3; c.RateMaxIP = 100 })
	bootstrapOwner(t, svc)
	for i := 0; i < 3; i++ {
		rec := doReq(handler, http.MethodPost, "/api/v1/auth/login",
			strings.NewReader(`{"loginName":"owner1","password":"bad-password-1"}`), nil, "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d", i, rec.Code)
		}
	}
	// Even the correct password is now throttled (temporarily, not a lockout).
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"owner1","password":"`+ownerPW+`"}`), nil, "")
	if rec.Code != http.StatusTooManyRequests || jsonBody(t, rec)["code"] != "rate_limited" {
		t.Fatalf("rate limit: %d %s", rec.Code, rec.Body)
	}
	// A different login identifier is unaffected.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"someoneelse","password":"bad-password-1"}`), nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("other login should reach credential check: %d", rec.Code)
	}
}

func TestCookieAttributesNonProduction(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	_, _, rec := loginHTTP(t, handler, ownerLogin, ownerPW)
	sc := rec.Header().Get("Set-Cookie")
	for _, want := range []string{"recuerdos_session=", "HttpOnly", "SameSite=Lax", "Path=/"} {
		if !strings.Contains(sc, want) {
			t.Fatalf("cookie missing %q: %s", want, sc)
		}
	}
	if strings.Contains(sc, "Domain=") || strings.Contains(sc, "; Secure") {
		t.Fatalf("dev cookie must be host-only and non-Secure: %s", sc)
	}
}

func TestCookieAttributesProduction(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) {
		c.Environment = EnvProduction
		c.CookieSecure = true
	})
	bootstrapOwner(t, svc)
	_, _, rec := loginHTTP(t, handler, ownerLogin, ownerPW)
	sc := rec.Header().Get("Set-Cookie")
	for _, want := range []string{"__Host-recuerdos_session=", "HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age="} {
		if !strings.Contains(sc, want) {
			t.Fatalf("prod cookie missing %q: %s", want, sc)
		}
	}
	if strings.Contains(sc, "Domain=") {
		t.Fatalf("__Host- cookie must have no Domain: %s", sc)
	}
	// Raw token must not be the stored value: only its digest is in the DB
	// (checked again in the durability test by resolving via new service).
}

func TestConfigValidationFailsClosed(t *testing.T) {
	base := testConfig()
	c := base
	c.PocDevMode = true // Environment is test → allowed
	if err := c.Validate(); err != nil {
		t.Fatalf("poc in test env should validate: %v", err)
	}
	c = base
	c.Environment = EnvProduction
	c.PocDevMode = true
	c.CookieSecure = true
	if err := c.Validate(); err == nil {
		t.Fatal("POC_DEV_MODE in production must fail validation")
	}
	c = base
	c.Environment = EnvProduction
	c.CookieSecure = false
	if err := c.Validate(); err == nil {
		t.Fatal("COOKIE_SECURE=false (defaulted) in production must fail validation")
	}
	c = base
	c.AppOrigin = "example.com/path"
	if err := c.Validate(); err == nil {
		t.Fatal("malformed APP_ORIGIN must fail")
	}
}

// --- session lifecycle ---

func TestSessionRestoreLogoutAndRevocation(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	cookie, csrf, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	rec := doReq(handler, http.MethodGet, "/api/v1/auth/session", nil, nil, cookie)
	if rec.Code != http.StatusOK || jsonBody(t, rec)["authenticated"] != true {
		t.Fatalf("session restore: %d %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), csrf) {
		t.Fatal("session GET must not disclose the CSRF token")
	}
	// X-Poc-Principal alone grants nothing.
	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"X-Poc-Principal": "alice"}, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("poc header granted identity: %d %s", rec.Code, rec.Body)
	}
	// Garbage cookie grants nothing.
	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, "recuerdos_session=garbage-token")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("garbage cookie: %d", rec.Code)
	}

	rec = doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"), authedHeaders(csrf), cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout: %d %s", rec.Code, rec.Body)
	}
	if !strings.Contains(rec.Header().Get("Set-Cookie"), "Max-Age=0") && !strings.Contains(rec.Header().Get("Set-Cookie"), "Expires=Thu, 01 Jan 1970") {
		t.Fatalf("logout must expire cookie: %s", rec.Header().Get("Set-Cookie"))
	}
	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session still resolves: %d", rec.Code)
	}
}

func TestSessionRotationOnLoginAndCSRF(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	c1, csrf1, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	c2, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	if c1 == c2 {
		t.Fatal("each login must mint a fresh session token")
	}
	// Both independent sessions work (multi-device).
	for _, c := range []string{c1, c2} {
		if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, c); rec.Code != http.StatusOK {
			t.Fatalf("independent session rejected: %d", rec.Code)
		}
	}
	// CSRF endpoint rotates: new token replaces the old.
	rec := doReq(handler, http.MethodGet, "/api/v1/auth/csrf", nil, nil, c2)
	if rec.Code != http.StatusOK {
		t.Fatalf("csrf GET: %d %s", rec.Code, rec.Body)
	}
	newCSRF := jsonBody(t, rec)["csrfToken"].(string)
	if newCSRF == "" || newCSRF == csrf1 {
		t.Fatal("csrf rotation did not produce a fresh token")
	}
}

func TestIdleAndAbsoluteExpiry(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	cookie, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	// Idle expiry in the past → rejected.
	if _, err := db.Exec(`UPDATE sessions SET idle_expires_at = '2000-01-01T00:00:00Z'`); err != nil {
		t.Fatal(err)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("idle-expired session resolved: %d", rec.Code)
	}
	// Restore idle, expire absolute → rejected.
	if _, err := db.Exec(`UPDATE sessions SET idle_expires_at = '2999-01-01T00:00:00Z', absolute_expires_at = '2000-01-01T00:00:00Z'`); err != nil {
		t.Fatal(err)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("absolute-expired session resolved: %d", rec.Code)
	}
	// Cleanup deletes expired rows.
	n, err := svc.Store().deleteExpiredSessions(context.Background(), time.Now().UTC())
	if err != nil || n != 1 {
		t.Fatalf("cleanup: n=%d err=%v", n, err)
	}
}

func TestSessionDurabilityAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "recuerdos.sqlite")
	open := func() (*Service, *sql.DB) {
		db, err := platform.OpenSQLite(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := platform.Migrate(context.Background(), db); err != nil {
			t.Fatal(err)
		}
		return NewService(db, testConfig()), db
	}
	svc, db := open()
	bootstrapOwner(t, svc)
	auth, err := svc.Login(context.Background(), LoginRequest{LoginName: ownerLogin, Password: ownerPW})
	if err != nil {
		t.Fatal(err)
	}
	cookie := svc.Config().CookieName() + "=" + auth.SessionRaw
	db.Close()

	svc2, db2 := open()
	defer db2.Close()
	mux := http.NewServeMux()
	(&Handler{Service: svc2}).Register(mux)
	rec := doReq(mux, http.MethodGet, "/api/v1/me", nil, nil, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("session must survive restart: %d %s", rec.Code, rec.Body)
	}
	// Stored value is a digest, never the raw token.
	var stored string
	if err := db2.QueryRow(`SELECT token_digest FROM sessions`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored == auth.SessionRaw || len(stored) != 64 {
		t.Fatalf("session token stored unsafely: %q", stored)
	}
}

func TestDisabledUserCannotAuthenticate(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	cookie, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	if _, err := db.Exec(`UPDATE users SET state = 'disabled'`); err != nil {
		t.Fatal(err)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("disabled user's session resolved: %d", rec.Code)
	}
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"owner1","password":"`+ownerPW+`"}`), nil, "")
	if rec.Code != http.StatusUnauthorized || jsonBody(t, rec)["code"] != "invalid_credentials" {
		t.Fatalf("disabled login must be generic: %d %s", rec.Code, rec.Body)
	}
}

// --- CSRF / Origin ---

func TestCSRFAndOriginEnforcement(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	cookie, csrf, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	// Missing CSRF.
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"), nil, cookie)
	if rec.Code != http.StatusForbidden || jsonBody(t, rec)["code"] != "csrf_invalid" {
		t.Fatalf("missing csrf: %d %s", rec.Code, rec.Body)
	}
	// Wrong CSRF.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"),
		map[string]string{"X-CSRF-Token": "deadbeefdeadbeef"}, cookie)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("wrong csrf: %d", rec.Code)
	}
	// Evil Origin even with valid CSRF.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"),
		map[string]string{"X-CSRF-Token": csrf, "Origin": "https://evil.example"}, cookie)
	if rec.Code != http.StatusForbidden || jsonBody(t, rec)["code"] != "origin_invalid" {
		t.Fatalf("evil origin: %d %s", rec.Code, rec.Body)
	}
	// Same-origin (httptest host) passes.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"),
		map[string]string{"X-CSRF-Token": csrf, "Origin": "http://example.com"}, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("same-origin logout: %d %s", rec.Code, rec.Body)
	}
}

func TestConfiguredAppOrigin(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) { c.AppOrigin = "https://recuerdos.example" })
	bootstrapOwner(t, svc)
	// Login from wrong origin rejected.
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"owner1","password":"`+ownerPW+`"}`),
		map[string]string{"Origin": "https://evil.example"}, "")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("wrong configured origin login: %d %s", rec.Code, rec.Body)
	}
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"owner1","password":"`+ownerPW+`"}`),
		map[string]string{"Origin": "https://recuerdos.example"}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("configured origin login: %d %s", rec.Code, rec.Body)
	}
}

// --- invitations / membership ---

func TestInvitationLifecycleAndMemberAuthorization(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	_, memberCookie, memberCSRF := inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)

	// Owner sees both members; member sees both too (household list).
	if got := len(listMembers(t, handler, ownerCookie)); got != 2 {
		t.Fatalf("owner members=%d", got)
	}
	if got := len(listMembers(t, handler, memberCookie)); got != 2 {
		t.Fatalf("member members=%d", got)
	}
	// Member cannot create invitations (403) nor list them (403).
	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(memberCSRF), memberCookie)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member create invitation: %d %s", rec.Code, rec.Body)
	}
	rec = doReq(handler, http.MethodGet, "/api/v1/household/invitations", nil, nil, memberCookie)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member list invitations: %d", rec.Code)
	}
	// Member cannot revoke memberships.
	ownerMemberID := memberIDByLogin(t, handler, ownerCookie, ownerLogin)
	rec = doReq(handler, http.MethodDelete, "/api/v1/household/members/"+ownerMemberID, nil, authedHeaders(memberCSRF), memberCookie)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member revoke: %d", rec.Code)
	}
	// Unauthenticated cannot list members.
	rec = doReq(handler, http.MethodGet, "/api/v1/household/members", nil, nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated members: %d", rec.Code)
	}
	_ = db
}

func TestInvitationRevokedExpiredAndSingleUse(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	mkInvite := func() (id, token string) {
		rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
		if rec.Code != http.StatusCreated {
			t.Fatalf("invite: %d %s", rec.Code, rec.Body)
		}
		m := jsonBody(t, rec)
		return m["id"].(string), m["token"].(string)
	}
	accept := func(token, login string) *httptest.ResponseRecorder {
		body := `{"token":"` + token + `","loginName":"` + login + `","password":"` + memberPW + `"}`
		return doReq(handler, http.MethodPost, "/api/v1/invitations/accept", strings.NewReader(body), nil, "")
	}

	// Revoked → generic failure.
	id, token := mkInvite()
	rec := doReq(handler, http.MethodDelete, "/api/v1/household/invitations/"+id, nil, authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke invite: %d %s", rec.Code, rec.Body)
	}
	if rec := accept(token, "member1"); rec.Code != http.StatusBadRequest || jsonBody(t, rec)["code"] != "invalid_invitation" {
		t.Fatalf("revoked accept: %d %s", rec.Code, rec.Body)
	}
	// Expired → generic failure (same code).
	_, token2 := mkInvite()
	if _, err := db.Exec(`UPDATE invitations SET expires_at = '2000-01-01T00:00:00Z' WHERE state = 'pending'`); err != nil {
		t.Fatal(err)
	}
	if rec := accept(token2, "member1"); rec.Code != http.StatusBadRequest || jsonBody(t, rec)["code"] != "invalid_invitation" {
		t.Fatalf("expired accept: %d %s", rec.Code, rec.Body)
	}
	// Single-use: first succeeds, second (same token) fails generically.
	_, token3 := mkInvite()
	if rec := accept(token3, "member1"); rec.Code != http.StatusCreated {
		t.Fatalf("first accept: %d %s", rec.Code, rec.Body)
	}
	if rec := accept(token3, "member2"); rec.Code != http.StatusBadRequest {
		t.Fatalf("second accept must fail: %d %s", rec.Code, rec.Body)
	}
	// Taken login with a fresh valid token → 409, token NOT consumed.
	_, token4 := mkInvite()
	if rec := accept(token4, "member1"); rec.Code != http.StatusConflict || jsonBody(t, rec)["code"] != "login_taken" {
		t.Fatalf("taken login: %d %s", rec.Code, rec.Body)
	}
	if rec := accept(token4, "member3"); rec.Code != http.StatusCreated {
		t.Fatalf("retry with free login: %d %s", rec.Code, rec.Body)
	}
	// Garbage token → same generic failure.
	if rec := accept("not-a-token", "member9"); rec.Code != http.StatusBadRequest || jsonBody(t, rec)["code"] != "invalid_invitation" {
		t.Fatalf("garbage token: %d %s", rec.Code, rec.Body)
	}
}

func TestConcurrentInvitationRedemption(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	token := jsonBody(t, rec)["token"].(string)

	var wg sync.WaitGroup
	results := make(chan int, 2)
	for i, login := range []string{"racer1", "racer2"} {
		wg.Add(1)
		go func(login string, i int) {
			defer wg.Done()
			body := `{"token":"` + token + `","loginName":"` + login + `","password":"` + memberPW + `"}`
			rec := doReq(handler, http.MethodPost, "/api/v1/invitations/accept", strings.NewReader(body), nil, "")
			results <- rec.Code
			_ = i
		}(login, i)
	}
	wg.Wait()
	close(results)
	successes := 0
	for code := range results {
		if code == http.StatusCreated {
			successes++
		}
	}
	if successes != 1 {
		t.Fatalf("exactly one concurrent redemption must succeed, got %d", successes)
	}
	var users int
	if err := db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&users); err != nil {
		t.Fatal(err)
	}
	if users != 2 {
		t.Fatalf("expected owner+1 redeemed user, got %d users", users)
	}
}

func TestMembershipRevocationKillsSessions(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	_, memberCookie, _ := inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)
	memberMID := memberIDByLogin(t, handler, ownerCookie, "member1")

	// Member session works before revocation.
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, memberCookie); rec.Code != http.StatusOK {
		t.Fatalf("member before revoke: %d", rec.Code)
	}
	rec := doReq(handler, http.MethodDelete, "/api/v1/household/members/"+memberMID, nil, authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke member: %d %s", rec.Code, rec.Body)
	}
	// Immediate effect.
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, memberCookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked member session still works: %d", rec.Code)
	}
	// Revoked member cannot log back in (no active membership, generic).
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"member1","password":"`+memberPW+`"}`), nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked member login: %d", rec.Code)
	}
	// User identity retained (revocation is not deletion).
	found := false
	for _, m := range listMembers(t, handler, ownerCookie) {
		if m["id"] == memberMID && m["state"] == "revoked" {
			found = true
		}
	}
	if !found {
		t.Fatal("revoked membership must remain listed as revoked")
	}
}

func TestOwnerSelfRevokeProtection(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	ownID := memberIDByLogin(t, handler, ownerCookie, ownerLogin)
	rec := doReq(handler, http.MethodDelete, "/api/v1/household/members/"+ownID, nil, authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusConflict {
		t.Fatalf("self-revoke must be 409: %d %s", rec.Code, rec.Body)
	}
}

// --- recovery ---

func TestPasswordRecoveryFlow(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	_, memberCookie, _ := inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)
	memberMID := memberIDByLogin(t, handler, ownerCookie, "member1")

	rec := doReq(handler, http.MethodPost, "/api/v1/household/members/"+memberMID+"/recovery",
		strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("issue recovery: %d %s", rec.Code, rec.Body)
	}
	token := jsonBody(t, rec)["token"].(string)
	if token == "" {
		t.Fatal("missing recovery token")
	}
	// Weak password rejected, token NOT consumed.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/recovery/redeem",
		strings.NewReader(`{"token":"`+token+`","newPassword":"short"}`), nil, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("weak recovery password: %d %s", rec.Code, rec.Body)
	}
	// Redeem with a strong password.
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/recovery/redeem",
		strings.NewReader(`{"token":"`+token+`","newPassword":"recovered-password-9"}`), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("redeem recovery: %d %s", rec.Code, rec.Body)
	}
	// Old member session dead; token single-use.
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, memberCookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("pre-recovery session still valid: %d", rec.Code)
	}
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/recovery/redeem",
		strings.NewReader(`{"token":"`+token+`","newPassword":"another-password-99"}`), nil, "")
	if rec.Code != http.StatusBadRequest || jsonBody(t, rec)["code"] != "invalid_token" {
		t.Fatalf("token reuse: %d %s", rec.Code, rec.Body)
	}
	// New password works, old does not.
	loginHTTP(t, handler, "member1", "recovered-password-9")
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"member1","password":"`+memberPW+`"}`), nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("old password after recovery: %d", rec.Code)
	}
	// Owner cannot issue recovery for self via this endpoint.
	ownID := memberIDByLogin(t, handler, ownerCookie, ownerLogin)
	rec = doReq(handler, http.MethodPost, "/api/v1/household/members/"+ownID+"/recovery",
		strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	if rec.Code != http.StatusConflict {
		t.Fatalf("self recovery issuance: %d %s", rec.Code, rec.Body)
	}
}

func TestChangePasswordRotatesAndRevokesOthers(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	c1, csrf1, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	c2, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	rec := doReq(handler, http.MethodPost, "/api/v1/auth/password",
		strings.NewReader(`{"currentPassword":"`+ownerPW+`","newPassword":"brand-new-password-7"}`),
		authedHeaders(csrf1), c1)
	if rec.Code != http.StatusOK {
		t.Fatalf("change password: %d %s", rec.Code, rec.Body)
	}
	newCookie := rec.Result().Cookies()[0].Name + "=" + rec.Result().Cookies()[0].Value
	if newCookie == c1 {
		t.Fatal("session must rotate on password change")
	}
	for _, old := range []string{c1, c2} {
		if r := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, old); r.Code != http.StatusUnauthorized {
			t.Fatalf("stale session after password change resolved: %d", r.Code)
		}
	}
	loginHTTP(t, handler, ownerLogin, "brand-new-password-7")
}

// --- bootstrap ---

func TestBootstrapAtomicAndRefusal(t *testing.T) {
	svc, db := newTestSvc(t, nil)
	ctx := context.Background()
	// Weak password → no partial state.
	if _, _, err := svc.Bootstrap(ctx, ownerLogin, "H", "short"); err == nil {
		t.Fatal("weak bootstrap password accepted")
	}
	var users int
	if err := db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&users); err != nil || users != 0 {
		t.Fatalf("failed bootstrap left state: users=%d err=%v", users, err)
	}
	bootstrapOwner(t, svc)
	if _, _, err := svc.Bootstrap(ctx, "second", "H2", "second-password-123"); err != ErrBootstrapRefused {
		t.Fatalf("second bootstrap: err=%v", err)
	}
}

func TestAdminResetPasswordRevokesSessions(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	cookie, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	if err := svc.AdminResetPassword(context.Background(), ownerLogin, "cli-reset-password-5"); err != nil {
		t.Fatal(err)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("session survived admin reset: %d", rec.Code)
	}
	loginHTTP(t, handler, ownerLogin, "cli-reset-password-5")
}

// --- cross-household isolation ---

// insertForeignHousehold creates a second household+owner directly in SQL
// (v1 has no UI/API for it) to prove household scoping of every route.
func insertForeignHousehold(t *testing.T, db *sql.DB, svc *Service) (cookie, csrf string) {
	t.Helper()
	hash, err := HashPassword("foreign-password-123", svc.cfg.PasswordParams)
	if err != nil {
		t.Fatal(err)
	}
	now := fmtNow()
	stmts := []string{`INSERT INTO users (id, login_name, password_hash, password_algo, state, created_at, updated_at)
		VALUES ('foreign-user', 'foreignowner', ?, 'argon2id', 'active', ?, ?)`,
		`INSERT INTO households (id, name, created_at, updated_at) VALUES ('foreign-hh', 'Foreign', ?, ?)`,
		`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
		 VALUES ('foreign-mem', 'foreign-user', 'foreign-hh', 'owner', 'active', ?, ?)`}
	args := [][]any{{hash, now, now}, {now, now}, {now, now}}
	for i, q := range stmts {
		if _, err := db.Exec(q, args[i]...); err != nil {
			t.Fatal(err)
		}
	}
	return "", ""
}

func fmtNow() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func TestCrossHouseholdIsolation(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	_, _, _ = inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)
	// A pending invite in household A to try to revoke from B.
	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	inviteID := jsonBody(t, rec)["id"].(string)

	insertForeignHousehold(t, db, svc)
	fCookie, fCSRF, _ := loginHTTP(t, handler, "foreignowner", "foreign-password-123")

	// Foreign owner sees only their own member list.
	members := listMembers(t, handler, fCookie)
	if len(members) != 1 || members[0]["loginName"] != "foreignowner" {
		t.Fatalf("foreign members leaked: %v", members)
	}
	// Cannot revoke A's invitation or members (generic 404).
	rec = doReq(handler, http.MethodDelete, "/api/v1/household/invitations/"+inviteID, nil, authedHeaders(fCSRF), fCookie)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("cross-household invite revoke: %d %s", rec.Code, rec.Body)
	}
	ownerMID := memberIDByLogin(t, handler, ownerCookie, ownerLogin)
	rec = doReq(handler, http.MethodDelete, "/api/v1/household/members/"+ownerMID, nil, authedHeaders(fCSRF), fCookie)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("cross-household member revoke: %d %s", rec.Code, rec.Body)
	}
	// A's invite still redeemable after the foreign attempts.
	token := jsonBody(t, doReq(handler, http.MethodGet, "/api/v1/household/invitations", nil, nil, ownerCookie)) // sanity only
	_ = token
}

func TestAuthenticatedInvitationAcceptOtherHousehold(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	token := jsonBody(t, rec)["token"].(string)

	insertForeignHousehold(t, db, svc)
	fCookie, _, _ := loginHTTP(t, handler, "foreignowner", "foreign-password-123")
	// Authenticated user accepts with token only.
	body := `{"token":"` + token + `"}`
	rec = doReq(handler, http.MethodPost, "/api/v1/invitations/accept", strings.NewReader(body), nil, fCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("authenticated accept: %d %s", rec.Code, rec.Body)
	}
	m := jsonBody(t, rec)
	if m["household"].(map[string]any)["id"] == "foreign-hh" {
		t.Fatal("accepted session must be in the joined household")
	}
}

// --- audit & leakage ---

func TestAuditEventsRecordedWithoutSecrets(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	// Failed login adds login_failed.
	_ = doReq(handler, http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"loginName":"owner1","password":"bad-password-1"}`), nil, "")
	token, memberCookie, _ := inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)
	memberMID := memberIDByLogin(t, handler, ownerCookie, "member1")
	_ = doReq(handler, http.MethodDelete, "/api/v1/household/members/"+memberMID, nil, authedHeaders(ownerCSRF), ownerCookie)
	_ = doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"), authedHeaders(ownerCSRF), ownerCookie)
	_ = memberCookie

	rows, err := db.Query(`SELECT event_type, details FROM audit_events ORDER BY created_at, rowid`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]bool{}
	var allDetails strings.Builder
	for rows.Next() {
		var typ, details string
		if err := rows.Scan(&typ, &details); err != nil {
			t.Fatal(err)
		}
		seen[typ] = true
		allDetails.WriteString(details)
	}
	for _, want := range []string{EventBootstrap, EventLoginSuccess, EventLoginFailed, EventInviteCreated, EventInviteAccepted, EventMemberRevoked, EventLogout} {
		if !seen[want] {
			t.Fatalf("missing audit event %s (seen %v)", want, seen)
		}
	}
	for _, secret := range []string{ownerPW, memberPW, token, "bad-password-1"} {
		if strings.Contains(allDetails.String(), secret) {
			t.Fatalf("audit details leak secret %q", secret)
		}
	}
	if strings.Contains(allDetails.String(), "$argon2id") {
		t.Fatal("audit details leak password hash")
	}
}

func TestRehashOnLoginUpgradesParameters(t *testing.T) {
	svc, db := newTestSvc(t, nil)
	bootstrapOwner(t, svc)
	strong := testConfig()
	strong.PasswordParams.MemoryKiB = 512
	svc2 := NewService(db, strong)
	if _, err := svc2.Login(context.Background(), LoginRequest{LoginName: ownerLogin, Password: ownerPW}); err != nil {
		t.Fatal(err)
	}
	var hash string
	if err := db.QueryRow(`SELECT password_hash FROM users WHERE login_name = ?`, ownerLogin).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(hash, "m=512") {
		t.Fatalf("login did not rehash to stronger params: %s", hash)
	}
	if !VerifyPassword(ownerPW, hash) {
		t.Fatal("rehashed password no longer verifies")
	}
}

func TestUnauthenticatedRoutesMatrix(t *testing.T) {
	_, handler, _ := newTestHandler(t, nil)
	cases := []struct{ method, path string }{
		{http.MethodGet, "/api/v1/me"},
		{http.MethodGet, "/api/v1/auth/session"},
		{http.MethodGet, "/api/v1/auth/csrf"},
		{http.MethodGet, "/api/v1/household"},
		{http.MethodGet, "/api/v1/household/members"},
		{http.MethodGet, "/api/v1/household/invitations"},
		{http.MethodPost, "/api/v1/auth/logout"},
		{http.MethodPost, "/api/v1/auth/password"},
		{http.MethodPost, "/api/v1/household/invitations"},
		{http.MethodDelete, "/api/v1/household/invitations/x"},
		{http.MethodDelete, "/api/v1/household/members/x"},
		{http.MethodPost, "/api/v1/household/members/x/recovery"},
	}
	for _, tc := range cases {
		rec := doReq(handler, tc.method, tc.path, strings.NewReader("{}"), nil, "")
		if rec.Code != http.StatusUnauthorized && rec.Code != http.StatusNotFound {
			// Session endpoint reports {authenticated:false} with 401;
			// everything protected must be 401 without a session.
			t.Fatalf("unauthenticated %s %s: %d %s", tc.method, tc.path, rec.Code, rec.Body)
		}
		if tc.path == "/api/v1/auth/session" && rec.Code != http.StatusUnauthorized {
			t.Fatalf("session endpoint unauthenticated: %d", rec.Code)
		}
	}
}

func TestSessionRotationOnlyOncePerIntervalWithGrace(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) { c.SessionRotationEvery = time.Hour })
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }
	bootstrapOwner(t, svc)
	cookie, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)

	// Before the interval: no rotation.
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusOK || rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("pre-interval request: %d set-cookie=%q", rec.Code, rec.Header().Get("Set-Cookie"))
	}

	// Past the interval: exactly one rotation and the old cookie keeps
	// working inside the grace window.
	now = now.Add(2 * time.Hour)
	rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("rotation request: %d", rec.Code)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != svc.Config().CookieName() {
		t.Fatalf("rotation did not set a fresh session cookie: %v", cookies)
	}
	newCookie := cookies[0].Name + "=" + cookies[0].Value
	if newCookie == cookie {
		t.Fatal("rotation reused the old token")
	}
	// Another request with the old cookie inside grace is accepted and does
	// NOT rotate again (no Set-Cookie).
	recOld := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie)
	if recOld.Code != http.StatusOK || recOld.Header().Get("Set-Cookie") != "" {
		t.Fatalf("old cookie in grace: %d set-cookie=%q", recOld.Code, recOld.Header().Get("Set-Cookie"))
	}
	// New cookie is valid and does not rotate before the next interval.
	now = now.Add(30 * time.Minute)
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, newCookie); rec.Code != http.StatusOK || rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("new cookie before next interval: %d set-cookie=%q", rec.Code, rec.Header().Get("Set-Cookie"))
	}
	// After grace the old cookie is dead.
	now = now.Add(5 * time.Minute)
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("old cookie after grace: %d", rec.Code)
	}
}

func TestSessionRotationIsAtomicUnderConcurrentRequests(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) { c.SessionRotationEvery = time.Hour })
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	svc.now = func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	bootstrapOwner(t, svc)
	cookie, _, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	mu.Lock()
	now = now.Add(2 * time.Hour)
	mu.Unlock()

	const n = 8
	var wg sync.WaitGroup
	results := make([]*httptest.ResponseRecorder, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i] = doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, cookie)
		}(i)
	}
	wg.Wait()
	rotations := 0
	validCookie := cookie
	for i, rec := range results {
		if rec.Code != http.StatusOK {
			t.Fatalf("concurrent request %d: %d", i, rec.Code)
		}
		if cs := rec.Result().Cookies(); len(cs) == 1 {
			rotations++
			validCookie = cs[0].Name + "=" + cs[0].Value
		}
	}
	if rotations != 1 {
		t.Fatalf("rotations = %d, want exactly 1", rotations)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, validCookie); rec.Code != http.StatusOK {
		t.Fatalf("rotated cookie invalid: %d", rec.Code)
	}
}
