package health

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

// SQLiteRepository is the production Repository behind database/sql.
// StoreAccepted commits the event header, all metric values, the
// profile snapshot, the idempotency record and a payload-free audit
// row in ONE transaction: any failure rolls back to zero rows.
type SQLiteRepository struct {
	DB  *sql.DB
	Now func() time.Time // nil => time.Now
}

func NewSQLiteRepository(db *sql.DB) *SQLiteRepository { return &SQLiteRepository{DB: db} }

func (r *SQLiteRepository) now() time.Time {
	if r.Now != nil {
		return r.Now().UTC()
	}
	return time.Now().UTC()
}

func fmtTime(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func parseTime(s string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

func optTimeStr(t *time.Time) any {
	if t == nil {
		return nil
	}
	return fmtTime(*t)
}

func optStr(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}

func optInt64(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// newUUIDv4 returns a canonical lowercase UUIDv4 string from CSPRNG bytes.
func newUUIDv4() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err) // CSPRNG failure is unrecoverable (identity newID precedent)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func fingerprintBytes(fpHex string) ([]byte, error) {
	b, err := hex.DecodeString(fpHex)
	if err != nil || len(b) != 32 {
		return nil, fmt.Errorf("invalid fingerprint encoding")
	}
	return b, nil
}

func isUniqueErr(err error) bool {
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "unique constraint failed")
}

var errNoRows = sql.ErrNoRows

// Lookup implements global event-ID conflict detection from the
// retained idempotency record (falling back to the event row).
func (r *SQLiteRepository) Lookup(ctx context.Context, eventID string) (StoredRecord, bool, error) {
	var rec StoredRecord
	var fp []byte
	var state string
	var lifecycle sql.NullString
	err := r.DB.QueryRowContext(ctx, `
		SELECT i.principal_user_id, i.household_id, i.fingerprint, i.state, e.lifecycle_state
		FROM health_idempotency i
		LEFT JOIN health_measurement_events e ON e.id = i.event_id
		WHERE i.event_id = ?`, eventID,
	).Scan(&rec.OwnerUserID, &rec.HouseholdID, &fp, &state, &lifecycle)
	if err == nil {
		rec.Fingerprint = hex.EncodeToString(fp)
		rec.Tombstoned = state == "tombstoned" ||
			(lifecycle.Valid && lifecycle.String != "" && lifecycle.String != "accepted")
		return rec, true, nil
	}
	if !errors.Is(err, errNoRows) {
		return StoredRecord{}, false, err
	}
	// Fallback (defense in depth; atomic acceptance makes this unreachable
	// in practice): an event without its idempotency row.
	err = r.DB.QueryRowContext(ctx, `
		SELECT owner_user_id, household_id, payload_fingerprint, lifecycle_state
		FROM health_measurement_events WHERE id = ?`, eventID,
	).Scan(&rec.OwnerUserID, &rec.HouseholdID, &fp, &state)
	if errors.Is(err, errNoRows) {
		return StoredRecord{}, false, nil
	}
	if err != nil {
		return StoredRecord{}, false, err
	}
	rec.Fingerprint = hex.EncodeToString(fp)
	rec.Tombstoned = state != "" && state != "accepted"
	return rec, true, nil
}

// BindingForOrigin returns the active subject-confirmed binding
// for the resolved principal and provider origin (ADR 0016), or
// ErrNoBinding. The slot digest BLOB is converted to the hex seam
// representation at this boundary.
func (r *SQLiteRepository) BindingForOrigin(ctx context.Context, p Principal, originSystem string) (Binding, error) {
	if originSystem == "" {
		originSystem = OriginOkokIOS
	}
	var b Binding
	var slot []byte
	err := r.DB.QueryRowContext(ctx, `
		SELECT owner_user_id, household_id, slot_digest FROM health_bindings
		WHERE owner_user_id = ? AND household_id = ? AND origin_system = ? AND state = 'active'`,
		p.UserID, p.HouseholdID, originSystem,
	).Scan(&b.OwnerUserID, &b.HouseholdID, &slot)
	if errors.Is(err, errNoRows) {
		return Binding{}, ErrNoBinding
	}
	if err != nil {
		return Binding{}, err
	}
	if len(slot) > 0 {
		b.SlotDigestHex = hex.EncodeToString(slot)
	}
	return b, nil
}

