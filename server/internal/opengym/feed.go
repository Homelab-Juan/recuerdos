package opengym

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
)

// Principal is the owner-scoped identity resolved from a Recuerdos
// session (same shape every domain keeps for itself).
type Principal struct {
	UserID      string
	HouseholdID string
}

// WeightSource is the Recuerdos side of the feed: the owner's accepted
// weight measurements, one row per day, newest measurement per day
// already collapsed by the SQL source.
type WeightSource interface {
	WeightDays(ctx context.Context, p Principal) ([]WeightDay, error)
}

// TokenAPI is the openGym side; *Client implements it, tests fake it.
type TokenAPI interface {
	Fetch(ctx context.Context) (*TokenData, error)
	Put(ctx context.Context, state any, baseRev int, baseWid string) (*PutResult, *Conflict, error)
}

// ErrNotSynced: openGym's profile has never synced from a device, so the
// state document is null and there is nothing to write over yet.
var ErrNotSynced = errors.New("opengym profile has not synced from a device yet")

// ErrConflictExhausted: two merge-and-retry attempts both lost the
// revision race; the next run resolves it (the feed is idempotent).
var ErrConflictExhausted = errors.New("opengym revision conflict persisted after retry")

// Feed is the E2 inbound feed: pull the state document, merge the
// Recuerdos-authoritative parts (weight today; history with E2b), put
// over the revision it read, retry once on a lost race.
type Feed struct {
	Client      TokenAPI
	Weights     WeightSource
	MaxAttempts int // 0 => 2
}

// Report is the honest answer the route returns.
type Report struct {
	Pushed    int  `json:"pushed"`
	Replaced  int  `json:"replaced"`
	Preserved int  `json:"preserved"`
	Unchanged bool `json:"unchanged"`
	RevBefore int  `json:"revBefore"`
	RevAfter  int  `json:"revAfter"`
	Attempts  int  `json:"attempts"`
}

type stateDoc struct {
	Bodyweight []BodyweightDay `json:"bodyweight"`
}

func (f *Feed) attempts() int {
	if f.MaxAttempts > 0 {
		return f.MaxAttempts
	}
	return 2
}

// Run performs one feed pass for one principal.
func (f *Feed) Run(ctx context.Context, p Principal) (Report, error) {
	if f.Client == nil || f.Weights == nil {
		return Report{}, ErrNotConfigured
	}
	td, err := f.Client.Fetch(ctx)
	if err != nil {
		return Report{}, err
	}
	if len(td.State) == 0 || string(td.State) == "null" {
		return Report{}, ErrNotSynced
	}
	var doc stateDoc
	if uerr := json.Unmarshal(td.State, &doc); uerr != nil {
		return Report{}, fmt.Errorf("opengym: malformed state document: %w", uerr)
	}
	incoming, err := f.Weights.WeightDays(ctx, p)
	if err != nil {
		return Report{}, err
	}

	return f.write(ctx, td, doc, incoming)
}

// write merges once and PUTs; on a lost revision race it re-reads,
// re-merges against the document the conflict carried and retries.
func (f *Feed) write(ctx context.Context, td *TokenData, doc stateDoc, incoming []WeightDay) (Report, error) {
	rep, merged := f.merge(doc, incoming)
	if rep.Unchanged {
		return Report{Unchanged: true, RevBefore: td.Rev, Preserved: rep.Preserved}, nil
	}
	for attempt := 1; attempt <= f.attempts(); attempt++ {
		res, conf, err := f.Client.Put(ctx, map[string]any{"bodyweight": merged}, td.Rev, td.Wid)
		if err != nil {
			return Report{}, err
		}
		if conf != nil {
			if conf.NotSynced {
				return Report{}, ErrNotSynced
			}
			if attempt == f.attempts() {
				return Report{}, ErrConflictExhausted
			}
			// Re-read and re-merge against whatever landed in between.
			fresh, ferr := f.Client.Fetch(ctx)
			if ferr != nil {
				return Report{}, ferr
			}
			if len(fresh.State) == 0 || string(fresh.State) == "null" {
				return Report{}, ErrNotSynced
			}
			var freshDoc stateDoc
			if uerr := json.Unmarshal(fresh.State, &freshDoc); uerr != nil {
				return Report{}, fmt.Errorf("opengym: malformed state document: %w", uerr)
			}
			rep, merged = f.merge(freshDoc, incoming)
			if rep.Unchanged {
				return Report{Unchanged: true, RevBefore: fresh.Rev, Preserved: rep.Preserved}, nil
			}
			td = fresh
			continue
		}
		return Report{
			Pushed:    rep.Pushed,
			Replaced:  rep.Replaced,
			Preserved: rep.Preserved,
			Unchanged: res.Unchanged,
			RevBefore: td.Rev,
			RevAfter:  res.Rev,
			Attempts:  attempt,
		}, nil
	}
	return Report{}, ErrConflictExhausted
}

