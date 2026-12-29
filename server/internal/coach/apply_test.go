package coach

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

// ---------- the plan fingerprint (plan-hash.js) ----------

func TestPlanHashDeterministicAndSensitive(t *testing.T) {
	// Parity fixtures pin semantics, not hex: the same document hashes the
	// same every time, and a moved plan hashes differently.
	base := fixturePlan()
	h1 := PlanHash(base)
	h2 := PlanHash(fixturePlan())
	if h1 == "" || h1 != h2 {
		t.Fatalf("the fingerprint should be stable: %q vs %q", h1, h2)
	}
	// Key order inside the plan must not matter (the canonical walk sorts).
	shuffled := map[string]any{
		"week": map[string]any{"1": []any{"r1"}},
		"routines": []any{map[string]any{
			"id": "r1", "name": "Base",
			"ex": []any{
				map[string]any{"id": "0001", "sets": 3, "reps": 10},
				map[string]any{"id": "0002", "sets": 3, "reps": 8},
			},
		}},
	}
	if PlanHash(shuffled) != h1 {
		t.Fatal("the fingerprint should not depend on map iteration order")
	}
	// A moved plan: one exercise's sets change.
	moved := fixturePlan()
	r0 := moved["routines"].([]any)[0].(map[string]any)
	r0["ex"].([]any)[0].(map[string]any)["sets"] = 4
	if PlanHash(moved) == h1 {
		t.Fatal("a changed plan should hash differently")
	}
	// A weekday swap moves the fingerprint too.
	movedWeek := fixturePlan()
	movedWeek["week"] = map[string]any{"2": "r1"}
	if PlanHash(movedWeek) == h1 {
		t.Fatal("a rescheduled plan should hash differently")
	}
}

// ---------- staleness (markStale) ----------

func TestMarkStalePlanMoved(t *testing.T) {
	S := fixturePlan()
	proposal := &Proposal{
		ID: "p1", Kind: "review", PlanHash: PlanHash(S),
		Changes: []Change{{
			ID: "c0", Type: "sets",
			Target: ChangeTarget{RoutineID: "r1", ExID: "0001"},
			Before: json.RawMessage(`3`), After: json.RawMessage(`4`),
			Status: "proposed",
		}},
	}
	// Untouched: fresh.
	fresh := MarkStale(proposal, fixturePlan())
	if fresh.PlanMoved {
		t.Fatal("an untouched plan should not be stale")
	}
	if fresh.Changes[0].Status != "proposed" {
		t.Fatalf("expected proposed: %+v", fresh.Changes[0])
	}
	// The plan moved underneath: the whole proposal is stale.
	moved := fixturePlan()
	moved["routines"].([]any)[0].(map[string]any)["ex"].([]any)[0].(map[string]any)["sets"] = 5
	stale := MarkStale(proposal, moved)
	if !stale.PlanMoved {
		t.Fatal("a moved plan should mark the proposal stale")
	}
	if len(Applicable(stale)) != 0 {
		t.Fatalf("a stale proposal has nothing applicable: %+v", Applicable(stale))
	}
	// An exercise removed by hand: that change is stale even when the rest
	// of the plan matches.
	trimmed := fixturePlan()
	trimmed["routines"].([]any)[0].(map[string]any)["ex"] = []any{
		map[string]any{"id": "0002", "sets": 3, "reps": 8},
	}
	trimmedProposal := &Proposal{
		ID: "p2", Kind: "review", PlanHash: PlanHash(trimmed),
		Changes: []Change{{
			ID: "c0", Type: "sets",
			Target: ChangeTarget{RoutineID: "r1", ExID: "0001"},
			Before: json.RawMessage(`3`), After: json.RawMessage(`4`),
			Status: "proposed",
		}},
	}
	gone := MarkStale(trimmedProposal, trimmed)
	if gone.PlanMoved {
		t.Fatal("the plan itself did not move for this check")
	}
	if gone.Changes[0].Status != "stale" {
		t.Fatalf("a change naming a gone exercise should be stale: %+v", gone.Changes[0])
	}
}

