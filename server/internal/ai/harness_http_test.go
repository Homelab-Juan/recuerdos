// harness_http_test.go — the M1a HTTP surface tests (API_CONTRACT §3.7
// conversations/runs + §4.2 run-event SSE): auth/CSRF enforcement,
// idempotent run starts, hidden≡missing two-principal isolation,
// cancellation, SSE Last-Event-ID replay/dedup with live tail, and the
// honest unconfigured-provider refusal. Same package as harness_test.go;
// the aiWorld http helpers (httpDo/loginCookies/decodeMap) are reused.
package ai

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
	"recuerdos/internal/training"
)

// ---------- test world ----------

type harnessHTTPWorld struct {
	handler http.Handler
	store   *HarnessStore
	rt      *Runtime
	alice   *identity.Principal
	bob     *identity.Principal
}

func newHarnessHTTPWorld(t *testing.T, provider ToolLoopProvider, tune func(Config) Config) *harnessHTTPWorld {
	t.Helper()
	return newHarnessHTTPWorldWithTools(t, provider, nil, nil, tune)
}

// newHarnessHTTPWorldWithTools mirrors newHarnessHTTPWorld with the
// domain tool providers wired (the M1c proposal tests' resolve path
// executes through them). Same identity/mux/world shape.
func newHarnessHTTPWorldWithTools(t *testing.T, provider ToolLoopProvider, trainingProv ToolProvider, healthProv HealthToolProvider, tune func(Config) Config) *harnessHTTPWorld {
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
	store := &HarnessStore{DB: db}
	cfg := Config{
		Enabled:             true,
		Timeout:             5 * time.Second,
		HarnessConcurrency:  2,
		HarnessQueueTimeout: 30 * time.Second,
		HarnessMaxRounds:    8,
	}
	if tune != nil {
		cfg = tune(cfg)
	}
	rt, err := NewRuntime(store, provider, trainingProv, healthProv, cfg, nil)
	if err != nil {
		t.Fatalf("new runtime: %v", err)
	}
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	(&HarnessHandler{Runtime: rt, Identity: idSvc}).Register(mux)
	return &harnessHTTPWorld{
		handler: mux,
		store:   store,
		rt:      rt,
		alice:   aiPrincipalFromAuth(aliceAuth),
		bob:     aiPrincipalFromAuth(bobAuth),
	}
}

// blockingToolLoop holds every round on a channel: the busy/cancel tests
// need a run that stays running until released.
type blockingToolLoop struct{ ch chan struct{} }

func (b blockingToolLoop) Name() string { return "blocking" }

func (b blockingToolLoop) ToolLoop(ctx context.Context, _ ToolLoopRequest) (ToolLoopResult, error) {
	select {
	case <-b.ch:
		return ToolLoopResult{
			Messages:     []ToolLoopMessage{{Role: ToolLoopRoleAssistant, Content: "done"}},
			FinishReason: "stop",
			Model:        "blocking",
		}, nil
	case <-ctx.Done():
		return ToolLoopResult{}, ctx.Err()
	}
}

// ---------- auth / CSRF ----------

func TestHarnessHTTPAuthEnforcement(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)

	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated list: %d %s", rec.Code, rec.Body)
	}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", `{"title":"x"}`, aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", `{"title":"x","owner":"smuggled"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Fatalf("smuggled field: %d %s", rec.Code, rec.Body)
	}
	// Run start requires the Idempotency-Key header.
	if rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations/c1/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing idempotency key: %d %s", rec.Code, rec.Body)
	} else if m := decodeMap(t, rec); m["code"] != "missing_idempotency_key" {
		t.Errorf("code = %v", m["code"])
	}
}

// ---------- conversations: lifecycle + isolation ----------

func TestHarnessHTTPConversationLifecycleAndIsolation(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, _ := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", `{"title":"training"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conversation: %d %s", rec.Code, rec.Body)
	}
	conv := decodeMap(t, rec)
	convID, _ := conv["id"].(string)
	if convID == "" || conv["title"] != "training" {
		t.Fatalf("conversation = %v", conv)
	}

	// Alice sees and lists her own.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+convID, "", aliceCookie, ""); rec.Code != http.StatusOK {
		t.Fatalf("get conversation: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/conversations", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list conversations: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); len(m["conversations"].([]any)) != 1 {
		t.Fatalf("alice list = %v", m["conversations"])
	}

	// Bob: hidden ≡ missing on detail, absent from his list.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+convID, "", bobCookie, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob get alice conversation: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/conversations", "", bobCookie, "")
	if m := decodeMap(t, rec); len(m["conversations"].([]any)) != 0 {
		t.Fatalf("bob list = %v", m["conversations"])
	}

	// Messages: 404 for another principal's conversation, list when own.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+convID+"/messages", "", bobCookie, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob messages: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+convID+"/messages", "", aliceCookie, ""); rec.Code != http.StatusOK {
		t.Fatalf("alice messages: %d %s", rec.Code, rec.Body)
	}
}

