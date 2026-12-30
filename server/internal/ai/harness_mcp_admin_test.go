// harness_mcp_admin_test.go — the M6 MCP allowlist admin (ADR 0027 D4,
// the owner's decision 2026-12-30): owner-only routes, write-only
// credential, hidden ≡ missing, payload-free audit.
//
// The routes are OWNER-ONLY (the household invitation precedent): a
// member gets 403, and the store's owner-scope is the belt behind it —
// a second principal's view of the same name is empty, and its delete
// is ErrMCPServerNotFound (never a silent success, never a leak).
package ai

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/training"
)

// mcpAdminPrincipal maps the world's identity principals to the store's
// training principals (the same conversion harnessPrincipal does).
func mcpAdminPrincipal(p *identity.Principal) training.Principal {
	return training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
}

// mcpAdminAuditCount counts one audit operation in the HTTP world's DB.
func mcpAdminAuditCount(t *testing.T, w *harnessHTTPWorld, eventType string) int {
	t.Helper()
	var n int
	err := w.store.DB.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM audit_events WHERE event_type=?`, eventType).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// ---------- auth enforcement (owner-only + CSRF) ----------

func TestMCPServerAdminAuthEnforcement(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)

	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/admin/mcp-servers", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated list: %d %s", rec.Code, rec.Body)
	}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, _ := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	// The partner (member): hidden ≡ missing — 403 on every admin
	// route (the owner middleware; the store scope is the belt).
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/admin/mcp-servers", "", bobCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("member list: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather", `{"url":"https://mcp.example/x"}`, bobCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("member upsert: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/ai/admin/mcp-servers/weather", "", bobCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("member delete: %d %s", rec.Code, rec.Body)
	}

	// The owner without CSRF is refused on the unsafe methods.
	if rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather", `{"url":"https://mcp.example/x"}`, aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("owner upsert missing CSRF: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/ai/admin/mcp-servers/weather", "", aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("owner delete missing CSRF: %d %s", rec.Code, rec.Body)
	}

	// The owner with CSRF passes.
	if rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
		`{"url":"https://mcp.example/x"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusOK {
		t.Fatalf("owner upsert: %d %s", rec.Code, rec.Body)
	}
}

// ---------- CRUD + the write-only credential ----------

func TestMCPServerAdminCRUD(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	// CREATE: the credential rides in, never rides out — the DTO
	// reports has_credential honestly; the raw body carries no secret.
	rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
		`{"url":"https://mcp.example/weather","credential":"stub-secret","enabled":true}`,
		aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), "stub-secret") {
		t.Errorf("create response leaks the credential: %s", rec.Body)
	}
	dto := decodeMap(t, rec)
	if dto["name"] != "weather" || dto["url"] != "https://mcp.example/weather" {
		t.Fatalf("create DTO: %+v", dto)
	}
	if dto["enabled"] != true || dto["has_credential"] != true {
		t.Fatalf("create DTO flags: %+v", dto)
	}
	if _, leaked := dto["credential"]; leaked {
		t.Errorf("create DTO carries a credential field: %+v", dto)
	}

	// LIST: the owner's view; empty credential never rides.
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/admin/mcp-servers", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), "stub-secret") {
		t.Errorf("list leaks the credential: %s", rec.Body)
	}
	listBody := decodeMap(t, rec)
	servers, _ := listBody["servers"].([]any)
	if len(servers) != 1 {
		t.Fatalf("list servers: %+v", listBody)
	}

	// UPDATE with the credential OMITTED: url + enabled change; the
	// stored credential is KEPT (write-only: omitted = keep).
	rec = httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
		`{"url":"https://mcp.example/weather/v2","enabled":true}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("update: %d %s", rec.Code, rec.Body)
	}
	dto = decodeMap(t, rec)
	if dto["url"] != "https://mcp.example/weather/v2" {
		t.Fatalf("update url: %+v", dto)
	}
	if dto["has_credential"] != true {
		t.Fatalf("update dropped the stored credential: %+v", dto)
	}
	stored, err := w.store.ListMCPServers(context.Background(), mcpAdminPrincipal(w.alice))
	if err != nil || len(stored) != 1 || stored[0].Credential != "stub-secret" {
		t.Fatalf("stored credential after omit-update: %+v err=%v", stored, err)
	}

	// ROTATE: sending a new credential replaces it.
	rec = httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
		`{"url":"https://mcp.example/weather/v2","credential":"rotated"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("rotate: %d %s", rec.Code, rec.Body)
	}
	stored, _ = w.store.ListMCPServers(context.Background(), mcpAdminPrincipal(w.alice))
	if len(stored) != 1 || stored[0].Credential != "rotated" {
		t.Fatalf("stored credential after rotate: %+v", stored)
	}

	// DISABLE: enabled=false sticks (and an absent enabled on a later
	// PUT would keep it — the pointer semantics, tested at the store).
	rec = httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
		`{"url":"https://mcp.example/weather/v2","enabled":false}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable: %d %s", rec.Code, rec.Body)
	}
	if dto = decodeMap(t, rec); dto["enabled"] != false {
		t.Fatalf("disable DTO: %+v", dto)
	}

	// DELETE: {"deleted": true}; re-delete is 404 (hidden ≡ missing).
	rec = httpDo(t, w.handler, "DELETE", "/api/v1/ai/admin/mcp-servers/weather", "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body)
	}
	if deleted, _ := decodeMap(t, rec)["deleted"].(bool); !deleted {
		t.Fatalf("delete body: %s", rec.Body)
	}
	if rec = httpDo(t, w.handler, "DELETE", "/api/v1/ai/admin/mcp-servers/weather", "", aliceCookie, aliceCSRF); rec.Code != http.StatusNotFound {
		t.Fatalf("re-delete: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/admin/mcp-servers", "", aliceCookie, "")
	if servers, _ := decodeMap(t, rec)["servers"].([]any); len(servers) != 0 {
		t.Fatalf("list after delete: %+v", servers)
	}
}

// ---------- validation (the store owns the one validation path) ----------

func TestMCPServerAdminValidation(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	// stdio is rejected at the door: only http(s) URLs pass (D4 —
	// Streamable HTTP; no stdio transport exists in M6).
	if rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/stdio-srv",
		`{"url":"stdio://local"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("stdio URL: %d %s", rec.Code, rec.Body)
	}
	// The namespace separator: a server name carrying "__" would split
	// the mcp__<server>__<tool> namespace wrong — refused.
	if rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/bad__name",
		`{"url":"https://mcp.example/x"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("separator in name: %d %s", rec.Code, rec.Body)
	}
	// The entry validation itself (one path for route + any caller).
	if err := ValidateMCPEntry("", "https://x.example"); !errors.Is(err, ErrValidation) {
		t.Errorf("empty name: %v", err)
	}
	if err := ValidateMCPEntry(strings.Repeat("n", mcpNameMaxRunes+1), "https://x.example"); !errors.Is(err, ErrValidation) {
		t.Errorf("overlong name: %v", err)
	}
	if err := ValidateMCPEntry("ok", strings.Repeat("u", mcpURLMaxRunes+1)); !errors.Is(err, ErrValidation) {
		t.Errorf("overlong URL: %v", err)
	}
	if err := ValidateMCPEntry("ok", "https://x.example/mcp"); err != nil {
		t.Errorf("valid entry: %v", err)
	}
}

// ---------- scope belt: the second principal sees nothing ----------

func TestMCPServerAdminScope(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	ctx := context.Background()

	if _, err := w.store.UpsertMCPServer(ctx, mcpAdminPrincipal(w.alice), MCPServerInput{
		Name: "weather", URL: "https://mcp.example/weather", Credential: "stub-secret",
	}, time.Now()); err != nil {
		t.Fatalf("alice upsert: %v", err)
	}

	// Bob's view (belt behind the routes' owner middleware): the same
	// name is empty — and deleting it is ErrMCPServerNotFound, never a
	// silent success and never alice's row.
	visible, err := w.store.ListMCPServers(ctx, mcpAdminPrincipal(w.bob))
	if err != nil || len(visible) != 0 {
		t.Fatalf("bob view: %+v err=%v", visible, err)
	}
	if err := w.store.DeleteMCPServer(ctx, mcpAdminPrincipal(w.bob), "weather", time.Now()); !errors.Is(err, ErrMCPServerNotFound) {
		t.Fatalf("bob delete: %v", err)
	}
	// Alice's row survived.
	stored, _ := w.store.ListMCPServers(ctx, mcpAdminPrincipal(w.alice))
	if len(stored) != 1 || stored[0].Name != "weather" {
		t.Fatalf("alice rows after bob's attempts: %+v", stored)
	}
	// Upsert is scoped per (household, owner): the same name under bob
	// is a DIFFERENT entry, not a collision.
	dis := true
	if _, err := w.store.UpsertMCPServer(ctx, mcpAdminPrincipal(w.bob), MCPServerInput{
		Name: "weather", URL: "https://mcp.example/other", Enabled: &dis,
	}, time.Now()); err != nil {
		t.Fatalf("bob upsert: %v", err)
	}
	if n := mcpAdminAuditCount(t, w, harnessMCPServerUpsertOperation); n != 2 {
		t.Fatalf("upsert audit rows = %d, want 2", n)
	}
}

// ---------- audit: payload-free rows ----------

func TestMCPServerAdminAudit(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	for range 2 {
		rec := httpDo(t, w.handler, "PUT", "/api/v1/ai/admin/mcp-servers/weather",
			`{"url":"https://mcp.example/weather","credential":"stub-secret"}`, aliceCookie, aliceCSRF)
		if rec.Code != http.StatusOK {
			t.Fatalf("upsert: %d %s", rec.Code, rec.Body)
		}
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/ai/admin/mcp-servers/weather", "", aliceCookie, aliceCSRF); rec.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body)
	}

	if n := mcpAdminAuditCount(t, w, harnessMCPServerUpsertOperation); n != 2 {
		t.Fatalf("upsert audit rows = %d, want 2", n)
	}
	if n := mcpAdminAuditCount(t, w, harnessMCPServerDeleteOperation); n != 1 {
		t.Fatalf("delete audit rows = %d, want 1", n)
	}
	// Payload-free: details stay '{}' — the credential never reaches
	// the audit row.
	var details string
	err := w.store.DB.QueryRowContext(context.Background(),
		`SELECT details FROM audit_events WHERE event_type=? LIMIT 1`,
		harnessMCPServerUpsertOperation).Scan(&details)
	if err != nil {
		t.Fatal(err)
	}
	if details != "{}" || strings.Contains(details, "stub-secret") {
		t.Errorf("upsert audit details = %q, want payload-free", details)
	}
}

// ---------- Recuerdos-as-server negative (D4) ----------

func TestMCPServerNoRecuerdosAsServerRoute(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, _ := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	// No MCP protocol route exists: Recuerdos consumes MCP servers, it
	// is never exposed as one (client-only, D4). Any /api/v1/mcp
	// shape answers the mux's 404 — no negotiation, no SSE, nothing.
	for _, m := range []string{"GET", "POST", "DELETE"} {
		if rec := httpDo(t, w.handler, m, "/api/v1/mcp", "", aliceCookie, ""); rec.Code != http.StatusNotFound {
			t.Fatalf("%s /api/v1/mcp: %d %s", m, rec.Code, rec.Body)
		}
	}

	// The migration exists and is applied (the allowlist is runtime
	// config, migration-backed — the owner's M6 decision).
	var name string
	err := w.store.DB.QueryRowContext(context.Background(),
		`SELECT name FROM sqlite_master WHERE type='table' AND name='ai_mcp_servers'`).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("ai_mcp_servers table missing: %v", err)
	}
	if err != nil {
		t.Fatal(err)
	}
	if name != "ai_mcp_servers" {
		t.Fatalf("table: %q", name)
	}
}
