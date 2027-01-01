package identity

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func bearerLoginHTTP(t *testing.T, handler http.Handler, login, pw string) (token, expiresAt string, rec *httptest.ResponseRecorder) {
	t.Helper()
	body := strings.NewReader(`{"loginName":"` + login + `","password":"` + pw + `","transport":"bearer"}`)
	rec = doReq(handler, http.MethodPost, "/api/v1/auth/login", body, map[string]string{"User-Agent": "bearer-test/" + login}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("bearer login %s: %d %s", login, rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Set-Cookie"); got != "" {
		t.Fatalf("bearer login must not set a cookie: %q", got)
	}
	m := jsonBody(t, rec)
	token, _ = m["sessionToken"].(string)
	expiresAt, _ = m["expiresAt"].(string)
	if token == "" || expiresAt == "" {
		t.Fatalf("bearer login missing session fields: %v", m)
	}
	if _, ok := m["csrfToken"]; ok {
		t.Fatalf("bearer login must not include csrfToken: %v", m)
	}
	if _, err := time.Parse(time.RFC3339, expiresAt); err != nil {
		t.Fatalf("expiresAt is not RFC3339: %q", expiresAt)
	}
	return token, expiresAt, rec
}

func cookieRawValue(cookie string) string {
	parts := strings.SplitN(cookie, "=", 2)
	if len(parts) != 2 {
		return ""
	}
	return parts[1]
}

func TestBearerAndCookieLoginTransports(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)

	_, csrf, cookieRec := loginHTTP(t, handler, ownerLogin, ownerPW)
	if len(cookieRec.Result().Cookies()) != 1 || cookieRec.Header().Get("Set-Cookie") == "" {
		t.Fatalf("cookie login changed: cookies=%v header=%q", cookieRec.Result().Cookies(), cookieRec.Header().Get("Set-Cookie"))
	}
	if csrf == "" || jsonBody(t, cookieRec)["csrfToken"] != csrf {
		t.Fatalf("cookie login lost csrfToken: %v", jsonBody(t, cookieRec))
	}

	token, expiresAt, rec := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)
	if token == "" || expiresAt == "" {
		t.Fatalf("bearer login response: %v", jsonBody(t, rec))
	}
	if rec.Header().Get("Set-Cookie") != "" || len(rec.Result().Cookies()) != 0 {
		t.Fatalf("bearer login set a cookie: %q", rec.Header().Get("Set-Cookie"))
	}
}

func TestLoginRejectsUnknownTransport(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	body := strings.NewReader(`{"loginName":"owner1","password":"owner-password-123","transport":"token"}`)
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/login", body, nil, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("unknown transport: %d %s", rec.Code, rec.Body)
	}
	m := jsonBody(t, rec)
	if m["code"] != "validation_failed" || m["message"] != "transport must be cookie or bearer" {
		t.Fatalf("unexpected validation error: %v", m)
	}
}

func TestBearerAuthenticationAndCSRFExemption(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	ownerToken, _, _ := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)
	bearer := map[string]string{"Authorization": "Bearer " + ownerToken}

	for _, path := range []string{"/api/v1/me", "/api/v1/auth/session"} {
		rec := doReq(handler, http.MethodGet, path, nil, bearer, "")
		if rec.Code != http.StatusOK || jsonBody(t, rec)["authenticated"] != true {
			t.Fatalf("bearer %s: %d %s", path, rec.Code, rec.Body)
		}
	}

	rec := doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), bearer, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("bearer owner invitation: %d %s", rec.Code, rec.Body)
	}
	rec = doReq(handler, http.MethodPost, "/api/v1/household/invitations", strings.NewReader("{}"), nil, ownerCookie)
	if rec.Code != http.StatusForbidden || jsonBody(t, rec)["code"] != "csrf_invalid" {
		t.Fatalf("cookie invitation without CSRF: %d %s", rec.Code, rec.Body)
	}
	_ = ownerCSRF
}

