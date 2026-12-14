package health

import (
	"context"
	"errors"
	"testing"
)

func seedCloudBindingRow(t *testing.T, w *sqlWorld, id string, p Principal) {
	t.Helper()
	_, err := w.db.ExecContext(context.Background(), `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at)
		VALUES (?, ?, ?, 'okok_cloud', NULL, 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		id, p.HouseholdID, p.UserID)
	if err != nil {
		t.Fatal(err)
	}
}

func TestCloudEpochNaiveTimeValidates(t *testing.T) {
	req, skip := MapOkokMeasurement(okokSample(), 7, "")
	if skip != "" {
		t.Fatalf("skip=%q", skip)
	}
	n, err := NormalizeAndValidate(req, testNow)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if n.Epoch != EpochCloud {
		t.Fatalf("epoch=%q", n.Epoch)
	}
	if n.TimeBasis != TimeBasisLocalUnzoned || n.MeasuredUTC != nil {
		t.Fatalf("basis=%q utc=%v", n.TimeBasis, n.MeasuredUTC)
	}
	if n.DerivationStatus != DerivationNone {
		t.Fatalf("derivation=%q", n.DerivationStatus)
	}
}

func TestCloudMixedStampsReject(t *testing.T) {
	req, _ := MapOkokMeasurement(okokSample(), 7, "")
	// Forge one row back to iOS stamps: mixing epochs must reject.
	req.Values[2].DecoderID = sp(DecoderOkOkParserIOS)
	req.Values[2].CalculatorID = sp(CalculatorOkOkV2LibIOSPort)
	req.Values[2].CalculationLocation = sp(CalcNativeClient)
	if _, err := NormalizeAndValidate(req, testNow); !errors.Is(err, ErrValidation) {
		t.Fatalf("err=%v want ErrValidation", err)
	}
}

func TestCloudIngestStoresProvenanceAndReplays(t *testing.T) {
	w := newSQLWorld(t)
	seedCloudBindingRow(t, w, "33333333-3333-4333-8333-333333333333", aliceP)
	seedCloudBindingRow(t, w, "44444444-4444-4444-8444-444444444444", bobP)

	req, skip := MapOkokMeasurement(okokSample(), 7, "")
	if skip != "" {
		t.Fatalf("skip=%q", skip)
	}
	ctx := context.Background()
	res, err := w.svc.IngestFromProvider(ctx, aliceP, req, OriginOkokCloud, AcquiredOkokCloudAPI)
	if err != nil || res.Replayed {
		t.Fatalf("ingest=%+v err=%v", res, err)
	}
	// Replay: identical resubmit acks as replayed, stores nothing new.
	res2, err := w.svc.IngestFromProvider(ctx, aliceP, req, OriginOkokCloud, AcquiredOkokCloudAPI)
	if err != nil || !res2.Replayed {
		t.Fatalf("replay=%+v err=%v", res2, err)
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("events=%d want 1", e)
	}

	var origin, via, epoch, basis string
	var utcOK bool
	err = w.db.QueryRowContext(ctx, `
		SELECT origin_system, acquired_via, provenance_epoch, time_basis, measured_at_utc IS NOT NULL
		FROM health_measurement_events WHERE id=?`, Str(req.EventID)).
		Scan(&origin, &via, &epoch, &basis, &utcOK)
	if err != nil {
		t.Fatal(err)
	}
	if origin != OriginOkokCloud || via != AcquiredOkokCloudAPI || epoch != EpochCloud ||
		basis != TimeBasisLocalUnzoned || utcOK {
		t.Fatalf("stored provenance origin=%q via=%q epoch=%q basis=%q utc=%v", origin, via, epoch, basis, utcOK)
	}

	// Cross-principal: bob (with his own cloud binding) submitting
	// alice's deterministic event id learns nothing but conflict.
	_, err = w.svc.IngestFromProvider(ctx, bobP, req, OriginOkokCloud, AcquiredOkokCloudAPI)
	if !errors.Is(err, ErrIDConflict) {
		t.Fatalf("cross-principal err=%v want ErrIDConflict", err)
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("events=%d after cross-principal, want 1", e)
	}
}

func TestCloudIngestWithoutLinkIsAmbiguous(t *testing.T) {
	w := newSQLWorld(t) // alice has only the iOS binding here
	req, _ := MapOkokMeasurement(okokSample(), 7, "")
	ctx := context.Background()
	_, err := w.svc.IngestFromProvider(ctx, aliceP, req, OriginOkokCloud, AcquiredOkokCloudAPI)
	if !errors.Is(err, ErrValidation) {
		t.Fatalf("err=%v want generic validation", err)
	}
	if e, _, _, _ := w.healthCounts(t); e != 0 {
		t.Fatalf("events=%d want 0", e)
	}
}
