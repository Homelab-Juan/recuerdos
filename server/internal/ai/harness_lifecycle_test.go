// harness_lifecycle_test.go — the ADR 0032 D1/D6 backend slice tests:
// the archive list filters, rename validation + two-principal isolation,
// the archive/run-start linearization (archive never cancels an accepted
// run; a new start on an archived conversation is refused), the
// deterministic auto-title, the one-transaction reload snapshot with its
// resume cursor, the SSE ?after= query resume (strict-after, no
// duplicates, Last-Event-ID compatibility), the disconnect-never-cancels
// rule, the idempotent orphan recovery with its single run.interrupted
// event, and the atomic terminal commit's visibility. Same package as
// harness_test.go (the world/fake helpers are reused).
package ai

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/training"
)

// ---------- archive list filters (domain) ----------

// TestHarnessConversationArchiveListFilters: archived_at is reversible
// metadata; the list defaults to active, filters on archived/all, and
// deleted conversations stay excluded from every status (hidden ≡
// missing regardless of the archive state).
func TestHarnessConversationArchiveListFilters(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	c1, err := w.store.CreateConversation(ctx, w.alice, "one", w.now)
	if err != nil {
		t.Fatal(err)
	}
	c2, err := w.store.CreateConversation(ctx, w.alice, "two", w.now)
	if err != nil {
		t.Fatal(err)
	}
	archived := true
	got, err := w.store.UpdateConversation(ctx, w.alice, c2.ID, nil, &archived, w.now)
	if err != nil {
		t.Fatal(err)
	}
	if got.ArchivedAt == nil {
		t.Fatalf("archived conversation = %+v, want archived_at set", got)
	}

	ids := func(convs []AiConversation) map[string]bool {
		out := map[string]bool{}
		for _, c := range convs {
			out[c.ID] = true
		}
		return out
	}
	// Default ("" ≡ active) and the explicit active filter: c1 only.
	for _, status := range []string{"", ConversationStatusActive} {
		convs, err := w.store.ListConversations(ctx, w.alice, 10, status)
		if err != nil || len(convs) != 1 || convs[0].ID != c1.ID {
			t.Fatalf("list(%q) = %+v (%v), want c1 only", status, convs, err)
		}
	}
	convs, err := w.store.ListConversations(ctx, w.alice, 10, ConversationStatusArchived)
	if err != nil || len(convs) != 1 || convs[0].ID != c2.ID || convs[0].ArchivedAt == nil {
		t.Fatalf("list(archived) = %+v (%v), want c2 with archived_at", convs, err)
	}
	convs, err = w.store.ListConversations(ctx, w.alice, 10, ConversationStatusAll)
	if err != nil || len(convs) != 2 {
		t.Fatalf("list(all) = %+v (%v), want both", convs, err)
	}
	set := ids(convs)
	if !set[c1.ID] || !set[c2.ID] {
		t.Fatalf("list(all) ids = %v", set)
	}
	// The other principal sees none of it under any status.
	for _, status := range []string{"", "active", "archived", "all"} {
		convs, _ := w.store.ListConversations(ctx, w.bob, 10, status)
		if len(convs) != 0 {
			t.Fatalf("bob list(%q) = %+v, want empty", status, convs)
		}
	}

	// Deleted stays excluded from every status, archive or not.
	if err := w.store.DeleteConversation(ctx, w.alice, c1.ID, w.now); err != nil {
		t.Fatal(err)
	}
	convs, _ = w.store.ListConversations(ctx, w.alice, 10, ConversationStatusAll)
	if len(convs) != 1 || convs[0].ID != c2.ID {
		t.Fatalf("list(all) after delete = %+v, want c2 only", convs)
	}

	// Archive is reversible: the restore empties the archived view.
	restored := false
	got, err = w.store.UpdateConversation(ctx, w.alice, c2.ID, nil, &restored, w.now)
	if err != nil {
		t.Fatal(err)
	}
	if got.ArchivedAt != nil {
		t.Fatalf("restored conversation = %+v, want archived_at absent", got)
	}
	convs, _ = w.store.ListConversations(ctx, w.alice, 10, ConversationStatusArchived)
	if len(convs) != 0 {
		t.Fatalf("list(archived) after restore = %+v, want empty", convs)
	}
}

// ---------- rename + archive over HTTP ----------