func TestBearerLogoutDoesNotClearCookie(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	token, _, _ := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/logout", strings.NewReader("{}"), map[string]string{"Authorization": "Bearer " + token}, "")
	if rec.Code != http.StatusOK || jsonBody(t, rec)["authenticated"] != false {
		t.Fatalf("bearer logout: %d %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("Set-Cookie") != "" || len(rec.Result().Cookies()) != 0 {
		t.Fatalf("bearer logout set a cookie: %q", rec.Header().Get("Set-Cookie"))
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + token}, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("logged-out bearer still works: %d", rec.Code)
	}
}

func TestBearerNeverFallsBackToCookie(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	ownerCookie, ownerCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	for _, auth := range []string{"", " ", "Bearer", "Bearer ", "Basic " + cookieRawValue(ownerCookie), "Bearer invalid-token", "Bearer first second"} {
		rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": auth}, ownerCookie)
		if rec.Code != http.StatusUnauthorized || jsonBody(t, rec)["code"] != "unauthenticated" {
			t.Fatalf("Authorization %q fell back or changed shape: %d %s", auth, rec.Code, rec.Body)
		}
	}

	_, memberCookie, _ := inviteMember(t, handler, ownerCookie, ownerCSRF, "member1", memberPW)
	memberToken, _, _ := bearerLoginHTTP(t, handler, "member1", memberPW)
	rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "bearer " + memberToken}, ownerCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid bearer with cookie: %d %s", rec.Code, rec.Body)
	}
	if user, _ := jsonBody(t, rec)["user"].(map[string]any); user["loginName"] != "member1" {
		t.Fatalf("bearer did not resolve its own principal: %v", jsonBody(t, rec))
	}
	_ = memberCookie
}

func TestBearerRotationHeaderAndGrace(t *testing.T) {
	svc, handler, _ := newTestHandler(t, func(c *Config) { c.SessionRotationEvery = time.Hour })
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }
	bootstrapOwner(t, svc)
	oldToken, _, _ := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)

	now = now.Add(2 * time.Hour)
	rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + oldToken}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("rotation request: %d %s", rec.Code, rec.Body)
	}
	newToken := rec.Header().Get("X-Recuerdos-Session-Token")
	if newToken == "" || newToken == oldToken {
		t.Fatalf("rotation did not return a fresh bearer token: %q", newToken)
	}
	if rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("bearer rotation set a cookie: %q", rec.Header().Get("Set-Cookie"))
	}

	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + oldToken}, "")
	if rec.Code != http.StatusOK || rec.Header().Get("X-Recuerdos-Session-Token") != "" {
		t.Fatalf("old bearer in grace: %d header=%q", rec.Code, rec.Header().Get("X-Recuerdos-Session-Token"))
	}
	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + newToken}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("new bearer: %d %s", rec.Code, rec.Body)
	}
	now = now.Add(3 * time.Minute)
	rec = doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + oldToken}, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("old bearer after grace: %d %s", rec.Code, rec.Body)
	}
}

func TestBearerChangePasswordReturnsNewToken(t *testing.T) {
	svc, handler, _ := newTestHandler(t, nil)
	bootstrapOwner(t, svc)
	oldToken, _, _ := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)
	body := strings.NewReader(`{"currentPassword":"` + ownerPW + `","newPassword":"new-owner-password-123"}`)
	rec := doReq(handler, http.MethodPost, "/api/v1/auth/password", body, map[string]string{"Authorization": "Bearer " + oldToken}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("bearer password change: %d %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("bearer password change set a cookie: %q", rec.Header().Get("Set-Cookie"))
	}
	m := jsonBody(t, rec)
	newToken, _ := m["sessionToken"].(string)
	if newToken == "" || newToken != rec.Header().Get("X-Recuerdos-Session-Token") {
		t.Fatalf("password change token/header mismatch: body=%q header=%q", newToken, rec.Header().Get("X-Recuerdos-Session-Token"))
	}
	if _, ok := m["csrfToken"]; ok || m["expiresAt"] == "" {
		t.Fatalf("password change bearer response: %v", m)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + oldToken}, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("old bearer survived password change: %d", rec.Code)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + newToken}, ""); rec.Code != http.StatusOK {
		t.Fatalf("new bearer after password change: %d %s", rec.Code, rec.Body)
	}
}

