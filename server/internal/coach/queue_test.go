package coach

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// ---------- single-flight ----------

func TestQueueSingleFlightBusy(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	gate := newGateProvider()
	gate.ans = Completion{Text: `{"nochange":true,"reading":"Fine."}`, FinishReason: "stop"}
	s := newCoachService(t, db, doc, gate)

	id1, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"})
	if err != nil {
		t.Fatal(err)
	}
	gate.waitStarted(t)
	waitForCurrentJob(t, s, p, "running")

	// The same principal while a job is in flight: one slot, busy.
	_, err = s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"})
	if !errors.Is(err, ErrCoachBusy) {
		t.Fatalf("expected busy, got %v", err)
	}

	gate.releaseAll()
	s.Wait()

	h := lastHistory(t, s, p)
	// The gated job finished on its own answer: a no-change reading is a
	// terminal state of its own, not a failure.
	if h.Outcome != "nochange" || h.ID != id1 {
		t.Fatalf("unexpected history: %+v", h)
	}
	// The slot is free again: the next enqueue queues.
	if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatalf("slot should be free after the job finished: %v", err)
	}
	gate.releaseAll()
	s.Wait()
}

func TestQueueDifferentPrincipalsDoNotBlock(t *testing.T) {
	db, doc, _, p1 := newCoachWorld(t)
	ctx := context.Background()
	// A second member of the household: the single-flight key is
	// household\x00user, so they queue independently.
	p2 := Principal{UserID: "u2", HouseholdID: p1.HouseholdID}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u2', 'u2', 'x', 't', 't')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
		 VALUES ('m2', 'u2', ?, 'member', 'active', 't', 't')`, p2.HouseholdID); err != nil {
		t.Fatal(err)
	}
	zero := 0
	if _, conf, err := doc.Write(ctx, p2, json.RawMessage(fixtureDoc()), &zero); err != nil || conf != nil {
		t.Fatalf("seed second principal: %v %+v", err, conf)
	}
	gate := newGateProvider()
	s := newCoachService(t, db, doc, gate)

	if _, err := s.Enqueue(ctx, p1, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatal(err)
	}
	gate.waitStarted(t)
	if _, err := s.Enqueue(ctx, p2, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatalf("a different principal must not be told busy: %v", err)
	}
	gate.releaseAll()
	s.Wait()
}

// ---------- refusals ----------

func TestQueueRefusals(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)

	t.Run("off", func(t *testing.T) {
		s := newCoachService(t, db, doc, nil) // no provider: the honest 503
		if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); !errors.Is(err, ErrCoachOff) {
			t.Fatalf("expected off, got %v", err)
		}
	})

	t.Run("consent", func(t *testing.T) {
		// A document without the consent line: refused at enqueue, not by
		// the screen.
		db2, doc2, _, p2 := newCoachWorld(t)
		ctx := context.Background()
		snap, err := doc2.Load(ctx, p2)
		if err != nil {
			t.Fatal(err)
		}
		S := parseDoc(snap.Doc)
		delete(S["coach"].(map[string]any), "consent")
		cb, _ := marshalCompact(S["coach"])
		rev := snap.Rev
		if _, conf, err := doc2.Write(ctx, p2, mustRaw(map[string]json.RawMessage{"coach": json.RawMessage(cb)}), &rev); err != nil || conf != nil {
			t.Fatalf("rewrite: %v %+v", err, conf)
		}
		s := newCoachService(t, db2, doc2, &scriptProvider{answers: []string{`{}`}})
		if _, err := s.Enqueue(ctx, p2, EnqueueOptions{Kind: "review"}); !errors.Is(err, ErrCoachConsent) {
			t.Fatalf("expected consent, got %v", err)
		}
	})

	t.Run("cap", func(t *testing.T) {
		s := newCoachService(t, db, doc, newGateProvider())
		s.Cfg.PerProfileDaily = 1
		gate := s.Provider.(*gateProvider)
		if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); err != nil {
			t.Fatal(err)
		}
		gate.waitStarted(t)
		gate.releaseAll()
		s.Wait()
		// The day's cap is spent: the next enqueue is a rest day.
		if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); !errors.Is(err, ErrCoachCap) {
			t.Fatalf("expected cap, got %v", err)
		}
	})

	t.Run("invalidKind", func(t *testing.T) {
		s := newCoachService(t, db, doc, &scriptProvider{answers: []string{`{}`}})
		_, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "fly"})
		var ce *CoachError
		if !errors.As(err, &ce) || ce.Code != "invalid" {
			t.Fatalf("expected invalid kind, got %v", err)
		}
	})
}

// ---------- restart orphans ----------

func TestQueueOrphanMarkedFailedOnRestart(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	gate := newGateProvider()
	s := newCoachService(t, db, doc, gate)

	if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatal(err)
	}
	gate.waitStarted(t)
	waitForCurrentJob(t, s, p, "running")

	// The process died here: a fresh service over the same database is the
	// restarted one. The running job is not coming back.
	reborn := newCoachService(t, db, doc, gate)
	n, err := reborn.RecoverOrphans(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("expected 1 orphan, got %d", n)
	}
	rec := readRec(t, reborn, p)
	if rec.CurrentJob != nil {
		t.Fatalf("the orphan should be cleared, got %+v", rec.CurrentJob)
	}
	h := lastHistory(t, reborn, p)
	if h.Outcome != "failed" || h.ErrorClass != "restart" {
		t.Fatalf("expected a restart failure row, got %+v", h)
	}

	// And the old process's job, when it does finish, does not resurrect
	// itself: its own write path re-reads the record.
	gate.releaseAll()
	s.Wait()
}

// ---------- timeout ----------

func TestQueueTimeoutFailsTheJob(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	gate := newGateProvider()
	s := newCoachService(t, db, doc, gate)
	s.Cfg.JobTimeout = 60 * time.Millisecond

	if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatal(err)
	}
	gate.waitStarted(t)
	s.Wait()

	h := lastHistory(t, s, p)
	if h.Outcome != "failed" || h.ErrorClass != string(ClassTimeout) {
		t.Fatalf("expected a timeout failure, got %+v", h)
	}
	if strings.TrimSpace(h.Message) == "" {
		t.Fatalf("the failure should carry a user message: %+v", h)
	}
}

// ---------- the payload gate ----------

func TestQueueToolargeGate(t *testing.T) {
	// The gate is a safety net over payloads no training history would
	// produce — a plan this large is the honest way to trip it, and the
	// refusal must land before the provider is billed.
	db, doc, _, p := newCoachWorld(t)
	ctx := context.Background()
	snap, err := doc.Load(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	S := parseDoc(snap.Doc)
	var routines []any
	for i := 0; i < 200; i++ {
		var ex []any
		for j := 0; j < 30; j++ {
			ex = append(ex, map[string]any{
				"id": fmt.Sprintf("000%d", 1+j%3), "sets": 3, "reps": 8,
			})
		}
		routines = append(routines, map[string]any{
			"id": fmt.Sprintf("r%d", i), "name": fmt.Sprintf("Routine %d", i), "ex": ex,
		})
	}
	S["routines"] = routines
	rev := snap.Rev
	state := map[string]json.RawMessage{}
	for k, v := range S {
		bv, _ := marshalCompact(v)
		state[k] = json.RawMessage(bv)
	}
	if _, conf, err := doc.Write(ctx, p, mustRaw(state), &rev); err != nil || conf != nil {
		t.Fatalf("rewrite: %v %+v", err, conf)
	}

	prov := &scriptProvider{answers: []string{`{"summary":"x"}`}}
	s := newCoachService(t, db, doc, prov)
	if _, err := s.Enqueue(ctx, p, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatal(err)
	}
	s.Wait()

	h := lastHistory(t, s, p)
	if h.Outcome != "failed" || h.ErrorClass != string(ClassToolarge) {
		t.Fatalf("expected the toolarge gate, got %+v", h)
	}
	if prov.callCount() != 0 {
		t.Fatalf("the gate is before billing: provider called %d times", prov.callCount())
	}
}

// ---------- end-to-end: a review job lands a pending proposal ----------

func TestQueueReviewJobLandsPending(t *testing.T) {
	db, doc, _, p := newCoachWorld(t)
	prov := &scriptProvider{answers: []string{
		reviewAnswer(reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0001"}, 4)),
	}}
	s := newCoachService(t, db, doc, prov)

	if _, err := s.Enqueue(context.Background(), p, EnqueueOptions{Kind: "review"}); err != nil {
		t.Fatal(err)
	}
	s.Wait()

	h := lastHistory(t, s, p)
	if h.Outcome != "ready" {
		t.Fatalf("expected ready, got %+v", h)
	}
	rec := readRec(t, s, p)
	if rec.Pending == nil {
		t.Fatal("expected a pending proposal")
	}
	if rec.Pending.Kind != "review" || len(rec.Pending.Changes) != 1 {
		t.Fatalf("unexpected pending: %+v", rec.Pending)
	}
	if rec.Pending.PlanHash == "" {
		t.Fatal("the pending proposal should carry the plan hash it was computed against")
	}
	if rec.Pending.ExpiresAt <= rec.Pending.CreatedAt {
		t.Fatal("the pending proposal should expire later than it was created")
	}
	st, err := s.Status(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if st.Pending == nil || st.Last == nil || st.Last.Outcome != "ready" {
		t.Fatalf("unexpected status: %+v", st)
	}
	if st.MaxMessageLen != s.Cfg.MaxMessageLen {
		t.Fatalf("status should disclose the message bound: %+v", st)
	}
}
