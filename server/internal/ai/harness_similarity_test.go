package ai

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"testing"
	"time"

	"recuerdos/internal/training"
)

// M2 (ADR 0027 D6): find_similar_exercises — the embedded library's
// deterministic similarity tool through the training registry. The ranking
// is opengym's own (similarity_test.go pins it there); these tests pin the
// tool boundary: validation honesty, the {data, completeness} envelope and
// the owner-scoped logged-history marks (the two-principal shape AGENTS §8
// demands).

// similarRegistry builds the real training registry over the harness world
// (the StaleConflict test's shape): the tool runs on real Service SQL, not
// a stub.
func similarRegistry(t *testing.T, w *harnessWorld) *training.ToolRegistry {
	t.Helper()
	svc, err := training.NewService(w.db, &training.TokenStore{Dir: t.TempDir()},
		training.Binaries{Provision: "/bin/true", Sync: "/bin/true", Publish: "/bin/true"})
	if err != nil {
		t.Fatal(err)
	}
	return &training.ToolRegistry{Service: svc}
}

// seedOwnerSession inserts one owner-scoped session + its exercise rows
// (the training plane's SQL shape: the connection first — the FK is real).
func seedOwnerSession(t *testing.T, w *harnessWorld, userID, sessionID string, startTS int64, names ...string) {
	t.Helper()
	ctx := context.Background()
	connID := "conn-" + userID
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO training_connections
			(id, household_id, owner_user_id, region, device_type, external_user_id, state, sync_state, created_at, updated_at)
		VALUES (?, 'h-1', ?, 'Global', 1, ?, 'active', 'idle', 't', 't')`,
		connID, userID, "ext-"+userID); err != nil {
		t.Fatalf("seed connection: %v", err)
	}
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO training_sessions
			(id, household_id, owner_user_id, connection_id, source_account_id, contract_version,
			 external_id, source_ref, start_ts, raw_list_hash, detail_disposition, first_seen_at, updated_at)
		VALUES (?, 'h-1', ?, ?, '', 'test', ?, '', ?, '', 'stored', 't', 't')`,
		sessionID, userID, connID, sessionID, startTS); err != nil {
		t.Fatalf("seed session: %v", err)
	}
	for i, name := range names {
		if _, err := w.db.ExecContext(ctx, `
			INSERT INTO training_exercises (id, household_id, owner_user_id, session_id, position, name)
			VALUES (?, 'h-1', ?, ?, ?, ?)`,
			sessionID+"-ex-"+strconv.Itoa(i), userID, sessionID, i, name); err != nil {
			t.Fatalf("seed exercise: %v", err)
		}
	}
}

// similarData decodes the tool's {data, completeness} envelope in memory
// (the registry's shape — no JSON round-trip, as citationLabels documents).
func similarData(t *testing.T, out any) map[string]any {
	t.Helper()
	env, ok := out.(map[string]any)
	if !ok {
		t.Fatalf("tool result = %T, want the {data, completeness} envelope", out)
	}
	data, ok := env["data"].(map[string]any)
	if !ok {
		t.Fatalf("envelope data = %T, want an object", env["data"])
	}
	if _, ok := env["completeness"].(map[string]any); !ok {
		t.Fatalf("envelope completeness = %T, want an object", env["completeness"])
	}
	return data
}

func similarCandidates(t *testing.T, data map[string]any) []map[string]any {
	t.Helper()
	raw, ok := data["candidates"].([]map[string]any)
	if !ok {
		t.Fatalf("candidates = %T, want a row list", data["candidates"])
	}
	return raw
}

