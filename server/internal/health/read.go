package health

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var ErrEventNotFound = errors.New("event not found")

// ReadService serves owner-scoped Health reads. Every query filters
// by household + resolved owner + lifecycle='accepted' in SQL —
// authorization is never a post-fetch filter, and tombstoned/hidden
// rows behave exactly as missing (SECURITY §10.7).
type ReadService struct {
	DB  *sql.DB
	Now func() time.Time // nil => time.Now
}

func NewReadService(db *sql.DB) *ReadService { return &ReadService{DB: db} }

func (s *ReadService) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// DeleteEvent tombstones one of the principal's own accepted
// events (owner_deleted; ADR 0013 D4 — the only deletion authority
// for health records). Cross-principal and already-deleted ids are
// indistinguishable from missing (ErrEventNotFound), matching the
// read-side hidden≡missing rule. Ingest replays of a tombstoned
// event still ack without resurrecting (service.go step 1).
func (s *ReadService) DeleteEvent(ctx context.Context, p Principal, eventID string) error {
	nowStr := fmtTime(s.now())
	res, err := s.DB.ExecContext(ctx, `
		UPDATE health_measurement_events
		SET lifecycle_state = 'owner_deleted', deleted_at = ?, deletion_provenance = 'owner_deleted',
			updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND owner_user_id = ? AND lifecycle_state = 'accepted'`,
		nowStr, nowStr, eventID, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrEventNotFound
	}
	return nil
}

// SummaryValue is the list-projection metric row (M10.9 additive):
// the delivered value and its provenance class, without the
// per-value calculation stamps the detail read carries. Values are
// batched for the whole page in one owner-scoped query so history
// lists never need one detail request per event.
type SummaryValue struct {
	Kind                  string
	ValueClass            string
	PresenceStatus        string
	Value                 *string
	Unit                  *string
	NormalizedValueScaled *int64
	NormalizedUnit        *string
}

// EventSummary is the list projection (no refs/digests).
type EventSummary struct {
	EventID               string
	MeasuredAtUTC         *time.Time
	MeasuredLocal         *string
	MeasuredTimezone      *string
	MeasuredOffsetSeconds *int64
	TimeBasis             string
	DerivationStatus      string
	ContractVersion       string
	ProvenanceEpoch       string
	DeviceClassReported   *string
	IngestedAt            time.Time
	Values                []SummaryValue
}

// ValueDetail is one stored metric row as delivered + normalized.
type ValueDetail struct {
	Kind                  string
	ValueClass            string
	PresenceStatus        string
	Value                 *string
	Unit                  *string
	NormalizedValueScaled *int64
	NormalizedUnit        *string
	NormalizationVersion  string
	CalculationLocation   string
	CalculatorID          string
	DecoderID             string
}

// SnapshotDetail is the stored profile snapshot (or explicit missing).
type SnapshotDetail struct {
	Disposition             string
	AgeYears                *int64
	SexCategory             *string
	SexEncoding             *string
	HeightValue             *string
	HeightUnit              *string
	HeightNormalizedMM      *int64
	ProfileConfigStatus     *string
	UnitPreferencesReported *string
	ActivityLevelReported   *string
	AthleteModeReported     *string
}

// EventDetail is the full owner-scoped detail projection.
type EventDetail struct {
	EventSummary
	OriginSystem          string
	AcquiredVia           string
	AttributionStatus     string
	NormalizationVersion  string
	DerivationVersion     string
	TimestampDisagreement bool
	FutureAtIngest        bool
	EpochSuspect          bool
	ClientCreatedAt       *string
	Extensions            json.RawMessage
	ExtensionsDisposition string // "reported_only" when present, else ""
	Values                []ValueDetail
	Snapshot              SnapshotDetail
	DataQualityFlags      []string
}

type eventCursor struct {
	NullGroup int    `json:"n"`
	Measured  string `json:"m,omitempty"`
	Created   string `json:"c"`
	ID        string `json:"id"`
}

