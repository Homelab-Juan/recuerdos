// memory_invalidation_test.go — deletion/supersession propagation wired
// INTO the memory decisions' own transactions (ADR 0032 D5): the locked
// walker runs after each decision's marker lands, in the SAME tx — no
// caller drives the standalone InvalidateMemorySource hook. Through the
// PUBLIC store methods: ReviseMemory's supersession, DeleteMemory's
// purge and RejectMemory's pending/live removal invalidate dependent
// checkpoints AND their descendants (precise entry redaction when every
// affected entry's refs are gone, conservative whole-checkpoint
// invalidation otherwise), purge the summary payload, and leave another
// principal's plane untouched. ApproveMemory's shape is asserted too:
// the memory becomes live under the new revision, so only citations of
// the superseded pending row propagate.
package ai

import (
	"context"
	"errors"
	"testing"
)

// mustBobCheckpoint seeds the other principal's independent plane: her
// own conversation, memory and the checkpoint citing it — the collateral
// damage guard every propagation test checks afterwards (the walker is
// owner-scoped: hidden ≡ missing).
func mustBobCheckpoint(t *testing.T, w *harnessWorld, title string) (convID, ckID string) {
	t.Helper()
	convID = mustCompactionConv(t, w, w.bob, title)
	msgsB := mustCompactionMessages(t, w, w.bob, convID, 2)
	memB := mustMemoryCreate(t, w, w.bob, MemoryItemInput{
		TopicKey: "equipment", Kind: MemoryKindFact, Statement: "owns a bike",
	})
	ckB := mustCompactionCheckpoint(t, w, w.bob, convID, "", 1, 3,
		compEntry("e1", CompactionCategoryEntity, "the bike",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: memB.ID},
			compactionMsgRef(msgsB[0])))
	return convID, ckB.ID
}

func assertBobUntouched(t *testing.T, w *harnessWorld, convID, ckID string) {
	t.Helper()
	bobFull, err := w.store.GetCheckpoint(context.Background(), w.bob, ckID)
	if err != nil {
		t.Fatal(err)
	}
	if bobFull.InvalidatedAt != nil || len(bobFull.Entries) != 1 || bobFull.Entries[0].Text == "" {
		t.Fatalf("bob's checkpoint collateral damage: %+v", bobFull)
	}
	if active, err := w.store.GetActiveCheckpoint(context.Background(), w.bob, convID); err != nil || active.ID != ckID {
		t.Fatalf("bob's active = %+v/%v, want %s", active, err, ckID)
	}
}

// TestReviseMemoryPropagatesInvalidation: the owner's edit supersedes
// the live revision. c1 cites the memory + a still-live message (not
// precisely redactable) → the conservative default takes the checkpoint
// AND its descendant c2 out; the head clears. The PUBLIC method alone
// drives it — the wiring is inside ReviseMemory's tx.
func TestReviseMemoryPropagatesInvalidation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "revise-propagate")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})
	memRef := CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID}

	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryPreference, "preference", memRef, compactionMsgRef(msgs[0])))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e2", CompactionCategoryPreference, "carried forward", memRef))

	if _, err := w.store.ReviseMemory(ctx, w.alice, mem.ID, MemoryItemInput{
		Kind: MemoryKindFact, Statement: "trains every wednesday",
	}, "rv-prop", w.Now()); err != nil {
		t.Fatal(err)
	}

	// Both the citing checkpoint and its descendant are invalidated: the
	// summary payload is purged, the markers carry the reason, every
	// entry text is purged with the redacted marker.
	for _, id := range []string{c1.ID, c2.ID} {
		full, err := w.store.GetCheckpoint(ctx, w.alice, id)
		if err != nil {
			t.Fatal(err)
		}
		if full.InvalidatedAt == nil || !full.Redacted {
			t.Fatalf("checkpoint %s not invalidated by ReviseMemory: %+v", id, full)
		}
		if full.InvalidationReason == "" {
			t.Fatalf("checkpoint %s lost its invalidation reason", id)
		}
		if string(full.Summary) != "{}" {
			t.Fatalf("checkpoint %s summary not purged: %s", id, full.Summary)
		}
		for _, e := range full.Entries {
			if e.Text != "" || !e.Redacted {
				t.Fatalf("checkpoint %s entry %s not purged: %+v", id, e.ID, e)
			}
		}
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after revise = %v, want ErrCheckpointNotFound (head cleared)", err)
	}

	convB, ckB := mustBobCheckpoint(t, w, "revise-propagate-bob")
	assertBobUntouched(t, w, convB, ckB)
}

