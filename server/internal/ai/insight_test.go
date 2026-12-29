package ai

import (
	"context"
	"testing"

	"recuerdos/internal/identity"
	"recuerdos/internal/training"
)

func tp(p *identity.Principal) training.Principal {
	return training.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
}

func seedStub(w *aiWorld, stub *stubProvider) {
	stub.byUser[w.alice.UserID] = testWeeklyData()
	stub.byUser[w.bob.UserID] = map[string]any{}
}

func assertAuditCount(t *testing.T, w *aiWorld, eventType string, want int) {
	t.Helper()
	var n int
	row := w.store.DB.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM audit_events WHERE event_type=?`, eventType)
	if err := row.Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != want {
		t.Errorf("audit %s count = %d, want %d", eventType, n, want)
	}
}

func TestInsightSaveListDelete(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	seedStub(w, stub)
	ctx := context.Background()

	resp, err := w.svc.Ask(ctx, tp(w.alice), AskInput{Question: "weekly summary", Save: true})
	if err != nil {
		t.Fatal(err)
	}
	if resp.InsightID == "" {
		t.Fatal("saved ask should carry an insight id")
	}

	insights, err := w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil {
		t.Fatal(err)
	}
	if len(insights) != 1 {
		t.Fatalf("insights = %d, want 1", len(insights))
	}
	ins := insights[0]
	if ins.ID != resp.InsightID || ins.ResponseText != resp.Answer {
		t.Errorf("insight = %+v vs resp %+v", ins, resp)
	}
	if len(ins.Citations) != 1 || ins.Citations[0].Tool != "weekly_summary" {
		t.Errorf("citations = %+v", ins.Citations)
	}
	if ins.Stale {
		t.Errorf("fresh insight should not be stale: %+v", ins)
	}
	if ins.ProviderClass != "deterministic" {
		t.Errorf("provider class = %q", ins.ProviderClass)
	}
	assertAuditCount(t, w, "ai.insight.save", 1)

	found, err := w.svc.DeleteInsight(ctx, tp(w.alice), resp.InsightID)
	if err != nil || !found {
		t.Fatalf("delete = %v %v, want found", found, err)
	}
	insights, err = w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 0 {
		t.Fatalf("after delete: %d insights, err %v", len(insights), err)
	}
	found, err = w.svc.DeleteInsight(ctx, tp(w.alice), resp.InsightID)
	if err != nil || found {
		t.Fatalf("second delete = %v %v, want hidden≡missing", found, err)
	}
	assertAuditCount(t, w, "ai.insight.delete", 1)
}

func TestInsightStaleOnSyncChange(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	seedStub(w, stub)
	ctx := context.Background()
	if _, err := w.svc.Ask(ctx, tp(w.alice), AskInput{Question: "weekly summary", Save: true}); err != nil {
		t.Fatal(err)
	}
	insights, err := w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 1 {
		t.Fatalf("insights = %d err %v", len(insights), err)
	}
	if insights[0].Stale {
		t.Fatal("fresh insight should not be stale")
	}
	// A re-import/sync change invalidates the quoted numbers.
	stub.meta["last_sync_at"] = "2027-01-01T00:00:00Z"
	insights, err = w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 1 {
		t.Fatalf("insights = %d err %v", len(insights), err)
	}
	if !insights[0].Stale || insights[0].StaleReason != "sync_or_derivation_changed" {
		t.Fatalf("insight = %+v, want stale labelled", insights[0])
	}
}

func TestInsightStaleOnDerivationChange(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	seedStub(w, stub)
	ctx := context.Background()
	if _, err := w.svc.Ask(ctx, tp(w.alice), AskInput{Question: "weekly summary", Save: true}); err != nil {
		t.Fatal(err)
	}
	stub.meta["derivation_version"] = 2
	insights, err := w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 1 {
		t.Fatalf("insights = %d err %v", len(insights), err)
	}
	if !insights[0].Stale {
		t.Fatalf("derivation change should invalidate: %+v", insights[0])
	}
}

func TestInsightVisibilityIsolation(t *testing.T) {
	stub := newStubProvider()
	w := newAIWorld(t, stub, nil, DefaultConfig())
	seedStub(w, stub)
	ctx := context.Background()
	resp, err := w.svc.Ask(ctx, tp(w.alice), AskInput{Question: "weekly summary", Save: true})
	if err != nil {
		t.Fatal(err)
	}
	bobInsights, err := w.svc.ListInsights(ctx, tp(w.bob))
	if err != nil || len(bobInsights) != 0 {
		t.Fatalf("bob's insights = %d err %v, want none (visibility = requester)", len(bobInsights), err)
	}
	aliceInsights, err := w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(aliceInsights) != 1 {
		t.Fatalf("alice's insights = %d err %v", len(aliceInsights), err)
	}
	found, err := w.svc.DeleteInsight(ctx, tp(w.bob), resp.InsightID)
	if err != nil || found {
		t.Fatalf("bob deleting alice's insight = %v %v, want false", found, err)
	}
}

func TestInsightSaveWithoutStoreDegrades(t *testing.T) {
	stub := newStubProvider()
	svc := newTestService(t, DefaultConfig(), stub, nil) // no insight store
	resp, err := svc.Ask(context.Background(), testOwner, AskInput{Question: "weekly summary", Save: true})
	if err != nil {
		t.Fatal(err)
	}
	if resp.InsightID != "" {
		t.Errorf("insight id without a store: %q", resp.InsightID)
	}
	if resp.Answer == "" {
		t.Error("the answer must survive a missing store")
	}
}

func TestInsightStaleOnHealthSnapshotChange(t *testing.T) {
	hStub := newHealthStubProvider()
	w := newAIWorld(t, newStubProvider(), hStub, DefaultConfig())
	// Key the stub's per-principal data/meta to the real session
	// principals (the world's UUIDs), like seedStub does for training.
	hStub.metaByUser[w.alice.UserID] = hStub.metaByUser["user-alice"]
	hStub.metaByUser[w.bob.UserID] = hStub.metaByUser["user-bob"]
	hStub.byUser[w.alice.UserID] = hStub.byUser["user-alice"]
	ctx := context.Background()
	resp, err := w.svc.Ask(ctx, tp(w.alice), AskInput{
		Question: "weight trend", Hint: "training_health_review", Save: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if resp.InsightID == "" {
		t.Fatal("insight id missing")
	}
	insights, err := w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 1 {
		t.Fatalf("insights = %d err %v", len(insights), err)
	}
	if insights[0].Stale {
		t.Fatal("fresh health insight should not be stale")
	}
	if len(insights[0].Citations) == 0 || insights[0].Citations[0].Tool != "health_period_summary" {
		t.Errorf("citations = %+v", insights[0].Citations)
	}
	// A health snapshot change (new points ingested) invalidates the
	// quoted numbers through the generalized snapshot fields.
	hStub.metaByUser[w.alice.UserID]["point_count"] = 99
	insights, err = w.svc.ListInsights(ctx, tp(w.alice))
	if err != nil || len(insights) != 1 {
		t.Fatalf("insights = %d err %v", len(insights), err)
	}
	if !insights[0].Stale || insights[0].StaleReason != "sync_or_derivation_changed" {
		t.Fatalf("insight = %+v, want stale labelled", insights[0])
	}
}
