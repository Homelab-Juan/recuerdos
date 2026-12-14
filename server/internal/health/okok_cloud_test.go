package health

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

type fakeOkokClient struct {
	mu         sync.Mutex
	roles      []OkokRole
	rows       []OkokRawMeasurement
	loginErr   error
	fetchRole  int64
	fetchStart int64
	fetchEnd   int64
}

func (f *fakeOkokClient) Login(_ context.Context, email, password string) ([]OkokRole, error) {
	if f.loginErr != nil {
		return nil, f.loginErr
	}
	if email == "" || password == "" {
		return nil, ErrOkokAuth
	}
	return f.roles, nil
}

func (f *fakeOkokClient) FetchMeasurements(_ context.Context, roleID, startMs, endMs int64) ([]OkokRawMeasurement, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.fetchRole, f.fetchStart, f.fetchEnd = roleID, startMs, endMs
	out := make([]OkokRawMeasurement, len(f.rows))
	copy(out, f.rows)
	return out, nil
}

func newCloudSvc(w *sqlWorld, fake *fakeOkokClient, secrets SecretStore) *CloudService {
	svc := NewCloudService(w.db, secrets, w.svc)
	svc.Now = func() time.Time { return testNow }
	svc.NewClient = func() OkokClient { return fake }
	return svc
}

func TestCloudLinkSyncReplayUnlinkTwoPrincipals(t *testing.T) {
	w := newSQLWorld(t)
	secrets := NewMemorySecretStore()
	zero := okokSample()
	zero.ID = 4243
	zero.WeightKg = 0
	fake := &fakeOkokClient{
		roles: []OkokRole{{ID: 7, Nickname: "Me", HeightCm: 178}},
		rows:  []OkokRawMeasurement{okokSample(), zero},
	}
	svc := newCloudSvc(w, fake, secrets)
	ctx := context.Background()

	// Preview persists nothing.
	roles, err := svc.PreviewRoles(ctx, "owner@example.com", "secret")
	if err != nil || len(roles) != 1 {
		t.Fatalf("preview roles=%v err=%v", roles, err)
	}
	if len(secrets.m) != 0 {
		t.Fatal("preview stored a secret")
	}
	if n := w.count(t, "health_cloud_links"); n != 0 {
		t.Fatalf("preview created %d links", n)
	}

	st, err := svc.Link(ctx, aliceP, "owner@example.com", "secret", 7)
	if err != nil || !st.Linked || st.RoleID != 7 {
		t.Fatalf("link=%+v err=%v", st, err)
	}
	if len(secrets.m) != 1 {
		t.Fatalf("secrets stored=%d want 1", len(secrets.m))
	}

	// Bob cannot take alice's role; bob is not linked.
	if _, err := svc.Link(ctx, bobP, "bob@example.com", "secret", 7); !errors.Is(err, ErrValidation) {
		t.Fatalf("bob link same role err=%v want validation", err)
	}
	if stB, _ := svc.Status(ctx, bobP); stB.Linked {
		t.Fatal("bob linked unexpectedly")
	}

	// First sync: 365-day backfill window, 1 inserted + 1 skipped.
	counts, err := svc.Sync(ctx, aliceP)
	if err != nil {
		t.Fatalf("sync: %v", err)
	}
	if counts != (SyncCounts{Fetched: 2, Inserted: 1, Skipped: 1}) {
		t.Fatalf("counts=%+v", counts)
	}
	if wantMS := testNow.AddDate(0, 0, -365).UnixMilli(); fake.fetchStart != wantMS || fake.fetchRole != 7 {
		t.Fatalf("window start=%d want %d role=%d", fake.fetchStart, wantMS, fake.fetchRole)
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("events=%d want 1", e)
	}

	// Second sync: overlap window from last sync, replay no-op.
	counts, err = svc.Sync(ctx, aliceP)
	if err != nil {
		t.Fatalf("sync2: %v", err)
	}
	if counts != (SyncCounts{Fetched: 2, Replayed: 1, Skipped: 1}) {
		t.Fatalf("counts2=%+v", counts)
	}
	if wantMS := testNow.AddDate(0, 0, -7).UnixMilli(); fake.fetchStart != wantMS {
		t.Fatalf("overlap start=%d want %d", fake.fetchStart, wantMS)
	}
	stAlice, _ := svc.Status(ctx, aliceP)
	if !stAlice.Linked || stAlice.LastSync == nil || stAlice.LastSync.Replayed != 1 {
		t.Fatalf("status=%+v", stAlice)
	}
	if stB, _ := svc.Status(ctx, bobP); stB.Linked {
		t.Fatal("bob linked after alice sync")
	}

	// Unlink: secret gone, rows stay, sync now refuses.
	if err := svc.Unlink(ctx, aliceP); err != nil {
		t.Fatalf("unlink: %v", err)
	}
	if len(secrets.m) != 0 {
		t.Fatalf("secret remains after unlink: %d", len(secrets.m))
	}
	if st, _ := svc.Status(ctx, aliceP); st.Linked {
		t.Fatal("still linked after unlink")
	}
	if e, _, _, _ := w.healthCounts(t); e != 1 {
		t.Fatalf("events=%d after unlink, want 1 (rows stay)", e)
	}
	if _, err := svc.Sync(ctx, aliceP); !errors.Is(err, ErrNoBinding) {
		t.Fatalf("sync after unlink err=%v want ErrNoBinding", err)
	}
	// Credential material must never appear in the DB.
	var blob string
	_ = w.db.QueryRowContext(ctx, `SELECT COALESCE((SELECT group_concat(x) FROM (
		SELECT external_role_nickname x FROM health_cloud_links UNION ALL
		SELECT last_sync_at FROM health_cloud_links)), '')`).Scan(&blob)
	for _, leak := range []string{"secret", "owner@example.com"} {
		if strings.Contains(blob, leak) {
			t.Fatalf("DB link rows leak %q", leak)
		}
	}
}

