package opengym

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

// The engine world: real SQLite + migrations + the real identity seam
// (the house pattern, http_test.go's newWorld), one owner principal.
func newDocWorld(t *testing.T) (*DocEngine, *sql.DB, *identity.Service, Principal) {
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
	return &DocEngine{DB: db}, db, ids, Principal{UserID: ownerID, HouseholdID: householdID}
}

func docWrite(t *testing.T, e *DocEngine, p Principal, state string, baseRev int) (*WriteResult, *DocConflict) {
	t.Helper()
	res, conf, err := e.Write(context.Background(), p, json.RawMessage(state), &baseRev)
	if err != nil {
		t.Fatalf("write: %v", err)
	}
	return res, conf
}

// docKeys reads the stored document's per-key raw values.
func docKeys(t *testing.T, e *DocEngine, p Principal) map[string]json.RawMessage {
	t.Helper()
	snap, err := e.Load(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if !snap.Exists {
		return nil
	}
	m, err := parseDocObject(snap.Doc)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// recordingMirror is the fake PodMirror: it records what the engine sent.
type recordingMirror struct {
	calls []map[string]json.RawMessage
	err   error
}

func (m *recordingMirror) Mirror(_ context.Context, _ Principal, touched map[string]json.RawMessage) error {
	m.calls = append(m.calls, touched)
	return m.err
}

func TestDocWriteFirstWriteIncrementsRevAndStamps(t *testing.T) {
	e, db, _, owner := newDocWorld(t)
	e.Now = func() time.Time { return time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC) }

	res, conf := docWrite(t, e, owner, `{"workouts":[{"id":"w1","d":"2026-12-28","name":"Legs"}]}`, 0)
	if res == nil || conf != nil {
		t.Fatalf("expected an accepted write, got res=%+v conf=%+v", res, conf)
	}
	if res.Rev != 1 || res.Unchanged {
		t.Fatalf("expected rev 1, changed: %+v", res)
	}

	var rev int
	var wids, updatedAt string
	if err := db.QueryRow(`SELECT rev, wids, updated_at FROM opengym_state WHERE owner_user_id = ?`,
		owner.UserID).Scan(&rev, &wids, &updatedAt); err != nil {
		t.Fatal(err)
	}
	if rev != 1 || wids != "[]" || updatedAt == "" {
		t.Fatalf("row wrong: rev=%d wids=%s updated_at=%q", rev, wids, updatedAt)
	}

	doc := docKeys(t, e, owner)
	if got := string(doc["_rev"]); got != "1" {
		t.Fatalf("_rev not server-owned at 1: %s", got)
	}
	wid := strings.Trim(string(doc["_wid"]), `"`)
	if len(wid) != 16 {
		t.Fatalf("_wid must be 8 random bytes hex (commitState): %q", wid)
	}
	ts, ok := jsonNumber(doc["_ts"])
	if !ok || int64(ts) != time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("_ts must move to the server's clock on an accepted write: %s", doc["_ts"])
	}
	// The write's own id is not yet among the ancestors.
	var storedWids []string
	if err := json.Unmarshal(doc["_wids"], &storedWids); err != nil || len(storedWids) != 0 {
		t.Fatalf("_wids must start empty: %s (%v)", doc["_wids"], err)
	}
}