// TestHarnessHTTPConversationRenameAndArchive: the PATCH contract —
// trim/validate the title, at least one field, DisallowUnknownFields,
// Origin+CSRF, owner-scoped hidden≡missing, the reversible archive and
// the list's status filters.
func TestHarnessHTTPConversationRenameAndArchive(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", `{"title":"original"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	convID, _ := decodeMap(t, rec)["id"].(string)
	patchPath := "/api/v1/ai/conversations/" + convID

	// Rename: trimmed on the way in.
	rec = httpDo(t, w.handler, "PATCH", patchPath, `{"title":"  renamed  "}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("rename: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); m["title"] != "renamed" {
		t.Fatalf("renamed conversation = %v, want the trimmed title", m)
	}
	// No field at all is a validation failure.
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{}`, aliceCookie, aliceCSRF); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("empty patch: %d %s, want 422", rec.Code, rec.Body)
	}
	// A smuggled field fails the body decode.
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{"title":"x","owner":"smuggled"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Fatalf("smuggled field: %d %s, want 400", rec.Code, rec.Body)
	}
	// The title bound: 200 runes pass, 201 fail.
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{"title":"`+strings.Repeat("r", 200)+`"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusOK {
		t.Fatalf("200-rune title: %d %s, want 200", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{"title":"`+strings.Repeat("r", 201)+`"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("201-rune title: %d %s, want 422", rec.Code, rec.Body)
	}
	// The mutation carries CSRF like every other write.
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{"title":"x"}`, aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF: %d %s, want 403", rec.Code, rec.Body)
	}
	// Owner-scoped: another member's conversation is hidden ≡ missing.
	if rec := httpDo(t, w.handler, "PATCH", patchPath, `{"title":"bob's"}`, bobCookie, bobCSRF); rec.Code != http.StatusNotFound {
		t.Fatalf("bob rename: %d %s, want 404", rec.Code, rec.Body)
	}

	// Archive: reversible, stamped, and the list filters on it.
	rec = httpDo(t, w.handler, "PATCH", patchPath, `{"archived":true}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); m["archived_at"] == nil {
		t.Fatalf("archived conversation = %v, want archived_at", m)
	}
	list := func(query string) []any {
		t.Helper()
		rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations"+query, "", aliceCookie, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("list%s: %d %s", query, rec.Code, rec.Body)
		}
		convs, _ := decodeMap(t, rec)["conversations"].([]any)
		return convs
	}
	if convs := list(""); len(convs) != 0 {
		t.Fatalf("default list = %d conversations, want 0 (archived excluded)", len(convs))
	}
	if convs := list("?status=archived"); len(convs) != 1 {
		t.Fatalf("archived list = %d conversations, want 1", len(convs))
	}
	if convs := list("?status=all"); len(convs) != 1 {
		t.Fatalf("all list = %d conversations, want 1", len(convs))
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations?status=bogus", "", aliceCookie, ""); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("bogus status: %d %s, want 422", rec.Code, rec.Body)
	}
	// The restore brings it back to the default view.
	rec = httpDo(t, w.handler, "PATCH", patchPath, `{"archived":false}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	if m := decodeMap(t, rec); m["archived_at"] != nil {
		t.Fatalf("restored conversation = %v, want archived_at absent", m)
	}
	if convs := list(""); len(convs) != 1 {
		t.Fatalf("default list after restore = %d conversations, want 1", len(convs))
	}
}

// ---------- archive vs run start ----------

// TestHarnessHTTPArchiveActiveRunAndStartRefusal: the archive never
// cancels the accepted run (it completes and commits its message), a new
// start on the archived conversation is refused with 409
// conversation_archived, and the restore reopens the door.
func TestHarnessHTTPArchiveActiveRunAndStartRefusal(t *testing.T) {
	gate := make(chan struct{})
	w := newHarnessHTTPWorld(t, blockingToolLoop{ch: gate}, nil)
	releaseGate := sync.OnceFunc(func() { close(gate) })
	t.Cleanup(func() { releaseGate(); w.rt.Wait() })
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	ctx := context.Background()
	alice := training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"first"}`, aliceCookie, aliceCSRF, "arch-run-1")
	runID, _ := decodeMap(t, rec)["id"].(string)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, err := w.store.GetRun(ctx, alice, runID)
		if err == nil && run.Status == RunStatusRunning {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}

	// Archive WHILE the run is active: the run survives.
	rec = httpDo(t, w.handler, "PATCH", "/api/v1/ai/conversations/"+convID, `{"archived":true}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("archive: %d %s", rec.Code, rec.Body)
	}
	run, err := w.store.GetRun(ctx, alice, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != RunStatusRunning {
		t.Fatalf("run status after archive = %q, want the active run untouched", run.Status)
	}

	// A NEW start on the archived conversation is refused.
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"second"}`, aliceCookie, aliceCSRF, "arch-run-2")
	if rec.Code != http.StatusConflict {
		t.Fatalf("start on archived: %d %s, want 409", rec.Code, rec.Body)
	}
	if code := decodeMap(t, rec)["code"]; code != "conversation_archived" {
		t.Fatalf("start-on-archived code = %v, want conversation_archived", code)
	}

	// The accepted run completes after the archive: its message commits.
	releaseGate()
	w.rt.Wait()
	run, err = w.store.GetRun(ctx, alice, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status after archive = %q, want completed (the archive never cancels)", run.Status)
	}
	msgs, err := w.store.ListMessages(ctx, alice, convID)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("messages = %+v (%v), want the completed run's transcript", msgs, err)
	}

	// The restore reopens the start door.
	rec = httpDo(t, w.handler, "PATCH", "/api/v1/ai/conversations/"+convID, `{"archived":false}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"third"}`, aliceCookie, aliceCSRF, "arch-run-3"); rec.Code != http.StatusCreated {
		t.Fatalf("start after restore: %d %s, want 201", rec.Code, rec.Body)
	}
}

