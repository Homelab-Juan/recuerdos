package health

// ADR 0035 v2 persistence. StoreAccepted commits the event row, all
// metric values, all sleep stages, the idempotency record and the
// payload-free audit row in ONE transaction: any failure rolls back to
// zero rows (the v1 SQLiteRepository precedent). Reads are owner-scoped
// in SQL — household + resolved owner + accepted lifecycle + not
// deleted — never a post-fetch filter (SECURITY §10.7).

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// EventsStore is the v2 persistence seam. The production implementation
// is SQLiteEventsStore; the scope is exactly (resolved owner,
// health.event.create, eventId) like v1, with the event rows additive.
type EventsStore struct {
	DB  *sql.DB
	Now func() time.Time // nil => time.Now
}

func NewEventsStore(db *sql.DB) *EventsStore { return &EventsStore{DB: db} }

func (st *EventsStore) now() time.Time {
	if st.Now != nil {
		return st.Now().UTC()
	}
	return time.Now().UTC()
}

// V2IdempotencyRecord is the owner-scoped idempotency fact for one
// eventId under the v2 operation.
type V2IdempotencyRecord struct {
	Fingerprint    string
	ResponseStatus int
}

// LookupIdempotency returns the owner-scoped idempotency record for an
// eventId, if present. The scope is the resolved owner (not a
// credential), so replay survives credential rotation/re-pairing for
// the same user (the v1 Principal comment, carried over).
func (st *EventsStore) LookupIdempotency(ctx context.Context, p Principal, eventID string) (V2IdempotencyRecord, bool, error) {
	var rec V2IdempotencyRecord
	err := st.DB.QueryRowContext(ctx, `
		SELECT fingerprint, response_status FROM health_event_idempotency
		WHERE owner_user_id = ? AND operation = ? AND event_id = ?`,
		p.UserID, EventsOperation, eventID,
	).Scan(&rec.Fingerprint, &rec.ResponseStatus)
	if errors.Is(err, errNoRows) {
		return V2IdempotencyRecord{}, false, nil
	}
	if err != nil {
		return V2IdempotencyRecord{}, false, err
	}
	return rec, true, nil
}

// AcceptedV2Event is the atomic acceptance unit: event + values +
// stages + idempotency + audit in one transaction.
type AcceptedV2Event struct {
	Principal   Principal
	Event       *NormalizedV2Event
	Fingerprint string
}

// StoreAccepted persists one accepted v2 event atomically. It fails
// with ErrEventExists (never overwrites) when the eventId or the
// owner-scoped idempotency row already exists; the service re-reads and
// classifies the race. Accepted rows are immutable.
func (st *EventsStore) StoreAccepted(ctx context.Context, a AcceptedV2Event) error {
	n := a.Event
	if n == nil {
		return errors.New("health v2 store: normalized event required")
	}
	if a.Fingerprint == "" || len(a.Fingerprint) != 64 {
		return errors.New("health v2 store: fingerprint required")
	}
	now := st.now()
	nowStr := fmtTimeV2(now)

	tx, err := st.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	// Binding resolution mirrors the v1 pattern exactly: the active
	// device binding for the resolved principal inside the acceptance
	// transaction (the device-credential seam only resolves 'okok'
	// bindings, so that is the origin a v2 device event can attribute
	// to; the event's own origin_system stamp is the payload's
	// HealthKit provenance).
	bindingID, _, err := activeBindingID(ctx, tx, a.Principal, nil, OriginOkokIOS)
	if err != nil {
		return err
	}

	// Extensions: canonical JSON with sorted keys (encoding/json sorts
	// map keys); absent ≡ "{}". Reported-only content, never canonical
	// values; not exposed by the v2 read DTOs in this slice.
	extJSON := "{}"
	if len(n.Extensions) > 0 {
		b, err := json.Marshal(n.Extensions)
		if err != nil {
			return err
		}
		extJSON = string(b)
	}

	var measured, start, end, localDate, activityType any
	if n.MeasuredAtUTC != nil {
		measured = fmtTimeV2(*n.MeasuredAtUTC)
	}
	if n.StartUTC != nil {
		start = fmtTimeV2(*n.StartUTC)
	}
	if n.EndUTC != nil {
		end = fmtTimeV2(*n.EndUTC)
	}
	if n.LocalDate != nil {
		localDate = *n.LocalDate
	}
	if n.ActivityType != nil {
		activityType = *n.ActivityType
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO health_events (
			id, household_id, owner_user_id, binding_id, origin_system,
			acquired_via, decoder_id, contract_version, kind, value_class,
			timezone, offset_seconds, measured_at_utc, start_at_utc, end_at_utc,
			local_date, activity_type, fingerprint, extensions_json, received_at,
			lifecycle_state, deleted_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
			'accepted', NULL, 1)`,
		n.EventID, a.Principal.HouseholdID, a.Principal.UserID, bindingID,
		n.OriginSystem, n.AcquiredVia, n.DecoderID, n.ContractVersion, n.Kind,
		n.ValueClass, n.Timezone, n.OffsetSeconds, measured, start, end,
		localDate, activityType, a.Fingerprint, extJSON, nowStr)
	if err != nil {
		if isUniqueErr(err) {
			return ErrEventExists
		}
		return err
	}

	for i := range n.Values {
		v := &n.Values[i]
		var valText, valScaled, unit, scale any
		if v.PresenceStatus == PresenceReported {
			valText = *v.ValueText
			valScaled = *v.ValueScaled
			unit = *v.Unit
			scale = *v.Scale
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO health_event_values (
				event_id, ordinal, metric_id, presence_status,
				value_decimal, value_scaled, unit, scale)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			n.EventID, i+1, v.MetricID, v.PresenceStatus,
			valText, valScaled, unit, scale)
		if err != nil {
			if isUniqueErr(err) {
				return ErrEventExists
			}
			return err
		}
	}

	for i := range n.Stages {
		s := &n.Stages[i]
		_, err := tx.ExecContext(ctx, `
			INSERT INTO health_event_stages (event_id, ordinal, stage, start_at_utc, end_at_utc)
			VALUES (?, ?, ?, ?, ?)`,
			n.EventID, i+1, s.Stage, fmtTimeV2(s.StartUTC), fmtTimeV2(s.EndUTC))
		if err != nil {
			return err
		}
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO health_event_idempotency (
			owner_user_id, operation, event_id, fingerprint, response_status, received_at)
		VALUES (?, ?, ?, ?, 201, ?)`,
		a.Principal.UserID, EventsOperation, n.EventID, a.Fingerprint, nowStr)
	if err != nil {
		if isUniqueErr(err) {
			return ErrEventExists
		}
		return err
	}

	if err := insertHealthAudit(ctx, tx, a.Principal.UserID, a.Principal.HouseholdID,
		EventsOperation, n.EventID, "accepted", now); err != nil {
		return err
	}
	return tx.Commit()
}

