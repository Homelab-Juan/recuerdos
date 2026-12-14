package health

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

var (
	aliceP = Principal{UserID: "user-alice", HouseholdID: "hh-1"}
	bobP   = Principal{UserID: "user-bob", HouseholdID: "hh-1"}
)

const gv1Slot = "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c"

func newService() (*IngestService, *fakeRepo) {
	repo := newFakeRepo()
	repo.seedBinding(aliceP, gv1Slot)
	repo.seedBinding(bobP, "11111111-2222-4333-8444-555555555555")
	svc := &IngestService{Repo: repo, Now: func() time.Time { return testNow }}
	return svc, repo
}

func ingestMap(t *testing.T, svc *IngestService, p Principal, m map[string]any) (IngestResult, error) {
	t.Helper()
	req, err := DecodeRequest(mustJSON(t, m))
	if err != nil {
		return IngestResult{}, err
	}
	return svc.Ingest(context.Background(), p, req)
}

func TestServiceFirstAcceptanceAndExactReplay(t *testing.T) {
	svc, repo := newService()
	res, err := ingestMap(t, svc, aliceP, gv1Map())
	if err != nil {
		t.Fatalf("first acceptance: %v", err)
	}
	if res.Replayed || res.EventID != "00000000-0000-4000-8000-0000000000a1" {
		t.Fatalf("result = %+v", res)
	}
	res, err = ingestMap(t, svc, aliceP, gv1Map())
	if err != nil || !res.Replayed {
		t.Fatalf("exact replay = %+v err=%v", res, err)
	}
	if repo.eventCount() != 1 || repo.stores() != 1 {
		t.Fatalf("events=%d stores=%d, want 1/1 (replay must not re-store)", repo.eventCount(), repo.stores())
	}
}

func TestServiceDifferentPayloadSameKeyIsReuse(t *testing.T) {
	svc, repo := newService()
	if _, err := ingestMap(t, svc, aliceP, gv1Map()); err != nil {
		t.Fatalf("seed: %v", err)
	}
	m := gv1Map()
	valueOf(m, "weight")["value"] = "82.34" // string identity differs ("82.340")
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("err = %v, want ErrIdempotencyReuse (409)", err)
	}
	if repo.eventCount() != 1 {
		t.Fatalf("reuse stored a second event")
	}
}

func TestServiceCrossPrincipalConflictIsGeneric(t *testing.T) {
	svc, repo := newService()
	if _, err := ingestMap(t, svc, aliceP, gv1Map()); err != nil {
		t.Fatalf("seed: %v", err)
	}
	// Same payload under bob: conflict.
	_, errSame := ingestMap(t, svc, bobP, gv1Map())
	// Different payload, same eventId under bob: identical conflict
	// class — bob cannot distinguish same-fingerprint from different.
	m := gv1Map()
	valueOf(m, "weight")["value"] = "55.5"
	m["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	_, errDiff := ingestMap(t, svc, bobP, m)
	for name, err := range map[string]error{"same": errSame, "diff": errDiff} {
		if !errors.Is(err, ErrIDConflict) {
			t.Fatalf("%s err = %v, want ErrIDConflict", name, err)
		}
	}
	if errSame.Error() != errDiff.Error() {
		t.Fatalf("cross-principal errors differ (oracle): %q vs %q", errSame, errDiff)
	}
	if repo.eventCount() != 1 {
		t.Fatalf("bob stored an event for alice's id")
	}
	// Bob's own distinct event is independent.
	m2 := gv1Map()
	m2["eventId"] = "00000000-0000-4000-8000-0000000000b9"
	m2["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	res, err := ingestMap(t, svc, bobP, m2)
	if err != nil || res.Replayed {
		t.Fatalf("bob own event = %+v err=%v", res, err)
	}
}

func TestServiceTombstonedReplayNeverResurrects(t *testing.T) {
	svc, repo := newService()
	req := mustDecode(t, gv1Map())
	repo.seedTombstone(Str(req.EventID), aliceP, Fingerprint(req))
	res, err := svc.Ingest(context.Background(), aliceP, req)
	if err != nil || !res.Replayed {
		t.Fatalf("tombstone replay = %+v err=%v, want replayed ack", res, err)
	}
	if repo.eventCount() != 0 || repo.stores() != 0 {
		t.Fatalf("tombstoned event resurrected (events=%d)", repo.eventCount())
	}
	// Same tombstoned id, different fingerprint => reuse conflict
	// (fingerprint lookup precedes any state consideration).
	m := gv1Map()
	valueOf(m, "weight")["value"] = "90.0"
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("tombstone diff-fp err = %v", err)
	}
}

func TestServiceRejectionCreatesNoIdempotencyRecord(t *testing.T) {
	svc, repo := newService()
	m := gv1Map()
	m["profileSnapshot"].(map[string]any)["ageYears"] = 12
	valueOf(m, "water_percent")["value"] = "0" // GV-6c reject
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("err = %v, want ErrValidation", err)
	}
	if repo.recordCount() != 0 {
		t.Fatalf("rejection created %d idempotency records", repo.recordCount())
	}
	// Corrected resubmit is a clean first acceptance.
	res, err := ingestMap(t, svc, aliceP, gv1Map())
	if err != nil || res.Replayed {
		t.Fatalf("corrected resubmit = %+v err=%v", res, err)
	}
}