// TestHarnessArchiveStartRaceLinearization: archive and start linearize
// in the start's own transaction — whichever lands first decides: the
// run accepted first continues, the archive landed first refuses the
// start. A replayed key still replays on an archived conversation (a
// retry is not a new run).
func TestHarnessArchiveStartRaceLinearization(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// Order A: the start lands first — the run is accepted and the
	// archive still applies (it never cancels); the SECOND start is the
	// one the archive refuses.
	convA, err := w.store.CreateConversation(ctx, w.alice, "race a", w.now)
	if err != nil {
		t.Fatal(err)
	}
	runA, replayed, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convA.ID, Content: "go", IdempotencyKey: "race-a-1",
	}, w.now)
	if err != nil || replayed {
		t.Fatalf("start A = %+v (%v)", runA, err)
	}
	archived := true
	w.SetNow(w.now.Add(time.Second))
	if _, err := w.store.UpdateConversation(ctx, w.alice, convA.ID, nil, &archived, w.now); err != nil {
		t.Fatal(err)
	}
	_, _, err = w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convA.ID, Content: "go again", IdempotencyKey: "race-a-2",
	}, w.now)
	if !errors.Is(err, ErrConversationArchived) {
		t.Fatalf("second start on archived = %v, want ErrConversationArchived", err)
	}
	// The accepted run stands (queued — nothing cancelled it).
	gotRun, err := w.store.GetRun(ctx, w.alice, runA.ID)
	if err != nil || gotRun.Status != RunStatusQueued {
		t.Fatalf("run A after archive = %+v (%v), want the accepted queued run", gotRun, err)
	}

	// Order B: the archive lands first — the start is refused and
	// persists nothing (no user message, no run).
	convB, err := w.store.CreateConversation(ctx, w.alice, "race b", w.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.UpdateConversation(ctx, w.alice, convB.ID, nil, &archived, w.now); err != nil {
		t.Fatal(err)
	}
	_, _, err = w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convB.ID, Content: "go", IdempotencyKey: "race-b-1",
	}, w.now)
	if !errors.Is(err, ErrConversationArchived) {
		t.Fatalf("start on archived-first = %v, want ErrConversationArchived", err)
	}
	msgs, err := w.store.ListMessages(ctx, w.alice, convB.ID)
	if err != nil || len(msgs) != 0 {
		t.Fatalf("messages on refused start = %+v (%v), want none", msgs, err)
	}

	// A replayed key replays even on an archived conversation: the
	// retry is not a new run.
	replayedRun, replayed, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: convA.ID, Content: "go", IdempotencyKey: "race-a-1",
	}, w.now)
	if err != nil || !replayed || replayedRun.ID != runA.ID {
		t.Fatalf("replay on archived = %+v (%v, replayed=%v), want the original run", replayedRun, err, replayed)
	}
}

// ---------- the deterministic auto-title ----------

// TestHarnessAutoTitle: the first run of an untitled conversation stamps
// the title from the first user content's first line (bounded at 80
// runes, server-side); an explicit rename overrides it and stays.
func TestHarnessAutoTitle(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	conv, err := w.store.CreateConversation(ctx, w.alice, "", w.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "first line\nsecond line", IdempotencyKey: "title-1",
	}, w.now); err != nil {
		t.Fatal(err)
	}
	got, err := w.store.GetConversation(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "first line" {
		t.Fatalf("auto title = %q, want the first line excerpt", got.Title)
	}

	// The bound: 80 runes of the first line.
	conv2, err := w.store.CreateConversation(ctx, w.alice, "", w.now)
	if err != nil {
		t.Fatal(err)
	}
	long := strings.Repeat("x", 100) + "\nnext"
	if _, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv2.ID, Content: long, IdempotencyKey: "title-2",
	}, w.now); err != nil {
		t.Fatal(err)
	}
	got2, err := w.store.GetConversation(ctx, w.alice, conv2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got2.Title != strings.Repeat("x", autoTitleRunes) {
		t.Fatalf("auto title = %q (%d runes), want %d runes", got2.Title, len([]rune(got2.Title)), autoTitleRunes)
	}

	// The explicit rename overrides the excerpt and STAYS: later runs
	// never re-title.
	renamed := "my name"
	if _, err := w.store.UpdateConversation(ctx, w.alice, conv.ID, &renamed, nil, w.now); err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "different content", IdempotencyKey: "title-3",
	}, w.now); err != nil {
		t.Fatal(err)
	}
	got, err = w.store.GetConversation(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "my name" {
		t.Fatalf("title after rename + new run = %q, want the rename to stay", got.Title)
	}
}

