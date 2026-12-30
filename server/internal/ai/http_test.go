package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

const (
	aiAliceLogin = "alice1"
	aiBobLogin   = "bob1"
	aiAlicePW    = "alice-password-123"
	aiBobPW      = "bob-password-1234"
)

// aiWorld is the HTTP-level test world: a real identity service over an
// ephemeral SQLite store (two principals, finance-test pattern) with the
// AI handler mounted on the session seam.
type aiWorld struct {
	handler http.Handler
	svc     *Service
	store   *InsightStore
	plans   *PlanStore
	alice   *identity.Principal
	bob     *identity.Principal
}

func aiTestIdentityConfig() identity.Config {
	cfg := identity.DefaultConfig()
	cfg.Environment = identity.EnvTest
	cfg.CookieSecure = false
	cfg.PasswordParams = identity.PasswordParams{MemoryKiB: 64, Iterations: 1, Parallelism: 1, KeyLen: 32, SaltLen: 16}
	cfg.SessionRotationEvery = 0
	return cfg
}

func aiPrincipalFromAuth(a identity.Authenticated) *identity.Principal {
	return &identity.Principal{
		UserID: a.UserID, LoginName: a.LoginName, HouseholdID: a.HouseholdID,
		HouseholdName: a.HouseholdName, MembershipID: a.MembershipID, Role: a.Role,
		SessionID: a.SessionID,
	}
}

func newAIWorld(t *testing.T, provider ToolProvider, healthProvider HealthToolProvider, cfg Config) *aiWorld {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	idSvc := identity.NewService(db, aiTestIdentityConfig())
	if _, _, err := idSvc.Bootstrap(ctx, aiAliceLogin, "Test Household", aiAlicePW); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	aliceAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: aiAliceLogin, Password: aiAlicePW})
	if err != nil {
		t.Fatalf("alice login: %v", err)
	}
	_, raw, err := idSvc.CreateInvitation(ctx, aiPrincipalFromAuth(aliceAuth), "test", "127.0.0.1")
	if err != nil {
		t.Fatalf("create invitation: %v", err)
	}
	if _, err := idSvc.AcceptInvitation(ctx, identity.AcceptInvitationInput{
		Token: raw, LoginName: aiBobLogin, Password: aiBobPW,
	}); err != nil {
		t.Fatalf("accept invitation: %v", err)
	}
	bobAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: aiBobLogin, Password: aiBobPW})
	if err != nil {
		t.Fatalf("bob login: %v", err)
	}
	store := &InsightStore{DB: db}
	plans := &PlanStore{DB: db}
	svc, err := NewService(cfg, provider, healthProvider, nil, store, plans, nil)
	if err != nil {
		t.Fatalf("ai service: %v", err)
	}
	svc.now = fixedNow()
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	(&Handler{Service: svc, Identity: idSvc}).Register(mux)
	return &aiWorld{
		handler: mux,
		svc:     svc,
		store:   store,
		plans:   plans,
		alice:   aiPrincipalFromAuth(aliceAuth),
		bob:     aiPrincipalFromAuth(bobAuth),
	}
}

func httpDo(t *testing.T, h http.Handler, method, path, body, cookie, csrf string) *httptest.ResponseRecorder {
	t.Helper()
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rdr)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func loginCookies(t *testing.T, h http.Handler, login, pw string) (string, string) {
	t.Helper()
	rec := httpDo(t, h, "POST", "/api/v1/auth/login", `{"loginName":"`+login+`","password":"`+pw+`"}`, "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("login %s: %d %s", login, rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("login cookies: %d", len(cookies))
	}
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	csrf, _ := m["csrfToken"].(string)
	if csrf == "" {
		t.Fatal("missing csrfToken")
	}
	return cookies[0].Name + "=" + cookies[0].Value, csrf
}

func decodeMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return m
}

func TestAIHTTPAuthEnforcement(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())

	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/status", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask", `{"question":"weekly summary"}`, "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated ask: %d %s", rec.Code, rec.Body)
	}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask", `{"question":"weekly summary"}`, aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask", `not json`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad body: %d %s", rec.Code, rec.Body)
	}
	// Unknown field fails closed (additionalProperties:false contract,
	// matching the sibling decoders).
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask", `{"question":"weekly summary","userId":"smuggled"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Fatalf("smuggled field: %d %s", rec.Code, rec.Body)
	}
	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask", `{"question":"   "}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("empty question: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); m["code"] != "validation_failed" {
		t.Errorf("code = %v", m["code"])
	}
}

