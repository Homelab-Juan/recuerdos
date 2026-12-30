// memory_test.go — the M3 memory plane's store-level acceptance tests
// (TESTING_STRATEGY §2.1 M3 gate): two-principal CRUD/review/delete,
// server stamping, the validation boundary (secrets/full payloads/
// bounds), the capture→approve origin flip via a new revision, the
// deletion table's memory row (markers + purge + delete-without-
// conversation), the live-only FTS invariant, the SQL prefilter BEFORE
// ranking/limit with every derived exclusion asserted, the bounded
// deterministic injected block, idempotent decisions, and payload-free
// audit. Run-loop/HTTP/e2e coverage lands in the later M3 slices.
package ai

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/training"
)

// ---------- test helpers ----------

func strPtr(s string) *string { return &s }

func timeAt(base time.Time, d time.Duration) *time.Time {
	t := base.Add(d)
	return &t
}

// seedMemoryRun creates one conversation + queued run for the principal
// (the capture path's provenance source).
func seedMemoryRun(t *testing.T, w *harnessWorld, p training.Principal) (runID, convID string) {
	t.Helper()
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, p, "Memory test", w.Now())
	if err != nil {
		t.Fatalf("create conversation: %v", err)
	}
	run, _, err := w.store.StartRun(ctx, p, StartRunInput{
		ConversationID: conv.ID,
		Content:        "please remember this",
		IdempotencyKey: "seed-run-" + conv.ID,
	}, w.Now())
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	return run.ID, conv.ID
}

// memoryRowRaw reads one row's status + statement (the purge/marker
// assertions bypass the normal reads: hidden ≡ missing hides exactly
// what these tests must inspect).
func memoryRowRaw(t *testing.T, w *harnessWorld, id string) (status, statement string) {
	t.Helper()
	err := w.db.QueryRowContext(context.Background(),
		`SELECT status, statement FROM ai_memory_items WHERE id=?`, id).Scan(&status, &statement)
	if err != nil {
		t.Fatalf("raw memory row %s: %v", id, err)
	}
	return status, statement
}

func memoryDeletedAtRaw(t *testing.T, w *harnessWorld, id string) any {
	t.Helper()
	var deletedAt any
	err := w.db.QueryRowContext(context.Background(),
		`SELECT deleted_at FROM ai_memory_items WHERE id=?`, id).Scan(&deletedAt)
	if err != nil {
		t.Fatalf("raw deleted_at %s: %v", id, err)
	}
	return deletedAt
}