// ---------- the reload snapshot ----------

// TestHarnessConversationSnapshot: the one-transaction bootstrap read —
// the run is the latest ACTIVE one, else the latest; the cursor is that
// run's latest durable SSE id; the high-water is the newest live
// transcript seq. A conversation without runs carries the honest nulls.
func TestHarnessConversationSnapshot(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// An empty conversation: no runs, no messages, no cursor.
	empty, err := w.store.CreateConversation(ctx, w.alice, "", w.now)
	if err != nil {
		t.Fatal(err)
	}
	snap, err := w.store.ConversationSnapshot(ctx, w.alice, empty.ID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Conversation.ID != empty.ID || snap.Run != nil || snap.LastEventID != "" ||
		snap.TranscriptHighWater != 0 || len(snap.Messages) != 0 || len(snap.Proposals) != 0 {
		t.Fatalf("empty snapshot = %+v", snap)
	}
	// Hidden ≡ missing.
	if _, err := w.store.ConversationSnapshot(ctx, w.bob, empty.ID); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("bob snapshot err = %v, want hidden≡missing", err)
	}

	// A completed run, then a second (active) run: the snapshot resumes
	// the ACTIVE one, with its own cursor (not the completed run's).
	conv, err := w.store.CreateConversation(ctx, w.alice, "", w.now)
	if err != nil {
		t.Fatal(err)
	}
	run1, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "question one", IdempotencyKey: "snap-1",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.MarkRunRunning(ctx, w.alice, run1.ID, w.now); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := w.store.FinalizeRun(ctx, w.alice, run1, "the answer", nil, nil, "fake-model",
		RunEventInput{EventType: RunEventFinished, EventKey: "run.finished"}, w.now); err != nil {
		t.Fatal(err)
	}
	run2, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "question two", IdempotencyKey: "snap-2",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}
	snap, err = w.store.ConversationSnapshot(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Run == nil || snap.Run.ID != run2.ID {
		t.Fatalf("snapshot run = %+v, want the active run2", snap.Run)
	}
	if snap.LastEventID != "" {
		t.Fatalf("snapshot cursor = %q, want empty (the active run has no events yet)", snap.LastEventID)
	}
	if len(snap.Messages) != 3 || snap.TranscriptHighWater != 3 {
		t.Fatalf("snapshot transcript = %d messages, high-water %d, want 3/3", len(snap.Messages), snap.TranscriptHighWater)
	}
	if len(snap.Proposals) != 0 {
		t.Fatalf("snapshot proposals = %+v, want none", snap.Proposals)
	}

	// Once the active run has events, the cursor is its latest durable
	// SSE id — the resume point needs no second request.
	w.SetNow(w.now.Add(time.Second))
	if _, err := w.store.AppendRunEvent(ctx, w.alice, run2.ID, RunEventInput{
		EventType: RunEventStarted, EventKey: "run.started",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.AppendRunEvent(ctx, w.alice, run2.ID, RunEventInput{
		EventType: RunEventMessageDelta, Payload: json.RawMessage(`{"text":"hi"}`),
	}); err != nil {
		t.Fatal(err)
	}
	snap, err = w.store.ConversationSnapshot(ctx, w.alice, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	wantCursor := run2.ID + ":2"
	if snap.LastEventID != wantCursor {
		t.Fatalf("snapshot cursor = %q, want %q", snap.LastEventID, wantCursor)
	}
	if snap.Run == nil || snap.Run.ID != run2.ID {
		t.Fatalf("snapshot run = %+v, want the active run2", snap.Run)
	}
}

// TestHarnessHTTPConversationSnapshot: the HTTP surface — the snapshot
// serves the whole resume contract in ONE response, and its cursor
// feeds the SSE ?after= replay directly.
func TestHarnessHTTPConversationSnapshot(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{rounds: []fakeRound{
		{deltas: []string{"hello"}, content: "the answer"},
	}}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	bobCookie, _ := loginCookies(t, w.handler, aiBobLogin, aiBobPW)

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "snap-http-1")
	runID, _ := decodeMap(t, rec)["id"].(string)
	w.rt.Wait()

	snapPath := "/api/v1/ai/conversations/" + convID + "/snapshot"
	rec = httpDo(t, w.handler, "GET", snapPath, "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("snapshot: %d %s", rec.Code, rec.Body)
	}
	snap := decodeMap(t, rec)
	if conv, _ := snap["conversation"].(map[string]any); conv == nil || conv["id"] != convID {
		t.Fatalf("snapshot conversation = %v", snap["conversation"])
	}
	if msgs, _ := snap["messages"].([]any); len(msgs) != 2 {
		t.Fatalf("snapshot messages = %v, want 2", snap["messages"])
	}
	run, _ := snap["run"].(map[string]any)
	if run == nil || run["id"] != runID || run["status"] != RunStatusCompleted {
		t.Fatalf("snapshot run = %v", snap["run"])
	}
	cursor, _ := snap["last_event_id"].(string)
	if cursor == "" || !strings.HasPrefix(cursor, runID+":") {
		t.Fatalf("snapshot last_event_id = %v, want the run's durable SSE id", snap["last_event_id"])
	}
	if hw, _ := snap["transcript_high_water"].(float64); hw != 2 {
		t.Fatalf("snapshot transcript_high_water = %v, want 2", snap["transcript_high_water"])
	}
	if props, ok := snap["proposals"].([]any); !ok || len(props) != 0 {
		t.Fatalf("snapshot proposals = %v", snap["proposals"])
	}

	// Hidden ≡ missing.
	if rec := httpDo(t, w.handler, "GET", snapPath, "", bobCookie, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob snapshot: %d %s, want 404", rec.Code, rec.Body)
	}

	// The snapshot's cursor IS the resume point: the SSE ?after= replay
	// after it yields nothing new (the run is terminal — the stream
	// carries no frames past the cursor).
	srv := httptest.NewServer(w.handler)
	defer srv.Close()
	client := *srv.Client()
	client.Timeout = 500 * time.Millisecond
	req, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events?after="+cursor, nil)
	req.Header.Set("Cookie", aliceCookie)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("resumed stream: %v", err)
	}
	defer resp.Body.Close()
	if frames := readSSEFrames(t, bufio.NewReader(resp.Body), 64); len(frames) != 0 {
		t.Fatalf("frames after the snapshot cursor = %d, want 0", len(frames))
	}
	// And the cursor strictly before the last event replays it.
	req2, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events?after="+runID+":0", nil)
	req2.Header.Set("Cookie", aliceCookie)
	resp2, err := srv.Client().Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	frames := readSSEFrames(t, bufio.NewReader(resp2.Body), 64)
	if len(frames) == 0 {
		t.Fatal("no replayed frames")
	}
	last := frames[len(frames)-1]
	if last.Event != RunEventFinished || last.ID != cursor {
		t.Fatalf("replay ends at %v/%q, want the terminal event %q", last.Event, last.ID, cursor)
	}
}

// ---------- SSE query resume ----------

// TestHarnessHTTPRunEventsQueryResume: the ?after= cursor (event id or
// bare numeric seq) normalizes into the same strict-after durable replay
// path — no duplicates, no gaps — and the Last-Event-ID header keeps
// working and keeps precedence when both are present.
func TestHarnessHTTPRunEventsQueryResume(t *testing.T) {
	w := newHarnessHTTPWorld(t, &fakeToolLoop{rounds: []fakeRound{
		{deltas: []string{"a", "b", "c"}, content: "done"},
	}}, nil)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "sse-q-1")
	runID, _ := decodeMap(t, rec)["id"].(string)
	w.rt.Wait()

	srv := httptest.NewServer(w.handler)
	defer srv.Close()
	get := func(url string, headerLast string) []sseFrame {
		t.Helper()
		req, _ := http.NewRequest("GET", srv.URL+url, nil)
		req.Header.Set("Cookie", aliceCookie)
		if headerLast != "" {
			req.Header.Set("Last-Event-ID", headerLast)
		}
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("sse %s: %d %s", url, resp.StatusCode, resp.Body)
		}
		frames := readSSEFrames(t, bufio.NewReader(resp.Body), 64)
		if len(frames) == 0 || frames[len(frames)-1].Event != RunEventFinished {
			t.Fatalf("stream %s did not end on the terminal event: %+v", url, frames)
		}
		return frames
	}
	// The full replay (the baseline): monotonic, duplicate-free ids.
	full := get("/api/v1/ai/runs/"+runID+"/events?after="+runID+":0", "")
	seen := map[int]bool{}
	for i, f := range full {
		seq := sseSeq(t, runID, f.ID)
		if seen[seq] {
			t.Fatalf("duplicate seq %d in full replay", seq)
		}
		seen[seq] = true
		if i > 0 && seq <= sseSeq(t, runID, full[i-1].ID) {
			t.Fatalf("full replay not strictly increasing at %d", i)
		}
	}
	// The numeric seq cursor: strict-after, no duplicates, no gaps —
	// the concatenation of the prefix + the resumed frames is exactly
	// the full replay.
	cut := sseSeq(t, runID, full[1].ID)
	resumed := get("/api/v1/ai/runs/"+runID+"/events?after="+strconv.Itoa(cut), "")
	for _, f := range resumed {
		seq := sseSeq(t, runID, f.ID)
		if seq <= cut {
			t.Fatalf("resumed frame %q not strictly after cursor %d", f.ID, cut)
		}
		if !seen[seq] {
			t.Fatalf("resumed frame %q is a gap event", f.ID)
		}
	}
	if len(full) != 2+len(resumed) {
		t.Fatalf("prefix %d + resumed %d != full %d (gaps or duplicates)", 2, len(resumed), len(full))
	}
	// The event-id cursor form works identically.
	byID := get("/api/v1/ai/runs/"+runID+"/events?after="+full[1].ID, "")
	if len(byID) != len(resumed) {
		t.Fatalf("id cursor resumed %d frames, numeric cursor %d", len(byID), len(resumed))
	}
	// Last-Event-ID compatibility + precedence: the header wins over the
	// query cursor.
	header := get("/api/v1/ai/runs/"+runID+"/events?after="+full[0].ID, full[1].ID)
	if len(header) != len(resumed) {
		t.Fatalf("header cursor resumed %d frames, want %d (header precedence)", len(header), len(resumed))
	}
	for i := range header {
		if header[i].ID != resumed[i].ID {
			t.Fatalf("header frame %d = %q, want %q", i, header[i].ID, resumed[i].ID)
		}
	}
	// A foreign/malformed cursor is an honest validation error.
	req, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events?after=other:3", nil)
	req.Header.Set("Cookie", aliceCookie)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("foreign cursor: %d, want 422", resp.StatusCode)
	}
}