func TestDocWriteStaleBaseRevConflicts(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	docWrite(t, e, owner, `{"workouts":[{"id":"w1"}]}`, 0) // rev 1

	// The token route's 409: the current revision + document travel back.
	res, conf := docWrite(t, e, owner, `{"workouts":[{"id":"w2"}]}`, 0)
	if res != nil || conf == nil {
		t.Fatalf("expected a conflict, got res=%+v conf=%+v", res, conf)
	}
	if conf.Rev != 1 {
		t.Fatalf("conflict must carry the current rev: %+v", conf)
	}
	confDoc, err := parseDocObject(conf.State)
	if err != nil {
		t.Fatalf("conflict must carry the current document: %v", err)
	}
	if !canonicalEqual(confDoc["workouts"], json.RawMessage(`[{"id":"w1"}]`)) ||
		string(confDoc["_rev"]) != "1" {
		t.Fatalf("conflict document wrong: %s", conf.State)
	}
	// A baseRev above the current one conflicts too (no blind writes).
	if _, conf2 := docWrite(t, e, owner, `{"workouts":[]}`, 5); conf2 == nil || conf2.Rev != 1 {
		t.Fatalf("expected conflict at rev 1 for baseRev 5: %+v", conf2)
	}
	// The document did not move.
	if string(docKeys(t, e, owner)["_rev"]) != "1" {
		t.Fatal("conflict must not write")
	}
}

func TestDocWriteUnchangedIsSkipped(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	mirror := &recordingMirror{}
	e.Mirror = mirror
	e.Now = func() time.Time { return time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC) }

	body := `{"workouts":[{"id":"w1","d":"2026-12-28"}],"customEx":[{"id":"c1","n":"Row"}]}`
	first, _ := docWrite(t, e, owner, body, 0)
	if first.Rev != 1 || len(mirror.calls) != 1 {
		t.Fatalf("first write: %+v, mirror calls %d", first, len(mirror.calls))
	}
	before := docKeys(t, e, owner)

	// The same body again: deep-equal says untouched — no rev bump, no
	// new write id, no moved _ts, no mirror (the token route's answer).
	res, conf := docWrite(t, e, owner, body, first.Rev)
	if conf != nil {
		t.Fatalf("unchanged write must not conflict: %+v", conf)
	}
	if !res.Unchanged || res.Rev != first.Rev {
		t.Fatalf("expected {rev:%d unchanged:true}, got %+v", first.Rev, res)
	}
	after := docKeys(t, e, owner)
	if string(before["_wid"]) != string(after["_wid"]) || string(before["_ts"]) != string(after["_ts"]) {
		t.Fatalf("unchanged write moved bookkeeping: %s->%s / %s->%s",
			before["_wid"], after["_wid"], before["_ts"], after["_ts"])
	}
	if len(mirror.calls) != 1 {
		t.Fatalf("unchanged write must not mirror: %d calls", len(mirror.calls))
	}
	// Key order must not decide: the same document with reordered keys is
	// still unchanged (the engine's deviation from stringify comparison).
	res2, _ := docWrite(t, e, owner,
		`{"customEx":[{"id":"c1","n":"Row"}],"workouts":[{"id":"w1","d":"2026-12-28"}]}`, first.Rev)
	if !res2.Unchanged {
		t.Fatalf("reordered-but-equal body must be unchanged: %+v", res2)
	}
}

func TestDocWriteCategoryIsolation(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	seed := `{"workouts":[{"id":"w1"}],"customEx":[{"id":"c1","n":"Row","custom":true}],` +
		`"routines":[{"id":"r1","name":"Push"}],"week":{"2026-12-28":"r1"},"notes":"keep me"}`
	res, _ := docWrite(t, e, owner, seed, 0)

	before := docKeys(t, e, owner)
	res2, conf := docWrite(t, e, owner, `{"workouts":[{"id":"w1"},{"id":"w2"}]}`, res.Rev)
	if conf != nil || res2.Rev != res.Rev+1 {
		t.Fatalf("workouts write: %+v %+v", res2, conf)
	}
	after := docKeys(t, e, owner)

	// Every untouched category is byte-identical (per-key raw storage).
	for _, k := range []string{"customEx", "routines", "week", "notes"} {
		if string(before[k]) != string(after[k]) {
			t.Fatalf("category %s not byte-identical:\n before %s\n after  %s", k, before[k], after[k])
		}
	}
	if string(before["workouts"]) == string(after["workouts"]) {
		t.Fatal("the touched category must have changed")
	}
	if len(after["workouts"]) == 0 || !bytes.Contains(after["workouts"], []byte(`"w2"`)) {
		t.Fatalf("touched category wrong: %s", after["workouts"])
	}
}