func ftsRowCount(t *testing.T, w *harnessWorld) int {
	t.Helper()
	var n int
	err := w.db.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM ai_memory_fts`).Scan(&n)
	if err != nil {
		t.Fatalf("fts count: %v", err)
	}
	return n
}

func mustMemoryCreate(t *testing.T, w *harnessWorld, p training.Principal, in MemoryItemInput) AiMemoryItem {
	t.Helper()
	item, err := w.store.CreateMemoryItem(context.Background(), p, in, w.Now())
	if err != nil {
		t.Fatalf("create memory: %v", err)
	}
	return item
}

func mustMemoryCapture(t *testing.T, w *harnessWorld, p training.Principal, runID, key string, in MemoryItemInput) AiMemoryItem {
	t.Helper()
	item, err := w.store.CaptureMemory(context.Background(), p, runID, key, in, w.Now())
	if err != nil {
		t.Fatalf("capture memory: %v", err)
	}
	return item
}

// ---------- server stamping (the direct path) ----------

func TestMemoryDirectCreateServerStamped(t *testing.T) {
	w := newHarnessWorld(t)
	item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey:    "diet",
		Kind:        MemoryKindPreference,
		Statement:   "prefers olive oil over butter",
		DomainScope: MemoryDomainHealth,
	})
	if item.Origin != MemoryOriginUserDeclared {
		t.Errorf("origin = %q, want user_declared (server-stamped)", item.Origin)
	}
	if item.Status != MemoryStatusLive {
		t.Errorf("status = %q, want live (the direct path is asserted)", item.Status)
	}
	if item.Visibility != MemoryVisibilityPrivate {
		t.Errorf("visibility = %q, want private (the default declaration)", item.Visibility)
	}
	if item.Confidence != nil {
		t.Errorf("confidence = %v, want nil (asserted items are never confidence-scored, §1.5)", *item.Confidence)
	}
	if item.SourceKind != "user" || item.SourceRunID != "" || item.SourceTool != "" {
		t.Errorf("provenance = %+v, want a user declaration with no run refs", item)
	}
	if item.Revision != 1 {
		t.Errorf("revision = %d, want 1", item.Revision)
	}
	if item.OwnerUserID != w.alice.UserID || item.OwnerName != "alice" {
		t.Errorf("attribution = %q/%q, want alice", item.OwnerUserID, item.OwnerName)
	}
	// The live-only FTS invariant: a live row is indexed.
	if n := ftsRowCount(t, w); n != 1 {
		t.Errorf("fts rows = %d, want 1 (live rows are indexed)", n)
	}
	// Payload-free audit for the create.
	if n := auditCount(t, w, "ai.memory.create"); n != 1 {
		t.Errorf("ai.memory.create audit rows = %d, want 1", n)
	}
}

// ---------- two-principal visibility (the one visibility rule) ----------

func TestMemoryTwoPrincipalVisibility(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	private := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "private-thing", Kind: MemoryKindFact, Statement: "alice's private needle fact",
	})
	shared := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "shared-thing", Kind: MemoryKindFact, Statement: "alice's shared needle fact",
		Visibility: MemoryVisibilityShared,
	})
	bobPrivate := mustMemoryCreate(t, w, w.bob, MemoryItemInput{
		TopicKey: "bob-thing", Kind: MemoryKindFact, Statement: "bob's private needle fact",
	})

	// Private items are hidden ≡ missing for the other member.
	if _, err := w.store.GetMemory(ctx, w.bob, private.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("bob GetMemory(alice private) = %v, want ErrMemoryNotFound", err)
	}
	if _, err := w.store.GetMemory(ctx, w.alice, bobPrivate.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("alice GetMemory(bob private) = %v, want ErrMemoryNotFound", err)
	}

	// Shared items carry household membership WITH attribution (§1.6).
	seen, err := w.store.GetMemory(ctx, w.bob, shared.ID)
	if err != nil {
		t.Fatalf("bob GetMemory(alice shared): %v", err)
	}
	if seen.OwnerUserID != w.alice.UserID || seen.OwnerName != "alice" {
		t.Errorf("shared attribution = %q/%q, want alice", seen.OwnerUserID, seen.OwnerName)
	}

	// ListMemory: own pending+live, others' shared live only.
	aliceList, err := w.store.ListMemory(ctx, w.alice, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(aliceList) != 2 {
		t.Errorf("alice list = %d items, want 2 (own only)", len(aliceList))
	}
	bobList, err := w.store.ListMemory(ctx, w.bob, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(bobList) != 2 {
		t.Errorf("bob list = %d items, want 2 (own private + alice's shared)", len(bobList))
	}
	var sawShared bool
	for _, it := range bobList {
		if it.ID == shared.ID {
			sawShared = true
			if it.OwnerName != "alice" {
				t.Errorf("bob sees shared item without attribution: %+v", it)
			}
		}
		if it.ID == private.ID {
			t.Errorf("bob sees alice's private item in the list")
		}
	}
	if !sawShared {
		t.Errorf("bob's list is missing alice's shared item")
	}

	// Owner-only mutation (M3 default 1): members SEE shared items,
	// only the owner mutates/deletes them — owner-scoped writes hide
	// another member's row ≡ missing.
	if _, err := w.store.RejectMemory(ctx, w.bob, shared.ID, "k-rej", w.Now()); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("bob rejects alice's shared item = %v, want ErrMemoryNotFound (owner-only)", err)
	}
	if _, err := w.store.DeleteMemory(ctx, w.bob, shared.ID, "k-del", w.Now()); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("bob deletes alice's shared item = %v, want ErrMemoryNotFound (owner-only)", err)
	}
	revIn := MemoryItemInput{Kind: MemoryKindFact, Statement: "bob edits it"}
	if _, err := w.store.ReviseMemory(ctx, w.bob, shared.ID, revIn, "k-rev", w.Now()); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("bob revises alice's shared item = %v, want ErrMemoryNotFound (owner-only)", err)
	}

	// Search + block honour the same rule: bob's private never in
	// alice's results; alice's shared IS in bob's.
	bobSearch, total, err := w.store.SearchMemory(ctx, w.bob, "needle", 20, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(bobSearch) != 2 {
		t.Errorf("bob search = %d/%d, want 2 (own private + alice's shared)", len(bobSearch), total)
	}
	aliceSearch, aliceTotal, err := w.store.SearchMemory(ctx, w.alice, "needle", 20, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if aliceTotal != 2 || len(aliceSearch) != 2 {
		t.Errorf("alice search = %d/%d, want 2 (own only — bob's private hidden)", len(aliceSearch), aliceTotal)
	}
	for _, it := range aliceSearch {
		if it.ID == bobPrivate.ID {
			t.Errorf("alice's search surfaced bob's private item")
		}
	}
	bobBlock, err := w.store.MemoryBlockItems(ctx, w.bob, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	var bobBlockSawShared, bobBlockSawOwn bool
	for _, it := range bobBlock {
		switch it.ID {
		case shared.ID:
			bobBlockSawShared = true
		case bobPrivate.ID:
			bobBlockSawOwn = true // bob's OWN private item is in his block
		}
	}
	if !bobBlockSawShared {
		t.Errorf("bob's injected block is missing alice's shared live item")
	}
	if !bobBlockSawOwn {
		t.Errorf("bob's injected block is missing his own live item")
	}
}

// ---------- the validation boundary ----------

func TestMemoryValidationRules(t *testing.T) {
	w := newHarnessWorld(t)
	base := MemoryItemInput{
		TopicKey: "t", Kind: MemoryKindFact, Statement: "a fine statement",
	}
	cases := []struct {
		name string
		mut  func(in *MemoryItemInput)
	}{
		{"empty topic", func(in *MemoryItemInput) { in.TopicKey = "   " }},
		{"topic too long", func(in *MemoryItemInput) { in.TopicKey = strings.Repeat("t", memoryTopicKeyLimit+1) }},
		{"unknown kind", func(in *MemoryItemInput) { in.Kind = "mood" }},
		{"empty statement", func(in *MemoryItemInput) { in.Statement = "" }},
		{"statement too long", func(in *MemoryItemInput) { in.Statement = strings.Repeat("s", memoryStatementLimit+1) }},
		{"secret shape", func(in *MemoryItemInput) { in.Statement = "password: hunter2" }},
		{"secret shape case-insensitive", func(in *MemoryItemInput) { in.Statement = "API_KEY = xyz" }},
		{"payload object", func(in *MemoryItemInput) { in.Statement = `{"full":"payload"}` }},
		{"payload array", func(in *MemoryItemInput) { in.Statement = `[1,2,3]` }},
		{"unknown domain", func(in *MemoryItemInput) { in.DomainScope = "sports" }},
		{"details too big", func(in *MemoryItemInput) {
			in.Details = map[string]any{"blob": strings.Repeat("x", memoryDetailsLimitBytes+1)}
		}},
		{"too many entity refs", func(in *MemoryItemInput) {
			for i := 0; i <= memoryEntityRefsLimit; i++ {
				in.EntityRefs = append(in.EntityRefs, "r")
			}
		}},
		{"entity ref too long", func(in *MemoryItemInput) {
			in.EntityRefs = []string{strings.Repeat("r", memoryEntityRefLimit+1)}
		}},
		{"empty entity ref", func(in *MemoryItemInput) { in.EntityRefs = []string{"  "} }},
		{"valid_from after valid_until", func(in *MemoryItemInput) {
			in.ValidFrom = timeAt(w.Now(), time.Hour)
			in.ValidUntil = timeAt(w.Now(), -time.Hour)
		}},
	}
	for _, tc := range cases {
		in := base
		tc.mut(&in)
		if _, err := w.store.CreateMemoryItem(context.Background(), w.alice, in, w.Now()); !errors.Is(err, ErrValidation) {
			t.Errorf("%s: err = %v, want ErrValidation", tc.name, err)
		}
	}
	// The direct path's visibility declaration is validated.
	badVis := base
	badVis.Visibility = "public"
	if _, err := w.store.CreateMemoryItem(context.Background(), w.alice, badVis, w.Now()); !errors.Is(err, ErrValidation) {
		t.Errorf("visibility=public: err = %v, want ErrValidation", err)
	}
	// The capture path's confidence enum is validated.
	runID, _ := seedMemoryRun(t, w, w.alice)
	badConf := base
	badConf.Confidence = strPtr("certain")
	if _, err := w.store.CaptureMemory(context.Background(), w.alice, runID, "k-conf", badConf, w.Now()); !errors.Is(err, ErrValidation) {
		t.Errorf("confidence=certain: err = %v, want ErrValidation", err)
	}
	// A valid confidence passes.
	goodConf := base
	goodConf.TopicKey = "conf-ok"
	goodConf.Confidence = strPtr(MemoryConfidenceHigh)
	item, err := w.store.CaptureMemory(context.Background(), w.alice, runID, "k-conf-ok", goodConf, w.Now())
	if err != nil {
		t.Fatalf("capture with confidence: %v", err)
	}
	if item.Confidence == nil || *item.Confidence != MemoryConfidenceHigh {
		t.Errorf("confidence = %v, want high (the model's proposal, validated)", item.Confidence)
	}
}

// ---------- the capture path (pending ai_inferred) ----------

func TestMemoryCapturePendingAndIdempotent(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)

	in := MemoryItemInput{
		TopicKey: "sleep", Kind: MemoryKindHabit,
		Statement: "usually in bed before midnight",
		// The capture path IGNORES the visibility declaration: inferred
		// items default private and the AI cannot change it (§1.6).
		Visibility: MemoryVisibilityShared,
	}
	item := mustMemoryCapture(t, w, w.alice, runID, "cap-1", in)

	if item.Status != MemoryStatusPending {
		t.Errorf("status = %q, want pending (the review queue, §1.8)", item.Status)
	}
	if item.Origin != MemoryOriginAIInferred {
		t.Errorf("origin = %q, want ai_inferred", item.Origin)
	}
	if item.Visibility != MemoryVisibilityPrivate {
		t.Errorf("visibility = %q, want private (inferred default, the input's shared is ignored)", item.Visibility)
	}
	if item.Confidence != nil {
		t.Errorf("confidence = %v, want nil (never invented)", *item.Confidence)
	}
	if item.SourceKind != "conversation" || item.SourceRunID != runID ||
		item.SourceConversationID != convID || item.SourceTool != "capture_memory" {
		t.Errorf("provenance not stamped from the run: %+v", item)
	}
	if item.SourceMessageID == "" {
		t.Errorf("source message ref missing from provenance")
	}
	// Pending items are NOT in the FTS index (live-only invariant).
	if n := ftsRowCount(t, w); n != 0 {
		t.Errorf("fts rows = %d, want 0 (pending is not indexed)", n)
	}
	// Pending items leave BOTH retrieval paths out.
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "midnight", 20, w.Now()); err != nil {
		t.Fatal(err)
	} else if total != 0 {
		t.Errorf("search total = %d, want 0 (pending excluded)", total)
	}
	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != 0 {
		t.Errorf("block = %d items, want 0 (pending excluded)", len(block))
	}
	// But the review queue lists it.
	list, err := w.store.ListMemory(ctx, w.alice, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != item.ID {
		t.Errorf("review queue = %+v, want the pending item", list)
	}

	// Idempotency: a replayed key with the same fingerprint returns the
	// original item; a different payload is a reuse conflict.
	replay := mustMemoryCapture(t, w, w.alice, runID, "cap-1", in)
	if replay.ID != item.ID {
		t.Errorf("replay returned %q, want the original %q", replay.ID, item.ID)
	}
	changed := in
	changed.Statement = "usually in bed at eleven"
	if _, err := w.store.CaptureMemory(ctx, w.alice, runID, "cap-1", changed, w.Now()); !errors.Is(err, ErrIdempotencyReuse) {
		t.Errorf("reused key with a different payload = %v, want ErrIdempotencyReuse", err)
	}
	if _, err := w.store.CaptureMemory(ctx, w.alice, runID, "  ", in, w.Now()); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Errorf("empty key = %v, want ErrIdempotencyKeyReq", err)
	}
	if n := auditCount(t, w, harnessMemoryCaptureOperation); n != 1 {
		t.Errorf("capture audit rows = %d, want 1 (the replay audited nothing new)", n)
	}
}

// ---------- approval: the origin flips via a new revision ----------

func TestMemoryApprovalNewRevision(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)

	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-approve", MemoryItemInput{
		TopicKey: "diet", Kind: MemoryKindPreference,
		Statement: "prefers olive oil", Confidence: strPtr(MemoryConfidenceMedium),
	})

	approved, err := w.store.ApproveMemory(ctx, w.alice, pending.ID, "ap-1", w.Now())
	if err != nil {
		t.Fatalf("approve: %v", err)
	}
	if approved.Status != MemoryStatusLive || approved.Origin != MemoryOriginUserDeclared {
		t.Errorf("approved = %q/%q, want live/user_declared", approved.Status, approved.Origin)
	}
	if approved.Revision != pending.Revision+1 {
		t.Errorf("revision = %d, want %d", approved.Revision, pending.Revision+1)
	}
	if approved.Supersedes != pending.ID {
		t.Errorf("supersedes = %q, want %q (linked to the inferred source)", approved.Supersedes, pending.ID)
	}
	if approved.Confidence != nil {
		t.Errorf("approved confidence = %v, want nil (approval never inherits confidence)", *approved.Confidence)
	}
	if approved.Visibility != MemoryVisibilityPrivate {
		t.Errorf("visibility = %q, want the source's (private)", approved.Visibility)
	}
	// Provenance preserved: the asserted revision stays linked to its
	// inferred source's run/conversation/message.
	if approved.SourceRunID != runID || approved.SourceConversationID != convID ||
		approved.SourceMessageID == "" || approved.SourceTool != "capture_memory" {
		t.Errorf("provenance not carried over: %+v", approved)
	}
	// The pending row: superseded, TEXT PURGED (the purge branch — M3
	// default 2), linked forward. It was never in the FTS index.
	status, statement := memoryRowRaw(t, w, pending.ID)
	if status != MemoryStatusSuperseded || statement != "" {
		t.Errorf("pending row after approval = %q/%q, want superseded/' ' (purged)", status, statement)
	}
	var supersededBy any
	if err := w.db.QueryRowContext(ctx, `SELECT superseded_by FROM ai_memory_items WHERE id=?`,
		pending.ID).Scan(&supersededBy); err != nil {
		t.Fatal(err)
	}
	if supersededBy != any(approved.ID) {
		t.Errorf("superseded_by = %v, want %q", supersededBy, approved.ID)
	}
	// The FTS index moved with the revision: old text purged (it never
	// was indexed — pending), the new live revision indexed.
	if n := ftsRowCount(t, w); n != 1 {
		t.Errorf("fts rows = %d, want 1 (the live revision only)", n)
	}
	// The new statement is searchable; the item is in the block.
	matches, total, err := w.store.SearchMemory(ctx, w.alice, "olive", 20, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(matches) != 1 || matches[0].ID != approved.ID {
		t.Errorf("search after approval = %d/%+v, want the new revision", total, matches)
	}
	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != 1 || block[0].ID != approved.ID {
		t.Errorf("block after approval = %+v, want the new revision", block)
	}
	// The old pending id leaves normal reads (hidden ≡ missing).
	if _, err := w.store.GetMemory(ctx, w.alice, pending.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("GetMemory(pending after approval) = %v, want ErrMemoryNotFound", err)
	}
	// Approval is single-use: a second key over the superseded row is
	// not decidable.
	if _, err := w.store.ApproveMemory(ctx, w.alice, pending.ID, "ap-2", w.Now()); !errors.Is(err, ErrMemoryNotDecidable) {
		t.Errorf("second approve = %v, want ErrMemoryNotDecidable", err)
	}
	// A live item is not approvable either.
	if _, err := w.store.ApproveMemory(ctx, w.alice, approved.ID, "ap-3", w.Now()); !errors.Is(err, ErrMemoryNotDecidable) {
		t.Errorf("approve over live = %v, want ErrMemoryNotDecidable", err)
	}
	// Replay: the same approval key returns the recorded revision.
	replay, err := w.store.ApproveMemory(ctx, w.alice, pending.ID, "ap-1", w.Now())
	if err != nil {
		t.Fatalf("approve replay: %v", err)
	}
	if replay.ID != approved.ID {
		t.Errorf("approve replay = %q, want %q", replay.ID, approved.ID)
	}
	if n := auditCount(t, w, harnessMemoryApproveOperation); n != 1 {
		t.Errorf("approve audit rows = %d, want 1", n)
	}
}

// ---------- rejection: terminal, over pending or live ----------

func TestMemoryRejectTerminal(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// Over a pending item: the record survives (text kept), the queue
	// empties, retrieval never sees it.
	runID, _ := seedMemoryRun(t, w, w.alice)
	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-rej", MemoryItemInput{
		TopicKey: "snack", Kind: MemoryKindPreference, Statement: "likes almonds",
	})
	rejected, err := w.store.RejectMemory(ctx, w.alice, pending.ID, "rj-1", w.Now())
	if err != nil {
		t.Fatalf("reject pending: %v", err)
	}
	if rejected.Status != MemoryStatusRejected {
		t.Errorf("status = %q, want rejected", rejected.Status)
	}
	if rejected.Statement != "likes almonds" {
		t.Errorf("rejected statement = %q, want the text kept (the row is the record)", rejected.Statement)
	}
	if _, err := w.store.GetMemory(ctx, w.alice, pending.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("GetMemory(rejected) = %v, want ErrMemoryNotFound", err)
	}
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "almonds", 20, w.Now()); err != nil {
		t.Fatal(err)
	} else if total != 0 {
		t.Errorf("search total = %d, want 0 (rejected excluded)", total)
	}
	// Terminal: a second reject is not decidable.
	if _, err := w.store.RejectMemory(ctx, w.alice, pending.ID, "rj-2", w.Now()); !errors.Is(err, ErrMemoryNotDecidable) {
		t.Errorf("second reject = %v, want ErrMemoryNotDecidable", err)
	}

	// Over a live item: the FTS index is purged (live-only invariant).
	live := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "music", Kind: MemoryKindPreference, Statement: "loves jazz",
	})
	if _, err := w.store.RejectMemory(ctx, w.alice, live.ID, "rj-3", w.Now()); err != nil {
		t.Fatalf("reject live: %v", err)
	}
	if n := ftsRowCount(t, w); n != 0 {
		t.Errorf("fts rows = %d, want 0 (the live row's index was purged)", n)
	}
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "jazz", 20, w.Now()); err != nil {
		t.Fatal(err)
	} else if total != 0 {
		t.Errorf("search total = %d, want 0 (rejected live excluded)", total)
	}
	// A replayed reject key returns the recorded item.
	replay, err := w.store.RejectMemory(ctx, w.alice, live.ID, "rj-3", w.Now())
	if err != nil {
		t.Fatalf("reject replay: %v", err)
	}
	if replay.ID != live.ID || replay.Status != MemoryStatusRejected {
		t.Errorf("reject replay = %q/%q, want the recorded rejected item", replay.ID, replay.Status)
	}
	if n := auditCount(t, w, harnessMemoryRejectOperation); n != 2 {
		t.Errorf("reject audit rows = %d, want 2 (one per rejection)", n)
	}
}

// ---------- revision: immutable new revision, old immediately excluded ----------

func TestMemoryReviseImmutableRevision(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	old := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "gym", Kind: MemoryKindHabit, Statement: "trains every monday",
		DomainScope: MemoryDomainTraining,
	})

	rev, err := w.store.ReviseMemory(ctx, w.alice, old.ID, MemoryItemInput{
		Kind: MemoryKindHabit, Statement: "trains every tuesday",
	}, "rv-1", w.Now())
	if err != nil {
		t.Fatalf("revise: %v", err)
	}
	if rev.Status != MemoryStatusLive || rev.Origin != MemoryOriginUserDeclared {
		t.Errorf("revision = %q/%q, want live/user_declared (the owner's asserted edit)", rev.Status, rev.Origin)
	}
	if rev.Confidence != nil {
		t.Errorf("revision confidence = %v, want nil (asserted)", *rev.Confidence)
	}
	if rev.TopicKey != old.TopicKey {
		t.Errorf("topic changed to %q, want %q (a revision edits one item)", rev.TopicKey, old.TopicKey)
	}
	if rev.Revision != old.Revision+1 || rev.Supersedes != old.ID {
		t.Errorf("revision linkage = %d/%q, want %d/%q", rev.Revision, rev.Supersedes, old.Revision+1, old.ID)
	}
	if rev.DomainScope != MemoryDomainTraining {
		t.Errorf("domain scope = %q, want the old row's (structure carries over)", rev.DomainScope)
	}
	// Provenance carries over from the source row.
	if rev.SourceKind != old.SourceKind {
		t.Errorf("source kind = %q, want %q", rev.SourceKind, old.SourceKind)
	}
	// The old revision: IMMEDIATELY excluded — superseded, text purged,
	// FTS purged.
	oldStatus, oldStatement := memoryRowRaw(t, w, old.ID)
	if oldStatus != MemoryStatusSuperseded || oldStatement != "" {
		t.Errorf("old row after revise = %q/%q, want superseded/'' (purged)", oldStatus, oldStatement)
	}
	if _, err := w.store.GetMemory(ctx, w.alice, old.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("GetMemory(old revision) = %v, want ErrMemoryNotFound (immediately excluded)", err)
	}
	if n := ftsRowCount(t, w); n != 1 {
		t.Errorf("fts rows = %d, want 1 (the new revision only)", n)
	}
	// Search + block see the new text only.
	matches, total, err := w.store.SearchMemory(ctx, w.alice, "tuesday", 20, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(matches) != 1 || matches[0].ID != rev.ID {
		t.Errorf("search after revise = %d/%+v, want the new revision", total, matches)
	}
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "monday", 20, w.Now()); err != nil {
		t.Fatal(err)
	} else if total != 0 {
		t.Errorf("old text still searchable: total = %d, want 0 (purged)", total)
	}
	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != 1 || block[0].ID != rev.ID {
		t.Errorf("block after revise = %+v, want the new revision", block)
	}
	// Only a live item is revisable.
	if _, err := w.store.ReviseMemory(ctx, w.alice, old.ID, MemoryItemInput{
		Kind: MemoryKindHabit, Statement: "x",
	}, "rv-2", w.Now()); !errors.Is(err, ErrMemoryNotDecidable) {
		t.Errorf("revise over superseded = %v, want ErrMemoryNotDecidable", err)
	}
	// Idempotency: the same key with the same edit replays (against the
	// ORIGINAL target — the decision's identity is action+target+payload;
	// the replay check precedes the status check, so a superseded target
	// still replays honestly); with a different edit it is a reuse
	// conflict.
	replay, err := w.store.ReviseMemory(ctx, w.alice, old.ID, MemoryItemInput{
		Kind: MemoryKindHabit, Statement: "trains every tuesday",
	}, "rv-1", w.Now())
	if err != nil {
		t.Fatalf("revise replay: %v", err)
	}
	if replay.ID != rev.ID {
		t.Errorf("revise replay = %q, want %q", replay.ID, rev.ID)
	}
	if _, err := w.store.ReviseMemory(ctx, w.alice, old.ID, MemoryItemInput{
		Kind: MemoryKindHabit, Statement: "trains wednesdays",
	}, "rv-1", w.Now()); !errors.Is(err, ErrIdempotencyReuse) {
		t.Errorf("revise key reused with a different edit = %v, want ErrIdempotencyReuse", err)
	}
	if n := auditCount(t, w, harnessMemoryReviseOperation); n != 1 {
		t.Errorf("revise audit rows = %d, want 1", n)
	}
}

// ---------- the deletion table's memory row ----------

func TestMemoryDeleteMarkerAndPurge(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)

	// A topic chain: capture (pending) → approve (live). Delete over the
	// live id: the chain's live/pending markers are stamped, text
	// purged, FTS purged — and the CONVERSATION is untouched (delete
	// memory without deleting the conversation, §3).
	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-del", MemoryItemInput{
		TopicKey: "coffee", Kind: MemoryKindPreference, Statement: "takes coffee with breakfast",
	})
	live, err := w.store.ApproveMemory(ctx, w.alice, pending.ID, "ap-del", w.Now())
	if err != nil {
		t.Fatal(err)
	}

	deleted, err := w.store.DeleteMemory(ctx, w.alice, live.ID, "dl-1", w.Now())
	if err != nil {
		t.Fatalf("delete: %v", err)
	}
	if deleted.Status != MemoryStatusLive {
		t.Errorf("returned status = %q, want the row as it was (the marker is the record)", deleted.Status)
	}
	// The non-content deletion markers: the live row is deleted with
	// its text purged; the superseded predecessor keeps its superseded
	// state (already purged at supersession).
	liveStatus, liveStatement := memoryRowRaw(t, w, live.ID)
	if liveStatus != MemoryStatusDeleted || liveStatement != "" {
		t.Errorf("deleted row = %q/%q, want deleted/'' (purged, marker kept)", liveStatus, liveStatement)
	}
	if memoryDeletedAtRaw(t, w, live.ID) == nil {
		t.Errorf("deleted_at is nil, want the stamped marker")
	}
	pendingStatus, pendingStatement := memoryRowRaw(t, w, pending.ID)
	if pendingStatus != MemoryStatusSuperseded || pendingStatement != "" {
		t.Errorf("predecessor row = %q/%q, want superseded/'' (untouched by the delete)", pendingStatus, pendingStatement)
	}
	if n := ftsRowCount(t, w); n != 0 {
		t.Errorf("fts rows = %d, want 0 (purged with the deletion)", n)
	}
	// Hidden ≡ missing everywhere after deletion.
	if _, err := w.store.GetMemory(ctx, w.alice, live.ID); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("GetMemory(deleted) = %v, want ErrMemoryNotFound", err)
	}
	if _, err := w.store.DeleteMemory(ctx, w.alice, live.ID, "dl-2", w.Now()); !errors.Is(err, ErrMemoryNotFound) {
		t.Errorf("second delete = %v, want ErrMemoryNotFound (hidden ≡ missing)", err)
	}
	list, err := w.store.ListMemory(ctx, w.alice, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 {
		t.Errorf("list after delete = %d items, want 0", len(list))
	}
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "coffee", 20, w.Now()); err != nil {
		t.Fatal(err)
	} else if total != 0 {
		t.Errorf("search total = %d, want 0 (deleted excluded)", total)
	}
	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != 0 {
		t.Errorf("block after delete = %d items, want 0", len(block))
	}
	// Delete WITHOUT deleting the conversation: it and its messages/run
	// survive intact.
	conv, err := w.store.GetConversation(ctx, w.alice, convID)
	if err != nil {
		t.Fatalf("conversation after memory delete: %v", err)
	}
	if conv.ID != convID {
		t.Errorf("conversation = %q, want %q", conv.ID, convID)
	}
	var msgCount int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_messages WHERE conversation_id=?`,
		convID).Scan(&msgCount); err != nil {
		t.Fatal(err)
	}
	if msgCount == 0 {
		t.Errorf("conversation messages vanished with the memory delete")
	}
	// A replayed delete key returns the recorded row.
	replay, err := w.store.DeleteMemory(ctx, w.alice, live.ID, "dl-1", w.Now())
	if err != nil {
		t.Fatalf("delete replay: %v", err)
	}
	if replay.ID != live.ID {
		t.Errorf("delete replay = %q, want %q", replay.ID, live.ID)
	}
	if n := auditCount(t, w, harnessMemoryDeleteOperation); n != 1 {
		t.Errorf("delete audit rows = %d, want 1", n)
	}

	// Deleting a PENDING item (never approved) marks that row too.
	pending2 := mustMemoryCapture(t, w, w.alice, runID, "cap-del2", MemoryItemInput{
		TopicKey: "tea", Kind: MemoryKindPreference, Statement: "prefers green tea",
	})
	if _, err := w.store.DeleteMemory(ctx, w.alice, pending2.ID, "dl-3", w.Now()); err != nil {
		t.Fatalf("delete pending: %v", err)
	}
	st, stmt := memoryRowRaw(t, w, pending2.ID)
	if st != MemoryStatusDeleted || stmt != "" {
		t.Errorf("pending deletion = %q/%q, want deleted/''", st, stmt)
	}
}

