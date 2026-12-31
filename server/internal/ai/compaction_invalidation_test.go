// compaction_invalidation_test.go — the deletion/redaction/memory
// HOOKS over the compaction plane (ADR 0032 D5): RedactMessage's
// source-invalidation propagation (precise entry redaction vs the
// conservative whole-checkpoint + descendant invalidation), the
// conversation deletion's complete purge (checkpoints + entries +
// provenance + head in the SAME tx), the memory plane's
// revise/supersede/delete propagation through InvalidateMemorySource
// (the hook the memory_decisions.go paths own) and the standalone
// exported form. The store-level CAS/validation semantics live in
// compaction_store_test.go.
package ai

import (
	"context"
	"errors"
	"testing"
)

// ---------- RedactMessage's propagation ----------

func TestRedactMessagePropagatesPreciseEntryRedaction(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "redact-precise")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 4)

	// One checkpoint: e1 cites ONLY m1 (precise candidate), e2 cites
	// ONLY m2 (the untouched neighbour).
	ck := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 5,
		compEntry("e1", CompactionCategoryObjective, "from m1", compactionMsgRef(msgs[0])),
		compEntry("e2", CompactionCategoryDecision, "from m2", compactionMsgRef(msgs[1])),
	)

	// The message redaction propagates: e1's every ref is gone and no
	// descendant exists → PRECISE entry redaction; the checkpoint stays
	// active for e2.
	if err := w.store.RedactMessage(ctx, w.alice, msgs[0].ID, w.Now()); err != nil {
		t.Fatal(err)
	}
	full, err := w.store.GetCheckpoint(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.InvalidatedAt != nil || full.Redacted {
		t.Fatalf("checkpoint must stay live after a precise entry redaction: %+v", full)
	}
	byID := map[string]CompactionEntry{}
	for _, e := range full.Entries {
		byID[e.ID] = e
	}
	if e := byID["e1"]; e.Text != "" || !e.Redacted {
		t.Fatalf("e1 not precisely redacted: %+v", e)
	}
	if len(byID["e1"].Provenance) == 0 {
		t.Fatalf("e1's provenance record left with the text")
	}
	if e := byID["e2"]; e.Text != "from m2" || e.Redacted {
		t.Fatalf("e2 collateral damage: %+v", e)
	}
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != ck.ID {
		t.Fatalf("active after precise redaction = %+v/%v, want %s", active, err, ck.ID)
	}
}

func TestRedactMessagePropagatesConservativeInvalidation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "redact-conservative")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 6)

	// c1: e1 cites m1 + m2 (m2 still resolves → not precisely
	// redactable). c2: a descendant carrying e1 forward under the SAME
	// id (the dependency rule) even if e1 were alone.
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 5,
		compEntry("e1", CompactionCategoryObjective, "mixed", compactionMsgRef(msgs[0]), compactionMsgRef(msgs[1])),
	)
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 5, 7,
		compEntry("e1", CompactionCategoryObjective, "carried", compactionMsgRef(msgs[0]), compactionMsgRef(msgs[2])),
	)

	// The redaction of m1: e1 is NOT precisely redactable (m2/m3 still
	// resolve; the descendant carries e1) → the CONSERVATIVE default:
	// the whole checkpoint + ALL descendants invalidate, the head clears.
	if err := w.store.RedactMessage(ctx, w.alice, msgs[0].ID, w.Now()); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{c1.ID, c2.ID} {
		full, err := w.store.GetCheckpoint(ctx, w.alice, id)
		if err != nil {
			t.Fatal(err)
		}
		if full.InvalidatedAt == nil || !full.Redacted {
			t.Fatalf("checkpoint %s not invalidated: %+v", id, full)
		}
		if full.InvalidationReason == "" {
			t.Fatalf("checkpoint %s has no invalidation reason", id)
		}
		for _, e := range full.Entries {
			if e.Text != "" || !e.Redacted {
				t.Fatalf("checkpoint %s entry %s not purged: %+v", id, e.ID, e)
			}
		}
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after conservative invalidation = %v, want ErrCheckpointNotFound", err)
	}
	// The message redaction itself is unaffected (the existing plane).
	msg, err := w.store.GetMessage(ctx, w.alice, msgs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if !msg.Redacted {
		t.Fatalf("message redaction lost: %+v", msg)
	}
}