func TestAIHTTPAskHappyPath(t *testing.T) {
	fe := newFakeEngine(t)
	srv := httptest.NewServer(fe)
	defer srv.Close()
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, testProviderCfg(t, srv))
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"weekly summary of my workouts"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("ask: %d %s", rec.Code, rec.Body)
	}
	m := decodeMap(t, rec)
	if m["intent"] != "training_summary" || m["answer"] != "narrated" {
		t.Fatalf("envelope = %v", m)
	}
	provider, _ := m["provider"].(map[string]any)
	if provider == nil || provider["class"] != "homelab-llm" || provider["model"] != "fake-model" {
		t.Errorf("provider = %v", provider)
	}
	citations, _ := m["citations"].([]any)
	if len(citations) != 1 {
		t.Fatalf("citations = %v", citations)
	}
	first, _ := citations[0].(map[string]any)
	if first["tool"] != "weekly_summary" {
		t.Errorf("citation = %v", first)
	}
	completeness, _ := m["completeness"].(map[string]any)
	if completeness == nil || completeness["session_count"] != float64(4) {
		t.Errorf("completeness = %v", completeness)
	}

	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/status", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status: %d %s", rec.Code, rec.Body)
	}
	st := decodeMap(t, rec)
	if st["enabled"] != true {
		t.Errorf("status = %v", st)
	}
	sp, _ := st["provider"].(map[string]any)
	if sp == nil || sp["class"] != "homelab-llm" {
		t.Errorf("status provider = %v", sp)
	}
	hl, _ := st["homelab"].(map[string]any)
	if hl == nil || hl["configured"] != true || hl["model"] != "fake-model" {
		t.Errorf("status homelab = %v", hl)
	}
	caps, _ := hl["capabilities"].(map[string]any)
	if caps == nil || caps["chat"] != true || caps["toolCalling"] != true {
		t.Errorf("status capabilities = %v", caps)
	}
}

func TestAIHTTPHintRoutesToIntent(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig()) // deterministic world: data lands in the answer
	stub.byUser[w.alice.UserID] = testWeeklyData()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"hi","intent":"training_summary"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("ask: %d %s", rec.Code, rec.Body)
	}
	m := decodeMap(t, rec)
	if m["intent"] != "training_summary" {
		t.Errorf("intent = %v", m["intent"])
	}
	if answer, _ := m["answer"].(string); !strings.Contains(answer, "2026-W52") {
		t.Errorf("hint-routed answer should carry the owner's data:\n%v", m["answer"])
	}

	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"hi","intent":"finance_summary"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("unknown hint: %d %s", rec.Code, rec.Body)
	}
	m = decodeMap(t, rec)
	if m["intent"] != "unsupported" {
		t.Errorf("unknown hint should refuse: %v", m["intent"])
	}
}

func TestAIHTTPTwoPrincipals(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	// Key the stub's per-principal data to the real session principals.
	stub.byUser[w.alice.UserID] = testWeeklyData()
	stub.byUser[w.bob.UserID] = map[string]any{}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	recA := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"weekly summary"}`, aliceCookie, aliceCSRF)
	recB := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"weekly summary"}`, bobCookie, bobCSRF)
	if recA.Code != http.StatusOK || recB.Code != http.StatusOK {
		t.Fatalf("asks: %d/%d", recA.Code, recB.Code)
	}
	mA, mB := decodeMap(t, recA), decodeMap(t, recB)
	answerA, _ := mA["answer"].(string)
	answerB, _ := mB["answer"].(string)
	if !strings.Contains(answerA, "2026-W52") {
		t.Errorf("alice should see her weeks:\n%s", answerA)
	}
	if !strings.Contains(answerB, "No synced workouts yet") {
		t.Errorf("bob should see the empty state:\n%s", answerB)
	}
	for _, leak := range []string{"2026-W52", "900 kcal"} {
		if strings.Contains(answerB, leak) {
			t.Errorf("bob's envelope leaks alice data %q:\n%s", leak, answerB)
		}
	}
	// Parallel envelope shapes: privacy lives in the data, not the shape.
	cA, _ := mA["citations"].([]any)
	cB, _ := mB["citations"].([]any)
	if len(cA) != 1 || len(cB) != 1 {
		t.Errorf("citation shapes: %v vs %v", cA, cB)
	}
	calls := stub.callList()
	if len(calls) != 2 || calls[0].UserID != w.alice.UserID || calls[1].UserID != w.bob.UserID {
		t.Errorf("tool calls = %v", calls)
	}
}