func TestMemoryDeleteStalesLinkedProposals(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)

	// Three pending proposals: one capturing the deleted topic (must go
	// stale — the capture would resurrect it), one with another tool on
	// the same topic, one capturing another topic. Both must stand.
	seedProposal := func(id, tool, topic string) {
		t.Helper()
		changes := `[{"id":"c-1","tool":"` + tool + `","args":{"topic":"` + topic + `"}}]`
		if _, err := w.db.ExecContext(ctx, `
			INSERT INTO ai_proposals (id, run_id, conversation_id, household_id, owner_user_id,
				status, changes, outcomes, created_at)
			VALUES (?,?,?,?,?,'pending',?,'{}','t')`,
			id, runID, convID, "h-1", "u-alice", changes); err != nil {
			t.Fatalf("seed proposal %s: %v", id, err)
		}
	}
	seedProposal("p-capture", "capture_memory", "sleep")
	seedProposal("p-other-tool", "record_workout", "sleep")
	seedProposal("p-other-topic", "capture_memory", "diet")

	live := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "sleep", Kind: MemoryKindHabit, Statement: "sleeps early",
	})
	if _, err := w.store.DeleteMemory(ctx, w.alice, live.ID, "dl-stale", w.Now()); err != nil {
		t.Fatal(err)
	}

	statusOf := func(id string) string {
		t.Helper()
		var st string
		if err := w.db.QueryRowContext(ctx, `SELECT status FROM ai_proposals WHERE id=?`, id).Scan(&st); err != nil {
			t.Fatal(err)
		}
		return st
	}
	if st := statusOf("p-capture"); st != "stale" {
		t.Errorf("capture proposal on the deleted topic = %q, want stale", st)
	}
	if st := statusOf("p-other-tool"); st != "pending" {
		t.Errorf("proposal with another tool = %q, want pending", st)
	}
	if st := statusOf("p-other-topic"); st != "pending" {
		t.Errorf("proposal on another topic = %q, want pending", st)
	}
}

