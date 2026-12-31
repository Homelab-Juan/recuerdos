// compaction_store_test.go — the compaction checkpoint plane's acceptance
// tests (ADR 0032 D5; TESTING_STRATEGY §2.1): the atomic head CAS
// (success, stale-head rejection preserving the prior, concurrent
// attempts one winner), the source-range/monotonic + digest/shape
// validation, the immutable payload, principal isolation (hidden ≡
// missing), ValidateCheckpointSources across every ref plane, the
// whole-checkpoint + descendant invalidation cascade, the guarded
// precise entry redaction and the "invalidated never active" rule.
// The deletion/redaction/memory HOOKS live in compaction_invalidation_test.go.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"

	"recuerdos/internal/training"
)

// ---------- compaction test world helpers ----------

func mustCompactionConv(t *testing.T, w *harnessWorld, p training.Principal, title string) string {
	t.Helper()
	conv, err := w.store.CreateConversation(context.Background(), p, title, w.Now())
	if err != nil {
		t.Fatalf("create conversation: %v", err)
	}
	return conv.ID
}

// mustCompactionMessages appends n user/assistant transcript lines (seq
// 1..n) — the compaction plane's source scale.
func mustCompactionMessages(t *testing.T, w *harnessWorld, p training.Principal, convID string, n int) []AiMessage {
	t.Helper()
	out := make([]AiMessage, 0, n)
	for i := 1; i <= n; i++ {
		role := "user"
		if i%2 == 0 {
			role = "assistant"
		}
		msg, err := w.store.CreateMessage(context.Background(), p, convID, role,
			fmt.Sprintf("message %d of %d", i, n), nil, nil, w.Now())
		if err != nil {
			t.Fatalf("create message %d: %v", i, err)
		}
		out = append(out, msg)
	}
	return out
}

func compEntry(id, category, text string, refs ...CompactionSourceRef) CompactionEntry {
	return CompactionEntry{ID: id, Category: category, Text: text, Provenance: refs}
}

func compactionMsgRef(msg AiMessage) CompactionSourceRef {
	return CompactionSourceRef{
		Kind: CompactionSourceMessage, ID: msg.ID,
		Hash: contentHash(msg.Content), ConversationID: msg.ConversationID,
		MessageSeq: msg.Seq,
	}
}

func mustCompactionCheckpoint(t *testing.T, w *harnessWorld, p training.Principal,
	convID, expectedHead string, start, end int, entries ...CompactionEntry) CompactionCheckpoint {
	t.Helper()
	in := CreateCheckpointInput{
		ConversationID:       convID,
		ExpectedHeadID:       expectedHead,
		SourceStartSeq:       start,
		SourceEndSeq:         end,
		SourceDigest:         fmt.Sprintf("digest/%s/%d/%d", convID, start, end),
		SummarySchemaVersion: CompactionSummarySchemaVersionV1,
		EstimatorVersion:     "estimator-v1",
		Provider:             "fake-tool-loop",
		Model:                "fake-model",
		ShimID:               "fake-shim",
		ShimVersion:          "1.0.0",
		Summary:              json.RawMessage(`{"summary":"derived"}`),
		Entries:              entries,
		SummaryTokens:        10,
		SourceTokens:         20,
	}
	ck, err := w.store.CreateCheckpoint(context.Background(), p, in, w.Now())
	if err != nil {
		t.Fatalf("create checkpoint [%d,%d) expected head %q: %v", start, end, expectedHead, err)
	}
	return ck
}

