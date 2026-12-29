package opengym

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type fakeAPI struct {
	fetches  []*TokenData
	fetchErr error
	puts     []struct {
		state   any
		baseRev int
		baseWid string
	}
	putResults []struct {
		res  *PutResult
		conf *Conflict
		err  error
	}
}

func (f *fakeAPI) Fetch(context.Context) (*TokenData, error) {
	if f.fetchErr != nil {
		return nil, f.fetchErr
	}
	if len(f.fetches) == 0 {
		return nil, errors.New("fakeAPI: no more fetches")
	}
	td := f.fetches[0]
	f.fetches = f.fetches[1:]
	return td, nil
}

func (f *fakeAPI) Put(_ context.Context, state any, baseRev int, baseWid string) (*PutResult, *Conflict, error) {
	f.puts = append(f.puts, struct {
		state   any
		baseRev int
		baseWid string
	}{state, baseRev, baseWid})
	if len(f.putResults) == 0 {
		return &PutResult{OK: true, Rev: baseRev + 1}, nil, nil
	}
	r := f.putResults[0]
	f.putResults = f.putResults[1:]
	return r.res, r.conf, r.err
}

type fakeSource struct {
	days []WeightDay
	err  error
}

func (f *fakeSource) WeightDays(context.Context, Principal) ([]WeightDay, error) {
	return f.days, f.err
}

func stateWith(days ...BodyweightDay) json.RawMessage {
	raw, _ := json.Marshal(map[string]any{"bodyweight": days})
	return raw
}

func TestFeedPushesMissingDays(t *testing.T) {
	api := &fakeAPI{fetches: []*TokenData{{
		State: stateWith(BodyweightDay{D: "2026-12-01", W: 80.0, T: 1}),
		Rev:   4,
	}}}
	feed := &Feed{Client: api, Weights: &fakeSource{days: []WeightDay{{Date: "2026-12-02", Kg: 79.0, AtMs: 2}}}}

	rep, err := feed.Run(context.Background(), Principal{UserID: "u", HouseholdID: "h"})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Pushed != 1 || rep.Preserved != 1 || rep.Unchanged || rep.RevBefore != 4 || rep.RevAfter != 5 || rep.Attempts != 1 {
		t.Fatalf("unexpected report: %+v", rep)
	}
	if len(api.puts) != 1 {
		t.Fatalf("expected one put, got %d", len(api.puts))
	}
	body, ok := api.puts[0].state.(map[string]any)
	if !ok {
		t.Fatalf("put state not a map: %T", api.puts[0].state)
	}
	days, _ := body["bodyweight"].([]BodyweightDay)
	if len(days) != 2 || days[0].D != "2026-12-01" || days[1].D != "2026-12-02" {
		t.Fatalf("put lost the merge: %+v", days)
	}
}

func TestFeedUnchangedSkipsThePut(t *testing.T) {
	api := &fakeAPI{fetches: []*TokenData{{
		State: stateWith(BodyweightDay{D: "2026-12-01", W: 80.0, T: 1}),
		Rev:   4,
	}}}
	feed := &Feed{Client: api, Weights: &fakeSource{days: []WeightDay{{Date: "2026-12-01", Kg: 80.0, AtMs: 1}}}}

	rep, err := feed.Run(context.Background(), Principal{UserID: "u", HouseholdID: "h"})
	if err != nil {
		t.Fatal(err)
	}
	if !rep.Unchanged || len(api.puts) != 0 {
		t.Fatalf("agreement must skip the put: %+v puts=%d", rep, len(api.puts))
	}
}

func TestFeedRetriesOnConflict(t *testing.T) {
	api := &fakeAPI{
		fetches: []*TokenData{
			{State: stateWith(BodyweightDay{D: "2026-12-01", W: 80.0, T: 1}), Rev: 4},
			{State: stateWith(BodyweightDay{D: "2026-12-01", W: 80.0, T: 1}, BodyweightDay{D: "2026-12-02", W: 77.7, T: 2}), Rev: 5},
		},
		putResults: []struct {
			res  *PutResult
			conf *Conflict
			err  error
		}{
			{conf: &Conflict{Rev: 5, State: stateWith()}},
			{res: &PutResult{OK: true, Rev: 6}},
		},
	}
	feed := &Feed{Client: api, Weights: &fakeSource{days: []WeightDay{{Date: "2026-12-03", Kg: 79.0, AtMs: 3}}}}

	rep, err := feed.Run(context.Background(), Principal{UserID: "u", HouseholdID: "h"})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Attempts != 2 || rep.RevAfter != 6 || rep.RevBefore != 5 {
		t.Fatalf("conflict retry lost the trail: %+v", rep)
	}
	// The second attempt must merge against the document the conflict carried.
	body, _ := api.puts[1].state.(map[string]any)
	days, _ := body["bodyweight"].([]BodyweightDay)
	if len(days) != 3 {
		t.Fatalf("retry must re-merge over the fresh document: %+v", days)
	}
}

func TestFeedConflictTwiceIsExhausted(t *testing.T) {
	api := &fakeAPI{
		fetches: []*TokenData{
			{State: stateWith(), Rev: 4},
			{State: stateWith(), Rev: 5},
		},
		putResults: []struct {
			res  *PutResult
			conf *Conflict
			err  error
		}{
			{conf: &Conflict{Rev: 5}},
			{conf: &Conflict{Rev: 6}},
		},
	}
	feed := &Feed{Client: api, Weights: &fakeSource{days: []WeightDay{{Date: "2026-12-03", Kg: 79.0, AtMs: 3}}}}
	if _, err := feed.Run(context.Background(), Principal{UserID: "u", HouseholdID: "h"}); !errors.Is(err, ErrConflictExhausted) {
		t.Fatalf("expected exhaustion, got %v", err)
	}
}

func TestFeedHonestDegradation(t *testing.T) {
	// Unconfigured: no client at all.
	if _, err := (&Feed{Weights: &fakeSource{}}).Run(context.Background(), Principal{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("expected ErrNotConfigured, got %v", err)
	}
	// Never-synced profile.
	api := &fakeAPI{fetches: []*TokenData{{State: nil, Rev: 0}}}
	feed := &Feed{Client: api, Weights: &fakeSource{days: []WeightDay{{Date: "2026-12-03", Kg: 79.0, AtMs: 3}}}}
	if _, err := feed.Run(context.Background(), Principal{}); !errors.Is(err, ErrNotSynced) {
		t.Fatalf("expected ErrNotSynced, got %v", err)
	}
	// Source failure propagates.
	feed2 := &Feed{
		Client:  &fakeAPI{fetches: []*TokenData{{State: stateWith(), Rev: 1}}},
		Weights: &fakeSource{err: errors.New("db down")},
	}
	if _, err := feed2.Run(context.Background(), Principal{}); err == nil {
		t.Fatal("expected source error")
	}
}