func TestAIHTTPInsightsLifecycle(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	seedStub(w, stub)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, _ := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"weekly summary","save":true}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("save ask: %d %s", rec.Code, rec.Body)
	}
	insightID, _ := decodeMap(t, rec)["insight_id"].(string)
	if insightID == "" {
		t.Fatal("insight_id missing from a saved ask")
	}

	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/insights", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	insights, _ := decodeMap(t, rec)["insights"].([]any)
	if len(insights) != 1 {
		t.Fatalf("insights = %d, want 1", len(insights))
	}

	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/insights", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated list: %d", rec.Code)
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/ai/insights/"+insightID, "", aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("delete without CSRF: %d", rec.Code)
	}
	rec = httpDo(t, w.handler, "DELETE", "/api/v1/ai/insights/"+insightID, "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/ai/insights/"+insightID, "", aliceCookie, aliceCSRF); rec.Code != http.StatusNotFound {
		t.Fatalf("second delete: %d, want hidden≡missing 404", rec.Code)
	}

	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/insights", "", bobCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("bob list: %d", rec.Code)
	}
	bobInsights, _ := decodeMap(t, rec)["insights"].([]any)
	if len(bobInsights) != 0 {
		t.Fatalf("bob sees %d insights, want 0 (visibility = requester)", len(bobInsights))
	}
}

// TestAIHTTPAskWriteIntentReturnsProposal: the S5b wire contract — a
// write intent with params.open_gym answers 200 with the pending change
// list in response.proposal (the ask route is the foundation's; the
// coach card decides it later).
func TestAIHTTPAskWriteIntentReturnsProposal(t *testing.T) {
	w := newAIWorld(t, newStubProvider(), nil, DefaultConfig())
	// The wire test's service gets a sink so the answer's "waiting" line
	// is true on the wire too (the nil-sink degradation is pinned in the
	// package's own tests).
	w.svc.ToolPlans = &toolPlanSinkStub{}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"log a set","intent":"log_workout","params":{"open_gym":{"exercises":[{"exercise":"0032","sets":1,"reps":8}]}}}`,
		aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("ask: %d %s", rec.Code, rec.Body)
	}
	var resp struct {
		Intent   string `json:"intent"`
		Answer   string `json:"answer"`
		Proposal *struct {
			ID      string `json:"id"`
			Intent  string `json:"intent"`
			Changes []struct {
				ID   string          `json:"id"`
				Tool string          `json:"tool"`
				Args json.RawMessage `json:"args"`
				Key  string          `json:"idempotencyKey"`
			} `json:"changes"`
		} `json:"proposal"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v (%s)", err, rec.Body)
	}
	if resp.Intent != "log_workout" {
		t.Errorf("intent = %q", resp.Intent)
	}
	if resp.Proposal == nil || len(resp.Proposal.Changes) != 1 {
		t.Fatalf("proposal = %+v", resp.Proposal)
	}
	call := resp.Proposal.Changes[0]
	if call.Tool != "log_workout" || call.ID == "" || call.Key == "" {
		t.Errorf("planned call = %+v", call)
	}
	args := toolArgMap(t, call.Args)
	if _, has := args["exercises"]; !has {
		t.Errorf("args lost on the wire: %v", args)
	}
	if !strings.Contains(resp.Answer, "Waiting for your confirmation") {
		t.Errorf("answer = %q", resp.Answer)
	}

	// The same route without the required arguments refuses with the
	// labelled reason (422-shaped refusal inside a 200 answer, like every
	// other unsupported plan).
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/ask",
		`{"question":"log a set","intent":"log_workout"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("ask without args: %d %s", rec.Code, rec.Body)
	}
	m := decodeMap(t, rec)
	if m["intent"] != "unsupported" || !strings.Contains(m["answer"].(string), "open_gym") {
		t.Errorf("missing-args refusal = %v", m)
	}
}