// --- owner-scoped reads ---

// V2StoredEvent is the stored v2 event as read back (timestamps in
// their stored fixed-width UTC form; values/stages attached by the
// service in batched owner-scoped queries).
type V2StoredEvent struct {
	ID              string
	ContractVersion string
	Kind            string
	ValueClass      string
	OriginSystem    string
	AcquiredVia     string
	Timezone        string
	OffsetSeconds   int64
	MeasuredAtUTC   *string
	StartUTC        *string
	EndUTC          *string
	LocalDate       *string
	ActivityType    *string
	ReceivedAt      string
	Values          []V2StoredValue
	Stages          []V2StoredStage
}

// V2StoredValue is one stored metric row (reported rows carry the
// verbatim decimal string; non-reported rows carry NULLs).
type V2StoredValue struct {
	MetricID       string
	PresenceStatus string
	ValueDecimal   *string
	Unit           *string
}

// V2StoredStage is one stored sleep stage span.
type V2StoredStage struct {
	Stage    string
	StartUTC string
	EndUTC   string
}

const v2EventCols = `e.id, e.contract_version, e.kind, e.value_class, e.origin_system,
	e.acquired_via, e.timezone, e.offset_seconds, e.measured_at_utc, e.start_at_utc,
	e.end_at_utc, e.local_date, e.activity_type, e.received_at`

func scanV2Event(row interface{ Scan(...any) error }) (V2StoredEvent, error) {
	var e V2StoredEvent
	var measured, start, end, localDate, activityType sql.NullString
	err := row.Scan(&e.ID, &e.ContractVersion, &e.Kind, &e.ValueClass, &e.OriginSystem,
		&e.AcquiredVia, &e.Timezone, &e.OffsetSeconds, &measured, &start, &end,
		&localDate, &activityType, &e.ReceivedAt)
	if err != nil {
		return e, err
	}
	if measured.Valid {
		e.MeasuredAtUTC = &measured.String
	}
	if start.Valid {
		e.StartUTC = &start.String
	}
	if end.Valid {
		e.EndUTC = &end.String
	}
	if localDate.Valid {
		e.LocalDate = &localDate.String
	}
	if activityType.Valid {
		e.ActivityType = &activityType.String
	}
	e.Values = []V2StoredValue{}
	e.Stages = []V2StoredStage{}
	return e, nil
}

// V2EventFilter narrows the owner-scoped list. Kind is an optional
// closed-set token; From/To bound the event's sort instant
// (COALESCE(measured_at_utc, start_at_utc)) inclusively.
type V2EventFilter struct {
	Kind string
	From *time.Time
	To   *time.Time
}