// ---------- search: prefilter before ranking/limit, every exclusion ----------

func TestMemorySearchPrefilterBeforeRanking(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	now := w.Now()

	// The eligible match.
	eligible := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "eligible", Kind: MemoryKindFact, Statement: "the needle in eligible",
	})
	// A CONFLICTING pair: two live rows on one topic — both excluded
	// from search (and flagged for review). If ranking ran BEFORE the
	// prefilter, these would fill a small limit.
	conflictA := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "conflict", Kind: MemoryKindFact, Statement: "needle claim one",
	})
	conflictB := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "conflict", Kind: MemoryKindFact, Statement: "needle claim two",
	})
	// The other derived exclusions: expired, not-yet-valid, pending,
	// rejected, superseded, deleted, and another member's private.
	expired := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "expired", Kind: MemoryKindFact, Statement: "needle expired item",
		ValidUntil: timeAt(now, -time.Hour),
	})
	future := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "future", Kind: MemoryKindFact, Statement: "needle future item",
		ValidFrom: timeAt(now, time.Hour),
	})
	runID, _ := seedMemoryRun(t, w, w.alice)
	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-search", MemoryItemInput{
		TopicKey: "pending", Kind: MemoryKindFact, Statement: "needle pending item",
	})
	rejected := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "rejected", Kind: MemoryKindFact, Statement: "needle rejected item",
	})
	if _, err := w.store.RejectMemory(ctx, w.alice, rejected.ID, "rj-search", now); err != nil {
		t.Fatal(err)
	}
	supersededOld := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "superseded", Kind: MemoryKindFact, Statement: "needle superseded item",
	})
	if _, err := w.store.ReviseMemory(ctx, w.alice, supersededOld.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "needle superseded replacement",
	}, "rv-search", now); err != nil {
		t.Fatal(err)
	}
	deletable := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "deleted", Kind: MemoryKindFact, Statement: "needle deleted item",
	})
	if _, err := w.store.DeleteMemory(ctx, w.alice, deletable.ID, "dl-search", now); err != nil {
		t.Fatal(err)
	}
	bobPrivate := mustMemoryCreate(t, w, w.bob, MemoryItemInput{
		TopicKey: "bob", Kind: MemoryKindFact, Statement: "needle bob private",
	})

	matches, total, err := w.store.SearchMemory(ctx, w.alice, "needle", 20, now)
	if err != nil {
		t.Fatal(err)
	}
	// The prefilter (visibility + live + validity + conflict exclusion)
	// leaves exactly the eligible row AND the superseded topic's NEW
	// revision (the old one is purged; the new one is live and
	// unconflicted).
	if total != 2 || len(matches) != 2 {
		t.Fatalf("search = %d/%d matches, want 2 (eligible + the revised replacement)", total, len(matches))
	}
	ids := map[string]bool{}
	for _, m := range matches {
		ids[m.ID] = true
	}
	if !ids[eligible.ID] {
		t.Errorf("eligible match missing: %+v", matches)
	}
	var sawReplacement bool
	for _, m := range matches {
		if m.TopicKey == "superseded" && m.ID != supersededOld.ID {
			sawReplacement = true
		}
	}
	if !sawReplacement {
		t.Errorf("the revised replacement is missing from search: %+v", matches)
	}
	for _, excluded := range []AiMemoryItem{conflictA, conflictB, expired, future, pending, rejected, supersededOld, deletable, bobPrivate} {
		if ids[excluded.ID] {
			t.Errorf("%s (%q) surfaced despite exclusion (status %q)", excluded.ID, excluded.TopicKey, excluded.Status)
		}
	}

	// The conflicting pair IS flagged for review (derived state).
	list, err := w.store.ListMemory(ctx, w.alice, 50)
	if err != nil {
		t.Fatal(err)
	}
	flagged := 0
	for _, it := range list {
		if it.TopicKey == "conflict" && it.Conflicting {
			flagged++
		}
	}
	if flagged != 2 {
		t.Errorf("conflicting pair flagged = %d, want 2 (surfaced, never silently resolved)", flagged)
	}
	// Resolving the conflict by rejecting one row: the other stands,
	// unflagged, and becomes searchable.
	if _, err := w.store.RejectMemory(ctx, w.alice, conflictA.ID, "rj-conflict", now); err != nil {
		t.Fatal(err)
	}
	survivor, err := w.store.GetMemory(ctx, w.alice, conflictB.ID)
	if err != nil {
		t.Fatal(err)
	}
	if survivor.Conflicting {
		t.Errorf("survivor of the resolved conflict is still flagged")
	}
	survivorSearch, _, err := w.store.SearchMemory(ctx, w.alice, "needle claim two", 20, now)
	if err != nil {
		t.Fatal(err)
	}
	var survivorSearchable bool
	for _, m := range survivorSearch {
		if m.ID == conflictB.ID {
			survivorSearchable = true
		}
	}
	if !survivorSearchable {
		t.Errorf("resolved survivor is not searchable: %+v", survivorSearch)
	}

	// The truncation basis: total counts the prefiltered matches, the
	// page is bounded.
	if _, total, err := w.store.SearchMemory(ctx, w.alice, "needle", 1, now); err != nil {
		t.Fatal(err)
	} else if total != 3 { // eligible + replacement + resolved survivor
		t.Errorf("total with limit=1 = %d, want 3 (the honest truncation basis)", total)
	}
	bounded, _, err := w.store.SearchMemory(ctx, w.alice, "needle", 1, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(bounded) != 1 {
		t.Errorf("bounded page = %d, want 1", len(bounded))
	}

	// Limit clamping: an out-of-range limit falls back to the default,
	// never an unbounded page.
	clamped, _, err := w.store.SearchMemory(ctx, w.alice, "needle", 0, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(clamped) > memorySearchDefaultLimit {
		t.Errorf("clamped page = %d, want <= %d", len(clamped), memorySearchDefaultLimit)
	}

	// An empty/whitespace query matches nothing (no FTS expression).
	if none, total, err := w.store.SearchMemory(ctx, w.alice, "   ", 20, now); err != nil {
		t.Fatal(err)
	} else if total != 0 || len(none) != 0 {
		t.Errorf("empty query = %d/%d, want 0/0", len(none), total)
	}

	// Deterministic ties: two live rows with IDENTICAL statements share
	// the same bm25 score — the id tiebreak must order them stably.
	tieA := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "tie-a", Kind: MemoryKindFact, Statement: "identical tie phrase",
	})
	tieB := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "tie-b", Kind: MemoryKindFact, Statement: "identical tie phrase",
	})
	first, _, err := w.store.SearchMemory(ctx, w.alice, "tie", 20, now)
	if err != nil {
		t.Fatal(err)
	}
	second, _, err := w.store.SearchMemory(ctx, w.alice, "tie", 20, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) < 2 {
		t.Fatalf("tie search returned %d matches, want >= 2", len(first))
	}
	for i := range first {
		if first[i].ID != second[i].ID {
			t.Fatalf("tie ordering unstable at %d: %q vs %q", i, first[i].ID, second[i].ID)
		}
	}
	var tieAIdx, tieBIdx = -1, -1
	for i, m := range first {
		if m.ID == tieA.ID {
			tieAIdx = i
		}
		if m.ID == tieB.ID {
			tieBIdx = i
		}
	}
	if tieAIdx >= 0 && tieBIdx >= 0 && tieA.ID > tieB.ID && tieAIdx < tieBIdx {
		t.Errorf("bm25 tie not broken by id ASC: %q at %d before %q at %d", tieA.ID, tieAIdx, tieB.ID, tieBIdx)
	}
}

