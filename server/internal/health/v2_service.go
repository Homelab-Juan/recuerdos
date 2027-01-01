package health

// ADR 0035 v2 acceptance decision logic, mirroring the v1 IngestService
// precedence: owner-scoped fingerprint lookup BEFORE any state
// rejection (a replay acks even if the row was later tombstoned — v2
// has no delete path yet, but the order is frozen) -> contract-version
// gate -> tiered validation -> atomic acceptance. The v1 IngestService
// is untouched; v2 is a separate additive service.

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// EventsService serves the v2 health-events contract (ADR 0035):
// ingestion on POST /api/v1/health/events (ADR 0036 §1: device
// credential or first-party session bearer, shape-selected) and
// owner-scoped session reads.
type EventsService struct {
	Store *EventsStore
}

// NewEventsService wires the production store over the shared database.
func NewEventsService(db *sql.DB) *EventsService {
	return &EventsService{Store: NewEventsStore(db)}
}

// EventsIngestResult is the v2 acceptance outcome.
type EventsIngestResult struct {
	EventID  string
	Replayed bool
}

// Create runs the v2 acceptance decision for one strictly decoded
// request under the resolved device principal. Rejections create no
// idempotency record, so a corrected resubmit is a clean first
// acceptance (the v1 rule, carried over).
func (s *EventsService) Create(ctx context.Context, p Principal, req *EventCreateRequest) (EventsIngestResult, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return EventsIngestResult{}, validationf("resolved principal required")
	}
	eventID := Str(req.EventID)
	fp := FingerprintEventV2(req)

	// 1. Owner-scoped fingerprint lookup BEFORE any state rejection:
	// an exact replay acks; a different payload under the same eventId
	// is the idempotency-reuse conflict.
	rec, found, err := s.Store.LookupIdempotency(ctx, p, eventID)
	if err != nil {
		return EventsIngestResult{}, err
	}
	if found {
		if rec.Fingerprint != fp {
			return EventsIngestResult{}, fmt.Errorf("%w: key reused with a different payload", ErrIdempotencyReuse)
		}
		return EventsIngestResult{EventID: eventID, Replayed: true}, nil
	}

	// 2. Contract-version gate: only "2.0" (fail closed; missing/typed
	// wrong already rejected at decode).
	if Str(req.ContractVersion) != ContractVersionV2 {
		return EventsIngestResult{}, fmt.Errorf("%w: v2 route accepts only %s", ErrUnsupportedContractVersion, ContractVersionV2)
	}

	// 3. Tiered validation / normalization (kind gating, registry,
	// spans, decimal grammar).
	normalized, err := normalizeEventV2(req)
	if err != nil {
		return EventsIngestResult{}, err
	}

	// 4. Atomic acceptance (repository transaction in production).
	err = s.Store.StoreAccepted(ctx, AcceptedV2Event{
		Principal: p, Event: normalized, Fingerprint: fp,
	})
	if errors.Is(err, ErrEventExists) {
		// Lost a concurrent race (or the global event-id collides with
		// another owner's event): re-classify against the owner scope.
		rec2, found2, err2 := s.Store.LookupIdempotency(ctx, p, eventID)
		if err2 != nil {
			return EventsIngestResult{}, err2
		}
		if found2 {
			if rec2.Fingerprint != fp {
				return EventsIngestResult{}, fmt.Errorf("%w: key reused with a different payload", ErrIdempotencyReuse)
			}
			return EventsIngestResult{EventID: eventID, Replayed: true}, nil
		}
		// Not in this owner's scope: the event id belongs to another
		// principal (or raced out of existence). The same generic
		// conflict v1 reports for cross-principal existence — a second
		// principal learns nothing about the first.
		return EventsIngestResult{}, fmt.Errorf("%w: identifier already exists", ErrIDConflict)
	}
	if err != nil {
		return EventsIngestResult{}, err
	}
	return EventsIngestResult{EventID: eventID, Replayed: false}, nil
}

// --- owner-scoped reads ---

// v2EventCursor is the opaque keyset cursor: the sort instant
// (COALESCE(measured_at_utc, start_at_utc), fixed-width UTC) and the
// event id of the last row served. Base64url-encoded JSON.
type v2EventCursor struct {
	SortInstant string `json:"s"`
	ID          string `json:"id"`
}

func encodeV2EventCursor(c v2EventCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeV2EventCursor(s string) (v2EventCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return v2EventCursor{}, validationf("cursor is invalid")
	}
	var c v2EventCursor
	if err := json.Unmarshal(b, &c); err != nil || c.ID == "" {
		return v2EventCursor{}, validationf("cursor is invalid")
	}
	// The sort instant must be a strict UTC timestamp; the stored form
	// is fixed-width, so any other spelling cannot be compared exactly.
	if _, err := time.Parse(v2TimeFormat, c.SortInstant); err != nil {
		return v2EventCursor{}, validationf("cursor is invalid")
	}
	return c, nil
}

// List returns one cursor page of the caller's accepted v2 events,
// ordered by sort instant DESC, id ASC, with values/stages attached.
// nextCursor is "" when the page is exhausted.
func (s *EventsService) List(ctx context.Context, p Principal, filter V2EventFilter, limit int, cursor string) ([]V2StoredEvent, string, error) {
	if limit < 1 {
		limit = v2ListDefaultLimit
	}
	var afterSort, afterID string
	if cursor != "" {
		c, err := decodeV2EventCursor(cursor)
		if err != nil {
			return nil, "", err
		}
		afterSort, afterID = c.SortInstant, c.ID
	}
	// Fetch one extra row to detect "more pages" without a count query.
	page, err := s.Store.ListPage(ctx, p, filter, limit+1, afterSort, afterID)
	if err != nil {
		return nil, "", err
	}
	next := ""
	if len(page) > limit {
		last := page[limit-1]
		page = page[:limit]
		sortInstant := ""
		if last.MeasuredAtUTC != nil {
			sortInstant = *last.MeasuredAtUTC
		} else if last.StartUTC != nil {
			sortInstant = *last.StartUTC
		}
		next = encodeV2EventCursor(v2EventCursor{SortInstant: sortInstant, ID: last.ID})
	}
	return page, next, nil
}

// EventDetail returns one of the caller's own accepted v2 events.
// Unknown, other-owner and deleted events are all ErrEventNotFound
// (hidden ≡ missing, byte-identical 404).
func (s *EventsService) EventDetail(ctx context.Context, p Principal, eventID string) (V2StoredEvent, error) {
	return s.Store.EventByID(ctx, p, eventID)
}