// ---------- disconnect never cancels ----------

// TestHarnessHTTPDisconnectDoesNotCancelRun: closing the SSE stream only
// detaches the observer — the server run survives it and completes.
func TestHarnessHTTPDisconnectDoesNotCancelRun(t *testing.T) {
	gate := make(chan struct{})
	w := newHarnessHTTPWorld(t, blockingToolLoop{ch: gate}, nil)
	releaseGate := sync.OnceFunc(func() { close(gate) })
	t.Cleanup(func() { releaseGate(); w.rt.Wait() })
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)
	ctx := context.Background()
	alice := training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}

	rec := httpDo(t, w.handler, "POST", "/api/v1/ai/conversations", ``, aliceCookie, aliceCSRF)
	convID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/conversations/"+convID+"/runs", `{"content":"hi"}`, aliceCookie, aliceCSRF, "sse-d-1")
	runID, _ := decodeMap(t, rec)["id"].(string)

	srv := httptest.NewServer(w.handler)
	defer srv.Close()
	req, _ := http.NewRequest("GET", srv.URL+"/api/v1/ai/runs/"+runID+"/events", nil)
	req.Header.Set("Cookie", aliceCookie)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	// Read the first frame, then hang up.
	frames := readSSEFrames(t, bufio.NewReader(resp.Body), 1)
	if len(frames) != 1 {
		t.Fatalf("first frames = %d, want 1", len(frames))
	}
	resp.Body.Close()

	// The run is untouched by the disconnect: release the provider and
	// it completes normally.
	releaseGate()
	w.rt.Wait()
	run, err := w.store.GetRun(ctx, alice, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != RunStatusCompleted {
		t.Fatalf("run status after disconnect = %q, want completed", run.Status)
	}
	msgs, err := w.store.ListMessages(ctx, alice, convID)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("messages after disconnect = %+v (%v), want the completed transcript", msgs, err)
	}
}