// ---------- the injected block: bounded, deterministic, excluded ----------

func TestMemoryBlockBound(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	base := w.Now()

	// Twelve live items at distinct recording times: the block is
	// BOUNDED (MemoryBlockLimit) and keeps the most recent.
	var statements []string
	for i := 0; i < MemoryBlockLimit+2; i++ {
		stmt := "item-number-" + string(rune('a'+i))
		statements = append(statements, stmt)
		mustMemoryCreate(t, w, w.alice, MemoryItemInput{
			// A UNIQUE topic per item: same-topic live rows conflict and
			// would be excluded from the block.
			TopicKey: "bulk-" + stmt, Kind: MemoryKindFact, Statement: stmt,
		})
		// Distinct recorded_at: bump the store clock per item.
		w.SetNow(base.Add(time.Duration(i) * time.Minute))
	}

	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != MemoryBlockLimit {
		t.Fatalf("block = %d items, want %d (bounded)", len(block), MemoryBlockLimit)
	}
	// Deterministic order: recorded_at DESC — the newest first.
	if block[0].Statement != statements[MemoryBlockLimit+1] {
		t.Errorf("block head = %q, want the newest %q", block[0].Statement, statements[MemoryBlockLimit+1])
	}
	if block[MemoryBlockLimit-1].Statement != statements[2] {
		t.Errorf("block tail = %q, want %q (the oldest kept)", block[MemoryBlockLimit-1].Statement, statements[2])
	}
	seen := map[string]bool{}
	for _, it := range block {
		if seen[it.Statement] {
			t.Errorf("duplicate item in block: %q", it.Statement)
		}
		seen[it.Statement] = true
	}

	// Validity-window exclusions: expired and not-yet-valid items never
	// enter the block.
	mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "block-expired", Kind: MemoryKindFact, Statement: "expired block item",
		ValidUntil: timeAt(base, -time.Hour),
	})
	mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "block-future", Kind: MemoryKindFact, Statement: "future block item",
		ValidFrom: timeAt(base, time.Hour),
	})
	withWindows, err := w.store.MemoryBlockItems(ctx, w.alice, base)
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range withWindows {
		if it.TopicKey == "block-expired" || it.TopicKey == "block-future" {
			t.Errorf("%q entered the block despite its validity window", it.TopicKey)
		}
	}
}

