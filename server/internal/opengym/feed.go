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