func TestSimilarToolTwoPrincipals(t *testing.T) {
	w := newHarnessWorld(t)
	reg := similarRegistry(t, w)
	ctx := context.Background()
	q := json.RawMessage(`{"exercise":"bench press","limit":5}`)

	// The baseline: no history yet — the answer is the global ranking,
	// the curated alias resolves the reference, the anchor never rides
	// its own candidates.
	base := similarData(t, mustExecute(t, reg, ctx, w.alice, "find_similar_exercises", q))
	if base["matched_by"] != "alias" {
		t.Fatalf("matched_by = %v, want alias", base["matched_by"])
	}
	anchor, ok := base["anchor"].(map[string]any)
	if !ok || anchor["id"] != "0025" || anchor["name"] != "barbell bench press" {
		t.Fatalf("anchor = %v, want 0025 barbell bench press", base["anchor"])
	}
	rows := similarCandidates(t, base)
	if len(rows) == 0 {
		t.Fatal("bench press returned no candidates")
	}
	for _, c := range rows {
		if c["id"] == "0025" {
			t.Fatal("the anchor rides its own candidates")
		}
	}

	// Alice logs one of the candidates — the mark must ride HER answer.
	loggedName, ok := rows[0]["name"].(string)
	if !ok || loggedName == "" {
		t.Fatalf("candidate name = %v, want a string", rows[0]["name"])
	}
	day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	seedOwnerSession(t, w, "u-alice", "s-alice-1", day.Unix(), loggedName)

	alice := similarData(t, mustExecute(t, reg, ctx, w.alice, "find_similar_exercises", q))
	marked := 0
	for _, c := range similarCandidates(t, alice) {
		if c["name"] == loggedName {
			if c["logged_by_owner"] != true {
				t.Errorf("logged row %q: logged_by_owner = %v, want true", loggedName, c["logged_by_owner"])
			}
			if c["last_performed"] != "2026-12-01" {
				t.Errorf("logged row %q: last_performed = %v, want 2026-12-01", loggedName, c["last_performed"])
			}
			marked++
		} else if c["logged_by_owner"] != false || c["last_performed"] != nil {
			t.Errorf("unlogged row %q = %v/%v, want false/nil", c["name"], c["logged_by_owner"], c["last_performed"])
		}
	}
	if marked != 1 {
		t.Fatalf("marked rows = %d, want exactly the one alice logged", marked)
	}

	// Bob: the same global rows in the same order — but alice's history
	// never leaks into his answer.
	bob := similarData(t, mustExecute(t, reg, ctx, w.bob, "find_similar_exercises", q))
	bobRows := similarCandidates(t, bob)
	if len(bobRows) != len(rows) {
		t.Fatalf("bob candidates = %d, want the global %d", len(bobRows), len(rows))
	}
	for i, c := range bobRows {
		if c["id"] != rows[i]["id"] {
			t.Fatalf("bob row %d = %v, want the global %v", i, c["id"], rows[i]["id"])
		}
		if c["logged_by_owner"] != false || c["last_performed"] != nil {
			t.Errorf("bob row %q = %v/%v — alice's history leaked", c["name"], c["logged_by_owner"], c["last_performed"])
		}
	}
}

func TestSimilarToolValidationAndHonesty(t *testing.T) {
	w := newHarnessWorld(t)
	reg := similarRegistry(t, w)
	ctx := context.Background()

	// A missing or blank reference is a validation error — never a silent
	// empty answer.
	for _, q := range []string{`{}`, `{"exercise":"   "}`} {
		_, err := reg.Execute(ctx, w.alice, "find_similar_exercises", json.RawMessage(q))
		if err == nil {
			t.Errorf("args %s: want a validation error", q)
			continue
		}
		if !errors.Is(err, training.ErrValidation) {
			t.Errorf("args %s: err = %v, want ErrValidation", q, err)
		}
	}

	// Nothing close in the library: an honest empty, never a failure.
	data := similarData(t, mustExecute(t, reg, ctx, w.alice, "find_similar_exercises",
		json.RawMessage(`{"exercise":"zzzqqqxyz"}`)))
	if data["matched_by"] != "none" {
		t.Errorf("matched_by = %v, want none", data["matched_by"])
	}
	if data["anchor"] != nil {
		t.Errorf("anchor = %v, want null", data["anchor"])
	}
	if len(similarCandidates(t, data)) != 0 || data["total"] != 0 {
		t.Errorf("unknown reference = %v/%v, want an honest empty", data["candidates"], data["total"])
	}

	// An ambiguous name: the tied rows come back as resolution candidates
	// (the catalogue spells "arm circles" twice), no anchor.
	data = similarData(t, mustExecute(t, reg, ctx, w.alice, "find_similar_exercises",
		json.RawMessage(`{"exercise":"arm circles"}`)))
	if data["matched_by"] != "ambiguous" || data["anchor"] != nil {
		t.Errorf("ambiguous = %v/%v, want no anchor", data["matched_by"], data["anchor"])
	}
	if len(similarCandidates(t, data)) != 2 {
		t.Errorf("ambiguous candidates = %v, want the two tied rows", data["candidates"])
	}
}

func mustExecute(t *testing.T, reg *training.ToolRegistry, ctx context.Context,
	p training.Principal, name string, args json.RawMessage) any {
	t.Helper()
	out, err := reg.Execute(ctx, p, name, args)
	if err != nil {
		t.Fatalf("execute %s: %v", name, err)
	}
	return out
}