// ---------- runs: idempotency, busy, hidden≡missing ----------

func TestHarnessHTTPRunStartIdempotencyAndBusy(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{rounds: []fakeRound{{content: "ok"}}}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conversation: %d %s", rec.Code, rec.Body)
	}
	convID, _ := decodeMap(t, rec)["id"].(string)
	path := "/api/v1/ai/conversations/" + convID + "/runs"

	// First start: 201 + queued run.
	rec = httpDoIdem(t, w.handler, "POST", path, `{"content":"how was my week?"}`, aliceCookie, aliceCSRF, "run-key-1")
	if rec.Code != http.StatusCreated {
		t.Fatalf("start run: %d %s", rec.Code, rec.Body)
	}
	run1 := decodeMap(t, rec)
	runID, _ := run1["id"].(string)
	if runID == "" || run1["status"] != "queued" {
		t.Fatalf("run = %v", run1)
	}
	// Replay: same key + same payload → the original run, no new one.
	rec = httpDoIdem(t, w.handler, "POST", path, `{"content":"how was my week?"}`, aliceCookie, aliceCSRF, "run-key-1")
	if rec.Code != http.StatusCreated {
		t.Fatalf("replay run: %d %s", rec.Code, rec.Body)
	}
	if id, _ := decodeMap(t, rec)["id"].(string); id != runID {
		t.Fatalf("replay produced a different run: %v", id)
	}
	// Same key + different payload → conflict.
	if rec := httpDoIdem(t, w.handler, "POST", path, `{"content":"different payload"}`, aliceCookie, aliceCSRF, "run-key-1"); rec.Code != http.StatusConflict {
		t.Fatalf("idempotency reuse: %d %s", rec.Code, rec.Body)
	} else if m := decodeMap(t, rec); m["code"] != "idempotency_key_reuse" {
		t.Errorf("code = %v", m["code"])
	}

	// Busy: a blocked run on the same conversation refuses a second start.
	gate := make(chan struct{})
	w2 := newHarnessHTTPWorld(t, blockingToolLoop{ch: gate}, nil)
	t.Cleanup(func() { close(gate); w2.rt.Wait() })
	cookie2, csrf2 := loginCookies(t, w2.handler, aiAliceLogin, aiAlicePW)
	rec = httpDo(t, w2.handler, "POST", "/api/v1/ai/conversations", ``, cookie2, csrf2)
	convID2, _ := decodeMap(t, rec)["id"].(string)
	path2 := "/api/v1/ai/conversations/" + convID2 + "/runs"
	rec = httpDoIdem(t, w2.handler, "POST", path2, `{"content":"first"}`, cookie2, csrf2, "run-key-2")
	if rec.Code != http.StatusCreated {
		t.Fatalf("start blocking run: %d %s", rec.Code, rec.Body)
	}
	// Wait for the run to be executing (single-flight reserved).
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, err := w2.store.GetRun(context.Background(),
			training.Principal{UserID: w2.alice.UserID, HouseholdID: w2.alice.HouseholdID}, runID)
		if err == nil && run.Status == "running" {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	if rec := httpDoIdem(t, w2.handler, "POST", path2, `{"content":"second"}`, cookie2, csrf2, "run-key-3"); rec.Code != http.StatusConflict {
		t.Fatalf("busy conversation: %d %s", rec.Code, rec.Body)
	} else if m := decodeMap(t, rec); m["code"] != "conversation_busy" {
		t.Errorf("code = %v", m["code"])
	}
}

