// The write spine (mcp/write-tools.js + mcp/routine-tools.js writePlan): the
// read-change-write cycle every writing tool runs over the engine document —
// the rate limit, the no-state refusal, the revision contract and the
// conflict rebuild. The tools differ in what `change` does to S and what
// `view` answers; the cycle is the same one.
package opengym

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/rand"
	"strconv"
	"time"

	"recuerdos/internal/identity"
)

// contractVersion is the tool surface's contract version: the envelope's
// citation label (AI_ARCHITECTURE §3) — it names the tool catalog this
// registry serves, so a saved insight's staleness check can tell this
// surface from the others'.
const contractVersion = "opengym-ai-tools/1"

// derivationVersion numbers the deterministic derivation over the document:
// bump it when a tool's arithmetic changes, never for a copy edit.
const derivationVersion = 1

// Write rate limit (write-tools.js WRITE_LIMIT): saves an hour, per profile.
// Logging a week someone forgot is a handful; a client looping on the tool is
// not, and each save is a full document write every device pulls. The engine
// counts the principal's writes too, so this is the tool's own budget.
const writeLimit = 20

const writeWindowMS = int64(60 * 60000)

// planMaxAttempts: two writers racing the same profile resolve in a round or
// two; past that something keeps writing, and the user is better told than
// retried at.
const planMaxAttempts = 3

var (
	// ErrRateLimited: the profile already spent the hour's saves.
	ErrRateLimited = errors.New("opengym: write rate limit reached")
	// ErrConflictPersisted: the profile kept changing for the whole attempt
	// budget; nothing was saved.
	ErrConflictPersisted = errors.New("opengym: revision conflict persisted after retry")
)

// noStateData is mcp-tools.js noState(): the answer every read gives a fresh
// account that never signed in on a device — the honest "nothing to read
// yet", never an empty list pretending to be a profile.
func noStateData() map[string]any {
	return map[string]any{
		"error": t("no_state"),
		"unit":  "kg",
	}
}

// principalOf is the tool handlers' identity seam: the resolved principal
// rides the request context (every domain reads it the same way), never a
// tool argument. ErrUnauthenticated when the context carries none.
func principalOf(ctx context.Context) (Principal, error) {
	p := identity.PrincipalFromContext(ctx)
	if p == nil {
		return Principal{}, ErrUnauthenticated
	}
	return Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}, nil
}

// loadState reads the principal's document the way getState() does: shaped
// (the app's defaults under the stored fields, then the exercise merges),
// with the engine's revision stamped as _rev so the handlers that answer
// `revision` read it the way the MCP server's handlers do. exists is false
// for a profile that never synced — the reads answer noState, the writes
// refuse with ErrNoState.
func (r *ToolRegistry) loadState(ctx context.Context, p Principal) (S map[string]any, exists bool, err error) {
	snap, err := r.Engine.Load(ctx, p)
	if err != nil {
		return nil, false, err
	}
	if !snap.Exists || len(snap.Doc) == 0 {
		return map[string]any{}, false, nil
	}
	S, err = parseDoc(snap.Doc)
	if err != nil {
		return nil, false, err
	}
	S = shapedState(S)
	S["_rev"] = float64(snap.Rev)
	return S, true, nil
}

// saveKey is the per-profile key of the save window: upstream hashes the
// scoped token; here the principal is the profile.
func (r *ToolRegistry) saveKey(p Principal) string {
	sum := sha256.Sum256([]byte(p.HouseholdID + "/" + p.UserID))
	return fmt.Sprintf("%x", sum)
}

// savesOf is write-tools.js savesOf: this hour's saves for the key, the
// expired ones dropped and the window stored back (the size cap upstream
// carries so a long-lived server forgets idle profiles).
func (r *ToolRegistry) savesOf(key string, now time.Time) []time.Time {
	r.saveMu.Lock()
	defer r.saveMu.Unlock()
	if r.saves == nil {
		r.saves = map[string][]time.Time{}
	}
	list := r.saves[key]
	kept := list[:0:0]
	for _, at := range list {
		if now.Sub(at) < time.Duration(writeWindowMS)*time.Millisecond {
			kept = append(kept, at)
		}
	}
	if len(r.saves) > 1000 {
		if _, ok := r.saves[key]; !ok {
			r.saves = map[string][]time.Time{}
		}
	}
	r.saves[key] = kept
	return kept
}

// pushSave records one accepted save at `now`.
func (r *ToolRegistry) pushSave(key string, now time.Time) {
	r.saveMu.Lock()
	defer r.saveMu.Unlock()
	if r.saves == nil {
		r.saves = map[string][]time.Time{}
	}
	r.saves[key] = append(r.saves[key], now)
}

// resetWriteWindow empties the save window (the MCP server's
// _resetWriteWindow, for the tests).
func (r *ToolRegistry) resetWriteWindow() {
	r.saveMu.Lock()
	defer r.saveMu.Unlock()
	r.saves = nil
}

// planOut is change()'s answer: validation problems to settle with the user,
// or the payload the write files. Exactly one of the two is set — problems
// first, so a change that cannot file says so instead of writing half of it.
type planOut struct {
	problems any
	result   any
	// what names the write in the server's log line ("routine", "weigh-in").
	what string
	// created lists the custom exercises the call made for the write, so a
	// preview shows them beside the plan (routine-tools.js planView).
	created []Exercise
}