// ---------- orphan recovery ----------

// TestHarnessOrphanRecoveryIdempotence: the startup recovery is
// idempotent — each genuinely unfinished run gets its interrupted status
// and EXACTLY ONE durable run.interrupted event (event_key dedup) in the
// same transaction, partial streamed content never gains a completed
// assistant message, and a second pass recovers nothing.
func TestHarnessOrphanRecoveryIdempotence(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	conv, err := w.store.CreateConversation(ctx, w.alice, "orphans", w.now)
	if err != nil {
		t.Fatal(err)
	}
	run, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "half streamed", IdempotencyKey: "orph-1",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}
	// Partial streamed content: a delta event with no commit.
	if _, err := w.store.AppendRunEvent(ctx, w.alice, run.ID, RunEventInput{
		EventType: RunEventMessageDelta, Payload: json.RawMessage(`{"text":"par"}`),
	}); err != nil {
		t.Fatal(err)
	}

	n, err := w.store.RecoverOrphans(ctx, w.now)
	if err != nil || n != 1 {
		t.Fatalf("recover = %d (%v), want 1", n, err)
	}
	got, err := w.store.GetRun(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusInterrupted || got.FinishedAt == nil {
		t.Fatalf("orphan run = %+v, want interrupted with finished_at", got)
	}
	evs, err := w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	interrupted := 0
	for _, ev := range evs {
		if ev.EventType == RunEventInterrupted {
			interrupted++
			if ev.EventKey != RunEventInterrupted {
				t.Errorf("interrupted event key = %q, want the dedup key", ev.EventKey)
			}
		}
	}
	if interrupted != 1 {
		t.Fatalf("run.interrupted events = %d in %+v, want exactly 1", interrupted, evs)
	}
	if evs[len(evs)-1].EventType != RunEventInterrupted || got.LastSeq != evs[len(evs)-1].Seq {
		t.Fatalf("terminal event/last_seq out of sync: %+v vs %d", evs, got.LastSeq)
	}
	// No completed assistant message for the partial content.
	msgs, err := w.store.ListMessages(ctx, w.alice, conv.ID)
	if err != nil || len(msgs) != 1 || msgs[0].Role != "user" {
		t.Fatalf("messages = %+v (%v), want the user message only", msgs, err)
	}
	if auditCount(t, w, "ai.run.interrupted") != 1 {
		t.Errorf("audit rows = %d, want 1", auditCount(t, w, "ai.run.interrupted"))
	}

	// Idempotence: the second pass recovers nothing and duplicates
	// nothing.
	n, err = w.store.RecoverOrphans(ctx, w.now)
	if err != nil || n != 0 {
		t.Fatalf("second recover = %d (%v), want 0", n, err)
	}
	evs, _ = w.store.ListRunEvents(ctx, w.alice, run.ID, 0, 0)
	interrupted = 0
	for _, ev := range evs {
		if ev.EventType == RunEventInterrupted {
			interrupted++
		}
	}
	if interrupted != 1 || len(evs) != 2 {
		t.Fatalf("events after second pass = %d (%+v), want delta + 1 interrupted", len(evs), evs)
	}
	if auditCount(t, w, "ai.run.interrupted") != 1 {
		t.Errorf("audit rows after second pass = %d, want 1", auditCount(t, w, "ai.run.interrupted"))
	}

	// The event_key dedup also covers a run that already carries the
	// marker but is still unfinished: recovery transitions the status
	// without duplicating the event.
	conv2, err := w.store.CreateConversation(ctx, w.alice, "orphans 2", w.now)
	if err != nil {
		t.Fatal(err)
	}
	run2, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv2.ID, Content: "marked but running", IdempotencyKey: "orph-2",
	}, w.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.AppendRunEvent(ctx, w.alice, run2.ID, RunEventInput{
		EventType: RunEventInterrupted, EventKey: RunEventInterrupted,
	}); err != nil {
		t.Fatal(err)
	}
	n, err = w.store.RecoverOrphans(ctx, w.now)
	if err != nil || n != 1 {
		t.Fatalf("dedup recover = %d (%v), want 1", n, err)
	}
	evs, _ = w.store.ListRunEvents(ctx, w.alice, run2.ID, 0, 0)
	if len(evs) != 1 || evs[0].EventType != RunEventInterrupted {
		t.Fatalf("events after dedup recover = %+v, want exactly one interrupted", evs)
	}
	got2, _ := w.store.GetRun(ctx, w.alice, run2.ID)
	if got2.Status != RunStatusInterrupted {
		t.Fatalf("run2 status = %q, want interrupted", got2.Status)
	}
}