func TestDocWriteRecordsFilter(t *testing.T) {
	e, _, _, owner := newDocWorld(t)

	// Nulls, scalars and nested arrays are dropped on the way in — the
	// list keeps its record entries (openGym's records()).
	res, _ := docWrite(t, e, owner,
		`{"workouts":[{"id":"a"},{"id":"b"},null,5,[1,2],{"id":"c"}],"routines":null}`, 0)
	doc := docKeys(t, e, owner)
	var workouts []json.RawMessage
	if err := json.Unmarshal(doc["workouts"], &workouts); err != nil {
		t.Fatal(err)
	}
	if len(workouts) != 3 {
		t.Fatalf("records() must keep exactly the record entries, got %d: %s", len(workouts), doc["workouts"])
	}
	if string(doc["routines"]) != "null" {
		t.Fatalf("null routines must stay null: %s", doc["routines"])
	}

	// A truthy non-list is the bad request (PUT /api/data's `invalid state`).
	_, _, err := e.Write(context.Background(), owner, json.RawMessage(`{"routines":7}`), &res.Rev)
	if !errors.Is(err, ErrInvalidList) {
		t.Fatalf("expected ErrInvalidList, got %v", err)
	}
	// A non-object state is refused too.
	if _, _, err := e.Write(context.Background(), owner, json.RawMessage(`[1,2]`), &res.Rev); !errors.Is(err, ErrStateNotObject) {
		t.Fatalf("expected ErrStateNotObject, got %v", err)
	}
	// A missing baseRev is refused (the token route's base-rev).
	if _, _, err := e.Write(context.Background(), owner, json.RawMessage(`{}`), nil); !errors.Is(err, ErrBaseRevRequired) {
		t.Fatalf("expected ErrBaseRevRequired, got %v", err)
	}
}

func TestDocWriteWidsCap(t *testing.T) {
	e, db, _, owner := newDocWorld(t)

	prevWid := ""
	for i := 1; i <= WidKeep+5; i++ {
		body := fmt.Sprintf(`{"workouts":[{"id":"w","n":%d}]}`, i)
		docWrite(t, e, owner, body, i-1)
		doc := docKeys(t, e, owner)
		var wids []string
		if err := json.Unmarshal(doc["_wids"], &wids); err != nil {
			t.Fatalf("write %d: _wids unreadable: %v", i, err)
		}
		if len(wids) > WidKeep {
			t.Fatalf("write %d: _wids exceeds WID_KEEP: %d", i, len(wids))
		}
		// The previous write's id is this write's newest ancestor.
		if prevWid != "" && (len(wids) == 0 || wids[len(wids)-1] != prevWid) {
			t.Fatalf("write %d: newest ancestor must be the previous _wid (%s), got %v", i, prevWid, wids)
		}
		if i == 2 && len(wids) != 1 {
			t.Fatalf("write 2 must carry exactly one ancestor: %v", wids)
		}
		prevWid = strings.Trim(string(doc["_wid"]), `"`)
	}

	// At the cap the oldest ids are gone (slice(-WID_KEEP)), and the wids
	// column rides in step with the document.
	doc := docKeys(t, e, owner)
	var wids []string
	_ = json.Unmarshal(doc["_wids"], &wids)
	if len(wids) != WidKeep {
		t.Fatalf("expected exactly %d write ids at the cap, got %d", WidKeep, len(wids))
	}
	var col string
	if err := db.QueryRow(`SELECT wids FROM opengym_state WHERE owner_user_id = ?`, owner.UserID).Scan(&col); err != nil {
		t.Fatal(err)
	}
	if col != string(doc["_wids"]) {
		t.Fatalf("wids column out of step with the document:\n col %s\n doc %s", col, doc["_wids"])
	}
}