// seedToolCall inserts one run + one tool-call row (the tool_result
// provenance plane's source) with the given result payload.
func seedToolCall(t *testing.T, w *harnessWorld, p training.Principal, convID, userMsgID, result string) string {
	t.Helper()
	runID := newID()
	ctx := context.Background()
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_runs (id, household_id, owner_user_id, conversation_id,
			user_message_id, status, last_seq, created_at, updated_at)
		VALUES (?,?,?,?,?, 'completed', 1, ?, ?)`,
		runID, p.HouseholdID, p.UserID, convID, userMsgID, fmtTime(w.Now()), fmtTime(w.Now())); err != nil {
		t.Fatalf("seed run: %v", err)
	}
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_tool_calls (run_id, household_id, owner_user_id, seq,
			tool_name, args, result, status, created_at, updated_at)
		VALUES (?,?,?,1,'finance.query','{}',?,'ok',?,?)`,
		runID, p.HouseholdID, p.UserID, result, fmtTime(w.Now()), fmtTime(w.Now())); err != nil {
		t.Fatalf("seed tool call: %v", err)
	}
	return runID
}

func countCompactionRows(t *testing.T, w *harnessWorld, convID string) map[string]int {
	t.Helper()
	out := map[string]int{}
	for _, table := range []string{"ai_compaction_checkpoints", "ai_compaction_entries", "ai_compaction_provenance", "ai_compaction_head"} {
		var n int
		if err := w.db.QueryRowContext(context.Background(),
			"SELECT COUNT(*) FROM "+table+" WHERE conversation_id=?", convID).Scan(&n); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		out[table] = n
	}
	return out
}

// ---------- the CAS ----------

func TestCompactionCheckpointCASLifecycle(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "cas")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 4)

	// No head yet: the active read is the honest missing.
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active without a head = %v, want ErrCheckpointNotFound", err)
	}

	// The root CAS ("" = no head expected) lands sequence 1, no parent.
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "goal", compactionMsgRef(msgs[0])))
	if c1.Sequence != 1 || c1.ParentCheckpointID != "" {
		t.Fatalf("root = seq %d parent %q, want 1/\"\"", c1.Sequence, c1.ParentCheckpointID)
	}
	if c1.ConversationID != conv || c1.SummarySchemaVersion != CompactionSummarySchemaVersionV1 {
		t.Fatalf("root metadata wrong: %+v", c1)
	}
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != c1.ID {
		t.Fatalf("active after root = %+v/%v, want %s", active, err, c1.ID)
	}

	// The child CAS against the head: sequence + 1, parent = head, the
	// head moves atomically.
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e1", CompactionCategoryObjective, "goal v2", compactionMsgRef(msgs[2])))
	if c2.Sequence != 2 || c2.ParentCheckpointID != c1.ID {
		t.Fatalf("child = seq %d parent %q, want 2/%s", c2.Sequence, c2.ParentCheckpointID, c1.ID)
	}
	active, err = w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != c2.ID {
		t.Fatalf("active after child = %+v/%v, want %s", active, err, c2.ID)
	}

	// The STALE head: CAS against c1 again — the conflict, and the
	// prior head stays intact (no orphan row, head unmoved).
	stale := CreateCheckpointInput{
		ConversationID: conv, ExpectedHeadID: c1.ID,
		SourceStartSeq: 3, SourceEndSeq: 6,
		SourceDigest: "digest/stale", SummarySchemaVersion: CompactionSummarySchemaVersionV1,
		Entries: []CompactionEntry{compEntry("e9", CompactionCategoryDecision, "late", compactionMsgRef(msgs[3]))},
	}
	if _, err := w.store.CreateCheckpoint(ctx, w.alice, stale, w.Now()); !errors.Is(err, ErrCheckpointConflict) {
		t.Fatalf("stale head = %v, want ErrCheckpointConflict", err)
	}
	active, err = w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != c2.ID {
		t.Fatalf("active after stale CAS = %+v/%v, want %s (the prior head intact)", active, err, c2.ID)
	}
	list, err := w.store.ListCheckpoints(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("list length = %d, want 2 (the failed create left no row)", len(list))
	}

	// A create expecting NO head while a head exists is the same stale
	// shape (the attempt never read the head).
	noExpected := stale
	noExpected.ExpectedHeadID = ""
	if _, err := w.store.CreateCheckpoint(ctx, w.alice, noExpected, w.Now()); !errors.Is(err, ErrCheckpointConflict) {
		t.Fatalf("missing expected head = %v, want ErrCheckpointConflict", err)
	}
}