// TestDeleteMemoryPropagatesInvalidation: the deletion table's memory
// row. c1's entry cites ONLY the memory (precise: every ref gone, no
// descendant carries e1) → precise entry redaction, the checkpoint
// stays live; c2's entry cites the memory + a live message (the
// conservative default) → the whole checkpoint invalidates, the head
// clears. The PUBLIC method alone drives it.
func TestDeleteMemoryPropagatesInvalidation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "delete-propagate")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})
	memRef := CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID}

	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryEntity, "the schedule", memRef))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e2", CompactionCategoryPreference, "mixed", memRef, compactionMsgRef(msgs[0])))

	if _, err := w.store.DeleteMemory(ctx, w.alice, mem.ID, "del-prop", w.Now()); err != nil {
		t.Fatal(err)
	}

	// c1: PRECISE entry redaction — the checkpoint stays live and
	// readable; the entry's text is purged with the redacted marker and
	// its provenance record survives.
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
	if len(c1Full.Entries[0].Provenance) == 0 {
		t.Fatal("c1 e1's provenance record left with the text")
	}

	// c2: CONSERVATIVE whole invalidation (the message ref still
	// resolves); c2 was the head → the head clears.
	c2Full, err := w.store.GetCheckpoint(ctx, w.alice, c2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if c2Full.InvalidatedAt == nil || !c2Full.Redacted || string(c2Full.Summary) != "{}" {
		t.Fatalf("c2 not invalidated+purged by DeleteMemory: %+v", c2Full)
	}
	for _, e := range c2Full.Entries {
		if e.Text != "" || !e.Redacted {
			t.Fatalf("c2 entry %s not purged: %+v", e.ID, e)
		}
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after delete = %v, want ErrCheckpointNotFound (head cleared)", err)
	}

	convB, ckB := mustBobCheckpoint(t, w, "delete-propagate-bob")
	assertBobUntouched(t, w, convB, ckB)
}

// TestRejectMemoryPropagatesInvalidation: rejection removes the LIVE
// source — the row stays as the record (text kept), but the ref no
// longer resolves. The same walker split follows: the memory-only
// citation redacts precisely; the mixed citation takes its checkpoint
// (and the head) out. The PUBLIC method alone drives it.
func TestRejectMemoryPropagatesInvalidation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := mustCompactionConv(t, w, w.alice, "reject-propagate")
	msgs := mustCompactionMessages(t, w, w.alice, conv, 2)
	mem := mustMemoryCreate(t, w, w.alice, MemoryItemInput{
		TopicKey: "training-schedule", Kind: MemoryKindFact, Statement: "trains every tuesday",
	})
	memRef := CompactionSourceRef{Kind: CompactionSourceMemory, ID: mem.ID}

	c1 := mustCompactionCheckpoint(t, w, w.alice, conv, "", 1, 3,
		compEntry("e1", CompactionCategoryEntity, "the schedule", memRef))
	c2 := mustCompactionCheckpoint(t, w, w.alice, conv, c1.ID, 3, 5,
		compEntry("e2", CompactionCategoryPreference, "mixed", memRef, compactionMsgRef(msgs[0])))

	if _, err := w.store.RejectMemory(ctx, w.alice, mem.ID, "rj-prop", w.Now()); err != nil {
		t.Fatal(err)
	}

	c1Full, err := w.store.GetCheckpoint(ctx, w.alice, c1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if c1Full.InvalidatedAt != nil || len(c1Full.Entries) != 1 ||
		c1Full.Entries[0].Text != "" || !c1Full.Entries[0].Redacted {
		t.Fatalf("c1 not precisely redacted by RejectMemory: %+v", c1Full)
	}
	c2Full, err := w.store.GetCheckpoint(ctx, w.alice, c2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if c2Full.InvalidatedAt == nil || !c2Full.Redacted || string(c2Full.Summary) != "{}" {
		t.Fatalf("c2 not invalidated+purged by RejectMemory: %+v", c2Full)
	}
	if _, err := w.store.GetActiveCheckpoint(ctx, w.alice, conv); !errors.Is(err, ErrCheckpointNotFound) {
		t.Fatalf("active after reject = %v, want ErrCheckpointNotFound (head cleared)", err)
	}

	convB, ckB := mustBobCheckpoint(t, w, "reject-propagate-bob")
	assertBobUntouched(t, w, convB, ckB)
}

// TestRejectPendingMemoryRedactsCitation: rejecting a PENDING inferred
// item removes its source too — a checkpoint whose entry cites ONLY the
// pending revision redacts the entry precisely (the checkpoint stays
// live; the head survives).
func TestRejectPendingMemoryRedactsCitation(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)
	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-rj-prop", MemoryItemInput{
		TopicKey: "sleep", Kind: MemoryKindHabit, Statement: "usually in bed before midnight",
	})
	ck := mustCompactionCheckpoint(t, w, w.alice, convID, "", 1, 3,
		compEntry("e1", CompactionCategoryPreference, "sleep",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: pending.ID}))

	if _, err := w.store.RejectMemory(ctx, w.alice, pending.ID, "rj-pend-prop", w.Now()); err != nil {
		t.Fatal(err)
	}

	full, err := w.store.GetCheckpoint(ctx, w.alice, ck.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.InvalidatedAt != nil {
		t.Fatalf("checkpoint must stay live after the precise redaction: %+v", full)
	}
	if len(full.Entries) != 1 || full.Entries[0].Text != "" || !full.Entries[0].Redacted {
		t.Fatalf("pending citation not precisely redacted: %+v", full.Entries)
	}
	if active, err := w.store.GetActiveCheckpoint(ctx, w.alice, convID); err != nil || active.ID != ck.ID {
		t.Fatalf("active = %+v/%v, want %s (head survives)", active, err, ck.ID)
	}
}

