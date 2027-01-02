package training

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

const testListRaw = `[{"trainingId":11,"title":"Pull day","courseTypeStr":"Strength","startTimestamp":1710000000,"endTimestamp":1710000600,"trainingTime":600,"calorie":40,"totalCapacity":1200.5,"type":5,"futureVendorField":{"kept":true}}]`
const testDetailRaw = `{"training_id":11,"kind":"program","info":{"programName":"Pull"},"detail":[{"actionLibraryName":"Seated row","actionLibraryId":434,"finishedReps":[{"targetCount":12,"finishedCount":10,"weight":20,"time":34,"completionMethod":1,"vendorRepField":"kept"}]}]}`
const testCurrentDigestRaw = `[{"training_id":11,"title":"Pull day","date":"2026-12-26","duration_secs":600,"calories":40,"volume":1200.5,"type":"Strength","kind":"program"}]`
// testListRawMixedIDs mirrors the live defect: a machine session plus a
// watch/Apple-Fitness-style record with no trainingId/id in the same list.
const testListRawMixedIDs = `[{"trainingId":11,"title":"Pull day","courseTypeStr":"Strength","startTimestamp":1710000000,"endTimestamp":1710000600,"trainingTime":600,"calorie":40,"totalCapacity":1200.5,"type":5},{"title":"Workout","startTimestamp":1710003600,"endTimestamp":1710005400,"trainingTime":3399,"calorie":844}]`

type testWorld struct {
	db             *sql.DB
	identity       *identity.Service
	service        *Service
	owner          Principal
	other          Principal
	ownerID        string
	otherID        string
	household      string
	dataDir        string
	mu             sync.Mutex
	provision      int
	providerUserID string
	mode           string
	commands       [][]string

	provisionEmails     []string
	provisionFail       bool
	syncAuthFailures    int
	publishAuthFailures int
}

func newTestWorld(t *testing.T) *testWorld {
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
	ownerID, householdID, err := ids.Bootstrap(ctx, "training-owner", "Home", "VerySecurePass123!")
	if err != nil {
		t.Fatal(err)
	}
	otherID := "member-2"
	now := time.Now().UTC().Format(time.RFC3339Nano)
	otherHash, err := identity.HashPassword("VerySecurePass123!", ids.Config().PasswordParams)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id,login_name,password_hash,password_algo,state,created_at,updated_at) VALUES (?, ?, ?, 'argon2id','active',?,?)`,
		otherID, "training-member", otherHash, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO household_memberships (id,user_id,household_id,role,state,created_at,updated_at) VALUES ('member-link-2',?,?, 'member','active',?,?)`,
		otherID, householdID, now, now); err != nil {
		t.Fatal(err)
	}
	dataDir := t.TempDir()
	svc, err := NewService(db, &TokenStore{Dir: filepath.Join(dataDir, "secrets")}, Binaries{
		Provision: "/pinned/recuerdos-provision",
		Sync:      "/pinned/speediance-sync",
		Publish:   "/pinned/recuerdos-publish",
	})
	if err != nil {
		t.Fatal(err)
	}
	credStore, err := NewCredentialStore(filepath.Join(dataDir, "secrets"), bytes.Repeat([]byte{7}, 32))
	if err != nil {
		t.Fatal(err)
	}
	svc.Credentials = credStore
	w := &testWorld{
		db: db, identity: ids, service: svc, ownerID: ownerID, otherID: otherID,
		household: householdID, dataDir: dataDir,
		owner:          Principal{UserID: ownerID, HouseholdID: householdID},
		other:          Principal{UserID: otherID, HouseholdID: householdID},
		providerUserID: "speediance-user-7",
	}
	svc.Now = func() time.Time { return time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC) }
	svc.Run = w.run
	return w
}

func (w *testWorld) run(_ context.Context, binary string, args, env []string, stdin []byte, _ time.Duration) (runResult, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.commands = append(w.commands, append([]string(nil), args...))
	switch binary {
	case "/pinned/recuerdos-provision":
		w.provision++
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
			Region   string `json:"region"`
		}
		if err := json.Unmarshal(stdin, &req); err != nil || req.Email == "" || req.Password == "" {
			return runResult{Code: 1}, nil
		}
		w.provisionEmails = append(w.provisionEmails, req.Email)
		if w.provisionFail {
			return runResult{Code: 1}, nil
		}
		token := "token-owner"
		if w.provision > 1 {
			token = "token-owner-" + strconv.Itoa(w.provision)
		}
		out, _ := json.Marshal(map[string]string{"token": token, "user_id": w.providerUserID, "region": req.Region})
		return runResult{Stdout: out}, nil
	case "/pinned/speediance-sync":
		if len(args) == 0 {
			return runResult{Code: 64}, nil
		}
		if w.syncAuthFailures > 0 {
			w.syncAuthFailures--
			return runResult{Code: 2}, nil
		}
		switch args[0] {
		case "workouts":
			if w.mode == "auth" {
				return runResult{Code: 2}, nil
			}
			if w.mode == "api" {
				return runResult{Code: 4}, nil
			}
			// Sync asks for the provider-raw list; the Current view asks for
			// the typed digest. Same binary, different contract.
			providerRaw := false
			for _, a := range args {
				if a == "--provider-raw" {
					providerRaw = true
				}
			}
			if providerRaw {
				if w.mode == "mixed-ids" {
					return runResult{Stdout: []byte(testListRawMixedIDs)}, nil
				}
				return runResult{Stdout: []byte(testListRaw)}, nil
			}
			return runResult{Stdout: []byte(testCurrentDigestRaw)}, nil
		case "session":
			return runResult{Stdout: []byte(testDetailRaw)}, nil
		case "library":
			return runResult{Stdout: []byte(`[{"id":434,"name":"Seated row","muscle":"Back","tab":"Strength"}]`)}, nil
		default:
			return runResult{Code: 64}, nil
		}
	case "/pinned/recuerdos-publish":
		var req struct {
			DryRun bool `json:"dry_run"`
		}
		_ = json.Unmarshal(stdin, &req)
		if req.DryRun {
			return runResult{Stdout: []byte(`{"payload":{"name":"Pull","actionLibraryList":[]},"plan_id":"plan","revision":1}`)}, nil
		}
		if w.publishAuthFailures > 0 {
			w.publishAuthFailures--
			return runResult{Code: 2}, nil
		}
		if w.mode == "publish-unknown" {
			return runResult{Code: 1}, nil
		}
		if w.mode == "publish-reservation-error" {
			return runResult{Code: 3, Stdout: []byte(`{"template_code":"template-123"}`)}, nil
		}
		return runResult{Stdout: []byte(`{"template_code":"template-123","scheduled_date":null}`)}, nil
	default:
		return runResult{}, errors.New("unexpected binary")
	}
}

