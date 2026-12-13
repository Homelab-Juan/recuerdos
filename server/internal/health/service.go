package health

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

// IngestService is the Health-domain acceptance decision logic
// (ADR 0014 D4 precedence): fingerprint lookup before any state
// rejection -> cross-principal conflict -> contract-version gate ->
// attribution -> tiered validation -> atomic acceptance. It is
// deliberately NOT a generic idempotency framework: the scope is
// exactly (resolved owner, health.measurement_event.create, eventId)
// and payload_hash is the fingerprint.
//
// Rejections create no idempotency record, so a corrected resubmit
// is a clean first acceptance.
type IngestService struct {
	Repo Repository
	Now  func() time.Time // nil => time.Now
}

func (s *IngestService) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

type IngestResult struct {
	EventID  string
	Replayed bool
}

func (s *IngestService) Ingest(ctx context.Context, p Principal, req *MeasureEventRequest) (IngestResult, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return IngestResult{}, validationf("resolved principal required")
	}
	eventID := Str(req.EventID)
	fp := Fingerprint(req)

	// 1. Fingerprint lookup BEFORE any state rejection: an exact
	// replay acks even for a tombstoned event (never resurrects).
	if result, done, err := s.classifyExisting(ctx, p, eventID, fp); done {
		return result, err
	} else if err != nil {
		return IngestResult{}, err
	}

	// 2. Contract-version gate (unknown major / malformed: fail closed).
	if err := CheckContractVersion(Str(req.ContractVersion)); err != nil {
		return IngestResult{}, err
	}

	// 3. Attribution: the credential-resolved principal must own an
	// active binding; a presented slot label must match the enrolled
	// slot digest (no auto-enrollment). A null slot attributes by
	// the bound-profile assertion (accepted T-21 residual). Ambiguity
	// is a generic validation failure naming no candidates.
	binding, err := s.Repo.Binding(ctx, p)
	if err != nil {
		if errors.Is(err, ErrNoBinding) {
			return IngestResult{}, validationf("attribution ambiguous")
		}
		return IngestResult{}, err
	}
	if binding.OwnerUserID != p.UserID || binding.HouseholdID != p.HouseholdID {
		return IngestResult{}, validationf("attribution ambiguous")
	}
	if req.DeviceSlot != nil {
		if binding.SlotDigestHex == "" ||
			!strings.EqualFold(SlotDigestHex(*req.DeviceSlot), binding.SlotDigestHex) {
			return IngestResult{}, validationf("attribution ambiguous")
		}
	}

	// 4. Tiered validation / normalization.
	normalized, err := NormalizeAndValidate(req, s.now())
	if err != nil {
		return IngestResult{}, err
	}

	// 5. Atomic acceptance (repository transaction in production).
	err = s.Repo.StoreAccepted(ctx, AcceptedEvent{
		Principal: p, EventID: eventID, Fingerprint: fp,
		Normalized: normalized, Request: req,
	})
	if errors.Is(err, ErrEventExists) {
		// Lost a concurrent race: classify against the winner.
		return s.classifyExistingResult(ctx, p, eventID, fp)
	}
	if err != nil {
		return IngestResult{}, err
	}
	return IngestResult{EventID: eventID, Replayed: false}, nil
}

// classifyExisting reports (result, done=true) when a record for
// eventID already exists. Cross-principal existence is reported as
// the same generic conflict regardless of fingerprint, so a second
// principal learns nothing about the first principal's payload.
func (s *IngestService) classifyExisting(ctx context.Context, p Principal, eventID, fp string) (IngestResult, bool, error) {
	rec, found, err := s.Repo.Lookup(ctx, eventID)
	if err != nil {
		return IngestResult{}, true, err
	}
	if !found {
		return IngestResult{}, false, nil
	}
	if rec.OwnerUserID != p.UserID || (rec.HouseholdID != "" && rec.HouseholdID != p.HouseholdID) {
		return IngestResult{}, true, fmt.Errorf("%w: identifier already exists", ErrIDConflict)
	}
	if rec.Fingerprint != fp {
		return IngestResult{}, true, fmt.Errorf("%w: key reused with a different payload", ErrIdempotencyReuse)
	}
	// Exact replay: ack, never resurrect. rec.Tombstoned changes
	// nothing here by design — a tombstoned event's field-identical
	// replay acks 200 and its rows stay deleted (no Store call).
	return IngestResult{EventID: eventID, Replayed: true}, true, nil
}

func (s *IngestService) classifyExistingResult(ctx context.Context, p Principal, eventID, fp string) (IngestResult, error) {
	result, done, err := s.classifyExisting(ctx, p, eventID, fp)
	if !done {
		return IngestResult{}, errors.New("store race unresolved")
	}
	return result, err
}