func TestCompactionConcurrentCreate(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "race")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 6)

	race := func(expectedHead string, start, end int) (winner CompactionCheckpoint, loseErr error) {
		var got [2]CompactionCheckpoint
		var errs [2]error
		var wg sync.WaitGroup
		for i := 0; i < 2; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				in := CreateCheckpointInput{
					ConversationID:       conv,
					ExpectedHeadID:       expectedHead,
					SourceStartSeq:       start,
					SourceEndSeq:         end,
					SourceDigest:         fmt.Sprintf("digest/race-%d", i),
					SummarySchemaVersion: CompactionSummarySchemaVersionV1,
					Entries:              []CompactionEntry{compEntry("e1", CompactionCategoryObjective, "goal", compactionMsgRef(msgs[0]))},
				}
				got[i], errs[i] = w.store.CreateCheckpoint(ctx, w.alice, in, w.Now())
			}(i)
		}
		wg.Wait()
		switch {
		case errs[0] == nil && errs[1] == nil:
			return got[0], fmt.Errorf("test bug: both goroutines won")
		case errs[0] == nil:
			return got[0], errs[1]
		case errs[1] == nil:
			return got[1], errs[0]
		default:
			return got[0], fmt.Errorf("test bug: both goroutines lost: %v / %v", errs[0], errs[1])
		}
	}

	// Two goroutines race for the ROOT head: exactly one wins, the
	// loser gets the conflict; one checkpoint row exists, the head is
	// the winner's.
	winner, loseErr := race("", 1, 3)
	if !errors.Is(loseErr, ErrCheckpointConflict) {
		t.Fatalf("loser = %v, want ErrCheckpointConflict", loseErr)
	}
	list, err := w.store.ListCheckpoints(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != winner.ID {
		t.Fatalf("after root race = %d rows, want the winner only", len(list))
	}
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != winner.ID {
		t.Fatalf("head after race = %+v/%v, want the winner", active, err)
	}

	// Two goroutines race against the SAME head: one wins (sequence + 1),
	// one conflicts; the loser leaves no row and the head is the winner's.
	winner2, loseErr2 := race(winner.ID, 3, 5)
	if !errors.Is(loseErr2, ErrCheckpointConflict) {
		t.Fatalf("loser = %v, want ErrCheckpointConflict", loseErr2)
	}
	if winner2.Sequence != 2 || winner2.ParentCheckpointID != winner.ID {
		t.Fatalf("winner2 = seq %d parent %q, want 2/%s", winner2.Sequence, winner2.ParentCheckpointID, winner.ID)
	}
	active, err = w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != winner2.ID {
		t.Fatalf("head after race = %+v/%v, want winner2", active, err)
	}
	list, err = w.store.ListCheckpoints(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("list length = %d, want 2 (the loser left no row)", len(list))
	}
}

// ---------- range / digest / shape validation ----------