// activeBindingID resolves the active binding row inside a transaction
// and re-verifies slot attribution atomically with acceptance.
func activeBindingID(ctx context.Context, tx *sql.Tx, p Principal, deviceSlot *string, originSystem string) (string, string, error) {
	if originSystem == "" {
		originSystem = OriginOkokIOS
	}
	var id string
	var slot []byte
	err := tx.QueryRowContext(ctx, `
		SELECT id, slot_digest FROM health_bindings
		WHERE owner_user_id = ? AND household_id = ? AND origin_system = ? AND state = 'active'`,
		p.UserID, p.HouseholdID, originSystem,
	).Scan(&id, &slot)
	if errors.Is(err, errNoRows) {
		return "", "", ErrNoBinding
	}
	if err != nil {
		return "", "", err
	}
	attribution := "bound_profile_asserted"
	if originSystem == OriginOkokCloud {
		if deviceSlot != nil {
			return "", "", validationf("attribution ambiguous")
		}
		return id, attribution, nil
	}
	if deviceSlot != nil {
		presented := SlotDigestHex(*deviceSlot)
		if len(slot) == 0 || !strings.EqualFold(presented, hex.EncodeToString(slot)) {
			return "", "", validationf("attribution ambiguous")
		}
		attribution = "confirmed_subject"
	}
	return id, attribution, nil
}

