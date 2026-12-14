package health

import (
	"context"
	"sync"
)

// fakeRepo is a deterministic in-memory Repository for tests. It
// mirrors the production contract: StoreAccepted is atomic and
// fails with ErrEventExists instead of overwriting.
type fakeRepo struct {
	mu        sync.Mutex
	records   map[string]StoredRecord
	events    map[string]AcceptedEvent
	bindings  map[string]Binding // by owner user ID
	storeCall int
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{
		records:  map[string]StoredRecord{},
		events:   map[string]AcceptedEvent{},
		bindings: map[string]Binding{},
	}
}

func (f *fakeRepo) Lookup(_ context.Context, eventID string) (StoredRecord, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	rec, ok := f.records[eventID]
	return rec, ok, nil
}

func (f *fakeRepo) BindingForOrigin(_ context.Context, p Principal, originSystem string) (Binding, error) {
	if originSystem == "" {
		originSystem = OriginOkokIOS
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	b, ok := f.bindings[p.UserID+"|"+originSystem]
	if !ok {
		return Binding{}, ErrNoBinding
	}
	return b, nil
}

func (f *fakeRepo) StoreAccepted(_ context.Context, a AcceptedEvent) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, exists := f.records[a.EventID]; exists {
		return ErrEventExists
	}
	f.records[a.EventID] = StoredRecord{OwnerUserID: a.Principal.UserID, HouseholdID: a.Principal.HouseholdID, Fingerprint: a.Fingerprint}
	f.events[a.EventID] = a
	f.storeCall++
	return nil
}

// --- test seeding / inspection helpers ---

func (f *fakeRepo) seedBinding(p Principal, slotLabel string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	b := Binding{OwnerUserID: p.UserID, HouseholdID: p.HouseholdID}
	if slotLabel != "" {
		b.SlotDigestHex = SlotDigestHex(slotLabel)
	}
	f.bindings[p.UserID+"|"+OriginOkokIOS] = b
}

func (f *fakeRepo) seedCloudBinding(p Principal) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.bindings[p.UserID+"|"+OriginOkokCloud] = Binding{OwnerUserID: p.UserID, HouseholdID: p.HouseholdID}
}

func (f *fakeRepo) seedTombstone(eventID string, p Principal, fingerprint string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.records[eventID] = StoredRecord{OwnerUserID: p.UserID, HouseholdID: p.HouseholdID, Fingerprint: fingerprint, Tombstoned: true}
}

func (f *fakeRepo) eventCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.events)
}

func (f *fakeRepo) recordCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.records)
}

func (f *fakeRepo) stores() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.storeCall
}