// run detail: owner-scoped, hidden ≡ missing.
func TestHarnessHTTPRunDetailIsolation(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{rounds: []fakeRound{{content: "ok"}}}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, _ := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-4")
	runID, _ := decodeMap(t, rec)["id"].(string)

	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/runs/"+runID, "", aliceCookie, ""); rec.Code != http.StatusOK {
		t.Fatalf("alice get run: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/runs/"+runID, "", bobCookie, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob get alice run: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/runs/missing", "", aliceCookie, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("missing run: %d %s", rec.Code, rec.Body)
	}
}

// ---------- cancel ----------

func TestHarnessHTTPCancelRun(t *testing.T) {
	gate := make(chan struct{})
	w := newHarnessHTTPWorld(t, blockingToolLoop{ch: gate}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	t.Cleanup(func() { close(gate); w.rt.Wait() })

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-5")
	runID, _ := decodeMap(t, rec)["id"].(string)

	// Wait until the run is running, then cancel.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, err := w.store.GetRun(context.Background(),
			training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}, runID)
		if err == nil && run.Status == "running" {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/cancel", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("cancel run: %d %s", rec.Code, rec.Body)
	}
	if st, _ := decodeMap(t, rec)["status"].(string); st != "cancelled" {
		t.Fatalf("cancelled run status = %v", st)
	}
	// Idempotent terminal state: a second cancel returns the same run.
	rec = httpDo(t, w.handler, "POST", "/api/v1/ai/runs/"+runID+"/cancel", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("second cancel: %d %s", rec.Code, rec.Body)
	}
	if id, _ := decodeMap(t, rec)["id"].(string); id != runID {
		t.Fatalf("second cancel changed the run: %v", id)
	}
	// The cancellation reached the event stream: a running run's
	// run.cancelled event is appended asynchronously by execute() once
	// the provider round observes the cancelled context — poll for it.
	alicePrincipal := training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}
	found := false
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		evs, err := w.rt.EventsAfter(context.Background(), alicePrincipal, runID, "")
		if err != nil {
			t.Fatal(err)
		}
		for _, ev := range evs {
			if ev.EventType == RunEventCancelled {
				found = true
			}
		}
		if found {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	if !found {
		t.Fatal("no run.cancelled event within 2s")
	}
}

// ---------- unconfigured provider (AI-disabled app) ----------

func TestHarnessHTTPUnconfiguredProvider(t *testing.T) {
	w := newHarnessHTTPWorld(t, nil, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conversation: %d %s", rec.Code, rec.Body)
	}
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-6")
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured start run: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); m["code"] != "provider_unconfigured" {
		t.Errorf("code = %v", m["code"])
	}
}

// ---------- run-event SSE (§4.2) ----------

// sseSeq parses the "<runID>:<seq>" event id (AiRunEvent.SSEID).
func sseSeq(t *testing.T, runID, id string) int {
	t.Helper()
	parts := strings.SplitN(id, ":", 2)
	if len(parts) != 2 || parts[0] != runID {
		t.Fatalf("event id %q is not <runID>:<seq>", id)
	}
	seq, err := strconv.Atoi(parts[1])
	if err != nil {
		t.Fatalf("event id %q seq: %v", id, err)
	}
	return seq
}

// sseFrame is one parsed SSE frame.
type sseFrame struct {
	ID    string
	Event string
	Data  string
}

func readSSEFrames(t *testing.T, body *bufio.Reader, max int) []sseFrame {
	t.Helper()
	var frames []sseFrame
	var cur sseFrame
	hasCur := false
	for len(frames) < max {
		line, err := body.ReadString('\n')
		if err != nil {
			break
		}
		line = strings.TrimRight(line, "\r\n")
		switch {
		case strings.HasPrefix(line, "id: "):
			cur.ID = strings.TrimPrefix(line, "id: ")
			hasCur = true
		case strings.HasPrefix(line, "event: "):
			cur.Event = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			cur.Data = strings.TrimPrefix(line, "data: ")
		case line == "":
			if hasCur {
				frames = append(frames, cur)
				cur = sseFrame{}
				hasCur = false
			}
		}
	}
	return frames
}