func TestCompactionCheckpointRangeAndShapeValidation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "ranges")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 6)
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "goal", compactionMsgRef(msgs[0])))

	base := func() CreateCheckpointInput {
		return CreateCheckpointInput{
			ConversationID: conv, ExpectedHeadID: c1.ID,
			SourceStartSeq: 3, SourceEndSeq: 5,
			SourceDigest:         "digest/ok",
			SummarySchemaVersion: CompactionSummarySchemaVersionV1,
			Entries:              []CompactionEntry{compEntry("e1", CompactionCategoryObjective, "goal v2", compactionMsgRef(msgs[2]))},
		}
	}
	try := func(mutate func(*CreateCheckpointInput)) error {
		in := base()
		mutate(&in)
		_, err := w.store.CreateCheckpoint(ctx, w.alice, in, w.Now())
		return err
	}

	// The monotonic-range rule: the child EXTENDS the head's coverage —
	// a gap (start past the head's end) and a non-extension (end <= the
	// head's end) are conflicts; the overlap extension is valid.
	if err := try(func(in *CreateCheckpointInput) { in.SourceStartSeq, in.SourceEndSeq = 4, 6 }); !errors.Is(err, ErrCheckpointConflict) {
		t.Errorf("gap range = %v, want ErrCheckpointConflict", err)
	}
	if err := try(func(in *CreateCheckpointInput) { in.SourceStartSeq, in.SourceEndSeq = 2, 3 }); !errors.Is(err, ErrCheckpointConflict) {
		t.Errorf("non-extending range = %v, want ErrCheckpointConflict", err)
	}
	if err := try(func(in *CreateCheckpointInput) {}); err != nil {
		t.Errorf("contiguous extension = %v, want success", err)
	}

	// The shape gate: the digest and the schema version are required;
	// the source range is well-formed; the entries are bounded
	// vocabulary with their own provenance.
	shapeCases := []struct {
		name    string
		mutate  func(*CreateCheckpointInput)
		wantErr error
	}{
		{"empty digest", func(in *CreateCheckpointInput) { in.SourceDigest = "  " }, ErrValidation},
		{"empty schema version", func(in *CreateCheckpointInput) { in.SummarySchemaVersion = "" }, ErrValidation},
		{"start < 1", func(in *CreateCheckpointInput) { in.SourceStartSeq, in.SourceEndSeq = 0, 2 }, ErrValidation},
		{"empty range", func(in *CreateCheckpointInput) { in.SourceStartSeq, in.SourceEndSeq = 3, 3 }, ErrValidation},
		{"negative tokens", func(in *CreateCheckpointInput) { in.SummaryTokens = -1 }, ErrValidation},
		{"no entries", func(in *CreateCheckpointInput) { in.Entries = nil }, ErrValidation},
		{"unknown category", func(in *CreateCheckpointInput) { in.Entries[0].Category = "vibes" }, ErrValidation},
		{"empty entry text", func(in *CreateCheckpointInput) { in.Entries[0].Text = " " }, ErrValidation},
		{"duplicate entry ids", func(in *CreateCheckpointInput) {
			in.Entries = append(in.Entries, compEntry("e1", CompactionCategoryDecision, "dup", compactionMsgRef(msgs[3])))
		}, ErrValidation},
		{"entry without provenance", func(in *CreateCheckpointInput) {
			in.Entries = []CompactionEntry{{ID: "e1", Category: CompactionCategoryObjective, Text: "x"}}
		}, ErrValidation},
		{"unknown ref kind", func(in *CreateCheckpointInput) {
			in.Entries[0].Provenance = []CompactionSourceRef{{Kind: "dream", ID: "x"}}
		}, ErrValidation},
		{"empty ref id", func(in *CreateCheckpointInput) {
			in.Entries[0].Provenance = []CompactionSourceRef{{Kind: CompactionSourceMessage, ID: " "}}
		}, ErrValidation},
		{"invalid summary JSON", func(in *CreateCheckpointInput) { in.Summary = json.RawMessage(`{oops`) }, ErrValidation},
	}
	for _, tc := range shapeCases {
		if err := try(tc.mutate); !errors.Is(err, tc.wantErr) {
			t.Errorf("%s = %v, want %v", tc.name, err, tc.wantErr)
		}
	}

	// The failed creates left the head intact (the last success above is
	// sequence 2; every shape case after it conflicted or validated
	// against it — the head never moved).
	head, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if head.Sequence != 2 {
		t.Fatalf("head sequence = %d, want 2 (the failed creates preserved it)", head.Sequence)
	}
	_ = msgs
}

// ---------- immutability + principal isolation ----------