func encodeEventCursor(c eventCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeEventCursor(s string) (eventCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return eventCursor{}, validationf("cursor is invalid")
	}
	var c eventCursor
	if err := json.Unmarshal(b, &c); err != nil || (c.NullGroup != 0 && c.NullGroup != 1) || c.ID == "" {
		return eventCursor{}, validationf("cursor is invalid")
	}
	if _, err := parseTime(c.Created); err != nil {
		return eventCursor{}, validationf("cursor is invalid")
	}
	if c.NullGroup == 0 {
		if _, err := parseTime(c.Measured); err != nil {
			return eventCursor{}, validationf("cursor is invalid")
		}
	}
	return c, nil
}

const eventSummaryCols = `e.id, e.measured_at_utc, e.measured_local, e.measured_timezone,
	e.measured_offset_seconds, e.time_basis, e.time_derivation_status, e.contract_version,
	e.provenance_epoch, e.device_class_reported, e.created_at`

func scanSummary(row interface{ Scan(...any) error }) (EventSummary, error) {
	var s EventSummary
	var measured, local, tz, deviceClass, createdStr sql.NullString
	var offset sql.NullInt64
	err := row.Scan(&s.EventID, &measured, &local, &tz, &offset, &s.TimeBasis,
		&s.DerivationStatus, &s.ContractVersion, &s.ProvenanceEpoch, &deviceClass, &createdStr)
	if err != nil {
		return s, err
	}
	if measured.Valid && measured.String != "" {
		if t, err := parseTime(measured.String); err == nil {
			s.MeasuredAtUTC = &t
		}
	}
	if local.Valid {
		v := local.String
		s.MeasuredLocal = &v
	}
	if tz.Valid {
		v := tz.String
		s.MeasuredTimezone = &v
	}
	if offset.Valid {
		v := offset.Int64
		s.MeasuredOffsetSeconds = &v
	}
	if deviceClass.Valid {
		v := deviceClass.String
		s.DeviceClassReported = &v
	}
	if createdStr.Valid {
		if t, err := parseTime(createdStr.String); err == nil {
			s.IngestedAt = t
		}
	}
	return s, nil
}