// ---------- the atomic terminal commit ----------

// terminalCommitObservation is one mid-run read of the terminal three:
// the assistant message, the completed status and the run.finished
// event. ADR 0032 D2: they commit atomically, so no observation may
// catch a partial state.
type terminalCommitObservation struct {
	assistantMessages int
	runStatus         string
	finishedEvents    int
}

// commitObserver records each provider round's mid-run view of the
// terminal three: the assistant message, the run's status and the
// run.finished event count (ADR 0032 D2 — they commit atomically, so no
// observation may catch a partial state). The conversation id is stamped
// between CreateConversation and StartRun: the provider goroutine spawns
// inside StartRun, so the write happens-before the first observation.
type commitObserver struct {
	w            *harnessWorld
	ctx          context.Context
	mu           sync.Mutex
	convID       string
	observations []terminalCommitObservation
}

func (o *commitObserver) hook(int) {
	o.mu.Lock()
	convID := o.convID
	o.mu.Unlock()
	var obs terminalCommitObservation
	_ = o.w.db.QueryRowContext(o.ctx,
		`SELECT COUNT(*) FROM ai_messages WHERE conversation_id=? AND role='assistant'`,
		convID).Scan(&obs.assistantMessages)
	// Single-flight per conversation: the conversation's current run.
	_ = o.w.db.QueryRowContext(o.ctx,
		`SELECT status FROM ai_runs WHERE conversation_id=? ORDER BY created_at DESC, id DESC LIMIT 1`,
		convID).Scan(&obs.runStatus)
	_ = o.w.db.QueryRowContext(o.ctx, `
		SELECT COUNT(*) FROM ai_run_events
		WHERE run_id IN (SELECT id FROM ai_runs WHERE conversation_id=?)
		  AND event_type='run.finished'`, convID).Scan(&obs.finishedEvents)
	o.mu.Lock()
	o.observations = append(o.observations, obs)
	o.mu.Unlock()
}