func TestCompactionCheckpointImmutablePayload(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "immutable")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 4)
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "goal v1", compactionMsgRef(msgs[0])))
	_ = mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e1", CompactionCategoryObjective, "goal v2", compactionMsgRef(msgs[2])))

	// The parent's payload is immutable: a child never mutates it — the
	// entries, the summary, the lineage and the sequence all stand.
	reloaded, err := w.store.GetCheckpoint(ctx, w.alice, c1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.Sequence != 1 || reloaded.ParentCheckpointID != "" {
		t.Fatalf("parent = seq %d parent %q, want 1/\"\"", reloaded.Sequence, reloaded.ParentCheckpointID)
	}
	if len(reloaded.Entries) != 1 || reloaded.Entries[0].Text != "goal v1" || reloaded.Entries[0].Redacted {
		t.Fatalf("parent entries mutated: %+v", reloaded.Entries)
	}
	if string(reloaded.Summary) != `{"summary":"derived"}` {
		t.Fatalf("parent summary mutated: %s", reloaded.Summary)
	}
	// The metadata list never carries the payload (GetCheckpoint does).
	list, err := w.store.ListCheckpoints(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("list = %d, want 2", len(list))
	}
	for _, ck := range list {
		if ck.ID == c1.ID && len(ck.Entries) != 0 {
			t.Fatalf("ListCheckpoints carried entries for %s", c1.ID)
		}
	}
}

func TestCompactionCheckpointPrincipalIsolation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	convA := mustCompactionConv(t, w, w.alice, "alice's")
	msgsA := mustCompactionMessages(t, w, w.alice, convA, 2)
	c1 := mustCompactionCheckpoint(t, w, w.alice, convA, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "alice's goal", compactionMsgRef(msgsA[0])))

	convB := mustCompactionConv(t, w, w.bob, "bob's")
	msgsB := mustCompactionMessages(t, w, w.bob, convB, 2)
	mustCompactionCheckpoint(t, w, w.bob, convB, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "bob's goal", compactionMsgRef(msgsB[0])))

	// Bob over Alice's plane: hidden ≡ missing on every read and the
	// invalidation door too (no clobbering through the scope).
	if _, err := w.store.GetActiveCheckpoint(ctx, w.bob, convA); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("bob active over alice's conversation = %v, want ErrConversationNotFound", err)
	}
	if _, err := w.store.ListCheckpoints(ctx, w.bob, convA); !errors.Is(err, ErrConversationNotFound) {
		t.Errorf("bob list over alice's conversation = %v, want ErrConversationNotFound", err)
	}
	if _, err := w.store.GetCheckpoint(ctx, w.bob, c1.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("bob get alice's checkpoint = %v, want ErrCheckpointNotFound", err)
	}
	if _, err := w.store.ValidateCheckpointSources(ctx, w.bob, c1.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("bob validate alice's checkpoint = %v, want ErrCheckpointNotFound", err)
	}
	if err := w.store.InvalidateCheckpoint(ctx, w.bob, c1.ID, "x", w.Now()); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("bob invalidate alice's checkpoint = %v, want ErrCheckpointNotFound", err)
	}
	if err := w.store.RedactCheckpointEntry(ctx, w.bob, c1.ID, "e1", w.Now()); !errors.Is(err, ErrCheckpointNotFound) {
		t.Errorf("bob redact alice's entry = %v, want ErrCheckpointNotFound", err)
	}

	// Alice's plane is untouched by Bob's reads; Bob's own works.
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, convA)
	if err != nil || active.ID != c1.ID {
		t.Fatalf("alice active = %+v/%v, want %s", active, err, c1.ID)
	}
	bobActive, err := w.store.GetActiveCheckpoint(ctx, w.bob, convB)
	if err != nil {
		t.Fatalf("bob active over his own: %v", err)
	}
	if bobActive.ConversationID != convB {
		t.Fatalf("bob active conversation = %q, want %q", bobActive.ConversationID, convB)
	}
}

// ---------- source validation ----------