func TestMemoryBlockOriginOrder(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// User-declared BEFORE inferred (the origin ordering guard): three
	// asserted items plus one live inferred row (flipped via raw SQL —
	// a live inferred row is unreachable through the store paths today,
	// approval always yields user_declared, but the invariant is
	// pinned). All four fit under the bound, so the order is observable.
	var userIDs []string
	for i := 0; i < 3; i++ {
		item := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
			TopicKey: "order-user-" + string(rune('0'+i)), Kind: MemoryKindFact,
			Statement: "user-declared item",
		})
		userIDs = append(userIDs, item.ID)
		w.SetNow(w.Now().Add(time.Minute))
	}
	inferred := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "order-inferred", Kind: MemoryKindFact, Statement: "inferred live item",
	})
	w.SetNow(w.Now().Add(time.Minute))
	if _, err := w.db.ExecContext(ctx,
		`UPDATE ai_memory_items SET origin='ai_inferred' WHERE id=?`, inferred.ID); err != nil {
		t.Fatal(err)
	}

	block, err := w.store.MemoryBlockItems(ctx, w.alice, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(block) != 4 {
		t.Fatalf("block = %d items, want 4", len(block))
	}
	var inferredIdx = -1
	for i, it := range block {
		if it.ID == inferred.ID {
			inferredIdx = i
		}
	}
	if inferredIdx != 3 {
		t.Errorf("inferred item at %d, want LAST (user-declared first, asserted before suggested)", inferredIdx)
	}
	for _, id := range userIDs {
		var found bool
		for _, it := range block {
			if it.ID == id {
				found = true
			}
		}
		if !found {
			t.Errorf("user-declared item %q dropped out of the block", id)
		}
	}
}