// planView builds the tool's answer from the document the change just
// produced (routine-tools.js writePlan's `view`).
type planView func(S map[string]any, out planOut) any

// writePlan is routine-tools.js writePlan over the engine: read the
// principal's document, run `change` over a deep copy of it, answer the
// problems or file the result over the revision it read.
//
// The revision contract: `exact` non-nil is a revision the write must land
// on — a profile that moved answers the conflict, never a retry against data
// the user did not see. Without it, a conflict rebuilds `change` over the
// document the server answered with, up to planMaxAttempts times. `dryRun`
// runs the change and answers what it would save without writing.
func (r *ToolRegistry) writePlan(ctx context.Context, p Principal, change func(map[string]any) planOut, view planView, exact *int, dryRun bool) (any, error) {
	key := r.saveKey(p)
	now := r.now()
	if !dryRun && len(r.savesOf(key, now)) >= writeLimit {
		return nil, fmt.Errorf("%w: already %d saves in the last hour, the most this takes in one go; nothing was saved", ErrRateLimited, writeLimit)
	}
	snap, err := r.Engine.Load(ctx, p)
	if err != nil {
		return nil, err
	}
	if !snap.Exists || len(snap.Doc) == 0 {
		return nil, fmt.Errorf("%w: this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again", ErrNoState)
	}
	for attempt := 1; attempt <= planMaxAttempts; attempt++ {
		rev := snap.Rev
		if exact != nil && rev != *exact {
			return map[string]any{
				"saved":    false,
				"conflict": true,
				"revision": rev,
				"message":  fmt.Sprintf("The profile changed since revision %d (it is at %d now). Nothing was saved: read the routine again (get_routine), show the user what it is now, and ask before trying again.", *exact, rev),
			}, nil
		}
		doc, err := parseDoc(snap.Doc)
		if err != nil {
			return nil, err
		}
		S, _ := cloneDoc(doc).(map[string]any)
		out := change(S)
		if out.problems != nil {
			return map[string]any{
				"saved":    false,
				"problems": out.problems,
				"next":     "Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.",
			}, nil
		}
		shown := view(S, out)
		if dryRun {
			return map[string]any{
				"saved":      false,
				"dry_run":    true,
				"would_save": shown,
				"revision":   rev,
			}, nil
		}
		raw, err := marshalDoc(S)
		if err != nil {
			return nil, err
		}
		res, conf, err := r.Engine.Write(ctx, p, raw, &rev)
		if err != nil {
			return nil, err
		}
		if conf != nil {
			// 409: the profile moved. With `exact` the write stops here —
			// the user decides; without it the change rebuilds over the
			// document the server answered with.
			if exact != nil {
				return map[string]any{
					"saved":    false,
					"conflict": true,
					"revision": conf.Rev,
					"message":  "Another device saved in between. Nothing was saved: read the routine again and ask the user before trying again.",
				}, nil
			}
			if len(conf.State) == 0 {
				return nil, fmt.Errorf("%w: the engine answered 409 without the current profile; nothing was saved", ErrNoState)
			}
			snap = &DocSnapshot{Exists: true, Doc: conf.State, Rev: conf.Rev}
			continue
		}
		r.pushSave(key, now)
		result := mergeShown(shown, res.Rev)
		return result, nil
	}
	return nil, fmt.Errorf("%w: the profile kept changing on the server (%d attempts); nothing was saved, try again in a moment", ErrConflictPersisted, planMaxAttempts)
}

// mergeShown is `{ saved: true, ...shown, revision }`: the view's keys
// first, the saved flag and the revision over them — a view that answers its
// own revision never shadows the one the engine says.
func mergeShown(shown any, rev int) map[string]any {
	out := map[string]any{}
	if m, ok := shown.(map[string]any); ok {
		for k, v := range m {
			out[k] = v
		}
	}
	out["saved"] = true
	out["revision"] = rev
	return out
}

// withCustomsIndexed is mcp-tools.js withCustomsIndexed: the profile's
// customs registered for the length of one build and taken back out in the
// same call — nothing else, and no other profile's read, can run in
// between. The window (registerCustomIdx) is what the id-based flags read;
// the built exercise set is what the per-call lookups read: `build` gets
// this call's library (customs shadowing the catalogue, merged-away ids
// hidden from the lists).
func withCustomsIndexed[T any](S map[string]any, build func(*exerciseSet) T) T {
	restore := registerCustomIdx(customExercises(S))
	defer restore()
	return build(newExerciseSet(customExercises(S), mergedAwayIds(S)))
}

/* ---------------------------------------------------------------- id seeds -- */

// base36Now is Date.now().toString(36): the clock part of every generated id.
func base36Now(now int64) string {
	return strconv.FormatUint(uint64(now), 36)
}

// rand36 is Math.random().toString(36).slice(2, 2+n): n random base-36
// characters. The app's own randomness is unseeded; the server's is too —
// these ids only ever need to be unique within a profile's document.
var rand36Src = rand.New(rand.NewSource(time.Now().UnixNano()))

func rand36(n int) string {
	const digits = "0123456789abcdefghijklmnopqrstuvwxyz"
	out := make([]byte, n)
	for i := range out {
		out[i] = digits[rand36Src.Intn(36)]
	}
	return string(out)
}