func TestCompactionValidateCheckpointSources(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "validate")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 3) // m1, m2 live; m3 redacted below

	// Redact m3 through the RAW marker (no propagation here — this test
	// is the validator's, not the hook's).
	if _, err := w.db.ExecContext(ctx, `UPDATE ai_messages SET redacted=1 WHERE id=?`, msgs[2].ID); err != nil {
		t.Fatal(err)
	}
	runOK := seedToolCall(t, w, w.alice, conv, msgs[0].ID, `{"answer":42}`)
	runPurged := seedToolCall(t, w, w.alice, conv, msgs[0].ID, ``)
	var claimID string
	if err := w.db.QueryRowContext(ctx, `SELECT id FROM ai_evidence_claims LIMIT 1`).Scan(&claimID); err != nil {
		t.Fatal(err)
	}
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})

	ck := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 4,
		compEntry("e-msg", CompactionCategoryObjective, "ok", compactionMsgRef(msgs[0])),
		compEntry("e-hash", CompactionCategoryDecision, "hash mismatch",
			CompactionSourceRef{Kind: CompactionSourceMessage, ID: msgs[0].ID, Hash: "deadbeef"}),
		compEntry("e-ghost", CompactionCategoryUnresolved, "missing",
			CompactionSourceRef{Kind: CompactionSourceMessage, ID: "ghost"}),
		compEntry("e-redacted", CompactionCategoryCurrentState, "redacted source",
			CompactionSourceRef{Kind: CompactionSourceMessage, ID: msgs[2].ID}),
		compEntry("e-tool-ok", CompactionCategoryEvidence, "tool",
			CompactionSourceRef{Kind: CompactionSourceToolResult, ID: runOK + ":1"}),
		compEntry("e-tool-purged", CompactionCategoryEvidence, "purged tool",
			CompactionSourceRef{Kind: CompactionSourceToolResult, ID: runPurged + ":1"}),
		compEntry("e-evidence", CompactionCategoryEvidence, "kb source",
			CompactionSourceRef{Kind: CompactionSourceEvidence, ID: "Rubak2005"}),
		compEntry("e-claim", CompactionCategoryEvidence, "kb claim",
			CompactionSourceRef{Kind: CompactionSourceEvidence, ID: claimID}),
		compEntry("e-evidence-bad", CompactionCategoryUncertainty, "invented",
			CompactionSourceRef{Kind: CompactionSourceEvidence, ID: "NoSuchSource"}),
		compEntry("e-memory", CompactionCategoryPreference, "memory",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID, Hash: contentHash("trains every tuesday")}),
		compEntry("e-record", CompactionCategoryEntity, "domain record",
			CompactionSourceRef{Kind: CompactionSourceRecord, ID: "finance:account-1"}),
	)

	problems, err := w.store.ValidateCheckpointSources(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Expected gone: hash mismatch, ghost, redacted, purged tool,
	// invented evidence. Everything else resolves (the record kind is
	// shape-only — the documented domain-plane gap).
	wantReasons := map[string]bool{
		"message hash mismatch": true, "message not found": true,
		"message redacted": true, "tool result purged": true,
		"evidence not found": true,
	}
	if len(problems) != 5 {
		t.Fatalf("problems = %+v, want 5", problems)
	}
	for _, p := range problems {
		if !wantReasons[p.Reason] {
			t.Errorf("unexpected problem reason %q (%s:%s)", p.Reason, p.EntryID, p.Ref.ID)
		}
		if p.CheckpointID != ck.ID {
			t.Errorf("problem checkpoint = %q, want %q", p.CheckpointID, ck.ID)
		}
	}

	// The memory plane's supersession: revise the item — the old revision
	// is superseded (gone), and the checkpoint's memory ref now fails.
	if _, err := w.store.ReviseMemory(ctx, w.alice, mem.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "trains every wednesday",
	}, "rv-validate", w.Now()); err != nil {
		t.Fatal(err)
	}
	problems, err = w.store.ValidateCheckpointSources(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 6 {
		t.Fatalf("problems after revise = %d (%+v), want 6", len(problems), problems)
	}
	found := false
	for _, p := range problems {
		if p.EntryID == "e-memory" && p.Reason == "memory superseded" {
			found = true
		}
	}
	if !found {
		t.Fatalf("memory supersession not reported: %+v", problems)
	}
}

