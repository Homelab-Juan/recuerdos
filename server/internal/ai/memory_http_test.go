// memory_http_test.go — the M3 deletion/lifecycle + HTTP surface
// (ADR 0028 §3 deletion table; API_CONTRACT §3.7): conversation
// deletion's payload purges (messages/run events/tool results),
// sole-origin pending proposal discard, memory provenance detach with
// the confirmed memory surviving, the audit's survival; and the memory
// routes (list/create/get/approve/reject/revise/delete + the
// conversation deletion) with their two-principal isolation, the
// idempotency-key requirement, the error taxonomy and the exact
// Litestream disclosure.
package ai

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

// ---------- conversation deletion (the deletion table's row 2) ----------

func TestDeleteConversationLifecycle(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	now := w.Now()

	// Seed: conversation + run (the user message comes with it) + an
	// assistant message + a tool call row + a run-event row + a pending
	// and a resolved proposal + a captured-then-approved memory with
	// the run's provenance.
	conv, err := w.store.CreateConversation(ctx, w.alice, "Doomed", now)
	if err != nil {
		t.Fatal(err)
	}
	run, _, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "remember this", IdempotencyKey: "k-delconv",
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.CreateMessage(ctx, w.alice, conv.ID, "assistant", "hello there", nil, nil, now); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_tool_calls (run_id, household_id, owner_user_id, seq, tool_name, domain, args, result, status, created_at, updated_at)
		VALUES (?, 'h-1', 'u-alice', 1, 'memory.search', 'memory', '{}', '{"data":{"matches":[]}}', 'ok', 't', 't')`,
		run.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, payload, created_at)
		VALUES (?, 'h-1', 'u-alice', 1, 'message.delta', '{"text":"hello "}', 't')`,
		run.ID); err != nil {
		t.Fatal(err)
	}
	seedProposalRow := func(id, status string) {
		t.Helper()
		if _, err := w.db.ExecContext(ctx, `
			INSERT INTO ai_proposals (id, run_id, conversation_id, household_id, owner_user_id, status, changes, outcomes, created_at)
			VALUES (?, ?, ?, 'h-1', 'u-alice', ?, '[{"id":"c1","tool":"capture_memory"}]', '{}', 't')`,
			id, run.ID, conv.ID, status); err != nil {
			t.Fatal(err)
		}
	}
	seedProposalRow("p-pending", "pending")
	seedProposalRow("p-resolved", "resolved")

	captured := mustMemoryCapture(t, w, w.alice, run.ID, "cap-delconv", MemoryItemInput{
		TopicKey: "survivor", Kind: MemoryKindFact, Statement: "confirmed memory survives",
	})
	live, err := w.store.ApproveMemory(ctx, w.alice, captured.ID, "ap-delconv", now)
	if err != nil {
		t.Fatal(err)
	}

	// The deletion.
	if err := w.store.DeleteConversation(ctx, w.alice, conv.ID, now); err != nil {
		t.Fatalf("delete conversation: %v", err)
	}

	// Hidden ≡ missing.
	if _, err := w.store.GetConversation(ctx, w.alice, conv.ID); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("GetConversation after delete = %v, want ErrConversationNotFound", err)
	}
	if err := w.store.DeleteConversation(ctx, w.alice, conv.ID, now); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("second delete = %v, want ErrConversationNotFound", err)
	}

	// The transcript messages' content is purged; redacted markers remain.
	var content string
	var refs string
	var redacted int
	if err := w.db.QueryRowContext(ctx, `
		SELECT content, source_refs, redacted FROM ai_messages
		WHERE conversation_id=? ORDER BY seq`, conv.ID).Scan(&content, &refs, &redacted); err != nil {
		t.Fatal(err)
	}
	if content != "" || redacted != 1 || refs != "[]" {
		t.Errorf("messages after deletion = %q/%q/%d, want ''/[]/1 (purged, markers remain)", content, refs, redacted)
	}

	// The run-event payloads are purged (the event ORDER survives).
	var payloads int
	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_run_events WHERE run_id=? AND payload='{}'`, run.ID).Scan(&payloads); err != nil {
		t.Fatal(err)
	}
	var eventCount int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_run_events WHERE run_id=?`, run.ID).Scan(&eventCount); err != nil {
		t.Fatal(err)
	}
	if eventCount == 0 || payloads != eventCount {
		t.Errorf("run events: %d/%d purged, want all purged (order survives)", payloads, eventCount)
	}

	// The tool-result payloads are purged (the tool records stay).
	var result string
	if err := w.db.QueryRowContext(ctx,
		`SELECT result FROM ai_tool_calls WHERE run_id=?`, run.ID).Scan(&result); err != nil {
		t.Fatal(err)
	}
	if result != "" {
		t.Errorf("tool result = %q, want '' (purged)", result)
	}

	// Sole-origin PENDING proposals are discarded; the resolved record
	// stays (the proposal plane's history).
	var pendingCount, resolvedCount int
	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_proposals WHERE id='p-pending'`).Scan(&pendingCount); err != nil {
		t.Fatal(err)
	}
	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_proposals WHERE id='p-resolved'`).Scan(&resolvedCount); err != nil {
		t.Fatal(err)
	}
	if pendingCount != 0 {
		t.Errorf("pending proposal survived the conversation deletion")
	}
	if resolvedCount != 1 {
		t.Errorf("resolved proposal = %d rows, want 1 (records stay)", resolvedCount)
	}

	// The confirmed memory SURVIVES with its dangling message ref
	// detached (source_message_id=''); the run/conversation refs keep
	// the tombstoned row.
	item, err := w.store.GetMemory(ctx, w.alice, live.ID)
	if err != nil {
		t.Fatalf("memory after conversation deletion: %v", err)
	}
	if item.Status != MemoryStatusLive || item.Statement != "confirmed memory survives" {
		t.Errorf("memory = %q/%q, want live with its text (the user-confirmed memory survives)", item.Status, item.Statement)
	}
	var sourceMessage string
	if err := w.db.QueryRowContext(ctx,
		`SELECT source_message_id FROM ai_memory_items WHERE id=?`, live.ID).Scan(&sourceMessage); err != nil {
		t.Fatal(err)
	}
	if sourceMessage != "" {
		t.Errorf("source_message_id = %q, want '' (the dangling message ref detached)", sourceMessage)
	}
	var sourceRun, sourceConv string
	if err := w.db.QueryRowContext(ctx,
		`SELECT source_run_id, source_conversation_id FROM ai_memory_items WHERE id=?`, live.ID).Scan(&sourceRun, &sourceConv); err != nil {
		t.Fatal(err)
	}
	if sourceRun != run.ID || sourceConv != conv.ID {
		t.Errorf("provenance refs = %q/%q, want the tombstoned run/conversation kept", sourceRun, sourceConv)
	}

	// The payload-free audit survives.
	if n := auditCount(t, w, "ai.conversation.delete"); n != 1 {
		t.Errorf("conversation-delete audit rows = %d, want 1", n)
	}
}