// ListPage returns up to limit rows of the caller's accepted v2 events,
// ordered by sort instant DESC, id ASC. whenSet carries the keyset
// cursor position (sort instant + id of the last row of the previous
// page). The sort-instant comparison is exact because stored and cursor
// timestamps are fixed-width UTC strings.
func (st *EventsStore) ListPage(ctx context.Context, p Principal, filter V2EventFilter, limit int, afterSort, afterID string) ([]V2StoredEvent, error) {
	q := `SELECT ` + v2EventCols + ` FROM health_events e
		WHERE e.household_id = ? AND e.owner_user_id = ?
			AND e.lifecycle_state = 'accepted' AND e.deleted_at IS NULL`
	args := []any{p.HouseholdID, p.UserID}
	if filter.Kind != "" {
		q += ` AND e.kind = ?`
		args = append(args, filter.Kind)
	}
	if filter.From != nil {
		q += ` AND COALESCE(e.measured_at_utc, e.start_at_utc) >= ?`
		args = append(args, fmtTimeV2(*filter.From))
	}
	if filter.To != nil {
		q += ` AND COALESCE(e.measured_at_utc, e.start_at_utc) <= ?`
		args = append(args, fmtTimeV2(*filter.To))
	}
	if afterSort != "" {
		q += ` AND (COALESCE(e.measured_at_utc, e.start_at_utc) < ?
			OR (COALESCE(e.measured_at_utc, e.start_at_utc) = ? AND e.id > ?))`
		args = append(args, afterSort, afterSort, afterID)
	}
	q += ` ORDER BY COALESCE(e.measured_at_utc, e.start_at_utc) DESC, e.id ASC LIMIT ?`
	args = append(args, limit)
	rows, err := st.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []V2StoredEvent{}
	for rows.Next() {
		e, err := scanV2Event(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := st.attachValuesStages(ctx, p, out); err != nil {
		return nil, err
	}
	return out, nil
}

// EventByID returns one accepted v2 event of the caller's own, with
// values and stages attached. Unknown, other-owner and deleted events
// are all ErrEventNotFound (hidden ≡ missing).
func (st *EventsStore) EventByID(ctx context.Context, p Principal, eventID string) (V2StoredEvent, error) {
	e, err := scanV2Event(st.DB.QueryRowContext(ctx, `
		SELECT `+v2EventCols+` FROM health_events e
		WHERE e.household_id = ? AND e.owner_user_id = ?
			AND e.lifecycle_state = 'accepted' AND e.deleted_at IS NULL AND e.id = ?`,
		p.HouseholdID, p.UserID, eventID))
	if errors.Is(err, errNoRows) {
		return V2StoredEvent{}, ErrEventNotFound
	}
	if err != nil {
		return V2StoredEvent{}, err
	}
	if err := st.attachValuesStages(ctx, p, []V2StoredEvent{e}); err != nil {
		return V2StoredEvent{}, err
	}
	return e, nil
}

// attachValuesStages fills each event's Values (delivery ordinal order)
// and Stages with batched owner-scoped queries. The event IDs come from
// the already owner-filtered page; the join re-asserts the owner scope
// in SQL (defense in depth, the v1 attachSummaryValues precedent).
func (st *EventsStore) attachValuesStages(ctx context.Context, p Principal, page []V2StoredEvent) error {
	if len(page) == 0 {
		return nil
	}
	placeholders := make([]string, len(page))
	args := []any{p.HouseholdID, p.UserID}
	for i := range page {
		placeholders[i] = "?"
		args = append(args, page[i].ID)
	}
	in := `(` + strings.Join(placeholders, ",") + `)`

	rows, err := st.DB.QueryContext(ctx, `
		SELECT v.event_id, v.metric_id, v.presence_status, v.value_decimal, v.unit
		FROM health_event_values v
		JOIN health_events e ON e.id = v.event_id
		WHERE e.household_id = ? AND e.owner_user_id = ?
			AND e.lifecycle_state = 'accepted' AND e.deleted_at IS NULL
			AND v.event_id IN `+in+`
		ORDER BY v.event_id, v.ordinal`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	byEvent := map[string][]V2StoredValue{}
	for rows.Next() {
		var eventID string
		var v V2StoredValue
		var txt, unit sql.NullString
		if err := rows.Scan(&eventID, &v.MetricID, &v.PresenceStatus, &txt, &unit); err != nil {
			return err
		}
		if txt.Valid {
			x := txt.String
			v.ValueDecimal = &x
		}
		if unit.Valid {
			x := unit.String
			v.Unit = &x
		}
		byEvent[eventID] = append(byEvent[eventID], v)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()

	rows2, err := st.DB.QueryContext(ctx, `
		SELECT s.event_id, s.stage, s.start_at_utc, s.end_at_utc
		FROM health_event_stages s
		JOIN health_events e ON e.id = s.event_id
		WHERE e.household_id = ? AND e.owner_user_id = ?
			AND e.lifecycle_state = 'accepted' AND e.deleted_at IS NULL
			AND s.event_id IN `+in+`
		ORDER BY s.event_id, s.ordinal`, args...)
	if err != nil {
		return err
	}
	defer rows2.Close()
	byEventStages := map[string][]V2StoredStage{}
	for rows2.Next() {
		var eventID string
		var s V2StoredStage
		if err := rows2.Scan(&eventID, &s.Stage, &s.StartUTC, &s.EndUTC); err != nil {
			return err
		}
		byEventStages[eventID] = append(byEventStages[eventID], s)
	}
	if err := rows2.Err(); err != nil {
		return err
	}
	for i := range page {
		if vs, ok := byEvent[page[i].ID]; ok {
			page[i].Values = vs
		}
		if ss, ok := byEventStages[page[i].ID]; ok {
			page[i].Stages = ss
		}
	}
	return nil
}