func TestDocWriteDropsActiveAndKeepsReset(t *testing.T) {
	e, _, _, owner := newDocWorld(t)

	// A stored reset stamp only moves forward (commitState): an older one
	// — a restored backup — keeps the stored stamp and its resetIds.
	docWrite(t, e, owner, `{"resetAt":100,"resetIds":{"r1":1}}`, 0)
	res, conf := docWrite(t, e, owner, `{"resetAt":5,"resetIds":{"r9":2},"active":{"id":"live"}}`, 1)
	if conf != nil || res.Rev != 2 {
		t.Fatalf("expected rev 2, got %+v %+v", res, conf)
	}
	doc := docKeys(t, e, owner)
	if string(doc["resetAt"]) != "100" {
		t.Fatalf("stored resetAt must win over an older write: %s", doc["resetAt"])
	}
	if string(doc["resetIds"]) != `{"r1":1}` {
		t.Fatalf("resetIds must ride with the stored resetAt: %s", doc["resetIds"])
	}
	if _, ok := doc["active"]; ok {
		t.Fatalf("the running workout must never be stored: %s", doc["active"])
	}
	// A body carrying only `active` changes nothing of the document.
	res2, _ := docWrite(t, e, owner, `{"active":{"id":"live"}}`, res.Rev)
	if !res2.Unchanged || res2.Rev != res.Rev {
		t.Fatalf("active-only body must be unchanged: %+v", res2)
	}
}

func TestDocWriteBookkeepingKeysAreIgnored(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	docWrite(t, e, owner, `{"workouts":[{"id":"w1"}]}`, 0)
	first := docKeys(t, e, owner)

	// A body that re-sends the bookkeeping it read (plus a changed
	// category) writes the category and nothing else: _rev/_wid/_wids/_ts
	// are the server's (mergeScoped's BOOK set + stampPut's notes).
	body := `{"workouts":[{"id":"w1"},{"id":"w2"}],"_rev":99,"_wid":"forged","_wids":["x"],"_ts":0}`
	res, _ := docWrite(t, e, owner, body, 1)
	if res.Rev != 2 {
		t.Fatalf("expected rev 2, got %+v", res)
	}
	doc := docKeys(t, e, owner)
	if string(doc["_rev"]) != "2" || string(doc["_wid"]) == `"forged"` {
		t.Fatalf("bookkeeping keys must be server-owned: rev=%s wid=%s", doc["_rev"], doc["_wid"])
	}
	newTS, ok1 := jsonNumber(doc["_ts"])
	oldTS, ok2 := jsonNumber(first["_ts"])
	if !ok1 || !ok2 || newTS < oldTS {
		t.Fatalf("_ts must stay the server's, monotonic: %s -> %s", first["_ts"], doc["_ts"])
	}
	var wids []string
	_ = json.Unmarshal(doc["_wids"], &wids)
	for _, w := range wids {
		if w == "x" {
			t.Fatal("a forged _wids entry must be ignored")
		}
	}
}

