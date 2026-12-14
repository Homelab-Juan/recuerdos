package health

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
)

// Principal is the ALREADY-RESOLVED owner identity for ingestion:
// credential -> binding -> owner user (ADR 0014 D4), resolved by the
// authentication seam outside this package. It is never derived from
// payload fields. Because idempotency scope is the resolved owner
// (not a credential), replay survives credential rotation/re-pairing
// for the same user — a changed credential resolving to the same
// Principal is the same idempotency principal.
type Principal struct {
	UserID      string
	HouseholdID string
}

// Binding is the subject-confirmed credential↔user mapping view the
// ingest decision needs. SlotDigestHex is SHA-256 of the opaque
// deviceSlot label (hex); "" means no slot is enrolled.
type Binding struct {
	OwnerUserID   string
	HouseholdID   string
	SlotDigestHex string
}

// StoredRecord is the idempotency/identity fact for one eventId,
// regardless of which principal submitted it. HouseholdID may be
// "" for records seeded before household capture (test seeds);
// the service checks it only when present (defense in depth — the
// authentication seam already guarantees the resolved pair).
type StoredRecord struct {
	OwnerUserID string
	HouseholdID string
	Fingerprint string
	Tombstoned  bool
}

// AcceptedEvent is the atomic acceptance unit a production
// repository must persist in ONE transaction (event + values +
// snapshot + idempotency record + payload-free audit, ADR 0014 D4).
// The production implementation is SQLiteRepository (sqlstore.go);
// tests additionally use a deterministic in-memory fake.
type AcceptedEvent struct {
	Principal   Principal
	EventID     string
	Fingerprint string
	Normalized  *NormalizedEvent
	Request     *MeasureEventRequest
	// Provider provenance (ADR 0016); empty defaults to the
	// openScale iOS provider for existing callers/tests.
	OriginSystem string
	AcquiredVia  string
}

// Repository is the narrow Health-specific persistence seam.
// StoreAccepted MUST be atomic and MUST fail with ErrEventExists
// (not overwrite) when the eventId is already present; the service
// re-reads and classifies the race.
type Repository interface {
	Lookup(ctx context.Context, eventID string) (StoredRecord, bool, error)
	BindingForOrigin(ctx context.Context, p Principal, originSystem string) (Binding, error)
	StoreAccepted(ctx context.Context, a AcceptedEvent) error
}

// SlotDigestHex is the server-side digest of an opaque deviceSlot
// label (ADR 0014 D3: plain SHA-256 over the 122-bit-random label).
// A MAC is never digested: decode already rejects non-UUID labels.
// The hex text form is only this in-memory seam's representation;
// the physical column is a fixed 32-byte BLOB (migration 00005) —
// repositories convert at their boundary.
func SlotDigestHex(label string) string {
	sum := sha256.Sum256([]byte(label))
	return hex.EncodeToString(sum[:])
}