func (r *SQLiteRepository) StoreAccepted(ctx context.Context, a AcceptedEvent) error {
	if a.Normalized == nil || a.Request == nil {
		return errors.New("health store: normalized event and request required")
	}
	n := a.Normalized
	fp, err := fingerprintBytes(a.Fingerprint)
	if err != nil {
		return err
	}
	now := r.now()
	nowStr := fmtTime(now)

	tx, err := r.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	originSystem := a.OriginSystem
	if originSystem == "" {
		originSystem = OriginOkokIOS
	}
	bindingID, attribution, err := activeBindingID(ctx, tx, a.Principal, a.Request.DeviceSlot, originSystem)
	if err != nil {
		return err
	}

	epoch := n.Epoch
	if epoch == "" {
		epoch = EpochStamped
	}
	acquiredVia := a.AcquiredVia
	if acquiredVia == "" {
		acquiredVia = "native_ios_app"
	}
	var slotDigest any
	if a.Request.DeviceSlot != nil {
		sum := slotDigestBytes(*a.Request.DeviceSlot)
		slotDigest = sum[:]
	}
	var extensions any
	if len(n.Extensions) > 0 && string(n.Extensions) != "null" {
		extensions = string(encodeCanonical(canonicalExtensions(n.Extensions)))
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO health_measurement_events (
			id, household_id, owner_user_id, source_binding_id, event_kind,
			attribution_status, origin_system, acquired_via, contract_version,
			decoder_version, normalization_version, derivation_version,
			provenance_epoch, measured_at_utc, measured_local, measured_timezone,
			measured_offset_seconds, time_basis, time_derivation_status,
			timestamp_disagreement, future_at_ingest, epoch_suspect,
			client_created_at, device_class_reported, slot_digest,
			payload_fingerprint, extensions_canonical, lifecycle_state,
			created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, 'weigh_in', ?, ?, ?, ?, NULL, 'v1', 'v1', ?,
			?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', ?, ?, 1)`,
		a.EventID, a.Principal.HouseholdID, a.Principal.UserID, bindingID,
		attribution, originSystem, acquiredVia, n.ContractVersion, epoch,
		optTimeStr(n.MeasuredUTC), optStr(n.MeasuredLocal), optStr(n.MeasuredTimezone),
		optInt64(n.MeasuredOffsetSeconds), n.TimeBasis, n.DerivationStatus,
		boolInt(n.TimestampDisagreement), boolInt(n.FutureAtIngest), boolInt(n.EpochSuspect),
		optStr(a.Request.ClientCreatedAt), optStr(n.DeviceClassReported), slotDigest,
		fp, extensions, nowStr, nowStr)
	if err != nil {
		if isUniqueErr(err) {
			return ErrEventExists
		}
		return err
	}

	for _, v := range n.Values {
		def, ok := LookupMetric(v.Kind)
		if !ok {
			return validationf("unknown metric kind")
		}
		var normUnit any
		if v.Presence == PresenceReported && def.Unit != "" {
			normUnit = def.Unit
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO health_metric_values (
				event_id, household_id, canonical_metric_id, value_class,
				presence_status, original_value_text, original_unit,
				normalized_value_scaled, normalized_unit, normalization_version,
				calculation_location, calculator_id, decoder_id)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1', ?, ?, ?)`,
			a.EventID, a.Principal.HouseholdID, v.Kind, def.Class, v.Presence,
			optStr(v.OriginalText), optStr(v.Unit), optInt64(v.Scaled), normUnit,
			v.CalculationLocation, v.CalculatorID, v.DecoderID)
		if err != nil {
			if isUniqueErr(err) {
				return ErrEventExists
			}
			return err
		}
	}

	snap := n.Snapshot
	snapSource := "device_app_profile"
	if snap.Disposition == SnapshotMissing {
		snapSource = "unknown"
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO health_profile_snapshots (
			event_id, household_id, owner_user_id, disposition, age_years,
			sex_category, sex_encoding, height_value_text, height_unit,
			height_normalized_mm, profile_config_status,
			unit_preferences_reported, activity_level_reported,
			athlete_mode_reported, snapshot_source)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.EventID, a.Principal.HouseholdID, a.Principal.UserID, snap.Disposition,
		optInt64(snap.AgeYears), optStr(snap.SexCategory), optStr(snap.SexEncoding),
		optStr(snap.HeightText), optStr(snap.HeightUnit), optInt64(snap.HeightNormalizedMM),
		optStr(snap.ProfileConfigStatus), optStr(snap.UnitPreferencesReported),
		optStr(snap.ActivityLevelReported), optStr(snap.AthleteModeReported), snapSource)
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO health_idempotency (
			principal_user_id, household_id, operation, event_id, fingerprint, state, created_at)
		VALUES (?, ?, ?, ?, ?, 'accepted', ?)`,
		a.Principal.UserID, a.Principal.HouseholdID, Operation, a.EventID, fp, nowStr)
	if err != nil {
		if isUniqueErr(err) {
			return ErrEventExists
		}
		return err
	}

	if err := insertHealthAudit(ctx, tx, a.Principal.UserID, a.Principal.HouseholdID,
		"health.measurement_event.create", a.EventID, "accepted", now); err != nil {
		return err
	}
	return tx.Commit()
}

// insertHealthAudit appends one payload-free audit row inside a
// caller-owned transaction: actor/subject/household + entity ID +
// outcome only — never values, profile fields, refs or hashes.
func insertHealthAudit(ctx context.Context, tx *sql.Tx, actorUserID, householdID, eventType, entityID, outcome string, now time.Time) error {
	details := fmt.Sprintf(`{"entityId":%q,"outcome":%q}`, entityID, outcome)
	_, err := tx.ExecContext(ctx, `
		INSERT INTO audit_events (id, event_type, actor_user_id, subject_user_id,
			household_id, membership_id, session_id, ip_address, details, created_at)
		VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
		newUUIDv4(), eventType, actorUserID, actorUserID, householdID, details, fmtTime(now))
	return err
}

func slotDigestBytes(label string) [32]byte {
	// hex form is the existing seam; decode to the stored BLOB form.
	h := SlotDigestHex(label)
	b, _ := hex.DecodeString(h)
	var out [32]byte
	copy(out[:], b)
	return out
}