func TestDocSeedFromPodIsIdempotent(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	podDoc := `{"workouts":[{"id":"w1","d":"2026-12-01"}],"_rev":7,"_wid":"podwid00000001","_ts":1733000000000}`
	api := &fakeAPI{fetches: []*TokenData{{State: json.RawMessage(podDoc), Rev: 7, Wid: "podwid00000001"}}}

	seed, err := e.SeedFromPod(context.Background(), owner, api)
	if err != nil {
		t.Fatal(err)
	}
	if !seed.Seeded || seed.Rev != 7 {
		t.Fatalf("expected a seed at rev 7: %+v", seed)
	}
	// Verbatim: the document is the pod's answer, byte for byte.
	snap, _ := e.Load(context.Background(), owner)
	if string(snap.Doc) != podDoc || snap.Rev != 7 {
		t.Fatalf("seeded document not verbatim:\n %s\n rev %d", snap.Doc, snap.Rev)
	}

	// Idempotent: a second seed never overwrites, and the engine keeps
	// working over the seeded revision.
	seed2, err := e.SeedFromPod(context.Background(), owner, api)
	if err != nil || seed2.Seeded || seed2.Skipped != "already-seeded" || seed2.Rev != 7 {
		t.Fatalf("second seed: %+v %v", seed2, err)
	}
	res, conf := docWrite(t, e, owner, `{"workouts":[{"id":"w1"},{"id":"w2"}]}`, 7)
	if conf != nil || res.Rev != 8 {
		t.Fatalf("write over the seeded rev: %+v %+v", res, conf)
	}
	doc := docKeys(t, e, owner)
	var wids []string
	_ = json.Unmarshal(doc["_wids"], &wids)
	if len(wids) != 1 || wids[0] != "podwid00000001" {
		t.Fatalf("the seeded _wid must be an ancestor of the first engine write: %v", wids)
	}

	// A never-synced pod and an unreachable pod skip honestly.
	e2, _, _, owner2 := newDocWorld(t)
	empty := &fakeAPI{fetches: []*TokenData{{State: nil, Rev: 0}}}
	seed3, err := e2.SeedFromPod(context.Background(), owner2, empty)
	if err != nil || seed3.Seeded || seed3.Skipped != "pod-not-synced" {
		t.Fatalf("never-synced pod: %+v %v", seed3, err)
	}
	down := &fakeAPI{fetchErr: errors.New("dial tcp: connection refused")}
	if _, err := e2.SeedFromPod(context.Background(), owner2, down); err == nil {
		t.Fatal("unreachable pod must surface its error")
	}
}

