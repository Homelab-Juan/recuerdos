package opengym

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

// The world mirrors training's testWorld: real SQLite + migrations +
// the real identity seam, one owner, one weight measurement.
func newWorld(t *testing.T) (*sql.DB, *identity.Service, Principal) {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	ids := identity.NewService(db, identity.DefaultConfig())
	ownerID, householdID, err := ids.Bootstrap(ctx, "og-owner", "Home", "VerySecurePass123!")
	if err != nil {
		t.Fatal(err)
	}
	return db, ids, Principal{UserID: ownerID, HouseholdID: householdID}
}

func newFeedWorld(t *testing.T) (*Feed, *identity.Service, Principal, *fakeAPI) {
	t.Helper()
	ctx := context.Background()
	db, ids, owner := newWorld(t)
	now := "2026-12-28T07:00:00Z"
	if _, err := db.ExecContext(ctx, `
		INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, state, created_at, updated_at)
		VALUES ('b1', ?, ?, 'okok', 'active', ?, ?)`, owner.HouseholdID, owner.UserID, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO health_measurement_events (id, household_id, owner_user_id, source_binding_id,
			event_kind, attribution_status, origin_system, acquired_via, contract_version,
			normalization_version, provenance_epoch, measured_local, measured_at_utc, time_basis,
			time_derivation_status, payload_fingerprint, created_at, updated_at)
		VALUES ('e1', ?, ?, 'b1', 'weigh_in', 'confirmed_subject', 'okok', 'native_ios_app', '1.0',
			'v1', 'stamped', '2026-12-28 07:00', ?, 'instant_reported', 'none_known',
			X'0000000000000000000000000000000000000000000000000000000000000000', ?, ?)`,
		owner.HouseholdID, owner.UserID, now, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO health_metric_values (event_id, household_id, canonical_metric_id, value_class,
			presence_status, original_value_text, original_unit, normalized_value_scaled,
			normalized_unit, normalization_version, calculation_location, calculator_id, decoder_id)
		VALUES ('e1', ?, 'weight', 'direct', 'reported', '79.2', 'kg', 79200, 'kg', 'v1', 'none', 'calc', 'dec')`,
		owner.HouseholdID); err != nil {
		t.Fatal(err)
	}
	return &Feed{
		Client:  nil, // set by each test
		Weights: &SQLWeightSource{DB: db},
	}, ids, owner, &fakeAPI{}
}

func TestFeedRouteBehindIdentityAndCSRF(t *testing.T) {
	feed, ids, _, api := newFeedWorld(t)
	api.fetches = []*TokenData{{State: stateWith(), Rev: 2}}
	feed.Client = api

	mux := http.NewServeMux()
	(&Handler{Feed: feed, Identity: ids}).Register(mux)

	auth, err := ids.Login(context.Background(), identity.LoginRequest{LoginName: "og-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}

	serve := func(req *http.Request) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// No session: 401, byte-identical generic.
	rec := serve(httptest.NewRequest(http.MethodPost, "/api/v1/integrations/opengym/feed", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without session, got %d", rec.Code)
	}

	// Session without CSRF: refused.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/integrations/opengym/feed", bytes.NewReader(nil))
	req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	rec = serve(req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without csrf, got %d", rec.Code)
	}

	// Session + CSRF: the feed runs and reports.
	req = httptest.NewRequest(http.MethodPost, "/api/v1/integrations/opengym/feed", bytes.NewReader(nil))
	req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	req.Header.Set("X-CSRF-Token", auth.CSRFraw)
	rec = serve(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var rep Report
	if err := json.Unmarshal(rec.Body.Bytes(), &rep); err != nil {
		t.Fatal(err)
	}
	if rep.Pushed != 1 || rep.RevBefore != 2 || rep.RevAfter != 3 || rep.Attempts != 1 {
		t.Fatalf("unexpected report: %+v", rep)
	}
}

func TestFeedRouteUnconfiguredIsHonest(t *testing.T) {
	feed, ids, _, _ := newFeedWorld(t)
	feed.Client = NewClient(Config{BaseURL: "http://unused", Token: ""})

	mux := http.NewServeMux()
	(&Handler{Feed: feed, Identity: ids}).Register(mux)

	auth, err := ids.Login(context.Background(), identity.LoginRequest{LoginName: "og-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/integrations/opengym/feed", bytes.NewReader(nil))
	req.AddCookie(&http.Cookie{Name: ids.Config().CookieName(), Value: auth.SessionRaw})
	req.Header.Set("X-CSRF-Token", auth.CSRFraw)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var body struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(rec.Body).Decode(&body)
	if rec.Code != http.StatusServiceUnavailable || body.Code != "opengym_unconfigured" {
		t.Fatalf("expected honest 503, got %d %+v", rec.Code, body)
	}
}