// ---------- the apply layer: resolve, undo, expiry ----------

func seedPendingReview(t *testing.T, s *Service, p Principal) *Proposal {
	t.Helper()
	ctx := context.Background()
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	proposal := &Proposal{
		ID:        "job1",
		Kind:      "review",
		CreatedAt: 1,
		ExpiresAt: time.Now().AddDate(0, 0, PendingDays).UnixMilli(),
		PlanHash:  PlanHash(parseDoc(docSnap.Doc)),
		Summary:   "One change.",
		Changes: []Change{{
			ID: "c0", Type: "sets",
			Target: ChangeTarget{RoutineID: "r1", ExID: "0001"},
			Before: json.RawMessage(`3`), After: json.RawMessage(`4`),
			Why: "the evidence",
		}},
	}
	rec, err := s.store.read(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	rec.Pending = proposal
	if err := s.store.write(ctx, p, rec, s.now()); err != nil {
		t.Fatal(err)
	}
	return proposal
}

func TestResolveAppliesAndUndoRestores(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	s := newCoachService(t, db, doc, &scriptProvider{answers: []string{`{}`}})
	ctx := context.Background()
	seedPendingReview(t, s, p)

	revBefore := docRev(t, doc, p)
	routinesBefore := mustJSON(t, docState(t, doc, p)["routines"])

	res, err := s.Resolve(ctx, p, ResolveRequest{ID: "job1", Accepted: []string{"c0"}})
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK || res.Applied != 1 || res.Rejected != 0 {
		t.Fatalf("unexpected resolve result: %+v", res)
	}
	// The document moved: the routine now says 4 sets, and the revision
	// bumped.
	after := docState(t, doc, p)
	routinesAfter := mustJSON(t, after["routines"])
	if routinesAfter == routinesBefore {
		t.Fatal("the apply should have changed the routine")
	}
	if docRev(t, doc, p) <= revBefore {
		t.Fatal("the apply should bump the engine revision")
	}
	var sets int
	for _, r := range dlist(after["routines"]) {
		rm := dmap(r)
		if rm == nil || strOf(rm["id"]) != "r1" {
			continue
		}
		for _, e := range dlist(rm["ex"]) {
			em := dmap(e)
			if em != nil && strOf(em["id"]) == "0001" {
				sets, _ = dfint(em["sets"])
			}
		}
	}
	if sets != 4 {
		t.Fatalf("expected 4 sets after the apply, got %d", sets)
	}
	// The pending proposal is settled; the decision is in the history and
	// the undo ring holds one snapshot.
	rec := readRec(t, s, p)
	if rec.Pending != nil {
		t.Fatal("resolving should settle the pending slot")
	}
	if len(rec.Snapshots) != 1 {
		t.Fatalf("expected one undo snapshot, got %d", len(rec.Snapshots))
	}
	foundApplied := false
	for _, h := range rec.History {
		if h.ID == "job1" && h.Outcome == "applied" {
			foundApplied = true
		}
	}
	if !foundApplied {
		t.Fatalf("expected an applied history row: %+v", rec.History)
	}

	// Undo: the document goes back exactly as it was, and the ring pops.
	undone, err := s.Undo(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	if !undone {
		t.Fatal("expected the undo to run")
	}
	routinesRestored := mustJSON(t, docState(t, doc, p)["routines"])
	if routinesRestored != routinesBefore {
		t.Fatalf("undo should restore the routine byte-for-byte:\n%s\n%s", routinesBefore, routinesRestored)
	}
	rec2 := readRec(t, s, p)
	if len(rec2.Snapshots) != 0 {
		t.Fatalf("the ring should be empty after the undo, got %d", len(rec2.Snapshots))
	}
	// A second undo with an empty ring: an honest no.
	again, err := s.Undo(ctx, p)
	if err != nil || again {
		t.Fatalf("expected an honest no, got %v %v", again, err)
	}
}

func TestResolveRejectsPartialAndStaleDecisions(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	s := newCoachService(t, db, doc, &scriptProvider{answers: []string{`{}`}})
	ctx := context.Background()
	seedPendingReview(t, s, p)

	// A decision naming another proposal: a no-op, not an error.
	res, err := s.Resolve(ctx, p, ResolveRequest{ID: "other", Accepted: []string{"c0"}})
	if err != nil || !res.OK || res.Applied != 0 {
		t.Fatalf("a late decision should be a no-op: %+v %v", res, err)
	}
	rec := readRec(t, s, p)
	if rec.Pending == nil {
		t.Fatal("the pending proposal should stand")
	}

	// Rejecting the only change applies nothing.
	res, err = s.Resolve(ctx, p, ResolveRequest{ID: "job1", Rejected: []string{"c0"}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Applied != 0 || res.Rejected != 1 {
		t.Fatalf("unexpected reject result: %+v", res)
	}
	rec = readRec(t, s, p)
	if len(rec.Snapshots) != 0 {
		t.Fatalf("a rejected apply should leave no snapshot, got %d", len(rec.Snapshots))
	}
}

func TestPendingExpiresLazily(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	s := newCoachService(t, db, doc, &scriptProvider{answers: []string{`{}`}})
	ctx := context.Background()
	seedPendingReview(t, s, p)
	// Backdate the expiry: the proposal is old.
	rec := readRec(t, s, p)
	rec.Pending.ExpiresAt = s.now().AddDate(0, 0, -1).UnixMilli()
	if err := s.store.write(ctx, p, rec, s.now()); err != nil {
		t.Fatal(err)
	}

	// The next read enforces the expiry: the proposal is gone, the history
	// says so.
	st, err := s.Status(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	if st.Pending != nil {
		t.Fatalf("an expired proposal should not stand: %+v", st.Pending)
	}
	if st.Last == nil || st.Last.Outcome != "expired" {
		t.Fatalf("expected an expired history row: %+v", st.Last)
	}
	got, err := s.Proposal(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	if got != nil {
		t.Fatalf("expected no pending proposal, got %+v", got)
	}
}

func TestResolveDismissalRecords(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	s := newCoachService(t, db, doc, &scriptProvider{answers: []string{`{}`}})
	ctx := context.Background()
	seedPendingReview(t, s, p)

	res, err := s.Resolve(ctx, p, ResolveRequest{ID: "job1", Dismissed: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.Applied != 0 || res.Rejected != 0 {
		t.Fatalf("a dismissal applies nothing: %+v", res)
	}
	rec := readRec(t, s, p)
	if rec.Pending != nil {
		t.Fatal("a dismissal settles the slot")
	}
	found := false
	for _, h := range rec.History {
		if h.ID == "job1" && h.Outcome == "dismissed" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected a dismissed history row: %+v", rec.History)
	}
}

// ---------- the undo ring cap ----------

func TestSnapshotRingIsCapped(t *testing.T) {
	// The ring holds SNAPSHOT_MAX units; the fourth push drops the oldest.
	snaps := []Snapshot{}
	for i := 0; i < 5; i++ {
		snaps = pushSnapshot(snaps, Snapshot{At: int64(i), ProposalID: string(rune('a' + i)), Label: "x"})
	}
	if len(snaps) > 3 {
		t.Fatalf("expected a ring of at most 3, got %d", len(snaps))
	}
	if snaps[len(snaps)-1].ProposalID != "e" {
		t.Fatalf("the newest snapshot should be last: %+v", snaps)
	}
	if snaps[0].ProposalID != "c" {
		t.Fatalf("the oldest should have been dropped: %+v", snaps)
	}
}

func TestHistoryIsCapped(t *testing.T) {
	rows := []HistoryRow{}
	for i := 0; i < 30; i++ {
		rows = appendHistory(rows, HistoryRow{ID: string(rune('A' + i%26)), At: int64(i)})
	}
	if len(rows) > 20 {
		t.Fatalf("expected at most 20 history rows, got %d", len(rows))
	}
}