func (f *Feed) merge(doc stateDoc, incoming []WeightDay) (MergeReport, []BodyweightDay) {
	merged, rep := MergeWeight(doc.Bodyweight, incoming)
	return rep, merged
}

// EngineTokenAPI adapts the DocEngine to the TokenAPI seam the feed
// speaks (ADR 0026 S5 close-out): Fetch answers the stored document and
// the revision to write over; Put is one owner write over that revision
// — the engine merges the touched top-level keys and keeps every other
// category byte-identical, so the feed's partial {bodyweight} write
// lands as-is. The pod was the feed's store through the migration
// window; the engine owns it from S2 on (D2), and the feed follows.
//
// The principal is the sole household membership, resolved per call —
// the seed's own rule (ADR 0025 D4: never guessed). In the 1:1 program
// that IS the session principal the feed route answers (D6 defers a
// second person until it asks); zero or ambiguous memberships answer
// ErrNotSynced, the honest "no document owner yet".
type EngineTokenAPI struct {
	engine *DocEngine
}

// NewEngineTokenAPI binds the feed's TokenAPI seam to the engine.
func NewEngineTokenAPI(e *DocEngine) *EngineTokenAPI {
	return &EngineTokenAPI{engine: e}
}

func (a *EngineTokenAPI) sole(ctx context.Context) (Principal, error) {
	var count int
	if err := a.engine.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM household_memberships`).Scan(&count); err != nil {
		return Principal{}, err
	}
	if count != 1 {
		return Principal{}, ErrNotSynced
	}
	var userID, householdID string
	if err := a.engine.DB.QueryRowContext(ctx, `
		SELECT user_id, household_id FROM household_memberships LIMIT 1`).Scan(&userID, &householdID); err != nil {
		return Principal{}, err
	}
	return Principal{UserID: userID, HouseholdID: householdID}, nil
}

// Fetch reads the stored document; a missing row reads as an empty
// document (State nil), which is the feed's own ErrNotSynced path.
func (a *EngineTokenAPI) Fetch(ctx context.Context) (*TokenData, error) {
	p, err := a.sole(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := a.engine.Load(ctx, p)
	if err != nil {
		return nil, err
	}
	if !snap.Exists {
		return &TokenData{}, nil
	}
	return &TokenData{State: snap.Doc, Rev: snap.Rev, Wid: snap.Wid}, nil
}

// Put writes the touched keys over the exact revision read; a stale
// baseRev comes back as a Conflict carrying the current revision and
// document (the feed's retry path re-merges against it).
func (a *EngineTokenAPI) Put(ctx context.Context, state any, baseRev int, _ string) (*PutResult, *Conflict, error) {
	p, err := a.sole(ctx)
	if err != nil {
		return nil, nil, err
	}
	raw, err := json.Marshal(state)
	if err != nil {
		return nil, nil, err
	}
	br := baseRev
	res, conf, err := a.engine.Write(ctx, p, raw, &br)
	if err != nil {
		return nil, nil, err
	}
	if conf != nil {
		return nil, &Conflict{Rev: conf.Rev, State: conf.State}, nil
	}
	return &PutResult{OK: true, Unchanged: res.Unchanged, Rev: res.Rev}, nil, nil
}