// ---------- the HTTP memory surface ----------

func TestHarnessMemoryHTTP(t *testing.T) {
	w := newHarnessHTTPWorld(t, nil, nil)
	h := w.handler
	aliceCookie, aliceCSRF := loginCookies(t, h, aiAliceLogin, aiAlicePW)
	bobCookie, bobCSRF := loginCookies(t, h, aiBobLogin, aiBobPW)

	// Auth + CSRF enforcement (the mutation routes).
	if rec := httpDo(t, h, "GET", "/api/v1/ai/memory", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("unauthenticated list: %d", rec.Code)
	}
	if rec := httpDo(t, h, "POST", "/api/v1/ai/memory",
		`{"topic_key":"t","kind":"fact","statement":"s"}`, aliceCookie, ""); rec.Code != http.StatusForbidden {
		t.Errorf("create without CSRF: %d", rec.Code)
	}

	// The direct declaration (no idempotency key — createConversation
	// precedent): 201 with the server-stamped item.
	rec := httpDo(t, h, "POST", "/api/v1/ai/memory",
		`{"topic_key":"diet","kind":"preference","statement":"prefers olive oil","domain_scope":"health"}`,
		aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create memory: %d %s", rec.Code, rec.Body)
	}
	created := decodeMap(t, rec)
	itemID, _ := created["id"].(string)
	if itemID == "" || created["origin"] != MemoryOriginUserDeclared ||
		created["status"] != MemoryStatusLive || created["visibility"] != MemoryVisibilityPrivate {
		t.Fatalf("created = %+v, want the stamped live/user_declared/private item", created)
	}

	// Validation taxonomy: bad kind → 422; unknown field → 400.
	if rec := httpDo(t, h, "POST", "/api/v1/ai/memory",
		`{"topic_key":"t","kind":"mood","statement":"s"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusUnprocessableEntity {
		t.Errorf("bad kind: %d", rec.Code)
	}
	if rec := httpDo(t, h, "POST", "/api/v1/ai/memory",
		`{"topic_key":"t","kind":"fact","statement":"s","owner":"smuggled"}`, aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Errorf("unknown field: %d", rec.Code)
	}

	// Reads: the list carries the item; the detail reads it. (Assign,
	// don't shadow: decodeMap below reads THIS response.)
	rec = httpDo(t, h, "GET", "/api/v1/ai/memory", "", aliceCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d", rec.Code)
	}
	listBody := decodeMap(t, rec)
	listItems, _ := listBody["memory"].([]any)
	if len(listItems) != 1 {
		t.Errorf("list = %d items, want 1", len(listItems))
	}
	if rec := httpDo(t, h, "GET", "/api/v1/ai/memory/"+itemID, "", aliceCookie, ""); rec.Code != http.StatusOK {
		t.Errorf("get: %d", rec.Code)
	}

	// Two-principal isolation: bob gets 404 on alice's private item
	// (hidden ≡ missing) and on its mutations.
	if rec := httpDo(t, h, "GET", "/api/v1/ai/memory/"+itemID, "", bobCookie, ""); rec.Code != http.StatusNotFound {
		t.Errorf("bob get alice private: %d, want 404", rec.Code)
	}
	if rec := httpDoIdem(t, h, "DELETE", "/api/v1/ai/memory/"+itemID, "", bobCookie, bobCSRF, "k-bob"); rec.Code != http.StatusNotFound {
		t.Errorf("bob delete alice private: %d, want 404 (owner-only)", rec.Code)
	}

	// The decisions' idempotency-key requirement.
	if rec := httpDo(t, h, "POST", "/api/v1/ai/memory/"+itemID+"/approve", "", aliceCookie, aliceCSRF); rec.Code != http.StatusBadRequest {
		t.Errorf("approve without key: %d", rec.Code)
	}
	if rec := httpDoIdem(t, h, "POST", "/api/v1/ai/memory/"+itemID+"/approve", "", aliceCookie, aliceCSRF, "k-ap"); rec.Code != http.StatusConflict {
		t.Errorf("approve over live: %d, want 409 (not decidable)", rec.Code)
	}

	// The owner's edit: 200 with the new revision; the old id leaves
	// normal reads (404).
	rec = httpDoIdem(t, h, "POST", "/api/v1/ai/memory/"+itemID+"/revise",
		`{"kind":"preference","statement":"prefers olive oil mainly"}`, aliceCookie, aliceCSRF, "k-rv")
	if rec.Code != http.StatusOK {
		t.Fatalf("revise: %d %s", rec.Code, rec.Body)
	}
	revision := decodeMap(t, rec)
	revisionID, _ := revision["id"].(string)
	if revision["origin"] != MemoryOriginUserDeclared || revision["status"] != MemoryStatusLive {
		t.Errorf("revision = %+v, want live/user_declared", revision)
	}
	if rec := httpDo(t, h, "GET", "/api/v1/ai/memory/"+itemID, "", aliceCookie, ""); rec.Code != http.StatusNotFound {
		t.Errorf("get superseded revision: %d, want 404 (immediately excluded)", rec.Code)
	}

	// The deletion: 200, then hidden ≡ missing.
	if rec := httpDoIdem(t, h, "DELETE", "/api/v1/ai/memory/"+revisionID, "", aliceCookie, aliceCSRF, "k-dl"); rec.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, h, "GET", "/api/v1/ai/memory/"+revisionID, "", aliceCookie, ""); rec.Code != http.StatusNotFound {
		t.Errorf("get deleted: %d, want 404", rec.Code)
	}
	if rec := httpDoIdem(t, h, "DELETE", "/api/v1/ai/memory/"+revisionID, "", aliceCookie, aliceCSRF, "k-dl2"); rec.Code != http.StatusNotFound {
		t.Errorf("second delete: %d, want 404", rec.Code)
	}

	// The conversation deletion route: 200 + the deleted marker; the
	// conversation then hides; bob gets 404 on alice's conversation.
	rec = httpDo(t, h, "POST", "/api/v1/ai/conversations", `{"title":"x"}`, aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conversation: %d", rec.Code)
	}
	convID, _ := decodeMap(t, rec)["id"].(string)
	if rec := httpDo(t, h, "DELETE", "/api/v1/ai/conversations/"+convID, "", bobCookie, bobCSRF); rec.Code != http.StatusNotFound {
		t.Errorf("bob deletes alice conversation: %d, want 404", rec.Code)
	}
	rec = httpDo(t, h, "DELETE", "/api/v1/ai/conversations/"+convID, "", aliceCookie, aliceCSRF)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete conversation: %d %s", rec.Code, rec.Body)
	}
	if deleted, _ := decodeMap(t, rec)["deleted"].(bool); !deleted {
		t.Errorf("delete conversation body = %+v, want {deleted:true}", decodeMap(t, rec))
	}
	if rec := httpDo(t, h, "GET", "/api/v1/ai/conversations/"+convID, "", aliceCookie, ""); rec.Code != http.StatusNotFound {
		t.Errorf("get deleted conversation: %d, want 404", rec.Code)
	}

	// The shared item: bob READS it (attribution), alice's list still
	// shows it; bob cannot mutate it (owner-only, 404).
	rec = httpDo(t, h, "POST", "/api/v1/ai/memory",
		`{"topic_key":"shared","kind":"fact","statement":"household shared fact","visibility":"shared"}`,
		aliceCookie, aliceCSRF)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create shared: %d", rec.Code)
	}
	sharedID, _ := decodeMap(t, rec)["id"].(string)
	rec = httpDo(t, h, "GET", "/api/v1/ai/memory/"+sharedID, "", bobCookie, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("bob get shared: %d", rec.Code)
	}
	sharedBody := decodeMap(t, rec)
	if sharedBody["owner_name"] != aiAliceLogin || sharedBody["visibility"] != MemoryVisibilityShared {
		t.Errorf("shared read = %+v, want %s's attribution", sharedBody, aiAliceLogin)
	}
	if rec := httpDoIdem(t, h, "DELETE", "/api/v1/ai/memory/"+sharedID, "", bobCookie, bobCSRF, "k-bob-del"); rec.Code != http.StatusNotFound {
		t.Errorf("bob deletes shared: %d, want 404 (owner-only)", rec.Code)
	}
}

// ---------- the Litestream disclosure (exact text, asserted) ----------

func TestMemoryLitestreamDisclosure(t *testing.T) {
	want := "removed from live state immediately; remains in backup history " +
		"until retention expires and may reappear after restore within that window."
	if MemoryLitestreamDisclosure != want {
		t.Errorf("disclosure drift:\n got: %q\nwant: %q", MemoryLitestreamDisclosure, want)
	}
	// The disclosure is asserted wherever deletion is offered: the UI
	// confirmation copy carries the same text (web/src/copy/en.ts —
	// the e2e/spec pins it there), the openapi descriptions carry it
	// (TestOpenAPIMemoryDisclosure pins the served document).
	if !strings.Contains(MemoryLitestreamDisclosure, "removed from live state immediately") {
		t.Errorf("disclosure lost its immediate-purge clause")
	}
}