// ---------- invalidation cascade ----------

func TestCompactionInvalidateCheckpointCascade(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "cascade")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 8)
	e := func(id, text string, msg AiMessage) CompactionEntry {
		return compEntry(id, CompactionCategoryObjective, text, compactionMsgRef(msg))
	}
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3, e("e1", "goal v1", msgs[0]))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5, e("e1", "goal v2", msgs[2]))
	mustCompactionCheckpoint(t, w, w.alice, conv, c2.ID, 5, 7, e("e1", "goal v3", msgs[4]))

	if err := w.store.InvalidateCheckpoint(ctx, w.alice, c1.ID, "source deleted", w.Now()); err != nil {
		t.Fatal(err)
	}

	// ALL descendants invalidated + purged; the head cleared. The list
	// carries all three (the rows are the record) — c1, c2 AND the
	// grandchild.
	list, err := w.store.ListCheckpoints(ctx, w.alice, conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("list = %d, want 3 (the rows are the record)", len(list))
	}
	for _, ck := range list {
		if ck.InvalidatedAt == nil || !ck.Redacted || ck.InvalidationReason != "source deleted" {
			t.Errorf("checkpoint %s not invalidated: %+v", ck.ID, ck)
		}
		// The token counts are accounting metadata — they survive.
		if ck.SummaryTokens != 10 || ck.SourceTokens != 20 {
			t.Errorf("checkpoint %s token counts purged: %d/%d", ck.ID, ck.SummaryTokens, ck.SourceTokens)
		}
	}
	full, err := w.store.GetCheckpoint(ctx, w.alice, c1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if string(full.Summary) != "{}" {
		t.Errorf("summary not purged: %s", full.Summary)
	}
	for _, entry := range full.Entries {
		if entry.Text != "" || !entry.Redacted {
			t.Errorf("entry %s not purged: %+v", entry.ID, entry)
		}
		if len(entry.Provenance) == 0 {
			t.Errorf("entry %s lost its provenance record", entry.ID)
		}
	}
	// The invalidated checkpoint NEVER returns active.
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after cascade = %v, want ErrCheckpointNotFound", err)
	}

	// Idempotent: a second invalidation is a no-op — the recorded reason
	// stands.
	if err := w.store.InvalidateCheckpoint(ctx, w.alice, c1.ID, "another reason", w.Now()); err != nil {
		t.Fatalf("second invalidation = %v, want nil (idempotent)", err)
	}
	list, _ = w.store.ListCheckpoints(ctx, w.alice, conv)
	if list[0].InvalidationReason != "source deleted" {
		t.Errorf("reason overwritten: %q", list[0].InvalidationReason)
	}
	_ = msgs
}

func TestCompactionInvalidateNonHeadKeepsLineageReadable(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "non-head")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 6)
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "v1", compactionMsgRef(msgs[0])))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e1", CompactionCategoryObjective, "v2", compactionMsgRef(msgs[2])))

	// Invalidating the PARENT cascades to the head too (the chain is
	// linear) — and every row stays readable with its markers.
	if err := w.store.InvalidateCheckpoint(ctx, w.alice, c1.ID, "stale", w.Now()); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{c1.ID, c2.ID} {
		ck, err := w.store.GetCheckpoint(ctx, w.alice, id)
		if err != nil {
			t.Fatalf("get %s: %v", id, err)
		}
		if ck.InvalidatedAt == nil {
			t.Errorf("checkpoint %s not invalidated", id)
		}
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active = %v, want ErrCheckpointNotFound", err)
	}
}

// ---------- the guarded precise entry redaction ----------