func TestDocSeedSolePrincipalNeverGuesses(t *testing.T) {
	// One membership (the house's own world): the seed runs.
	e, db, _, _ := newDocWorld(t)
	api := &fakeAPI{fetches: []*TokenData{{State: json.RawMessage(`{"workouts":[]}`), Rev: 3}}}
	seed, err := e.SeedSolePrincipal(context.Background(), api)
	if err != nil || !seed.Seeded || seed.Rev != 3 {
		t.Fatalf("sole principal: %+v %v", seed, err)
	}

	// Two memberships: ambiguous, never guessed (ADR 0025 D4's rule, the
	// webhook receiver's own).
	now := "2026-12-29T10:00:00Z"
	if _, err := db.ExecContext(context.Background(), `
		INSERT INTO users (id, login_name, password_hash, state, created_at, updated_at)
		VALUES ('u2', 'second', 'x', 'active', ?, ?)`, now, now); err != nil {
		t.Fatal(err)
	}
	var householdID string
	if err := db.QueryRow(`SELECT household_id FROM household_memberships LIMIT 1`).Scan(&householdID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(context.Background(), `
		INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
		VALUES ('m2', 'u2', ?, 'member', 'active', ?, ?)`, householdID, now, now); err != nil {
		t.Fatal(err)
	}
	e3 := &DocEngine{DB: db}
	seed3, err := e3.SeedSolePrincipal(context.Background(), api)
	if err != nil || seed3.Seeded || seed3.Skipped != "ambiguous-principal" {
		t.Fatalf("ambiguous memberships: %+v %v", seed3, err)
	}
}

func TestClientMirrorPutsTouchedCategories(t *testing.T) {
	ctx := context.Background()
	p := Principal{UserID: "u", HouseholdID: "h"}
	touched := map[string]json.RawMessage{"workouts": json.RawMessage(`[{"id":"w1"}]`)}

	// The happy path: fetch the pod's revision, PUT the touched keys.
	api := &fakeAPI{fetches: []*TokenData{{State: json.RawMessage(`{}`), Rev: 4, Wid: "w4"}}}
	m := &ClientMirror{Client: api}
	if err := m.Mirror(ctx, p, touched); err != nil {
		t.Fatal(err)
	}
	if len(api.puts) != 1 || api.puts[0].baseRev != 4 || api.puts[0].baseWid != "w4" {
		t.Fatalf("mirror must write over the pod's rev: %+v", api.puts)
	}
	sent, ok := api.puts[0].state.(map[string]json.RawMessage)
	if !ok || !canonicalEqual(sent["workouts"], touched["workouts"]) || len(sent) != 1 {
		t.Fatalf("mirror must carry only the touched categories: %#v", api.puts[0].state)
	}

	// A lost revision race re-reads and retries once (the feed's pattern).
	api2 := &fakeAPI{
		fetches: []*TokenData{{State: json.RawMessage(`{}`), Rev: 4}, {State: json.RawMessage(`{}`), Rev: 5}},
		putResults: []struct {
			res  *PutResult
			conf *Conflict
			err  error
		}{{nil, &Conflict{Rev: 4}, nil}, {&PutResult{OK: true, Rev: 6}, nil, nil}},
	}
	if err := (&ClientMirror{Client: api2}).Mirror(ctx, p, touched); err != nil {
		t.Fatalf("conflict retry: %v", err)
	}
	if len(api2.puts) != 2 || api2.puts[1].baseRev != 5 {
		t.Fatalf("retry must write over the fresh rev: %+v", api2.puts)
	}

	// A conflict that persists is an error (the caller warns, never fails
	// the engine write).
	api3 := &fakeAPI{
		fetches: []*TokenData{{State: json.RawMessage(`{}`), Rev: 4}, {State: json.RawMessage(`{}`), Rev: 5}},
		putResults: []struct {
			res  *PutResult
			conf *Conflict
			err  error
		}{{nil, &Conflict{Rev: 4}, nil}, {nil, &Conflict{Rev: 5}, nil}},
	}
	if err := (&ClientMirror{Client: api3}).Mirror(ctx, p, touched); err == nil {
		t.Fatal("expected the persisted conflict to surface")
	}

	// A never-synced pod has nothing to mirror into: not an error.
	api4 := &fakeAPI{fetches: []*TokenData{{State: nil, Rev: 0}}, putResults: []struct {
		res  *PutResult
		conf *Conflict
		err  error
	}{{nil, &Conflict{NotSynced: true}, nil}}}
	if err := (&ClientMirror{Client: api4}).Mirror(ctx, p, touched); err != nil {
		t.Fatalf("never-synced pod must skip: %v", err)
	}

	// Fetch failure surfaces; an empty touched set never calls the pod.
	api5 := &fakeAPI{fetchErr: errors.New("pod down")}
	if err := (&ClientMirror{Client: api5}).Mirror(ctx, p, touched); err == nil {
		t.Fatal("expected the fetch error")
	}
	api6 := &fakeAPI{fetches: []*TokenData{{State: json.RawMessage(`{}`), Rev: 1}}}
	if err := (&ClientMirror{Client: api6}).Mirror(ctx, p, nil); err != nil || len(api6.fetches) != 1 {
		t.Fatalf("empty touched set must skip the pod: %v", err)
	}
}

func TestDocWriteMirrorFailureIsAWarning(t *testing.T) {
	e, _, _, owner := newDocWorld(t)
	var logbuf bytes.Buffer
	e.Log = slog.New(slog.NewTextHandler(&logbuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	e.Mirror = &recordingMirror{err: errors.New("pod 503")}

	res, conf := docWrite(t, e, owner, `{"workouts":[{"id":"w1"}]}`, 0)
	if conf != nil || res.Rev != 1 {
		t.Fatalf("a mirror failure must not fail the write: %+v %+v", res, conf)
	}
	if !strings.Contains(logbuf.String(), "mirror failed") {
		t.Fatalf("expected a warning, got:\n%s", logbuf.String())
	}
	// The engine document stands; the next write mirrors again.
	e.Mirror = &recordingMirror{}
	docWrite(t, e, owner, `{"workouts":[{"id":"w1"},{"id":"w2"}]}`, res.Rev)
	if len(e.Mirror.(*recordingMirror).calls) != 1 {
		t.Fatal("the next accepted write must mirror again")
	}
}