// ---------- the snapshot revalidation batch ----------

func TestMemoryGetMemoryItemsMarkers(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	now := w.Now()

	live := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "marker-live", Kind: MemoryKindFact, Statement: "marker live",
	})
	deletedItem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "marker-deleted", Kind: MemoryKindFact, Statement: "marker deleted",
	})
	if _, err := w.store.DeleteMemory(ctx, w.alice, deletedItem.ID, "dl-marker", now); err != nil {
		t.Fatal(err)
	}
	supersededOld := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "marker-super", Kind: MemoryKindFact, Statement: "marker superseded old",
	})
	if _, err := w.store.ReviseMemory(ctx, w.alice, supersededOld.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "marker superseded new",
	}, "rv-marker", now); err != nil {
		t.Fatal(err)
	}
	bobPrivate := mustMemoryCreate(t, w, w.bob, MemoryItemInput{
		TopicKey: "marker-bob", Kind: MemoryKindFact, Statement: "marker bob private",
	})

	// Markers INCLUDED (revalidation needs the precise reason), hidden
	// scope applied (bob's private is missing for alice).
	got, err := w.store.GetMemoryItems(ctx, w.alice, []string{
		live.ID, deletedItem.ID, supersededOld.ID, bobPrivate.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("batch = %d items, want 3 (bob's private hidden)", len(got))
	}
	if got[live.ID].Status != MemoryStatusLive {
		t.Errorf("live marker = %q", got[live.ID].Status)
	}
	if got[deletedItem.ID].Status != MemoryStatusDeleted {
		t.Errorf("deleted marker = %q, want deleted (the fail-closed reason)", got[deletedItem.ID].Status)
	}
	if got[supersededOld.ID].Status != MemoryStatusSuperseded {
		t.Errorf("superseded marker = %q, want superseded", got[supersededOld.ID].Status)
	}
	if _, ok := got[bobPrivate.ID]; ok {
		t.Errorf("bob's private item leaked into alice's batch")
	}

	// The empty batch is a no-op.
	empty, err := w.store.GetMemoryItems(ctx, w.alice, nil)
	if err != nil || len(empty) != 0 {
		t.Errorf("empty batch = %v/%v, want empty/nil", empty, err)
	}
}