func TestRedactMessageWithoutCheckpointsIsUnaffected(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "redact-nocheckpoints")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	// The propagation walker finds no citing checkpoint: the redaction
	// is the plain existing behaviour (regression guard for the hook).
	if err := w.store.RedactMessage(ctx, w.alice, msgs[0].ID, w.Now()); err != nil {
		t.Fatal(err)
	}
	counts := countCompactionRows(t, w, conv)
	if counts["ai_compaction_checkpoints"] != 0 || counts["ai_compaction_head"] != 0 {
		t.Fatalf("unexpected compaction rows: %+v", counts)
	}
}

// ---------- the conversation deletion's complete purge ----------

func TestDeleteConversationPurgesCompactionPlane(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "purge")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 6)
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "v1", compactionMsgRef(msgs[0])),
	)
	mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e1", CompactionCategoryObjective, "v2", compactionMsgRef(msgs[2])),
	)
	before := countCompactionRows(t, w, conv)
	if before["ai_compaction_checkpoints"] != 2 || before["ai_compaction_head"] != 1 ||
		before["ai_compaction_entries"] != 2 || before["ai_compaction_provenance"] < 2 {
		t.Fatalf("seed rows wrong: %+v", before)
	}

	// The complete deletion tx carries the compaction plane out:
	// checkpoints + entries + provenance + head — ALL of it, in the same
	// transaction as the transcript/tool/FTS purges (ADR 0032 D5).
	if err := w.store.DeleteConversation(ctx, w.alice, conv, w.Now()); err != nil {
		t.Fatal(err)
	}
	after := countCompactionRows(t, w, conv)
	for table, n := range after {
		if n != 0 {
			t.Errorf("%s rows after deletion = %d, want 0", table, n)
		}
	}
	if _, err := w.store.GetConversation(ctx, w.alice, conv); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("conversation = %v, want ErrConversationNotFound", err)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrConversationNotFound) {
		t.Fatalf("active checkpoint = %v, want ErrConversationNotFound (hidden ≡ missing)", err)
	}
	if _, err := w.store.GetCheckpoint(ctx, w.alice, c1.ID); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("checkpoint = %v, want ErrCheckpointNotFound", err)
	}
	// The other principal's conversation is untouched by the purge.
	convB := mustCompactionConv(t, w, w.bob, "bob survives")
	msgsB := mustCompactionMessages(t, w, w.bob, convB, 2)
	mustCompactionCheckpoint(t, w, w.bob, convB, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "bob's", compactionMsgRef(msgsB[0])),
	)
	if _, err := w.store.GetActiveCheckpoint(ctx, w.bob, convB); err != nil {
		t.Fatalf("bob's active checkpoint: %v", err)
	}
}

// ---------- the memory plane's propagation ----------

func TestMemoryReviseInvalidatesCheckpoint(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "memory-revise")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})

	// The entry cites the memory item AND a live message: the revise
	// supersedes the memory (gone) but the message still resolves → not
	// precisely redactable → the conservative whole invalidation.
	ck := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryPreference, "preference",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID, Hash: contentHash("trains every tuesday")},
			compactionMsgRef(msgs[0])),
	)

	if _, err := w.store.ReviseMemory(ctx, w.alice, mem.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "trains every wednesday",
	}, "rv-compact", w.Now()); err != nil {
		t.Fatal(err)
	}
	// The propagation hook: ReviseMemory lives in memory_decisions.go and
	// owns its own tx — the wiring point is inside it (after the old
	// revision's supersession stamp), calling the locked walker. Until
	// that wiring lands, the exported standalone form drives the same
	// propagation (this test asserts the propagation semantics).
	if err := w.store.InvalidateMemorySource(ctx, w.alice, mem.ID, w.Now()); err != nil {
		t.Fatal(err)
	}

	full, err := w.store.GetCheckpoint(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.InvalidatedAt == nil || !full.Redacted {
		t.Fatalf("checkpoint not invalidated by the memory revise: %+v", full)
	}
	for _, e := range full.Entries {
		if e.Text != "" || !e.Redacted {
			t.Fatalf("entry %s not purged: %+v", e.ID, e)
		}
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after memory revise = %v, want ErrCheckpointNotFound", err)
	}
}

