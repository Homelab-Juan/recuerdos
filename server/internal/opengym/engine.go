// engine.go — ADR 0026 S2: the Go engine that owns openGym's state
// document (D2). One store, one auth: the document lives per principal in
// SQLite (migration 00016), the engine enforces openGym's write semantics
// (api/server.js v1.4.7), and the pod — while it lives — is a mirror
// target, never an authority (D5).
//
// # Ported write semantics (parity-tested in engine_test.go)
//
// From PUT /api/data + PUT /api/token/data + commitState + mergeScoped
// (tokens.js), ported faithfully:
//
//   - _rev increments on every accepted write and is server-owned: a
//     _rev/_wid/_wids/_ts (and _unstamped/_prior) the body carries is
//     ignored (commitState: "whatever the client sent is ignored";
//     tokens.js BOOK set, plus the two server notes stampPut deletes).
//   - Conditional write: a baseRev that is not the current revision is a
//     409 carrying the current rev and document — no blind writes (the
//     token route's answer shape, minus its `wid`: it is inside `state`).
//   - Category isolation (mergeScoped): only the keys the body carries
//     are written; a key deep-equal to the stored one is untouched, so
//     every other category stays byte-identical (per-key raw JSON is
//     kept; the document re-serialises with keys in Go's map order —
//     deterministic, and openGym's own mergeScoped round-trips too).
//   - Unchanged detection: no touched key → 200 { unchanged: true } with
//     the current rev, no bump, no new write id, no mirror (token route).
//   - records() filter: workouts/routines must be lists or null; a list's
//     non-record entries (null, scalars, nested arrays) are dropped on the
//     way in rather than refused (a malformed client copy would otherwise
//     strand itself); a truthy non-list is the bad request.
//   - Write ids: every accepted write gets a fresh _wid (8 random bytes,
//     hex) and keeps its ancestors' — the stored _wids plus the stored
//     _wid, strings only, capped at the last WidKeep (openGym's WID_KEEP,
//     api/server.js).
//   - _ts moves on accepted writes, monotonically against the stored
//     document's own stamp (writeStateAs's discipline: a server-side
//     write stamps at max(now, stored+1); a client's _ts is ignored).
//   - The running workout (`active`) is never stored: in-progress
//     workouts stay device-local (commitState #1152). It is dropped
//     before the touched computation, so a body carrying only `active`
//     answers unchanged (commitState would have bumped: the engine's
//     unchanged detection wins).
//   - resetAt only moves forward: a write carrying an older reset stamp
//     (a restored backup) keeps the stored one, with its resetIds.
//
// # Skipped openGym behaviours (deliberate, S2 scope)
//
// The sync-stamps.js machinery is NOT ported: keepUnknown (step 0),
// stampUnstamped (step 2), the _unstamped/_prior notes, the
// deleted/edited record joins (mergeDeletions/mergeEdits), keepHeld
// (step 3), mergeCoach, mergeChallenges, the routineOrder stamps and the
// V139_DROPS table — plus commitState's report.changed extra revision.
// Their reason to exist is plural writers: older apps that stamp nothing
// and devices that merge whole documents. The engine is the single
// authority and its writers (the S3 screens, the CLI) send what they read
// or an explicit category subset, so removals ride as explicit list
// writes and the records never shrink on their own. When a second
// writer kind appears, the joins come back as a diff-ADR (D3).
//
// highestStamp across entries/settings is not ported either: the engine's
// _ts is monotonic against the document's own stamp only.
//
// # The pod bridge (D5, S2–S3)
//
// Every accepted engine write mirrors its touched categories into the pod
// document through the scoped token client (PUT /api/token/data over the
// pod's own rev, one conflict retry), so the legacy UI stays live until
// S3 deletes it. A mirror failure is a logged warning, never fatal; an
// unconfigured pod (no OPENGYM_TOKEN) skips the mirror silently. The
// startup seed (SeedSolePrincipal) copies the pod's state into an empty
// engine document exactly once, under the webhook's owner-scope rule
// (exactly one household membership, never guessed — ADR 0025 D4). Note
// the token's GET is scoped: what the token may read seeds the engine;
// categories outside the token's scopes arrive when their screens write.
package opengym

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"time"
)