func TestTokenStoreOnlyPersistsTokenMaterialAndUsesPrivatePermissions(t *testing.T) {
	store := &TokenStore{Dir: t.TempDir()}
	id := "123e4567-e89b-42d3-a456-426614174000"
	if err := store.Put(id, Token{Token: "bearer-secret", UserID: "provider-7"}); err != nil {
		t.Fatal(err)
	}
	tok, err := store.Get(id)
	if err != nil || tok.Token != "bearer-secret" || tok.UserID != "provider-7" {
		t.Fatalf("token = %+v, err=%v", tok, err)
	}
	path, _ := store.path(id)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("token permissions = %o, want 600", info.Mode().Perm())
	}
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), "email") || strings.Contains(string(body), "password") {
		t.Errorf("credential fields persisted: %s", body)
	}
	if err := store.Delete(id); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(id); !errors.Is(err, ErrAuthExpired) {
		t.Errorf("deleted token error = %v, want auth expired", err)
	}
}

func TestMonthlyWindowsAreInclusiveAndNonOverlapping(t *testing.T) {
	got, err := monthlyWindows("2026-01-30", "2026-02-02")
	if err != nil {
		t.Fatal(err)
	}
	want := [][2]string{{"2026-01-30", "2026-01-31"}, {"2026-02-01", "2026-02-02"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("windows = %#v, want %#v", got, want)
	}
}

func TestConnectAndReconnectDoNotStartAutomaticSync(t *testing.T) {
	w := newTestWorld(t)
	for i := 1; i <= 2; i++ {
		if _, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
			t.Fatal(err)
		}
		w.mu.Lock()
		commands := len(w.commands)
		provisions := w.provision
		w.mu.Unlock()
		if commands != i || provisions != i {
			t.Fatalf("connect #%d issued %d CLI commands (%d provisioning), want only one explicit provisioning call each time", i, commands, provisions)
		}
	}
}

func TestConnectSyncReplayAuthParkingAndDisconnect(t *testing.T) {
	w := newTestWorld(t)
	conn, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "EU", 2, false)
	if err != nil {
		t.Fatal(err)
	}
	if conn.ExternalUserID != "speediance-user-7" || conn.Region != "EU" || conn.DeviceType != 2 {
		t.Fatalf("connection = %+v", conn)
	}
	path, err := w.service.Secrets.path(conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	secret, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(secret), "owner@example.test") || strings.Contains(string(secret), "ephemeral-password") {
		t.Fatalf("credentials persisted in token file: %s", secret)
	}
	statusB, err := w.service.Status(context.Background(), w.other)
	if err != nil || statusB.Connected {
		t.Fatalf("other principal status = %+v, err=%v", statusB, err)
	}

	result, err := w.service.Sync(context.Background(), w.owner, 7)
	if err != nil {
		t.Fatal(err)
	}
	if result.Imported != 1 || result.Details != 1 || result.CoveredFrom == "" || result.CoveredTo == "" {
		t.Errorf("sync result = %+v", result)
	}
	rows, err := w.service.ListSessions(context.Background(), w.owner, 20)
	if err != nil || len(rows) != 1 {
		t.Fatalf("owner sessions = %d, err=%v", len(rows), err)
	}
	if rows[0].ExternalID != "11" || rows[0].WorkoutType != "Strength" || rows[0].StartTime == nil {
		t.Errorf("normalized session = %+v", rows[0])
	}
	full, err := w.service.GetSession(context.Background(), w.owner, rows[0].ID)
	if err != nil || full.DetailState != "stored" || len(full.Exercises) != 1 || len(full.Exercises[0].Sets) != 1 {
		t.Fatalf("session detail = %+v, err=%v", full, err)
	}
	if full.Exercises[0].Sets[0].TargetReps == nil || *full.Exercises[0].Sets[0].TargetReps != 12 || full.Exercises[0].Sets[0].Reps == nil || *full.Exercises[0].Sets[0].Reps != 10 {
		t.Errorf("normalized set = %+v", full.Exercises[0].Sets[0])
	}
	if full.Exercises[0].Sets[0].WeightReported == nil || *full.Exercises[0].Sets[0].WeightReported != "20" || full.Exercises[0].Sets[0].WeightUnitStatus != "unknown" {
		t.Errorf("reported load provenance = %+v", full.Exercises[0].Sets[0])
	}
	var archived string
	if err := w.db.QueryRow(`SELECT payload FROM training_raw_payloads WHERE session_id=? AND kind='detail'`, rows[0].ID).Scan(&archived); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(archived, `"vendorRepField":"kept"`) {
		t.Error("provider detail field did not survive purpose-limited archive")
	}
	listArchive := ""
	if err := w.db.QueryRow(`SELECT payload FROM training_raw_payloads WHERE session_id=? AND kind='list'`, rows[0].ID).Scan(&listArchive); err != nil || !strings.Contains(listArchive, `"futureVendorField"`) {
		t.Errorf("provider list field not archived: payload=%q err=%v", listArchive, err)
	}
	dto, _ := json.Marshal(full)
	if strings.Contains(string(dto), "vendorRepField") || strings.Contains(string(dto), "futureVendorField") {
		t.Errorf("raw archive leaked into canonical workout DTO: %s", dto)
	}
	if _, err := w.service.GetSession(context.Background(), w.other, rows[0].ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("other principal detail error = %v, want not found", err)
	}

	w.service.Now = func() time.Time { return time.Date(2026, 12, 26, 12, 2, 0, 0, time.UTC) }
	replay, err := w.service.Sync(context.Background(), w.owner, 7)
	if err != nil {
		t.Fatal(err)
	}
	if replay.Imported != 0 || replay.Updated != 0 || replay.Replayed != 1 {
		t.Errorf("replay counts = %+v", replay)
	}

	w.service.Now = func() time.Time { return time.Date(2026, 12, 26, 12, 4, 0, 0, time.UTC) }
	w.mu.Lock()
	w.mode = "auth"
	w.mu.Unlock()
	if _, err := w.service.Sync(context.Background(), w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Fatalf("expired session error = %v", err)
	}
	status, err := w.service.Status(context.Background(), w.owner)
	if err != nil || status.SyncState != "auth_expired" || status.RequiresAction != "reconnect" {
		t.Fatalf("auth status = %+v, err=%v", status, err)
	}
	if w.provision != 1 {
		t.Errorf("provision calls during sync = %d, want only one explicit connect login", w.provision)
	}

	if err := w.service.Disconnect(context.Background(), w.owner); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("disconnect retained secret: %v", err)
	}
	rows, err = w.service.ListSessions(context.Background(), w.owner, 20)
	if err != nil || len(rows) != 1 {
		t.Errorf("disconnect deleted imported history: rows=%d err=%v", len(rows), err)
	}
}