func TestFileSecretStoreRoundtripPerms(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "okok")
	s := &FileSecretStore{Dir: dir}
	id := "33333333-3333-4333-8333-333333333333"
	if err := s.Put(id, OkokCredentials{Email: "a@b.c", Password: "pw"}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, id+".json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("secret file perm=%o want 600", info.Mode().Perm())
	}
	got, err := s.Get(id)
	if err != nil || got.Email != "a@b.c" || got.Password != "pw" {
		t.Fatalf("get=%+v err=%v", got, err)
	}
	if _, err := s.Get("44444444-4444-4444-8444-444444444444"); !errors.Is(err, ErrSecretNotFound) {
		t.Fatalf("missing err=%v", err)
	}
	if err := s.Delete(id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(id); !errors.Is(err, ErrSecretNotFound) {
		t.Fatalf("after delete err=%v", err)
	}
	if _, err := s.Get("../escape"); err == nil {
		t.Fatal("non-UUID id must be rejected")
	}
}

// --- HTTP integration (session + CSRF seams over the real mux) ---

func newCloudIntegWorld(t *testing.T, fake *fakeOkokClient) *integWorld {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	idSvc := identity.NewService(db, integConfig())
	if _, _, err := idSvc.Bootstrap(ctx, itAliceLogin, "Home", itAlicePW); err != nil {
		t.Fatal(err)
	}
	aliceAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: itAliceLogin, Password: itAlicePW})
	if err != nil {
		t.Fatal(err)
	}
	alice := authPrincipal(aliceAuth)
	_, raw, err := idSvc.CreateInvitation(ctx, alice, "test", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := idSvc.AcceptInvitation(ctx, identity.AcceptInvitationInput{Token: raw, LoginName: itBobLogin, Password: itBobPW}); err != nil {
		t.Fatal(err)
	}
	bobAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: itBobLogin, Password: itBobPW})
	if err != nil {
		t.Fatal(err)
	}
	bob := authPrincipal(bobAuth)
	repo := NewSQLiteRepository(db)
	repo.Now = func() time.Time { return testNow }
	ingest := &IngestService{Repo: repo, Now: repo.Now}
	cloudSvc := NewCloudService(db, NewMemorySecretStore(), ingest)
	cloudSvc.Now = repo.Now
	cloudSvc.NewClient = func() OkokClient { return fake }
	handler := &Handler{
		Service:      ingest,
		Authenticate: NewDeviceService(db).Authenticate,
		Devices:      NewDeviceService(db),
		Reads:        NewReadService(db),
		Cloud:        cloudSvc,
		Identity:     idSvc,
	}
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	handler.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &integWorld{db: db, idSvc: idSvc, srv: srv, alice: alice, bob: bob,
		aliceHH: Principal{UserID: alice.UserID, HouseholdID: alice.HouseholdID},
		bobHH:   Principal{UserID: bob.UserID, HouseholdID: bob.HouseholdID}}
}