// WidKeep is openGym's WID_KEEP (api/server.js): how many earlier write
// ids a document keeps. A device that last synced more writes ago than
// this merges on its next pull instead of taking the server's copy.
const WidKeep = 50

var (
	// ErrBaseRevRequired: the token route's "write over the revision you
	// read" — baseRev is not optional on an engine write.
	ErrBaseRevRequired = errors.New("opengym engine: baseRev required")
	// ErrStateNotObject: the PUT body's state must be a JSON object.
	ErrStateNotObject = errors.New("opengym engine: state must be a JSON object")
	// ErrInvalidList: workouts/routines must be lists or null.
	ErrInvalidList = errors.New("opengym engine: workouts and routines must be lists or null")
)

// bookkeepingKeys are the server's own: a body carrying any of them has
// them ignored (openGym's BOOK set — _rev/_wid/_wids/_ts — plus the two
// server notes stampPut recomputes, _unstamped/_prior).
var bookkeepingKeys = map[string]bool{
	"_rev": true, "_wid": true, "_wids": true, "_ts": true,
	"_unstamped": true, "_prior": true,
}

// listKeys are the categories records() filters (PUT /api/data and the
// token route both walk these two on the server's side).
var listKeys = []string{"workouts", "routines"}

// DocSnapshot is the stored document as it stands: the verbatim JSON,
// the revision to write over, and whether a row exists at all.
type DocSnapshot struct {
	Exists bool
	Doc    json.RawMessage // nil when no row exists
	Rev    int
	Wid    string
}

// WriteResult is what an accepted write answers: the new revision (the
// old one when nothing changed) and the unchanged flag.
type WriteResult struct {
	Rev       int  `json:"rev"`
	Unchanged bool `json:"unchanged"`
}

// DocConflict is the 409: the revision the writer wrote over and the
// current document, so the writer can merge and try again.
type DocConflict struct {
	Rev   int
	State json.RawMessage
}

// DocEngine owns the document per principal and enforces the write
// semantics above. Mirror, Now and Log are the test/operator seams: a
// nil Mirror is the unconfigured pod (skipped silently), a nil Now is
// time.Now, a nil Log is slog.Default().
type DocEngine struct {
	DB     *sql.DB
	Mirror PodMirror
	Now    func() time.Time
	Log    *slog.Logger
}

func (e *DocEngine) now() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}

func (e *DocEngine) logger() *slog.Logger {
	if e.Log != nil {
		return e.Log
	}
	return slog.Default()
}

// Load reads the principal's document without writing.
func (e *DocEngine) Load(ctx context.Context, p Principal) (*DocSnapshot, error) {
	var doc string
	var rev int
	err := e.DB.QueryRowContext(ctx, `
		SELECT doc, rev FROM opengym_state
		WHERE household_id = ? AND owner_user_id = ?`,
		p.HouseholdID, p.UserID).Scan(&doc, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		return &DocSnapshot{}, nil
	}
	if err != nil {
		return nil, err
	}
	return &DocSnapshot{Exists: true, Doc: json.RawMessage(doc), Rev: rev, Wid: docWid(json.RawMessage(doc))}, nil
}