// TestApproveMemoryInvalidationSemantics: approval flips the origin via
// a NEW live revision — the memory becomes live. The superseded pending
// row is still a dead source, so the propagation is honest both ways: a
// checkpoint citing only live sources is untouched (the common shape —
// the walk is a no-op), while a checkpoint citing the superseded
// pending revision propagates (precisely here: its every ref is gone,
// no descendants) — ADR 0032 D5's supersession rule.
func TestApproveMemoryInvalidationSemantics(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	runID, convID := seedMemoryRun(t, w, w.alice)
	msgs := mustCompactionMessages(t, w, w.alice, convID, 2)
	pending := mustMemoryCapture(t, w, w.alice, runID, "cap-ap-prop", MemoryItemInput{
		TopicKey: "sleep", Kind: MemoryKindHabit, Statement: "usually in bed before midnight",
	})

	// ckLive cites ONLY messages — nothing cites the pending revision.
	ckLive := mustCompactionCheckpoint(t, w, w.alice, convID, "", 1, 3,
		compEntry("e1", CompactionCategoryObjective, "goal", compactionMsgRef(msgs[0])))
	// ckPending cites the pending inferred revision (memory-only).
	ckPending := mustCompactionCheckpoint(t, w, w.alice, convID, ckLive.ID, 3, 5,
		compEntry("e2", CompactionCategoryPreference, "sleep",
			CompactionSourceRef{Kind: CompactionSourceMemory, ID: pending.ID}))

	approved, err := w.store.ApproveMemory(ctx, w.alice, pending.ID, "ap-prop", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	if approved.Status != MemoryStatusLive || approved.Origin != MemoryOriginUserDeclared {
		t.Fatalf("approved = %+v, want live user_declared", approved)
	}

	// The message-only checkpoint: untouched — the memory is live under
	// the new revision and nothing cited the superseded pending row.
	liveFull, err := w.store.GetCheckpoint(ctx, w.alice, ckLive.ID)
	if err != nil {
		t.Fatal(err)
	}
	if liveFull.InvalidatedAt != nil || len(liveFull.Entries) != 1 ||
		liveFull.Entries[0].Text == "" || liveFull.Entries[0].Redacted {
		t.Fatalf("live-source checkpoint disturbed by approval: %+v", liveFull)
	}

	// The pending-citing checkpoint: the source is superseded → the
	// entry's every ref is gone → PRECISE redaction; the checkpoint
	// stays live and keeps the head.
	pendFull, err := w.store.GetCheckpoint(ctx, w.alice, ckPending.ID)
	if err != nil {
		t.Fatal(err)
	}
	if pendFull.InvalidatedAt != nil {
		t.Fatalf("checkpoint must stay live after the precise redaction: %+v", pendFull)
	}
	if len(pendFull.Entries) != 1 || pendFull.Entries[0].Text != "" || !pendFull.Entries[0].Redacted {
		t.Fatalf("pending citation not precisely redacted: %+v", pendFull.Entries)
	}
	if active, err := w.store.GetActiveCheckpoint(ctx, w.alice, convID); err != nil || active.ID != ckPending.ID {
		t.Fatalf("active = %+v/%v, want %s", active, err, ckPending.ID)
	}
}