func TestSyncSkipsListRowsWithoutProviderId(t *testing.T) {
	w := newTestWorld(t)
	if _, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.mode = "mixed-ids"
	w.mu.Unlock()
	result, err := w.service.Sync(context.Background(), w.owner, 7)
	if err != nil {
		t.Fatalf("sync over a list with an id-less provider row = %v, want success", err)
	}
	if result.Imported != 1 || result.Skipped != 1 || result.Details != 1 {
		t.Fatalf("sync result = %+v", result)
	}
	status, err := w.service.Status(context.Background(), w.owner)
	if err != nil {
		t.Fatal(err)
	}
	if status.SyncState != "idle" || status.LastFailed != 0 || status.LastSkipped != 1 || status.CoveredWindows != 1 {
		t.Fatalf("status after skip sync = %+v", status)
	}
	rows, err := w.service.ListSessions(context.Background(), w.owner, 20)
	if err != nil || len(rows) != 1 || rows[0].ExternalID != "11" {
		t.Fatalf("owner sessions = %+v, err=%v", rows, err)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	details := 0
	for _, args := range w.commands {
		if len(args) > 0 && args[0] == "session" {
			details++
		}
	}
	if details != 1 {
		t.Errorf("session detail calls = %d, want 1 (only the machine workout)", details)
	}
}

func TestFailedOrIncompleteSyncNeverCoversWindow(t *testing.T) {
	w := newTestWorld(t)
	_, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false)
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.mode = "api"
	w.mu.Unlock()
	if _, err := w.service.Sync(context.Background(), w.owner, 7); !errors.Is(err, ErrAPI) {
		t.Fatalf("API failure = %v, want ErrAPI", err)
	}
	var covered int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM training_covered_windows`).Scan(&covered); err != nil {
		t.Fatal(err)
	}
	if covered != 0 {
		t.Errorf("failed sync covered %d windows", covered)
	}
}

func TestPlansAreOwnerScopedAndPublishNeedsUserAuthorization(t *testing.T) {
	w := newTestWorld(t)
	if _, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatal(err)
	}
	pl, err := w.service.CreatePlan(context.Background(), w.owner, Plan{
		Name: "Pull", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10, Weight: 20}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.service.GetPlan(context.Background(), w.other, pl.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("other principal plan error = %v, want not found", err)
	}
	updated, err := w.service.UpdatePlan(context.Background(), w.owner, pl.ID, Plan{
		Name: "Pull revised", Exercises: pl.Exercises,
	}, pl.Revision)
	if err != nil || updated.Revision != 2 {
		t.Fatalf("update = %+v err=%v", updated, err)
	}
	versions, err := w.service.ListPlanVersions(context.Background(), w.owner, pl.ID)
	if err != nil || len(versions) != 2 || versions[0].Revision != 2 || versions[1].Revision != 1 {
		t.Fatalf("plan versions = %+v err=%v", versions, err)
	}
	if _, err := w.service.UpdatePlan(context.Background(), w.owner, pl.ID, Plan{
		Name: "stale", Exercises: pl.Exercises,
	}, pl.Revision); !errors.Is(err, ErrConflict) {
		t.Errorf("stale update error = %v, want conflict", err)
	}
	if _, err := w.service.Publish(context.Background(), w.owner, pl.ID, "", pl.Revision, false); !errors.Is(err, ErrPublishRequired) {
		t.Errorf("unauthorized publish error = %v", err)
	}
	if _, err := w.service.PublishPreview(context.Background(), w.owner, pl.ID, ""); err != nil {
		t.Fatalf("preview: %v", err)
	}
	if _, err := w.service.Publish(context.Background(), w.owner, pl.ID, "", pl.Revision, true); !errors.Is(err, ErrConflict) {
		t.Errorf("stale preview publish = %v, want conflict", err)
	}
	result, err := w.service.Publish(context.Background(), w.owner, pl.ID, "", updated.Revision, true)
	if err != nil || result.TemplateCode != "template-123" || result.Revision != 2 {
		t.Fatalf("publish = %+v err=%v", result, err)
	}
	stored, err := w.service.GetPlan(context.Background(), w.owner, pl.ID)
	if err != nil || stored.PublishedRevision == nil || *stored.PublishedRevision != 2 || stored.PublishedTemplateCode == nil {
		t.Fatalf("published state = %+v err=%v", stored, err)
	}
	commandsBeforeReplay := len(w.commands)
	duplicatePublish, err := w.service.Publish(context.Background(), w.owner, pl.ID, "", stored.Revision, true)
	if err != nil || duplicatePublish.TemplateCode != result.TemplateCode || len(w.commands) != commandsBeforeReplay {
		t.Errorf("same revision publish was not idempotent: result=%+v err=%v calls %d→%d", duplicatePublish, err, commandsBeforeReplay, len(w.commands))
	}
	stored, err = w.service.UpdatePlan(context.Background(), w.owner, pl.ID, Plan{
		Name: stored.Name, Exercises: stored.Exercises,
	}, stored.Revision)
	if err != nil || stored.Revision != 3 {
		t.Fatalf("revision before reservation failure = %+v err=%v", stored, err)
	}
	w.mu.Lock()
	w.mode = "publish-reservation-error"
	w.mu.Unlock()
	partial, err := w.service.Publish(context.Background(), w.owner, pl.ID, "2099-01-01", stored.Revision, true)
	if !errors.Is(err, ErrReservationFailed) || partial.TemplateCode != "template-123" || partial.Revision != 3 {
		t.Errorf("partial publish = %+v err=%v", partial, err)
	}
	if _, err := w.service.SetPreference(context.Background(), w.owner, "avoid_exercise", "kneeling", "uncomfortable"); err != nil {
		t.Fatal(err)
	}
	tools := (&ToolRegistry{Service: w.service}).Tools(w.owner)
	allowed := map[string]bool{
		"list_workouts": true, "get_workout": true, "compare_periods": true,
		"exercise_progression": true, "weekly_summary": true, "list_plans": true,
		"list_exercises": true, "find_similar_exercises": true,
		"list_plan_versions": true, "list_preferences": true,
		"preview_plan_publish": true,
	}
	for _, tool := range tools {
		if !allowed[tool.Name] {
			t.Fatalf("non-read-only or unreviewed training tool exposed: %s", tool.Name)
		}
		delete(allowed, tool.Name)
	}
	if len(allowed) != 0 {
		t.Fatalf("expected read-only tool catalog is missing entries: %v", allowed)
	}
	if _, err := (&ToolRegistry{Service: w.service}).Execute(context.Background(), w.owner, "list_plans", nil); err != nil {
		t.Fatalf("typed list_plans tool: %v", err)
	}
}

func TestUnknownPublishOutcomeBlocksDuplicateRemoteWrite(t *testing.T) {
	w := newTestWorld(t)
	if _, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatal(err)
	}
	plan, err := w.service.CreatePlan(context.Background(), w.owner, Plan{
		Name: "Unknown outcome", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.mode = "publish-unknown"
	w.mu.Unlock()
	if _, err := w.service.Publish(context.Background(), w.owner, plan.ID, "", plan.Revision, true); !errors.Is(err, ErrPublishUnknown) {
		t.Fatalf("publish error = %v, want unknown outcome", err)
	}
	if err := w.service.DeletePlan(context.Background(), w.owner, plan.ID, plan.Revision); !errors.Is(err, ErrPublishUnknown) {
		t.Fatalf("delete unresolved plan = %v, want unknown outcome", err)
	}
	before := len(w.commands)
	plan, err = w.service.UpdatePlan(context.Background(), w.owner, plan.ID, Plan{Name: plan.Name + " edited", Exercises: plan.Exercises}, plan.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.service.Publish(context.Background(), w.owner, plan.ID, "", plan.Revision, true); !errors.Is(err, ErrPublishUnknown) {
		t.Errorf("new revision publish after unresolved remote attempt = %v, want blocked", err)
	}
	if len(w.commands) != before {
		t.Errorf("blocked publish invoked remote binary: calls %d→%d", before, len(w.commands))
	}
}

// TestPublishPlanToolBoundary pins publish_plan — the sixth
// proposal-gated training write (ADR 0021 D3's addendum: the harness-era
// proposal gate amends "Publishing is not exposed as an AI tool") — at
// the tool boundary: it rides the WriteTools allowlist and never the
// read-only one, it executes the same M13 Publish path the HTTP publish
// handler uses (the attempt persists before the remote call; the
// unknown outcome blocks the retry's remote create), and its failure
// modes are the registry's honest sentinels: an unknown plan is
// ErrNotFound (hidden≡missing — including for the second principal), a
// stale revision is ErrConflict (the write's own text rides the resolve
// outcome), and missing args are ErrValidation. None of them is a
// silent create.
func TestPublishPlanToolBoundary(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatal(err)
	}
	pl, err := w.service.CreatePlan(ctx, w.owner, Plan{
		Name: "Pull", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10, Weight: 20}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	registry := &ToolRegistry{Service: w.service}

	// The allowlist split: publish_plan is a proposal-gated write,
	// never a read the ask path or the harness catalog executes in-run.
	writes := map[string]bool{}
	for _, tool := range registry.WriteTools(w.owner) {
		writes[tool.Name] = true
	}
	if !writes["publish_plan"] {
		t.Fatalf("WriteTools = %v, want publish_plan among the proposal-gated writes", writes)
	}
	if len(writes) != 6 {
		t.Fatalf("WriteTools = %d writes, want 6", len(writes))
	}
	for _, tool := range registry.Tools(w.owner) {
		if tool.Name == "publish_plan" {
			t.Fatal("publish_plan leaked into the read-only allowlist")
		}
	}

	publishArgs := func(planID string, rev int) json.RawMessage {
		return json.RawMessage(`{"plan_id":"` + planID + `","revision":` + strconv.Itoa(rev) + `}`)
	}

	// Valid args execute the M13 publish path: exactly one remote
	// create through the fake publisher, the result rides the
	// {data, completeness} envelope, and the plan's published state
	// lands — the same rules the HTTP handler gets.
	commandsBefore := len(w.commands)
	out, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(pl.ID, pl.Revision))
	if err != nil {
		t.Fatalf("publish_plan: %v", err)
	}
	env, ok := out.(map[string]any)
	if !ok {
		t.Fatalf("envelope = %T, want the {data, completeness} map", out)
	}
	if _, has := env["completeness"]; !has {
		t.Errorf("envelope = %+v, want completeness metadata", env)
	}
	res, ok := env["data"].(PublishResult)
	if !ok {
		t.Fatalf("data = %T, want PublishResult", env["data"])
	}
	if res.TemplateCode != "template-123" || res.Revision != pl.Revision {
		t.Fatalf("publish result = %+v, want the fake publisher's template", res)
	}
	if len(w.commands) != commandsBefore+1 {
		t.Errorf("publish binary calls %d→%d, want exactly one remote create", commandsBefore, len(w.commands))
	}
	stored, err := w.service.GetPlan(ctx, w.owner, pl.ID)
	if err != nil || stored.PublishedRevision == nil || *stored.PublishedRevision != pl.Revision {
		t.Fatalf("published state = %+v (%v), want revision %d published", stored, err, pl.Revision)
	}

	// Unknown plan / stale revision / missing args: the honest,
	// non-retriable sentinels — never a silent create.
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs("no-such-plan", 1)); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown plan err = %v, want ErrNotFound", err)
	}
	moved, err := w.service.UpdatePlan(ctx, w.owner, pl.ID, Plan{
		Name: "Pull v2", Exercises: pl.Exercises,
	}, pl.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(pl.ID, pl.Revision)); !errors.Is(err, ErrConflict) {
		t.Errorf("stale revision err = %v, want ErrConflict", err)
	}
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(pl.ID, moved.Revision)); err != nil {
		t.Fatalf("fresh revision publish: %v", err)
	}
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", json.RawMessage(`{}`)); !errors.Is(err, ErrValidation) {
		t.Errorf("missing args err = %v, want ErrValidation", err)
	}
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(pl.ID, 0)); !errors.Is(err, ErrValidation) {
		t.Errorf("zero revision err = %v, want ErrValidation", err)
	}

	// Owner-scoped two-principal: the other household member's publish
	// of the owner's plan is hidden ≡ missing (the plan never surfaces
	// to another principal's scope).
	other := Principal{UserID: w.otherID, HouseholdID: w.household}
	if _, err := registry.Execute(ctx, other, "publish_plan", publishArgs(pl.ID, moved.Revision)); !errors.Is(err, ErrNotFound) {
		t.Errorf("other principal err = %v, want ErrNotFound", err)
	}

	// M13's unknown-outcome rule rides the tool too: a possibly
	// completed remote create parks the plan — the tool reports the
	// honest error and the retry never re-invokes the binary.
	plan2, err := w.service.CreatePlan(ctx, w.owner, Plan{
		Name: "Push", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 5}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.mode = "publish-unknown"
	w.mu.Unlock()
	before := len(w.commands)
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(plan2.ID, plan2.Revision)); !errors.Is(err, ErrPublishUnknown) {
		t.Fatalf("unknown-outcome publish err = %v, want ErrPublishUnknown", err)
	}
	if _, err := registry.Execute(ctx, w.owner, "publish_plan", publishArgs(plan2.ID, plan2.Revision)); !errors.Is(err, ErrPublishUnknown) {
		t.Errorf("retry err = %v, want ErrPublishUnknown", err)
	}
	if len(w.commands) != before+1 {
		t.Errorf("binary calls %d→%d, want the unknown outcome to block the retry's remote create", before, len(w.commands))
	}
}

func TestTokenMismatchParksSyncAndDoesNotCallBinary(t *testing.T) {
	w := newTestWorld(t)
	conn, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := w.service.Secrets.Put(conn.ID, Token{Token: "token-other", UserID: "different-account"}); err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	before := len(w.commands)
	w.mu.Unlock()
	if _, err := w.service.Sync(context.Background(), w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Fatalf("error = %v, want auth parked", err)
	}
	w.mu.Lock()
	after := len(w.commands)
	w.mu.Unlock()
	if after != before {
		t.Errorf("sync invoked CLI on identity mismatch: before=%d after=%d", before, after)
	}
}

func TestInvalidRegionRejectedBeforeProvisioningWithoutCLIInvocation(t *testing.T) {
	w := newTestWorld(t)
	w.mu.Lock()
	before := len(w.commands)
	w.mu.Unlock()
	if _, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Unknown", 1, false); !errors.Is(err, ErrValidation) {
		t.Fatalf("connect error = %v, want validation error", err)
	}
	w.mu.Lock()
	after := len(w.commands)
	w.mu.Unlock()
	if after != before {
		t.Errorf("invalid region invoked provisioning binary: commands %d→%d", before, after)
	}
}

func TestMembershipRevocationDisablesConnectionAndDeletesToken(t *testing.T) {
	w := newTestWorld(t)
	ownerConn, err := w.service.Connect(context.Background(), w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false)
	if err != nil {
		t.Fatal(err)
	}
	w.providerUserID = "speediance-member-account"
	memberConn, err := w.service.Connect(context.Background(), w.other, "member@example.test", "ephemeral-password", "EU", 2, false)
	if err != nil {
		t.Fatal(err)
	}
	memberTokenPath, _ := w.service.Secrets.path(memberConn.ID)
	if _, err := os.Stat(memberTokenPath); err != nil {
		t.Fatal(err)
	}
	var ownerMembershipID string
	if err := w.db.QueryRow(`SELECT id FROM household_memberships WHERE household_id=? AND user_id=? AND state='active'`, w.household, w.ownerID).Scan(&ownerMembershipID); err != nil {
		t.Fatal(err)
	}
	w.identity.OnMembershipRevoked = w.service.RevokeOwner
	ownerPrincipal := &identity.Principal{UserID: w.ownerID, HouseholdID: w.household, Role: identity.RoleOwner, MembershipID: ownerMembershipID}
	if err := w.identity.RevokeMember(context.Background(), ownerPrincipal, "member-link-2", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(memberTokenPath); !os.IsNotExist(err) {
		t.Errorf("revocation retained member token: %v", err)
	}
	memberStatus, err := w.service.Status(context.Background(), w.other)
	if err != nil || memberStatus.Connected {
		t.Errorf("revoked member status = %+v, err=%v", memberStatus, err)
	}
	ownerStatus, err := w.service.Status(context.Background(), w.owner)
	if err != nil || !ownerStatus.Connected || ownerStatus.Connection.ID != ownerConn.ID {
		t.Errorf("owner connection changed: %+v, err=%v", ownerStatus, err)
	}
}

func TestTrainingRoutesRequireSessionAndOwnerScope(t *testing.T) {
	w := newTestWorld(t)
	mux := http.NewServeMux()
	(&identity.Handler{Service: w.identity}).Register(mux)
	(&Handler{Service: w.service, Identity: w.identity}).Register(mux)
	server := httptest.NewServer(mux)
	defer server.Close()
	res, err := http.Get(server.URL + "/api/v1/training/status")
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status code = %d, want 401", res.StatusCode)
	}
	mut, err := http.Post(server.URL+"/api/v1/training/connect", "application/json", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	_ = mut.Body.Close()
	if mut.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated connect code = %d, want 401", mut.StatusCode)
	}

	ownerAuth, err := w.identity.Login(context.Background(), identity.LoginRequest{LoginName: "training-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	connectBody := `{"email":"owner@example.test","password":"ephemeral-password","region":"Global","device_type":1}`
	connectReq, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/training/connect", strings.NewReader(connectBody))
	connectReq.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: ownerAuth.SessionRaw})
	connectReq.Header.Set("Origin", server.URL)
	connectReq.Header.Set("X-CSRF-Token", ownerAuth.CSRFraw)
	connectReq.Header.Set("Content-Type", "application/json")
	connectRes, err := http.DefaultClient.Do(connectReq)
	if err != nil {
		t.Fatal(err)
	}
	var connectionBody bytes.Buffer
	_, _ = connectionBody.ReadFrom(connectRes.Body)
	_ = connectRes.Body.Close()
	if connectRes.StatusCode != http.StatusOK {
		t.Fatalf("connect status = %d, body=%s", connectRes.StatusCode, connectionBody.String())
	}
	if got := connectRes.Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("connect response Cache-Control = %q, want no-store", got)
	}
	if strings.Contains(connectionBody.String(), "token-owner") || strings.Contains(connectionBody.String(), "speediance-user-7") || strings.Contains(connectionBody.String(), "ephemeral-password") {
		t.Errorf("connect response leaked external identity or secret: %s", connectionBody.String())
	}
	var connected struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(connectionBody.Bytes(), &connected)
	// The public response intentionally does not expose the internal mapping id.
	if connected.ID != "" {
		t.Errorf("connection mapping id should be omitted: %s", connectionBody.String())
	}

	otherAuth, err := w.identity.Login(context.Background(), identity.LoginRequest{LoginName: "training-member", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.service.Sync(context.Background(), w.owner, 7); err != nil {
		t.Fatalf("sync fixture history: %v", err)
	}
	syncReq, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/training/sync", strings.NewReader(`{}`))
	syncReq.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: ownerAuth.SessionRaw})
	syncReq.Header.Set("Origin", server.URL)
	syncReq.Header.Set("X-CSRF-Token", ownerAuth.CSRFraw)
	syncReq.Header.Set("Content-Type", "application/json")
	syncRes, err := http.DefaultClient.Do(syncReq)
	if err != nil {
		t.Fatal(err)
	}
	var syncBody bytes.Buffer
	_, _ = syncBody.ReadFrom(syncRes.Body)
	_ = syncRes.Body.Close()
	if syncRes.StatusCode != http.StatusConflict || !strings.Contains(syncBody.String(), `"code":"sync_busy"`) {
		t.Errorf("recent sync status = %d, body=%s; want 409 sync_busy", syncRes.StatusCode, syncBody.String())
	}
	lastCacheControl := ""
	get := func(token, path string) (int, string) {
		t.Helper()
		req, err := http.NewRequest(http.MethodGet, server.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: token})
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		lastCacheControl = res.Header.Get("Cache-Control")
		var body bytes.Buffer
		_, _ = body.ReadFrom(res.Body)
		return res.StatusCode, body.String()
	}
	ownerListCode, ownerList := get(ownerAuth.SessionRaw, "/api/v1/training/workouts")
	if lastCacheControl != "no-store" {
		t.Errorf("workout response Cache-Control = %q, want no-store", lastCacheControl)
	}
	memberListCode, memberList := get(otherAuth.SessionRaw, "/api/v1/training/workouts")
	if ownerListCode != http.StatusOK || !strings.Contains(ownerList, "Pull day") {
		t.Fatalf("owner workout list = %d %s", ownerListCode, ownerList)
	}
	if memberListCode != http.StatusOK || memberList != "[]\n" {
		t.Errorf("other principal workout list = %d %s, want empty authorized list", memberListCode, memberList)
	}
	if strings.Contains(ownerList, "futureVendorField") || strings.Contains(ownerList, "vendorRepField") || strings.Contains(ownerList, "info_raw") || strings.Contains(ownerList, "detail_raw") {
		t.Errorf("workout summary exposed provider archive fields: %s", ownerList)
	}
	rows, err := w.service.ListSessions(context.Background(), w.owner, 10)
	if err != nil || len(rows) != 1 {
		t.Fatalf("owner sessions = %d, %v", len(rows), err)
	}
	ownerDetailCode, ownerDetail := get(ownerAuth.SessionRaw, "/api/v1/training/workouts/"+rows[0].ID)
	if ownerDetailCode != http.StatusOK || !strings.Contains(ownerDetail, "Seated row") {
		t.Fatalf("owner workout detail = %d %s", ownerDetailCode, ownerDetail)
	}
	if strings.Contains(ownerDetail, "futureVendorField") || strings.Contains(ownerDetail, "vendorRepField") || strings.Contains(ownerDetail, "info_raw") || strings.Contains(ownerDetail, "detail_raw") {
		t.Errorf("workout detail exposed provider archive fields: %s", ownerDetail)
	}
	hiddenCode, hiddenBody := get(otherAuth.SessionRaw, "/api/v1/training/workouts/"+rows[0].ID)
	missingCode, missingBody := get(otherAuth.SessionRaw, "/api/v1/training/workouts/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")
	if hiddenCode != http.StatusNotFound || hiddenCode != missingCode || hiddenBody != missingBody {
		t.Errorf("hidden workout differs from missing: hidden=%d %s missing=%d %s", hiddenCode, hiddenBody, missingCode, missingBody)
	}

	plan, err := w.service.CreatePlan(context.Background(), w.owner, Plan{
		Name: "Private plan", Exercises: []PlanExercise{{ID: "434", Title: "Row", Sets: []PlanSet{{Reps: 10}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	ownerPlansCode, ownerPlans := get(ownerAuth.SessionRaw, "/api/v1/training/plans")
	memberPlansCode, memberPlans := get(otherAuth.SessionRaw, "/api/v1/training/plans")
	if ownerPlansCode != http.StatusOK || !strings.Contains(ownerPlans, "Private plan") {
		t.Errorf("owner plan list = %d %s", ownerPlansCode, ownerPlans)
	}
	if memberPlansCode != http.StatusOK || memberPlans != "[]\n" {
		t.Errorf("other principal plan list = %d %s, want empty authorized list", memberPlansCode, memberPlans)
	}
	hiddenVersionCode, hiddenVersion := get(otherAuth.SessionRaw, "/api/v1/training/plans/"+plan.ID+"/versions")
	missingVersionCode, missingVersion := get(otherAuth.SessionRaw, "/api/v1/training/plans/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/versions")
	if hiddenVersionCode != http.StatusNotFound || hiddenVersionCode != missingVersionCode || hiddenVersion != missingVersion {
		t.Errorf("hidden plan differs from missing: hidden=%d %s missing=%d %s", hiddenVersionCode, hiddenVersion, missingVersionCode, missingVersion)
	}
}

func TestCurrentDigestAndReservationsAreOwnerScoped(t *testing.T) {
	w := newTestWorld(t)
	ctx := context.Background()
	if _, err := w.service.Current(ctx, w.owner, 7); !errors.Is(err, ErrNotConnected) {
		t.Fatalf("current without a connection err = %v, want ErrNotConnected", err)
	}
	if _, err := w.service.Connect(ctx, w.owner, "owner@example.test", "ephemeral-password", "Global", 1, false); err != nil {
		t.Fatal(err)
	}
	stamp := "2026-12-20T00:00:00Z"
	seed := func(attemptID, planID, owner, name, template, date, state string) {
		if _, err := w.db.ExecContext(ctx, `
			INSERT INTO training_plans (id,household_id,owner_user_id,name,plan_json,revision,created_at,updated_at)
			VALUES (?,?,?,?,?,1,?,?)`,
			planID, w.household, owner, name, `[]`, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := w.db.ExecContext(ctx, `
			INSERT INTO training_publish_attempts (id,household_id,owner_user_id,plan_id,revision,request_hash,state,template_code,scheduled_date,created_at,updated_at)
			VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
			attemptID, w.household, owner, planID, 1, "hash-"+attemptID, state, template, date, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	seed("att-fut", "plan-fut", w.owner.UserID, "Future plan", "1212345", "2027-01-02", "published")
	seed("att-past", "plan-past", w.owner.UserID, "Past plan", "999", "2026-12-01", "published")
	seed("att-other", "plan-other", w.other.UserID, "Other plan", "555", "2027-01-05", "published")
	seed("att-unk", "plan-unk", w.owner.UserID, "Unknown plan", "777", "2027-02-01", "unknown")

	feed, err := w.service.Current(ctx, w.owner, 7)
	if err != nil {
		t.Fatal(err)
	}
	if feed.Days != 7 || feed.AsOf.IsZero() {
		t.Errorf("feed days/as_of = %d / %v, want 7 and a stamp", feed.Days, feed.AsOf)
	}
	if len(feed.Sessions) != 1 || feed.Sessions[0].TrainingID != 11 || feed.Sessions[0].Kind != "program" ||
		feed.Sessions[0].Date == nil || *feed.Sessions[0].Date != "2026-12-26" || feed.Sessions[0].Volume.String() != "1200.5" {
		t.Errorf("digest row not re-emitted verbatim: %+v", feed.Sessions)
	}
	if len(feed.Reserved) != 2 {
		t.Fatalf("reserved = %+v, want the owner's future + unknown rows only (past and other-principal excluded)", feed.Reserved)
	}
	if feed.Reserved[0].PlanID != "plan-fut" || feed.Reserved[0].ScheduledDate != "2027-01-02" ||
		feed.Reserved[0].TemplateCode != "1212345" || feed.Reserved[0].PlanName != "Future plan" ||
		feed.Reserved[1].PlanID != "plan-unk" || feed.Reserved[1].ScheduledDate != "2027-02-01" {
		t.Errorf("reserved order/content wrong: %+v", feed.Reserved)
	}
	var sawDigest bool
	for _, cmd := range w.commands {
		if len(cmd) > 0 && cmd[0] == "workouts" {
			sawDigest = true
			if strings.Join(cmd, " ") != "workouts --days 7 --json" {
				t.Errorf("digest invocation = %v, want workouts --days 7 --json (no --provider-raw)", cmd)
			}
		}
	}
	if !sawDigest {
		t.Error("the digest command was never recorded")
	}
	clamped, err := w.service.Current(ctx, w.owner, 0)
	if err != nil || clamped.Days != defaultTrainingSyncDays {
		t.Errorf("days=0 clamped to %d (err %v), want the default", clamped.Days, err)
	}
	wide, err := w.service.Current(ctx, w.owner, 999)
	if err != nil || wide.Days != maxCurrentDays {
		t.Errorf("days=999 clamped to %d (err %v), want %d", wide.Days, err, maxCurrentDays)
	}
	w.mode = "auth"
	if _, err := w.service.Current(ctx, w.owner, 7); !errors.Is(err, ErrAuthExpired) {
		t.Errorf("auth-expired current err = %v, want ErrAuthExpired", err)
	}
}