func TestMemoryDeletePropagationPreciseAndConservative(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "memory-delete")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})
	memRef := CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID}

	// Two checkpoints cite the memory item: c1's entry cites ONLY the
	// memory (precise candidate once deleted); c2's entry cites the
	// memory + a live message (conservative).
	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryPreference, "memory only", memRef),
	)
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e2", CompactionCategoryPreference, "memory + message", memRef, compactionMsgRef(msgs[0])),
	)

	// The hook the memory planes call inside their own tx (the exported
	// standalone form here): DeleteMemory marks the topic chain deleted,
	// then the propagation runs.
	if _, err := w.store.DeleteMemory(ctx, w.alice, mem.ID, "del-compact", w.Now()); err != nil {
		t.Fatal(err)
	}
	if err := w.store.InvalidateMemorySource(ctx, w.alice, mem.ID, w.Now()); err != nil {
		t.Fatal(err)
	}

	// c1: e1's every ref is gone (the memory deleted) and c2 does NOT
	// carry e1 → PRECISE redaction; c1 stays live and readable.
	c1Full, err := w.store.GetCheckpoint(ctx, w.alice, c1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if c1Full.InvalidatedAt != nil {
		t.Fatalf("c1 must stay live after the precise entry redaction: %+v", c1Full)
	}
	if len(c1Full.Entries) != 1 || c1Full.Entries[0].Text != "" || !c1Full.Entries[0].Redacted {
		t.Fatalf("c1 e1 not precisely redacted: %+v", c1Full.Entries)
	}

	// c2: e2's message ref still resolves → the CONSERVATIVE whole
	// invalidation; c2 was the head → the head cleared.
	c2Full, err := w.store.GetCheckpoint(ctx, w.alice, c2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if c2Full.InvalidatedAt == nil || !c2Full.Redacted {
		t.Fatalf("c2 not invalidated: %+v", c2Full)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after memory delete = %v, want ErrCheckpointNotFound", err)
	}
}

func TestInvalidateMemorySourceStandalone(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "memory-standalone")
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "equipment", Kind: MemoryKindFact, Statement: "owns a bike",
	})
	ck := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryEntity, "the bike",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID}),
	)

	// No memory decision yet: the propagation finds the live ref — the
	// entry stays (nothing is gone).
	if err := w.store.InvalidateMemorySource(ctx, w.alice, mem.ID, w.Now()); err != nil {
		t.Fatal(err)
	}
	full, err := w.store.GetCheckpoint(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.InvalidatedAt != nil || len(full.Entries) != 1 || full.Entries[0].Text == "" {
		t.Fatalf("a live memory ref must not invalidate: %+v", full)
	}

	// The item is deleted; the propagation now redacts the entry
	// precisely (its every ref is gone) and the checkpoint stays active.
	if _, err := w.db.ExecContext(ctx, `
		UPDATE ai_memory_items SET status='deleted', statement='', deleted_at=? WHERE id=?`,
		fmtTime(w.Now()), mem.ID); err != nil {
		t.Fatal(err)
	}
	if err := w.store.InvalidateMemorySource(ctx, w.alice, mem.ID, w.Now()); err != nil {
		t.Fatal(err)
	}
	full, err = w.store.GetCheckpoint(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.InvalidatedAt != nil {
		t.Fatalf("checkpoint must stay live: %+v", full)
	}
	if len(full.Entries) != 1 || full.Entries[0].Text != "" || !full.Entries[0].Redacted {
		t.Fatalf("entry not precisely redacted: %+v", full.Entries)
	}
	active, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv)
	if err != nil || active.ID != ck.ID {
		t.Fatalf("active = %+v/%v, want %s", active, err, ck.ID)
	}
}