func TestCloudHTTPPreviewLinkSyncTwoPrincipals(t *testing.T) {
	fake := &fakeOkokClient{
		roles: []OkokRole{{ID: 7, Nickname: "Me", HeightCm: 178}},
		rows:  []OkokRawMeasurement{okokSample()},
	}
	w := newCloudIntegWorld(t, fake)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, _ := w.login(t, itBobLogin, itBobPW)

	credsBody := `{"email":"owner@example.com","password":"cloud-secret-pw"}`
	// Unauthenticated + no-CSRF seams.
	if code, _, _ := w.do(t, "POST", "/api/v1/health/okok/login-preview", credsBody, "", "", nil); code != 401 {
		t.Fatalf("preview unauthenticated = %d want 401", code)
	}
	if code, _, _ := w.do(t, "POST", "/api/v1/health/okok/login-preview", credsBody, aCookie, "", nil); code != 403 {
		t.Fatalf("preview no CSRF = %d want 403", code)
	}
	code, _, body := w.do(t, "POST", "/api/v1/health/okok/login-preview", credsBody, aCookie, aCSRF, nil)
	if code != 200 || !strings.Contains(body, `"roleId":7`) || !strings.Contains(body, `"nickname":"Me"`) {
		t.Fatalf("preview = %d %s", code, body)
	}
	if strings.Contains(body, "cloud-secret-pw") || strings.Contains(body, "owner@example.com") {
		t.Fatalf("preview leaks credentials: %s", body)
	}

	linkBody := `{"email":"owner@example.com","password":"cloud-secret-pw","roleId":7}`
	code, _, body = w.do(t, "POST", "/api/v1/health/okok/link", linkBody, aCookie, aCSRF, nil)
	if code != 201 || !strings.Contains(body, `"linked":true`) {
		t.Fatalf("link = %d %s", code, body)
	}
	if strings.Contains(body, "cloud-secret-pw") {
		t.Fatalf("link response leaks password: %s", body)
	}
	// Bob sees no link.
	code, _, body = w.do(t, "GET", "/api/v1/health/okok/link", "", bCookie, "", nil)
	if code != 200 || !strings.Contains(body, `"linked":false`) {
		t.Fatalf("bob status = %d %s", code, body)
	}

	code, _, body = w.do(t, "POST", "/api/v1/health/okok/sync", "{}", aCookie, aCSRF, nil)
	if code != 200 || !strings.Contains(body, `"inserted":1`) {
		t.Fatalf("sync = %d %s", code, body)
	}
	eventID := okokCloudEventID(7, 4242)
	code, _, listA := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(listA, eventID) || !strings.Contains(listA, `"provenanceEpoch":"cloud"`) {
		t.Fatalf("alice list = %d %s", code, listA)
	}
	code, _, listB := w.do(t, "GET", "/api/v1/health/measurement-events", "", bCookie, "", nil)
	if code != 200 || strings.Contains(listB, eventID) {
		t.Fatalf("bob list leaks alice cloud event: %d %s", code, listB)
	}

	// Unlink over HTTP; history remains for alice only.
	code, _, body = w.do(t, "DELETE", "/api/v1/health/okok/link", "", aCookie, aCSRF, nil)
	if code != 200 || !strings.Contains(body, `"linked":false`) {
		t.Fatalf("unlink = %d %s", code, body)
	}
	code, _, listA = w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil)
	if code != 200 || !strings.Contains(listA, eventID) {
		t.Fatalf("history after unlink = %d %s", code, listA)
	}
}

func TestIntegrationDeleteMeasurementTwoPrincipals(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, bCSRF := w.login(t, itBobLogin, itBobPW)
	aCred := w.pairDevice(t, aCookie, aCSRF, gv1Slot)
	if code, _ := w.ingest(t, aCred, mustJSON(t, gv1Map())); code != 201 {
		t.Fatalf("ingest = %d, want 201", code)
	}
	id := "00000000-0000-4000-8000-0000000000a1"
	path := "/api/v1/health/measurement-events/" + id

	// Bob cannot delete alice's event (hidden ≡ missing) and it stays intact.
	if code, _, _ := w.do(t, "DELETE", path, "", bCookie, bCSRF, nil); code != 404 {
		t.Fatalf("bob delete = %d, want 404", code)
	}
	if code, _, _ := w.do(t, "GET", path, "", aCookie, "", nil); code != 200 {
		t.Fatalf("alice detail after bob delete attempt = %d, want 200", code)
	}
	// CSRF is required.
	if code, _, _ := w.do(t, "DELETE", path, "", aCookie, "", nil); code != 403 {
		t.Fatalf("delete without CSRF = %d, want 403", code)
	}
	// Owner delete succeeds; detail/list/series all exclude it.
	if code, _, body := w.do(t, "DELETE", path, "", aCookie, aCSRF, nil); code != 200 || !strings.Contains(body, `"deleted":true`) {
		t.Fatalf("alice delete = %d %s", code, body)
	}
	if code, _, _ := w.do(t, "GET", path, "", aCookie, "", nil); code != 404 {
		t.Fatalf("detail after delete = %d, want 404", code)
	}
	if code, _, list := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil); code != 200 || strings.Contains(list, id) {
		t.Fatalf("list after delete = %d (contains id=%v)", code, strings.Contains(list, id))
	}
	if code, _, series := w.do(t, "GET", "/api/v1/health/measurements?kind=weight", "", aCookie, "", nil); code != 200 || strings.Contains(series, id) {
		t.Fatalf("series after delete = %d (contains id=%v)", code, strings.Contains(series, id))
	}
	// Deleting again is the same 404 as missing.
	if code, _, _ := w.do(t, "DELETE", path, "", aCookie, aCSRF, nil); code != 404 {
		t.Fatalf("re-delete = %d, want 404", code)
	}
	// Field-identical replay acks but never resurrects.
	if code, body := w.ingest(t, aCred, mustJSON(t, gv1Map())); code != 200 || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("replay after delete = %d %s, want 200 replayed", code, body)
	}
	if code, _, _ := w.do(t, "GET", path, "", aCookie, "", nil); code != 404 {
		t.Fatalf("detail after replay = %d, want still 404 (no resurrection)", code)
	}
}