// ---------- the FTS query expression (unit) ----------

func TestMemoryFtsExpression(t *testing.T) {
	if expr, ok := memoryFtsExpression("   "); ok || expr != "" {
		t.Errorf("empty query = %q/%v, want ''/false", expr, ok)
	}
	if expr, ok := memoryFtsExpression("olive oil"); !ok || expr != `"olive" OR "oil"` {
		t.Errorf("two tokens = %q/%v, want the OR'd quoted expression", expr, ok)
	}
	if expr, ok := memoryFtsExpression(`a"b`); !ok || expr != `"a""b"` {
		t.Errorf("embedded quote = %q/%v, want the doubled-quote escape", expr, ok)
	}
	// FTS operators inside a token stay inert (quoted).
	if expr, ok := memoryFtsExpression("NOT OR x"); !ok || expr != `"NOT" OR "OR" OR "x"` {
		t.Errorf("operator tokens = %q/%v, want them quoted", expr, ok)
	}
}

// ---------- the full lifecycle audit ----------

func TestMemoryAuditPayloadFree(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	now := w.Now()
	runID, _ := seedMemoryRun(t, w, w.alice)

	captured := mustMemoryCapture(t, w, w.alice, runID, "cap-audit", MemoryItemInput{
		TopicKey: "audit", Kind: MemoryKindFact, Statement: "audit lifecycle",
	})
	approved, err := w.store.ApproveMemory(ctx, w.alice, captured.ID, "ap-audit", now)
	if err != nil {
		t.Fatal(err)
	}
	revised, err := w.store.ReviseMemory(ctx, w.alice, approved.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "audit lifecycle revised",
	}, "rv-audit", now)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.store.SearchMemory(ctx, w.alice, "audit", 20, now); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.DeleteMemory(ctx, w.alice, revised.ID, "dl-audit", now); err != nil {
		t.Fatal(err)
	}

	for _, op := range []string{
		harnessMemoryCaptureOperation, harnessMemoryApproveOperation,
		harnessMemoryReviseOperation, harnessMemoryDeleteOperation,
		"ai.memory.search",
	} {
		if n := auditCount(t, w, op); n != 1 {
			t.Errorf("audit rows for %s = %d, want 1", op, n)
		}
	}
	// Payload-free: the audit rows carry no statement text (commitAuditTx
	// stamps details '{}' — the search happened, never its content).
	var payloads int
	err = w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM audit_events
		WHERE event_type IN ('ai.memory.capture','ai.memory.approve','ai.memory.revise','ai.memory.delete','ai.memory.search')
		  AND details != '{}'`).Scan(&payloads)
	if err != nil {
		t.Fatal(err)
	}
	if payloads != 0 {
		t.Errorf("memory audit rows carrying payloads = %d, want 0", payloads)
	}
}