func TestHarnessTerminalCommitAtomicVisibility(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	observer := &commitObserver{w: w, ctx: ctx}
	fake := &fakeToolLoop{
		rounds: []fakeRound{{content: "the answer"}},
		hook:   observer.hook,
	}

	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "atomic")
	if err != nil {
		t.Fatal(err)
	}
	observer.mu.Lock()
	observer.convID = conv.ID
	observer.mu.Unlock()
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "q", IdempotencyKey: "atom-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	runID := run.ID
	rt.Wait()

	observer.mu.Lock()
	observations := observer.observations
	observer.mu.Unlock()
	// Mid-run: none of the three present yet (the run was observed).
	if len(observations) == 0 {
		t.Fatal("the provider hook never observed the run")
	}
	for _, obs := range observations {
		if obs.assistantMessages != 0 || obs.finishedEvents != 0 || obs.runStatus == RunStatusCompleted {
			t.Fatalf("partial terminal state observed mid-run: %+v", obs)
		}
	}

	// After the commit: all three present and in sync — the completed
	// status, the assistant message and the run.finished event as the
	// run's last durable event at exactly last_seq.
	got, err := rt.GetRun(ctx, w.alice, runID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != RunStatusCompleted {
		t.Fatalf("run status = %q, want completed", got.Status)
	}
	msgs, err := rt.ListMessages(ctx, w.alice, conv.ID)
	if err != nil || len(msgs) != 2 || msgs[1].Role != "assistant" || msgs[1].Content != "the answer" {
		t.Fatalf("messages = %+v (%v), want the committed answer", msgs, err)
	}
	evs, err := w.store.ListRunEvents(ctx, w.alice, runID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) == 0 || evs[len(evs)-1].EventType != RunEventFinished {
		t.Fatalf("last event = %+v, want run.finished", evs[len(evs)-1])
	}
	if evs[len(evs)-1].Seq != got.LastSeq {
		t.Fatalf("terminal event seq %d != last_seq %d", evs[len(evs)-1].Seq, got.LastSeq)
	}
	finished := 0
	for _, ev := range evs {
		if ev.EventType == RunEventFinished {
			finished++
		}
	}
	if finished != 1 {
		t.Fatalf("run.finished events = %d, want 1", finished)
	}
	if auditCount(t, w, "ai.run.finish") != 1 {
		t.Errorf("audit rows = %d, want 1", auditCount(t, w, "ai.run.finish"))
	}
}

// ---------- proposal access on an archived conversation ----------

// TestHarnessHTTPProposalAccessArchived: the archive is metadata — the
// conversation's proposals stay readable AND decidable while archived
// (ADR 0032 D1: proposal read/resolve remain allowed).
func TestHarnessHTTPProposalAccessArchived(t *testing.T) {
	w := newHarnessHTTPWorldWithTools(t, &fakeToolLoop{}, &proposalWriteStub{}, nil, nil)
	ctx := context.Background()
	tp := training.Principal{UserID: w.alice.UserID, HouseholdID: w.alice.HouseholdID}
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aiAliceLogin, aiAlicePW)

	conv, err := w.store.CreateConversation(ctx, tp, "archived plans", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	archivedRun, _, err := w.store.StartRun(ctx, tp, StartRunInput{
		ConversationID: conv.ID, Content: "plan it", IdempotencyKey: "arch-prop-1",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	prop, err := w.store.CreateProposal(ctx, tp, archivedRun, ProposedTool{
		ID: "ch-arch", Tool: "create_plan", Args: proposalArgs,
		IdempotencyKey: "fp-arch", Description: "Create a plan",
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	archived := true
	if _, err := w.store.UpdateConversation(ctx, tp, conv.ID, nil, &archived, time.Now()); err != nil {
		t.Fatal(err)
	}

	// The read survives the archive.
	rec := httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+conv.ID+"/proposals", "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("archived proposal list: %d %s", rec.Code, rec.Body)
	}
	props, _ := decodeMap(t, rec)["proposals"].([]any)
	if len(props) != 1 {
		t.Fatalf("archived proposals = %v, want 1", props)
	}
	// So does the decision.
	rec = httpDoIdem(t, w.handler, "POST", "/api/v1/ai/proposals/"+prop.ID+"/resolve",
		`{"rejected":["ch-arch"]}`, aliceCookie, aliceCSRF, "arch-prop-k1")
	if rec.Code != http.StatusOK {
		t.Fatalf("archived resolve: %d %s", rec.Code, rec.Body)
	}
	resolved, _ := decodeMap(t, rec)["proposal"].(map[string]any)
	if resolved["status"] != ProposalStatusResolved {
		t.Fatalf("proposal after archived resolve = %+v, want resolved", resolved)
	}
	// And the snapshot carries them too.
	rec = httpDo(t, w.handler, "GET", "/api/v1/ai/conversations/"+conv.ID+"/snapshot", "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("archived snapshot: %d %s", rec.Code, rec.Body)
	}
	if snapProps, _ := decodeMap(t, rec)["proposals"].([]any); len(snapProps) != 1 {
		t.Fatalf("archived snapshot proposals = %v, want 1", snapProps)
	}
}