func TestServiceContractGateAfterFingerprintLookup(t *testing.T) {
	svc, repo := newService()
	// Unknown major on a fresh event: 422-class, nothing stored.
	m := gv1Map()
	m["contractVersion"] = "2.0"
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrUnsupportedContractVersion) {
		t.Fatalf("err = %v, want ErrUnsupportedContractVersion", err)
	}
	if repo.recordCount() != 0 {
		t.Fatalf("contract-gate rejection stored a record")
	}
	// Accept a good event, then a same-id different-payload resubmit
	// carrying an unknown major must hit fingerprint lookup FIRST
	// (409 reuse), not the contract gate.
	if _, err := ingestMap(t, svc, aliceP, gv1Map()); err != nil {
		t.Fatalf("seed: %v", err)
	}
	m = gv1Map()
	m["contractVersion"] = "2.0"
	valueOf(m, "weight")["value"] = "1.0"
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("precedence err = %v, want ErrIdempotencyReuse before contract gate", err)
	}
	// Cross-principal also precedes the contract gate.
	if _, err := ingestMap(t, svc, bobP, m); !errors.Is(err, ErrIDConflict) {
		t.Fatalf("cross-principal precedence err = %v, want ErrIDConflict", err)
	}
}

func TestServiceAttributionSlotMismatchIsAmbiguous(t *testing.T) {
	svc, repo := newService()
	// GV-6a: slot digest != bound slot (foreign scale) => generic 422.
	m := gv1Map()
	m["deviceSlot"] = "11111111-2222-4333-8444-555555555555" // bob's enrolled slot presented by alice
	if _, err := ingestMap(t, svc, aliceP, m); !errors.Is(err, ErrValidation) {
		t.Fatalf("err = %v, want generic ErrValidation", err)
	}
	if repo.recordCount() != 0 {
		t.Fatalf("ambiguous attribution stored a record")
	}
	// Null slot under alice's slotted binding attributes by
	// bound-profile assertion (accepted residual).
	m = gv1Map()
	m["deviceSlot"] = nil
	if _, err := ingestMap(t, svc, aliceP, m); err != nil {
		t.Fatalf("null-slot bound-profile acceptance rejected: %v", err)
	}
	// Unknown principal (no binding) is ambiguous too.
	svc2, _ := newService()
	if _, err := ingestMap(t, svc2, Principal{UserID: "ghost", HouseholdID: "hh-1"}, gv1Map()); !errors.Is(err, ErrValidation) {
		t.Fatalf("no-binding err = %v", err)
	}
}

func TestServiceHouseholdMismatchBindingIsAmbiguous(t *testing.T) {
	svc, repo := newService()
	repo.bindings[aliceP.UserID+"|"+OriginOkokIOS] = Binding{
		OwnerUserID: aliceP.UserID, HouseholdID: "hh-other",
		SlotDigestHex: SlotDigestHex(gv1Slot),
	}
	if _, err := ingestMap(t, svc, aliceP, gv1Map()); !errors.Is(err, ErrValidation) {
		t.Fatalf("household mismatch err = %v, want generic ErrValidation", err)
	}
	if repo.recordCount() != 0 {
		t.Fatalf("household-mismatched attribution stored a record")
	}
}

func TestServiceConcurrentDuplicateIngestStoresOnce(t *testing.T) {
	svc, repo := newService()
	req := mustDecode(t, gv1Map())
	const n = 16
	var wg sync.WaitGroup
	results := make([]IngestResult, n)
	errs := make([]error, n)
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], errs[i] = svc.Ingest(context.Background(), aliceP, req)
		}(i)
	}
	wg.Wait()
	fresh := 0
	for i := range n {
		if errs[i] != nil {
			t.Fatalf("goroutine %d err = %v", i, errs[i])
		}
		if !results[i].Replayed {
			fresh++
		}
	}
	if fresh != 1 || repo.eventCount() != 1 {
		t.Fatalf("fresh=%d events=%d, want exactly 1", fresh, repo.eventCount())
	}
}
