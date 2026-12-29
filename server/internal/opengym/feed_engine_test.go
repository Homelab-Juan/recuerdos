package opengym

import (
	"context"
	"encoding/json"
	"testing"
)

// TestEngineTokenAPIKeepsTheFeedHonest: the adapter implements the feed's
// TokenAPI seam over the engine (ADR 0026 S5) — Fetch answers the stored
// document and its revision, Put writes the touched keys and keeps every
// other category byte-identical, and a stale baseRev comes back as a
// Conflict. An empty world reads as the empty document (the feed's own
// ErrNotSynced path).
func TestEngineTokenAPIKeepsTheFeedHonest(t *testing.T) {
	e, _, _, p := newDocWorld(t)
	ctx := context.Background()
	api := NewEngineTokenAPI(e)

	// An empty world: the missing row reads as the empty document.
	td, err := api.Fetch(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(td.State) != 0 {
		t.Fatalf("an empty world must read as the empty document, got %s", td.State)
	}

	// Seed: a workout + one bodyweight day, over the HTTP seam's shape.
	docWrite(t, e, p, `{"workouts":[{"id":"w1","note":"speediance:1"}],"bodyweight":[{"d":"2026-12-20","w":80.0,"t":1}]}`, 0)

	td, err = api.Fetch(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if td.Rev != 1 {
		t.Fatalf("Fetch must carry the revision to write over, got %d", td.Rev)
	}

	// Put: the feed's partial {bodyweight} write — the untouched workout
	// category must stay byte-identical.
	before := docKeys(t, e, p)
	res, conf, err := api.Put(ctx,
		map[string]any{"bodyweight": []any{map[string]any{"d": "2026-12-21", "w": 79.5, "t": 2}}},
		td.Rev, td.Wid)
	if err != nil {
		t.Fatal(err)
	}
	if conf != nil {
		t.Fatalf("a fresh baseRev must not conflict: %+v", conf)
	}
	if !res.OK || res.Rev != 2 {
		t.Fatalf("unexpected put result: %+v", res)
	}
	after := docKeys(t, e, p)
	if string(after["workouts"]) != string(before["workouts"]) {
		t.Errorf("untouched categories must stay byte-identical:\n %s\n vs\n %s",
			before["workouts"], after["workouts"])
	}
	var bw []BodyweightDay
	if err := json.Unmarshal(after["bodyweight"], &bw); err != nil {
		t.Fatal(err)
	}
	if len(bw) != 1 || bw[0].D != "2026-12-21" || bw[0].W != 79.5 {
		t.Errorf("the fed weight must land: %+v", bw)
	}

	// A stale baseRev: the Conflict carries the current revision + document.
	_, conf, err = api.Put(ctx, map[string]any{"bodyweight": []any{}}, td.Rev, td.Wid)
	if err != nil {
		t.Fatal(err)
	}
	if conf == nil || conf.Rev != 2 || len(conf.State) == 0 {
		t.Fatalf("a stale baseRev must conflict with the current revision: %+v", conf)
	}
}