func TestCurrentRouteStates(t *testing.T) {
	w := newTestWorld(t)
	mux := http.NewServeMux()
	(&identity.Handler{Service: w.identity}).Register(mux)
	(&Handler{Service: w.service, Identity: w.identity}).Register(mux)
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx := context.Background()

	res, err := http.Get(server.URL + "/api/v1/training/current")
	if err != nil {
		t.Fatal(err)
	}
	var anonymous bytes.Buffer
	_, _ = anonymous.ReadFrom(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated current code = %d, want 401 (%s)", res.StatusCode, anonymous.String())
	}

	auth, err := w.identity.Login(ctx, identity.LoginRequest{LoginName: "training-owner", Password: "VerySecurePass123!"})
	if err != nil {
		t.Fatal(err)
	}
	get := func(path string) (int, string) {
		req, _ := http.NewRequest(http.MethodGet, server.URL+path, nil)
		req.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: auth.SessionRaw})
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var body bytes.Buffer
		_, _ = body.ReadFrom(r.Body)
		_ = r.Body.Close()
		return r.StatusCode, body.String()
	}
	if code, body := get("/api/v1/training/current"); code != http.StatusConflict || !strings.Contains(body, "not_connected") {
		t.Errorf("current without connection = %d %s, want 409 not_connected", code, body)
	}
	connectReq, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/training/connect",
		strings.NewReader(`{"email":"owner@example.test","password":"ephemeral-password","region":"Global","device_type":1}`))
	connectReq.AddCookie(&http.Cookie{Name: w.identity.Config().CookieName(), Value: auth.SessionRaw})
	connectReq.Header.Set("Origin", server.URL)
	connectReq.Header.Set("X-CSRF-Token", auth.CSRFraw)
	connectReq.Header.Set("Content-Type", "application/json")
	connectRes, err := http.DefaultClient.Do(connectReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = connectRes.Body.Close()
	if connectRes.StatusCode != http.StatusOK {
		t.Fatalf("connect status = %d", connectRes.StatusCode)
	}
	code, body := get("/api/v1/training/current")
	if code != http.StatusOK {
		t.Fatalf("current code = %d (%s)", code, body)
	}
	var feed CurrentFeed
	if err := json.Unmarshal([]byte(body), &feed); err != nil {
		t.Fatal(err)
	}
	if len(feed.Sessions) != 1 || feed.Sessions[0].TrainingID != 11 || len(feed.Reserved) != 0 {
		t.Errorf("current payload = %+v", feed)
	}
	w.mode = "auth"
	if code, body := get("/api/v1/training/current"); code != http.StatusUnauthorized || !strings.Contains(body, "reconnect_required") {
		t.Errorf("auth-expired current = %d %s, want 401 reconnect_required", code, body)
	}
}