func TestSessionListAndRevocation(t *testing.T) {
	svc, handler, db := newTestHandler(t, nil)
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }
	bootstrapOwner(t, svc)
	cookie, csrf, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	now = now.Add(time.Minute)
	bearerToken, _, _ := bearerLoginHTTP(t, handler, ownerLogin, ownerPW)

	list := func(credential string, useBearer bool) []map[string]any {
		t.Helper()
		headers := map[string]string{}
		if useBearer {
			headers["Authorization"] = "Bearer " + credential
		}
		rec := doReq(handler, http.MethodGet, "/api/v1/me/sessions", nil, headers, cookieValue(credential, useBearer))
		if rec.Code != http.StatusOK {
			t.Fatalf("list sessions: %d %s", rec.Code, rec.Body)
		}
		body := jsonBody(t, rec)
		sessions, _ := body["sessions"].([]any)
		out := make([]map[string]any, 0, len(sessions))
		for _, raw := range sessions {
			m, _ := raw.(map[string]any)
			out = append(out, m)
		}
		return out
	}
	ownerSessions := list(cookie, false)
	if len(ownerSessions) != 2 {
		t.Fatalf("owner sessions = %d, want 2: %v", len(ownerSessions), ownerSessions)
	}
	if ownerSessions[0]["current"] != false || ownerSessions[1]["current"] != true {
		t.Fatalf("cookie-current listing flags: %v", ownerSessions)
	}
	bearerSessions := list(bearerToken, true)
	if bearerSessions[0]["current"] != true || bearerSessions[1]["current"] != false {
		t.Fatalf("bearer-current listing flags: %v", bearerSessions)
	}
	if _, ok := bearerSessions[0]["id"].(string); !ok {
		t.Fatalf("session listing missing id: %v", bearerSessions[0])
	}
	for _, field := range []string{"id", "userAgent", "ipAddress", "createdAt", "lastSeenAt", "idleExpiresAt", "absoluteExpiresAt", "current"} {
		if _, ok := bearerSessions[0][field]; !ok {
			t.Fatalf("session listing missing %q: %v", field, bearerSessions[0])
		}
	}
	if userAgent, _ := bearerSessions[0]["userAgent"].(string); !strings.Contains(userAgent, "bearer-test/") {
		t.Fatalf("session listing lost user agent: %v", bearerSessions[0])
	}
	if ip, _ := bearerSessions[0]["ipAddress"].(string); ip == "" {
		t.Fatalf("session listing lost ip address: %v", bearerSessions[0])
	}

	_, memberCookie, _ := inviteMember(t, handler, cookie, csrf, "member1", memberPW)
	memberSessions := list(memberCookie, false)
	if len(memberSessions) != 1 {
		t.Fatalf("member saw %d sessions, want 1", len(memberSessions))
	}
	memberSessionID, _ := memberSessions[0]["id"].(string)
	ownerListRec := doReq(handler, http.MethodGet, "/api/v1/me/sessions", nil, nil, cookie)
	if ownerListRec.Code != http.StatusOK {
		t.Fatalf("owner session list for containment checks: %d %s", ownerListRec.Code, ownerListRec.Body)
	}
	ownerBody := ownerListRec.Body.String()
	if strings.Contains(ownerBody, memberSessionID) {
		t.Fatalf("owner session list leaked another user's session: %s", ownerBody)
	}

	rawCookie := cookieRawValue(cookie)
	rows, err := db.QueryContext(context.Background(), `SELECT token_digest FROM sessions WHERE user_id = (SELECT id FROM users WHERE login_name = ?) UNION ALL SELECT csrf_digest FROM sessions WHERE user_id = (SELECT id FROM users WHERE login_name = ?)`, ownerLogin, ownerLogin)
	if err != nil {
		t.Fatal(err)
	}
	var digests []string
	for rows.Next() {
		var digest string
		if err := rows.Scan(&digest); err != nil {
			t.Fatal(err)
		}
		digests = append(digests, digest)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	for _, secret := range append([]string{rawCookie, bearerToken, csrf}, digests...) {
		if secret != "" && strings.Contains(ownerBody, secret) {
			t.Fatalf("session list leaked session material")
		}
	}

	// Revoke the owner's non-current bearer session (newest-first list).
	targetID, _ := ownerSessions[0]["id"].(string)
	rec := doReq(handler, http.MethodDelete, "/api/v1/me/sessions/"+targetID, strings.NewReader("{}"), authedHeaders(csrf), cookie)
	if rec.Code != http.StatusOK || jsonBody(t, rec)["revoked"] != true || jsonBody(t, rec)["id"] != targetID {
		t.Fatalf("revoke non-current: %d %s", rec.Code, rec.Body)
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, map[string]string{"Authorization": "Bearer " + bearerToken}, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked bearer still works: %d", rec.Code)
	}
	var details string
	if err := db.QueryRowContext(context.Background(), `SELECT details FROM audit_events WHERE event_type = ? AND session_id = ?`, EventSessionsRevoked, targetID).Scan(&details); err != nil {
		t.Fatalf("missing revoke audit: %v", err)
	}
	if details != `{"reason":"user_revoke"}` {
		t.Fatalf("unexpected audit details: %s", details)
	}

	// Revoke a freshly created current cookie session and verify its cookie is cleared.
	currentCookie, currentCSRF, _ := loginHTTP(t, handler, ownerLogin, ownerPW)
	currentSessions := list(currentCookie, false)
	var currentID string
	for _, session := range currentSessions {
		if session["current"] == true {
			currentID, _ = session["id"].(string)
		}
	}
	rec = doReq(handler, http.MethodDelete, "/api/v1/me/sessions/"+currentID, strings.NewReader("{}"), authedHeaders(currentCSRF), currentCookie)
	if rec.Code != http.StatusOK || rec.Header().Get("Set-Cookie") == "" {
		t.Fatalf("revoke current cookie: %d %s header=%q", rec.Code, rec.Body, rec.Header().Get("Set-Cookie"))
	}
	if rec := doReq(handler, http.MethodGet, "/api/v1/me", nil, nil, currentCookie); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked current cookie still works: %d", rec.Code)
	}

	// Another user's session and an unknown session are indistinguishable 404s.
	otherRec := doReq(handler, http.MethodDelete, "/api/v1/me/sessions/"+memberSessionID, strings.NewReader("{}"), authedHeaders(csrf), cookie)
	unknownRec := doReq(handler, http.MethodDelete, "/api/v1/me/sessions/does-not-exist", strings.NewReader("{}"), authedHeaders(csrf), cookie)
	if otherRec.Code != http.StatusNotFound || unknownRec.Code != http.StatusNotFound || otherRec.Body.String() != unknownRec.Body.String() {
		t.Fatalf("existence leak: other=%d/%s unknown=%d/%s", otherRec.Code, otherRec.Body, unknownRec.Code, unknownRec.Body)
	}
}

func TestSessionRoutesUnauthenticated(t *testing.T) {
	_, handler, _ := newTestHandler(t, nil)
	if rec := doReq(handler, http.MethodGet, "/api/v1/me/sessions", strings.NewReader("{}"), nil, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated session list: %d %s", rec.Code, rec.Body)
	}
	if rec := doReq(handler, http.MethodDelete, "/api/v1/me/sessions/x", strings.NewReader("{}"), nil, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated session revoke: %d %s", rec.Code, rec.Body)
	}
}

func cookieValue(credential string, useBearer bool) string {
	if useBearer {
		return ""
	}
	return credential
}