// Write applies one owner write over the revision it read and answers
// the honest result: { rev, unchanged } on 200, a *DocConflict on a stale
// baseRev, a sentinel error on the bad requests. An accepted write bumps
// _rev, moves _ts, mints a fresh _wid (capping _wids at WidKeep), keeps
// every untouched category byte-identical, and mirrors the touched
// categories into the pod (warning-only on failure).
func (e *DocEngine) Write(ctx context.Context, p Principal, state json.RawMessage, baseRev *int) (*WriteResult, *DocConflict, error) {
	if baseRev == nil {
		return nil, nil, ErrBaseRevRequired
	}
	incoming, err := parseDocObject(state)
	if err != nil {
		return nil, nil, err
	}
	// The device-local running workout is never stored (commitState).
	delete(incoming, "active")
	for k := range incoming {
		if bookkeepingKeys[k] {
			delete(incoming, k)
		}
	}
	// The two list categories refuse a truthy non-list shape before
	// anything else happens (PUT /api/data's `invalid state`).
	for _, k := range listKeys {
		v, ok := incoming[k]
		if !ok {
			continue
		}
		t := bytes.TrimSpace(v)
		if len(t) == 0 || t[0] == 'n' {
			continue // null is a legal value (every client fills defaults)
		}
		if t[0] != '[' {
			return nil, nil, ErrInvalidList
		}
	}

	tx, err := e.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var (
		curRaw string
		curRev int
	)
	serr := tx.QueryRowContext(ctx, `
		SELECT doc, rev FROM opengym_state
		WHERE household_id = ? AND owner_user_id = ?`,
		p.HouseholdID, p.UserID).Scan(&curRaw, &curRev)
	if serr != nil && !errors.Is(serr, sql.ErrNoRows) {
		return nil, nil, serr
	}
	cur := map[string]json.RawMessage{}
	if serr == nil {
		if cur, err = parseDocObject(json.RawMessage(curRaw)); err != nil {
			return nil, nil, fmt.Errorf("opengym engine: stored document unreadable: %w", err)
		}
	}

	// Conditional write: a stale baseRev carries the current document
	// back (the token route's 409), whatever the numbers say.
	if *baseRev != curRev {
		var curState json.RawMessage
		if serr == nil {
			curState = json.RawMessage(curRaw)
		}
		return nil, &DocConflict{Rev: curRev, State: curState}, nil
	}

	// mergeScoped's touched set: a key the body changes (deep-equal says
	// no) is touched; everything else stays byte-identical.
	touched := map[string]json.RawMessage{}
	for k, v := range incoming {
		if prev, ok := cur[k]; ok && canonicalEqual(prev, v) {
			continue
		}
		touched[k] = v
	}
	if len(touched) == 0 {
		return &WriteResult{Rev: curRev, Unchanged: true}, nil, nil
	}

	// records(): the touched lists keep their record entries only —
	// arrays only; a null category stays null (the pod's own rule:
	// `if (Array.isArray(next[k])) next[k] = records(next[k])`).
	for _, k := range listKeys {
		v, ok := touched[k]
		if !ok {
			continue
		}
		if t := bytes.TrimSpace(v); len(t) > 0 && t[0] == '[' {
			if filtered, ferr := filterRecords(v); ferr == nil {
				touched[k] = filtered
			}
		}
	}

	// The merged document: the stored copy with the touched keys over it.
	next := make(map[string]json.RawMessage, len(cur)+len(touched))
	for k, v := range cur {
		next[k] = v
	}
	for k, v := range touched {
		next[k] = v
	}

	// resetAt only moves forward (commitState): a restored backup keeps
	// the stored reset stamp, with its resetIds.
	if storedReset, ok := jsonNumber(cur["resetAt"]); ok && storedReset > jsonNumberOr(next["resetAt"], 0) {
		next["resetAt"] = cur["resetAt"]
		if ids, ok := cur["resetIds"]; ok && isJSONObject(ids) {
			next["resetIds"] = ids
		} else {
			delete(next, "resetIds")
		}
	}

	now := e.now()
	nowMs := now.UnixMilli()
	// _ts moves on accepted writes, monotonically (writeStateAs).
	storedTS := jsonNumberOr(next["_ts"], 0)
	ts := float64(nowMs)
	if storedTS+1 > ts {
		ts = storedTS + 1
	}
	tsRaw, _ := json.Marshal(int64(ts))
	next["_ts"] = tsRaw
	next["_rev"] = json.RawMessage(fmt.Sprintf("%d", curRev+1))

	// Write ids: the ancestors' ids, strings only, capped at the last
	// WidKeep (commitState's .slice(-WID_KEEP)); this write mints a fresh
	// one.
	wids := docWriteIds(cur)
	if len(wids) > WidKeep {
		wids = wids[len(wids)-WidKeep:]
	}
	widsRaw, _ := json.Marshal(wids)
	next["_wids"] = widsRaw
	wid, werr := newWriteID()
	if werr != nil {
		return nil, nil, werr
	}
	next["_wid"] = json.RawMessage(`"` + wid + `"`)

	docRaw, merr := json.Marshal(next)
	if merr != nil {
		return nil, nil, merr
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO opengym_state (household_id, owner_user_id, doc, rev, wids, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (household_id, owner_user_id) DO UPDATE SET
			doc = excluded.doc, rev = excluded.rev, wids = excluded.wids, updated_at = excluded.updated_at`,
		p.HouseholdID, p.UserID, string(docRaw), curRev+1, string(widsRaw),
		now.UTC().Format(time.RFC3339Nano)); err != nil {
		return nil, nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}

	// The pod bridge (D5): the touched categories go over the pod's own
	// revision. A failure is a warning, never a failed write — the engine
	// is the authority; the pod catches up or the operator looks.
	if e.Mirror != nil {
		if err := e.Mirror.Mirror(ctx, p, touched); err != nil {
			e.logger().Warn("opengym engine→pod mirror failed; the engine write stands",
				"error", err, "household_id", p.HouseholdID)
		}
	}
	return &WriteResult{Rev: curRev + 1}, nil, nil
}

// SeedResult is the honest outcome of the startup seed: whether the
// engine document came from the pod, the revision it sits at, and — when
// it did not — the reason ("already-seeded", "no-principal",
// "ambiguous-principal", "pod-not-synced").
type SeedResult struct {
	Seeded  bool
	Rev     int
	Skipped string
}

// SeedFromPod copies the pod's state document into the principal's empty
// engine document, verbatim, exactly once: a non-empty document is never
// overwritten (the idempotency the startup migration promises). The pod's
// answer is scoped to the token (tokens.js scopedState): what the token
// may read seeds the engine; the rest arrives when its screens write.
func (e *DocEngine) SeedFromPod(ctx context.Context, p Principal, client TokenAPI) (SeedResult, error) {
	cur, err := e.Load(ctx, p)
	if err != nil {
		return SeedResult{}, err
	}
	if cur.Exists && len(cur.Doc) > 0 {
		return SeedResult{Skipped: "already-seeded", Rev: cur.Rev}, nil
	}
	td, err := client.Fetch(ctx)
	if err != nil {
		return SeedResult{}, err
	}
	if len(td.State) == 0 {
		// The pod profile never synced from a device: nothing of theirs
		// to copy yet (the feed's ErrNotSynced, here a skip).
		return SeedResult{Skipped: "pod-not-synced"}, nil
	}
	doc := map[string]json.RawMessage{}
	if perr := json.Unmarshal(td.State, &doc); perr != nil {
		return SeedResult{}, fmt.Errorf("opengym engine: pod document unreadable: %w", perr)
	}
	// The engine's rev is the pod's own count (its answer, not a
	// re-derivation); the write-id columns ride along with the document.
	rev := td.Rev
	widsRaw, _ := json.Marshal(docWriteIds(doc))
	if _, err := e.DB.ExecContext(ctx, `
		INSERT INTO opengym_state (household_id, owner_user_id, doc, rev, wids, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (household_id, owner_user_id) DO NOTHING`,
		p.HouseholdID, p.UserID, string(td.State), rev, string(widsRaw),
		e.now().UTC().Format(time.RFC3339Nano)); err != nil {
		return SeedResult{}, err
	}
	return SeedResult{Seeded: true, Rev: rev}, nil
}

// SeedSolePrincipal runs the startup seed for the owner scope: the sole
// household membership when there is exactly one, never a guess (the
// webhook receiver's rule, ADR 0025 D4). Zero or several memberships skip
// honestly rather than seed the wrong principal.
func (e *DocEngine) SeedSolePrincipal(ctx context.Context, client TokenAPI) (SeedResult, error) {
	var count int
	if err := e.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM household_memberships`).Scan(&count); err != nil {
		return SeedResult{}, err
	}
	switch count {
	case 0:
		return SeedResult{Skipped: "no-principal"}, nil
	case 1:
	default:
		return SeedResult{Skipped: "ambiguous-principal"}, nil
	}
	var userID, householdID string
	if err := e.DB.QueryRowContext(ctx, `
		SELECT user_id, household_id FROM household_memberships LIMIT 1`).Scan(&userID, &householdID); err != nil {
		return SeedResult{}, err
	}
	return e.SeedFromPod(ctx, Principal{UserID: userID, HouseholdID: householdID}, client)
}

// PodMirror carries accepted engine writes into the pod document while
// the dual-store window lasts (ADR 0026 D5). *ClientMirror implements it
// over the scoped token client; tests fake it.
type PodMirror interface {
	Mirror(ctx context.Context, p Principal, touched map[string]json.RawMessage) error
}

// ClientMirror mirrors through the existing token client: fetch the pod's
// revision, PUT the touched categories over it, retry once on a lost
// revision race (the feed's own pattern). A never-synced pod has nothing
// to mirror into — the startup seed covers that case, so it is not an
// error.
type ClientMirror struct {
	Client TokenAPI
}

func (m *ClientMirror) Mirror(ctx context.Context, _ Principal, touched map[string]json.RawMessage) error {
	if m == nil || m.Client == nil || len(touched) == 0 {
		return nil
	}
	td, err := m.Client.Fetch(ctx)
	if err != nil {
		return err
	}
	state := make(map[string]json.RawMessage, len(touched))
	for k, v := range touched {
		state[k] = v
	}
	_, conf, err := m.Client.Put(ctx, state, td.Rev, td.Wid)
	if err != nil {
		return err
	}
	if conf == nil {
		return nil
	}
	if conf.NotSynced {
		return nil
	}
	fresh, ferr := m.Client.Fetch(ctx)
	if ferr != nil {
		return ferr
	}
	_, conf2, err := m.Client.Put(ctx, state, fresh.Rev, fresh.Wid)
	if err != nil {
		return err
	}
	if conf2 != nil {
		return errors.New("opengym mirror: revision conflict persisted after retry")
	}
	return nil
}

// docWriteIds is the _wids computation, verbatim from commitState: the
// stored ancestors' ids plus the stored _wid, strings only. The caller
// caps at WidKeep; a seeded pod document's own cap already ran upstream.
func docWriteIds(doc map[string]json.RawMessage) []string {
	out := []string{}
	if raw, ok := doc["_wids"]; ok {
		var ids []json.RawMessage
		if json.Unmarshal(raw, &ids) == nil {
			for _, id := range ids {
				if s, ok := jsonString(id); ok {
					out = append(out, s)
				}
			}
		}
	}
	if wid, ok := doc["_wid"]; ok {
		if s, ok := jsonString(wid); ok {
			out = append(out, s)
		}
	}
	return out
}

func docWid(doc json.RawMessage) string {
	if len(doc) == 0 {
		return ""
	}
	var m map[string]json.RawMessage
	if json.Unmarshal(doc, &m) != nil {
		return ""
	}
	if wid, ok := m["_wid"]; ok {
		if s, ok := jsonString(wid); ok {
			return s
		}
	}
	return ""
}

func newWriteID() (string, error) {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("opengym engine: write id: %w", err)
	}
	return hex.EncodeToString(buf), nil
}

// parseDocObject decodes a JSON object into per-key raw values: the
// verbatim-storage unit. Per-key bytes survive a merge untouched.
func parseDocObject(raw []byte) (map[string]json.RawMessage, error) {
	t := bytes.TrimSpace(raw)
	if len(t) == 0 || t[0] != '{' {
		return nil, ErrStateNotObject
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(t, &m); err != nil {
		return nil, ErrStateNotObject
	}
	return m, nil
}

// canonicalEqual is mergeScoped's `same` for the engine: two JSON values
// are equal when their decoded forms are (openGym compares stringify
// text; the engine's writers re-serialise, so key order must not decide).
func canonicalEqual(a, b json.RawMessage) bool {
	var av, bv any
	if json.Unmarshal(a, &av) != nil || json.Unmarshal(b, &bv) != nil {
		return false
	}
	return reflect.DeepEqual(av, bv)
}

// filterRecords is openGym's records(): every entry of a list that is a
// record — an object a reader can dereference. Nulls, scalars and nested
// arrays are dropped, not refused (PUT /api/data's own reasoning).
func filterRecords(raw json.RawMessage) (json.RawMessage, error) {
	var entries []json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, err
	}
	out := make([]json.RawMessage, 0, len(entries))
	for _, entry := range entries {
		if isJSONObject(entry) {
			out = append(out, entry)
		}
	}
	return json.Marshal(out)
}

func isJSONObject(raw json.RawMessage) bool {
	t := bytes.TrimSpace(raw)
	return len(t) > 0 && t[0] == '{'
}

func jsonString(raw json.RawMessage) (string, bool) {
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return "", false
	}
	return s, true
}

func jsonNumber(raw json.RawMessage) (float64, bool) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return 0, false
	}
	var f float64
	if err := json.Unmarshal(raw, &f); err != nil {
		return 0, false
	}
	return f, true
}

func jsonNumberOr(raw json.RawMessage, def float64) float64 {
	if v, ok := jsonNumber(raw); ok {
		return v
	}
	return def
}