// ListEvents returns one cursor page ordered measured_at_utc DESC,
// id ASC with NULL-UTC rows last (group ordered created_at DESC, id ASC).
func (s *ReadService) ListEvents(ctx context.Context, p Principal, limit int, cursor string) ([]EventSummary, string, error) {
	if limit < 1 {
		limit = 50
	}
	q := `SELECT ` + eventSummaryCols + ` FROM health_measurement_events e
		WHERE e.household_id = ? AND e.owner_user_id = ? AND e.lifecycle_state = 'accepted'`
	args := []any{p.HouseholdID, p.UserID}
	if cursor != "" {
		c, err := decodeEventCursor(cursor)
		if err != nil {
			return nil, "", err
		}
		if c.NullGroup == 0 {
			q += ` AND ((e.measured_at_utc IS NULL) OR (e.measured_at_utc < ?)
				OR (e.measured_at_utc = ? AND e.id > ?))`
			args = append(args, c.Measured, c.Measured, c.ID)
		} else {
			q += ` AND (e.measured_at_utc IS NULL AND (e.created_at < ?
				OR (e.created_at = ? AND e.id > ?)))`
			args = append(args, c.Created, c.Created, c.ID)
		}
	}
	q += ` ORDER BY (e.measured_at_utc IS NULL) ASC, e.measured_at_utc DESC,
		CASE WHEN e.measured_at_utc IS NULL THEN e.created_at END DESC, e.id ASC LIMIT ?`
	args = append(args, limit+1)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	out := []EventSummary{}
	for rows.Next() {
		sum, err := scanSummary(rows)
		if err != nil {
			return nil, "", err
		}
		out = append(out, sum)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	next := ""
	if len(out) > limit {
		last := out[limit-1]
		out = out[:limit]
		c := eventCursor{Created: fmtTime(last.IngestedAt), ID: last.EventID}
		if last.MeasuredAtUTC != nil {
			c.Measured = fmtTime(*last.MeasuredAtUTC)
		} else {
			c.NullGroup = 1
		}
		next = encodeEventCursor(c)
	}
	if err := s.attachSummaryValues(ctx, p, out); err != nil {
		return nil, "", err
	}
	return out, next, nil
}

// attachSummaryValues fills each summary's Values (registry order)
// with one batch query scoped exactly like the page query itself:
// household + owner + accepted lifecycle in SQL, never a post-fetch
// filter. The event IDs come from the already owner-filtered page.
func (s *ReadService) attachSummaryValues(ctx context.Context, p Principal, page []EventSummary) error {
	if len(page) == 0 {
		return nil
	}
	placeholders := make([]string, len(page))
	args := []any{p.HouseholdID, p.UserID}
	for i, sum := range page {
		placeholders[i] = "?"
		args = append(args, sum.EventID)
	}
	q := `SELECT v.event_id, v.canonical_metric_id, v.value_class, v.presence_status,
		v.original_value_text, v.original_unit, v.normalized_value_scaled, v.normalized_unit
		FROM health_metric_values v
		JOIN health_measurement_events e ON e.id = v.event_id AND e.household_id = v.household_id
		WHERE e.household_id = ? AND e.owner_user_id = ? AND e.lifecycle_state = 'accepted'
			AND v.event_id IN (` + strings.Join(placeholders, ",") + `)`
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	byEvent := map[string]map[string]SummaryValue{}
	for rows.Next() {
		var eventID string
		var v SummaryValue
		var txt, unit, normUnit sql.NullString
		var scaled sql.NullInt64
		if err := rows.Scan(&eventID, &v.Kind, &v.ValueClass, &v.PresenceStatus, &txt, &unit, &scaled, &normUnit); err != nil {
			return err
		}
		if txt.Valid {
			x := txt.String
			v.Value = &x
		}
		if unit.Valid {
			x := unit.String
			v.Unit = &x
		}
		if scaled.Valid {
			n := scaled.Int64
			v.NormalizedValueScaled = &n
		}
		if normUnit.Valid {
			x := normUnit.String
			v.NormalizedUnit = &x
		}
		if byEvent[eventID] == nil {
			byEvent[eventID] = map[string]SummaryValue{}
		}
		byEvent[eventID][v.Kind] = v
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range page {
		page[i].Values = []SummaryValue{}
		for _, def := range registry {
			if v, ok := byEvent[page[i].EventID][def.Kind]; ok {
				page[i].Values = append(page[i].Values, v)
			}
		}
	}
	return nil
}

// EventDetail returns the full owner-scoped detail. Hidden (tombstoned
// or other-owner) events are indistinguishable from missing IDs.
func (s *ReadService) EventDetail(ctx context.Context, p Principal, eventID string) (EventDetail, error) {
	var d EventDetail
	var measured, local, tz, deviceClass, createdStr sql.NullString
	var offset sql.NullInt64
	var disagree, future, epochSuspect int
	var clientCreated, extensions sql.NullString
	err := s.DB.QueryRowContext(ctx, `
		SELECT e.id, e.measured_at_utc, e.measured_local, e.measured_timezone,
			e.measured_offset_seconds, e.time_basis, e.time_derivation_status,
			e.contract_version, e.provenance_epoch, e.device_class_reported, e.created_at,
			e.origin_system, e.acquired_via, e.attribution_status,
			e.normalization_version, e.derivation_version,
			e.timestamp_disagreement, e.future_at_ingest, e.epoch_suspect,
			e.client_created_at, e.extensions_canonical
		FROM health_measurement_events e
		WHERE e.household_id = ? AND e.owner_user_id = ? AND e.lifecycle_state = 'accepted' AND e.id = ?`,
		p.HouseholdID, p.UserID, eventID,
	).Scan(&d.EventID, &measured, &local, &tz, &offset, &d.TimeBasis, &d.DerivationStatus,
		&d.ContractVersion, &d.ProvenanceEpoch, &deviceClass, &createdStr,
		&d.OriginSystem, &d.AcquiredVia, &d.AttributionStatus, &d.NormalizationVersion,
		&d.DerivationVersion, &disagree, &future, &epochSuspect, &clientCreated, &extensions)
	if errors.Is(err, errNoRows) {
		return EventDetail{}, ErrEventNotFound
	}
	if err != nil {
		return EventDetail{}, err
	}
	sum := EventSummary{EventID: d.EventID, TimeBasis: d.TimeBasis, DerivationStatus: d.DerivationStatus,
		ContractVersion: d.ContractVersion, ProvenanceEpoch: d.ProvenanceEpoch}
	if measured.Valid && measured.String != "" {
		if t, err := parseTime(measured.String); err == nil {
			sum.MeasuredAtUTC = &t
		}
	}
	if local.Valid {
		v := local.String
		sum.MeasuredLocal = &v
	}
	if tz.Valid {
		v := tz.String
		sum.MeasuredTimezone = &v
	}
	if offset.Valid {
		v := offset.Int64
		sum.MeasuredOffsetSeconds = &v
	}
	if deviceClass.Valid {
		v := deviceClass.String
		sum.DeviceClassReported = &v
	}
	if createdStr.Valid {
		if t, err := parseTime(createdStr.String); err == nil {
			sum.IngestedAt = t
		}
	}
	d.EventSummary = sum
	d.TimestampDisagreement = disagree != 0
	d.FutureAtIngest = future != 0
	d.EpochSuspect = epochSuspect != 0
	if clientCreated.Valid {
		v := clientCreated.String
		d.ClientCreatedAt = &v
	}
	if extensions.Valid && extensions.String != "" {
		d.Extensions = json.RawMessage(extensions.String)
		d.ExtensionsDisposition = "reported_only"
	}

	rows, err := s.DB.QueryContext(ctx, `
		SELECT canonical_metric_id, value_class, presence_status, original_value_text,
			original_unit, normalized_value_scaled, normalized_unit,
			normalization_version, calculation_location, calculator_id, decoder_id
		FROM health_metric_values WHERE event_id = ? AND household_id = ?`,
		eventID, p.HouseholdID)
	if err != nil {
		return EventDetail{}, err
	}
	defer rows.Close()
	byKind := map[string]ValueDetail{}
	for rows.Next() {
		var v ValueDetail
		var txt, unit, normUnit sql.NullString
		var scaled sql.NullInt64
		if err := rows.Scan(&v.Kind, &v.ValueClass, &v.PresenceStatus, &txt, &unit,
			&scaled, &normUnit, &v.NormalizationVersion, &v.CalculationLocation,
			&v.CalculatorID, &v.DecoderID); err != nil {
			return EventDetail{}, err
		}
		if txt.Valid {
			s := txt.String
			v.Value = &s
		}
		if unit.Valid {
			s := unit.String
			v.Unit = &s
		}
		if scaled.Valid {
			n := scaled.Int64
			v.NormalizedValueScaled = &n
		}
		if normUnit.Valid {
			s := normUnit.String
			v.NormalizedUnit = &s
		}
		byKind[v.Kind] = v
	}
	if err := rows.Err(); err != nil {
		return EventDetail{}, err
	}
	rows.Close()
	for _, def := range registry {
		if v, ok := byKind[def.Kind]; ok {
			d.Values = append(d.Values, v)
		}
	}

	var snap SnapshotDetail
	var age, heightMM sql.NullInt64
	// All input columns are NULL for missing/not_applicable snapshots.
	var sexCat, sexEnc, heightText, heightUnit sql.NullString
	var cfgNull sql.NullString
	var unitPref, activity, athlete sql.NullString
	err = s.DB.QueryRowContext(ctx, `
		SELECT disposition, age_years, sex_category, sex_encoding, height_value_text,
			height_unit, height_normalized_mm, profile_config_status,
			unit_preferences_reported, activity_level_reported, athlete_mode_reported
		FROM health_profile_snapshots WHERE event_id = ? AND household_id = ?`,
		eventID, p.HouseholdID,
	).Scan(&snap.Disposition, &age, &sexCat, &sexEnc, &heightText, &heightUnit,
		&heightMM, &cfgNull, &unitPref, &activity, &athlete)
	if err != nil {
		return EventDetail{}, err
	}
	if age.Valid {
		v := age.Int64
		snap.AgeYears = &v
	}
	if sexCat.Valid {
		v := sexCat.String
		snap.SexCategory = &v
	}
	if sexEnc.Valid {
		v := sexEnc.String
		snap.SexEncoding = &v
	}
	if heightText.Valid {
		v := heightText.String
		snap.HeightValue = &v
	}
	if heightUnit.Valid {
		v := heightUnit.String
		snap.HeightUnit = &v
	}
	if heightMM.Valid {
		v := heightMM.Int64
		snap.HeightNormalizedMM = &v
	}
	if cfgNull.Valid {
		v := cfgNull.String
		snap.ProfileConfigStatus = &v
	}
	if unitPref.Valid {
		v := unitPref.String
		snap.UnitPreferencesReported = &v
	}
	if activity.Valid {
		v := activity.String
		snap.ActivityLevelReported = &v
	}
	if athlete.Valid {
		v := athlete.String
		snap.AthleteModeReported = &v
	}
	d.Snapshot = snap
	d.DataQualityFlags = dataQualityFlags(d)
	return d, nil
}

func dataQualityFlags(d EventDetail) []string {
	flags := []string{}
	if d.ProvenanceEpoch == EpochLegacy {
		flags = append(flags, "legacy_unknown_provenance")
	}
	if d.Snapshot.Disposition == SnapshotMissing {
		flags = append(flags, "snapshot_missing")
	}
	if d.Snapshot.ProfileConfigStatus != nil && *d.Snapshot.ProfileConfigStatus == ProfileAppDefaultFabricated {
		flags = append(flags, "profile_app_default_fabricated")
	}
	if d.TimestampDisagreement {
		flags = append(flags, "timestamp_disagreement")
	}
	if d.FutureAtIngest {
		flags = append(flags, "future_at_ingest")
	}
	if d.EpochSuspect {
		flags = append(flags, "epoch_suspect")
	}
	switch d.DerivationStatus {
	case DerivationDSTGap:
		flags = append(flags, "dst_gap")
	case DerivationDSTAmbiguous:
		flags = append(flags, "dst_ambiguous")
	case DerivationOffsetMismatch:
		flags = append(flags, "offset_mismatch")
	case DerivationOffsetTZMismatch:
		flags = append(flags, "offset_timezone_mismatch")
	}
	if d.ExtensionsDisposition != "" {
		flags = append(flags, "extensions_reported_only")
	}
	return flags
}

// --- measurement series ---

type ComparabilityBucket struct {
	ValueClass           string
	CalculationLocation  string
	CalculatorID         string
	DecoderID            string
	OriginSystem         string
	DeviceClassReported  *string
	NormalizedUnit       *string
	NormalizationVersion string
	ProvenanceEpoch      string
	SnapshotDisposition  string
}

type SeriesPoint struct {
	EventID       string
	MeasuredAtUTC time.Time
	ValueScaled   int64
	OriginalValue string
	OriginalUnit  *string
}

type BucketSeries struct {
	Bucket ComparabilityBucket
	Points []SeriesPoint
}

type SeriesResult struct {
	Kind                  string
	CanonicalUnit         *string
	Buckets               []BucketSeries
	Truncated             bool
	ExcludedNullUtcPoints int
}

// Series returns owner-scoped reported canonical points for one kind,
// grouped by comparability bucket (never silently combined). Points
// are the most recent `limit` reported values, ascending within each
// bucket. NULL-UTC points are excluded and counted explicitly.
// Reported-only extensions never appear (they are not metric rows).
func (s *ReadService) Series(ctx context.Context, p Principal, kind string, limit int) (SeriesResult, error) {
	def, ok := LookupMetric(kind)
	if !ok {
		return SeriesResult{}, validationf("kind is not a v1 registry metric")
	}
	if limit < 1 {
		limit = 50
	}
	var canonUnit *string
	if def.Unit != "" {
		u := def.Unit
		canonUnit = &u
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT e.id, e.measured_at_utc, v.original_value_text, v.original_unit,
			v.normalized_value_scaled, v.normalized_unit, v.value_class,
			v.calculation_location, v.calculator_id, v.decoder_id,
			v.normalization_version, e.origin_system, e.device_class_reported,
			e.provenance_epoch, s.disposition
		FROM health_metric_values v
		JOIN health_measurement_events e ON e.id = v.event_id AND e.household_id = v.household_id
		JOIN health_profile_snapshots s ON s.event_id = e.id AND s.household_id = e.household_id
		WHERE e.household_id = ? AND e.owner_user_id = ? AND e.lifecycle_state = 'accepted'
			AND v.canonical_metric_id = ? AND v.presence_status = 'reported'
			AND e.measured_at_utc IS NOT NULL
		ORDER BY e.measured_at_utc DESC, e.id ASC LIMIT ?`,
		p.HouseholdID, p.UserID, kind, limit+1)
	if err != nil {
		return SeriesResult{}, err
	}
	defer rows.Close()
	type rawPoint struct {
		point  SeriesPoint
		bucket ComparabilityBucket
	}
	raw := []rawPoint{}
	for rows.Next() {
		var rp rawPoint
		var measured, origText string
		var origUnit, normUnit, deviceClass sql.NullString
		var scaled sql.NullInt64
		var b ComparabilityBucket
		if err := rows.Scan(&rp.point.EventID, &measured, &origText, &origUnit,
			&scaled, &normUnit, &b.ValueClass, &b.CalculationLocation, &b.CalculatorID,
			&b.DecoderID, &b.NormalizationVersion, &b.OriginSystem, &deviceClass,
			&b.ProvenanceEpoch, &b.SnapshotDisposition); err != nil {
			return SeriesResult{}, err
		}
		t, err := parseTime(measured)
		if err != nil || !scaled.Valid {
			continue
		}
		rp.point.MeasuredAtUTC = t
		rp.point.ValueScaled = scaled.Int64
		rp.point.OriginalValue = origText
		if origUnit.Valid {
			v := origUnit.String
			rp.point.OriginalUnit = &v
		}
		if normUnit.Valid {
			v := normUnit.String
			b.NormalizedUnit = &v
		}
		if deviceClass.Valid {
			v := deviceClass.String
			b.DeviceClassReported = &v
		}
		rp.bucket = b
		raw = append(raw, rp)
	}
	if err := rows.Err(); err != nil {
		return SeriesResult{}, err
	}
	rows.Close()
	truncated := len(raw) > limit
	if truncated {
		raw = raw[:limit]
	}
	var excluded int
	if err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM health_metric_values v
		JOIN health_measurement_events e ON e.id = v.event_id AND e.household_id = v.household_id
		WHERE e.household_id = ? AND e.owner_user_id = ? AND e.lifecycle_state = 'accepted'
			AND v.canonical_metric_id = ? AND v.presence_status = 'reported'
			AND e.measured_at_utc IS NULL`,
		p.HouseholdID, p.UserID, kind).Scan(&excluded); err != nil {
		return SeriesResult{}, err
	}
	// Group by bucket (first-seen order), points reversed to ascending.
	buckets := []BucketSeries{}
	index := map[string]int{}
	keyOf := func(b ComparabilityBucket) string {
		return fmt.Sprintf("%q|%q|%q|%q|%q|%q|%q|%q|%q|%q",
			b.ValueClass, b.CalculationLocation, b.CalculatorID, b.DecoderID,
			b.OriginSystem, Str(b.DeviceClassReported), Str(b.NormalizedUnit),
			b.NormalizationVersion, b.ProvenanceEpoch, b.SnapshotDisposition)
	}
	for _, rp := range raw {
		k := keyOf(rp.bucket)
		idx, ok := index[k]
		if !ok {
			buckets = append(buckets, BucketSeries{Bucket: rp.bucket, Points: []SeriesPoint{}})
			idx = len(buckets) - 1
			index[k] = idx
		}
		buckets[idx].Points = append([]SeriesPoint{rp.point}, buckets[idx].Points...)
	}
	if buckets == nil {
		buckets = []BucketSeries{}
	}
	return SeriesResult{Kind: kind, CanonicalUnit: canonUnit, Buckets: buckets,
		Truncated: truncated, ExcludedNullUtcPoints: excluded}, nil
}