func TestRedactCheckpointEntryGuards(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "precise")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 4)
	// Redact m1 through the RAW marker — the guard test drives the
	// redaction directly, not through RedactMessage's propagation.
	if _, err := w.db.ExecContext(ctx, `UPDATE ai_messages SET redacted=1 WHERE id=?`, msgs[0].ID); err != nil {
		t.Fatal(err)
	}

	// Guard 1: a still-resolving ref blocks the precise redaction
	// (residual content would linger).
	live := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e-live", CompactionCategoryObjective, "live source", compactionMsgRef(msgs[1])))
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, live.ID, "e-live", w.Now()); !errors.Is(err, ErrValidation) {
		t.Fatalf("redact over a live ref = %v, want ErrValidation", err)
	}

	// Guard 2: a live descendant carrying the entry id blocks it — the
	// whole-checkpoint invalidation is the honest fallback.
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, live.ID, 3, 5,
		compEntry("e1", CompactionCategoryObjective, "gone source", compactionMsgRef(msgs[0])))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 5, 7,
		compEntry("e1", CompactionCategoryObjective, "carried forward", compactionMsgRef(msgs[0])))
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, c1.ID, "e1", w.Now()); !errors.Is(err, ErrValidation) {
		t.Fatalf("redact with a dependent descendant = %v, want ErrValidation", err)
	}

	// Guard 3: an already-invalidated checkpoint has nothing to redact
	// precisely (the whole purge already ran).
	if err := w.store.InvalidateCheckpoint(ctx, w.alice, c2.ID, "gone", w.Now()); err != nil {
		t.Fatal(err)
	}
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, c2.ID, "e1", w.Now()); !errors.Is(err, ErrValidation) {
		t.Fatalf("redact over an invalidated checkpoint = %v, want ErrValidation", err)
	}

	// The unknown entry is a validation error too.
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, live.ID, "e-ghost", w.Now()); !errors.Is(err, ErrValidation) {
		t.Fatalf("redact over a missing entry = %v, want ErrValidation", err)
	}
}

// TestRedactCheckpointEntryPreciseSuccess is the success path of the
// precise entry redaction: EVERY ref gone + no dependent descendant →
// the entry's text purges with the marker, the checkpoint STAYS active
// (its other entries — and the head — stand).
func TestRedactCheckpointEntryPreciseSuccess(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "precise-success")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 4)
	// Redact m1 through the RAW marker (the guard test's posture: the
	// redaction precedes, the precise entry redaction follows).
	if _, err := w.db.ExecContext(ctx, `UPDATE ai_messages SET redacted=1 WHERE id=?`, msgs[0].ID); err != nil {
		t.Fatal(err)
	}
	solo := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e-solo", CompactionCategoryUncertainty, "also gone", compactionMsgRef(msgs[0])),
		compEntry("e-keep", CompactionCategoryObjective, "stays", compactionMsgRef(msgs[1])))
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, solo.ID, "e-solo", w.Now()); err != nil {
		t.Fatalf("precise redaction: %v", err)
	}
	full, err := w.store.GetCheckpoint(ctx, w.alice, solo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(full.Entries) != 2 {
		t.Fatalf("entries = %d, want 2", len(full.Entries))
	}
	byID := map[string]CompactionEntry{}
	for _, e := range full.Entries {
		byID[e.ID] = e
	}
	if e := byID["e-solo"]; e.Text != "" || !e.Redacted {
		t.Fatalf("e-solo not precisely redacted: %+v", e)
	}
	if len(byID["e-solo"].Provenance) == 0 {
		t.Fatalf("e-solo's provenance record left with the text")
	}
	if e := byID["e-keep"]; e.Text == "" || e.Redacted {
		t.Fatalf("e-keep collateral damage: %+v", e)
	}
	if full.InvalidatedAt != nil || full.Redacted {
		t.Fatalf("the checkpoint must stay live after a precise entry redaction: %+v", full)
	}
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != solo.ID {
		t.Fatalf("active after precise redaction = %+v/%v, want %s", active, err, solo.ID)
	}
	// Idempotent: redacting the same entry again is a no-op success.
	if err := w.store.RedactCheckpointEntry(ctx, w.alice, solo.ID, "e-solo", w.Now()); err != nil {
		t.Fatalf("second precise redaction = %v, want nil", err)
	}
}