// The happy-path stream: deltas + tool-call events + terminal, each with
// a "<runID>:<seq>" id, monotonic and duplicate-free seqs.
func TestHarnessHTTPRunEventsSSE(t *testing.T) {
	provider := &fakeToolLoop{rounds: []fakeRound{
		{
			deltas: []string{"Hello", " there"},
			toolCalls: []ToolLoopToolCall{{
				ID: "c1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "list_workouts", Arguments: "{}"},
			}},
			finish: "tool_calls", // the runtime processes tool calls only on this finish reason
		},
		{content: "your week looks solid"},
	}}
	w := newHarnessHTTPWorld(t, provider, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-7")
	runID, _ := decodeMap(t, rec)["id"].(string)

	srv := httptest.NewServer(w.handler)
	defer srv.Close()
	req, err := http.NewRequestWithContext(context.Background(), "GET",
		srv.URL+"/api/v1/ai/runs/"+runID+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Cookie", aliceCookie)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("sse status: %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content-type = %q", ct)
	}
	frames := readSSEFrames(t, bufio.NewReader(resp.Body), 64)
	if len(frames) == 0 {
		t.Fatal("no SSE frames")
	}
	seenSeq := map[int]bool{}
	lastSeq := 0
	terminal := ""
	var deltaTexts []string
	for _, f := range frames {
		if !strings.HasPrefix(f.ID, runID+":") {
			t.Fatalf("frame id %q not <runID>:<seq>", f.ID)
		}
		seq := sseSeq(t, runID, f.ID)
		if seq <= lastSeq {
			t.Fatalf("frame %q: seq %d not after %d", f.ID, seq, lastSeq)
		}
		lastSeq = seq
		if seenSeq[seq] {
			t.Fatalf("duplicate seq %d", seq)
		}
		seenSeq[seq] = true
		var payload map[string]any
		if err := json.Unmarshal([]byte(f.Data), &payload); err != nil {
			t.Fatalf("frame %q data: %v", f.Data, err)
		}
		switch f.Event {
		case RunEventMessageDelta:
			text, _ := payload["text"].(string)
			deltaTexts = append(deltaTexts, text)
		case RunEventFinished, RunEventFailed, RunEventCancelled, RunEventRetracted:
			terminal = f.Event
		}
	}
	if terminal == "" {
		t.Fatalf("no terminal event in %d frames", len(frames))
	}
	if strings.Join(deltaTexts, "") != "Hello there" {
		t.Fatalf("delta texts = %v", deltaTexts)
	}
	// The tool call was executed against the (nil) training registry —
	// the honest error result still produced a tool_call_result event.
	sawToolResult := false
	for _, f := range frames {
		if f.Event == RunEventToolCallResult {
			sawToolResult = true
		}
	}
	if !sawToolResult {
		t.Fatal("no tool_call_result event")
	}
}

// Live-tail replay: connect before the run finishes, resume from a
// Last-Event-ID watermark and observe no lost or duplicate events.
func TestHarnessHTTPRunEventsResumable(t *testing.T) {
	gate := make(chan struct{})
	provider := &fakeToolLoop{
		rounds: []fakeRound{
			{deltas: []string{"a", "b"}, content: "mid"},
			{content: "final"},
		},
		hook: func(int) { <-gate },
	}
	w := newHarnessHTTPWorld(t, provider, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "run-key-8")
	runID, _ := decodeMap(t, rec)["id"].(string)

	srv := httptest.NewServer(w.handler)
	defer srv.Close()

	// First connection: replay run.started + tail up to the first delta.
	req, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events", nil)
	req.Header.Set("Cookie", aliceCookie)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	first := readSSEFrames(t, bufio.NewReader(resp.Body), 1)
	if len(first) == 0 {
		t.Fatal("no first frame")
	}
	resp.Body.Close()
	close(gate) // let the run proceed and finish
	w.rt.Wait()

	// Second connection: resume after the first frame's id.
	req2, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events", nil)
	req2.Header.Set("Cookie", aliceCookie)
	req2.Header.Set("Last-Event-ID", first[0].ID)
	resp2, err := srv.Client().Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	rest := readSSEFrames(t, bufio.NewReader(resp2.Body), 64)
	if len(rest) == 0 {
		t.Fatal("no resumed frames")
	}
	seen := map[int]bool{}
	for _, f := range append(first, rest...) {
		seq := sseSeq(t, runID, f.ID)
		if seen[seq] {
			t.Fatalf("duplicate seq %d across connections", seq)
		}
		seen[seq] = true
	}
	// No event before the watermark was replayed again.
	firstSeq := sseSeq(t, runID, first[0].ID)
	for _, f := range rest {
		seq := sseSeq(t, runID, f.ID)
		if seq <= firstSeq {
			t.Fatalf("resumed frame %q at/below watermark %d", f.ID, firstSeq)
		}
	}
}
