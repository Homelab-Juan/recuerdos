package template_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stozo04/speediance-cli/v2/internal/template"
)

// detailsLibraryServer serves a two-tab catalog (Training + Custom) with rich
// batch rows: a barbell compound (multi-accessory CSV string, unknown id
// dropped), a timed hold, a Vita level exercise, and a custom-tab exercise.
func detailsLibraryServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/actionLibraryTab/list"):
			_, _ = w.Write([]byte(`{"code":0,"data":[
				{"id":1,"name":"Training","isCustom":0},
				{"id":2,"name":"Custom","isCustom":1}]}`))
		case strings.HasSuffix(r.URL.Path, "/actionLibraryGroup/trainingPartGroup"):
			switch r.URL.Query().Get("tabId") {
			case "1":
				_, _ = w.Write([]byte(`{"code":0,"data":[{"actionLibraryGroupList":[
					{"id":304,"title":"Barbell Bench Press"},
					{"id":455,"title":"Timed Plank"},
					{"id":455213218267137,"title":"Vita Twist"}]}]}`))
			case "2":
				_, _ = w.Write([]byte(`{"code":0,"data":[{"actionLibraryGroupList":[
					{"id":900,"title":"Step up"}]}]}`))
			}
		case strings.HasPrefix(r.URL.Path, "/app/actionLibraryGroup/list"):
			_, _ = w.Write([]byte(`{"code":0,"data":[
				{"id":304,"title":"Barbell Bench Press","accessories":"4,1,99","isBarbell":1,"isCustom":0,"isLeftRight":0,
				 "completionMethod":1,"dataStatType":1,"metValue":6.0,"difficultyId":1,"recommendedWeight":9.1,
				 "mainMuscleGroupList":[{"muscleGroupName":"Chest"}],
				 "auxiliaryMuscleGroupList":[{"muscleGroupName":"Triceps"},{"muscleGroupName":"Shoulders"}]},
				{"id":455,"title":"Timed Plank","accessories":"","isBarbell":0,"isCustom":0,"isLeftRight":0,
				 "completionMethod":0,"dataStatType":1,
				 "mainMuscleGroupList":[{"muscleGroupName":"Core"}]},
				{"id":455213218267137,"title":"Vita Twist","accessories":"2","isBarbell":0,"isCustom":0,"isLeftRight":0,
				 "completionMethod":5,"dataStatType":6,
				 "mainMuscleGroupList":[{"muscleGroupName":"Back"}]},
				{"id":900,"title":"Step up","accessories":"5","isBarbell":0,"isCustom":1,"isLeftRight":0,
				 "completionMethod":1,"dataStatType":1,"metValue":4.0,"difficultyId":2,"recommendedWeight":12.0,
				 "mainMuscleGroupList":[{"muscleGroupName":"Glutes"}],
				 "auxiliaryMuscleGroupList":[{"muscleGroupName":"Quads"}]}]}`))
		case strings.HasSuffix(r.URL.Path, "/app/accessories/list"):
			_, _ = w.Write([]byte(`{"code":0,"data":[
				{"id":4,"name":"barbell"},{"id":1,"name":"flat bench"},{"id":5,"name":"handles"}]}`))
		default:
			_, _ = w.Write([]byte(`{"code":0,"data":[]}`))
		}
	}))
}

func TestFetchLibraryDetailsRichFields(t *testing.T) {
	srv := detailsLibraryServer(t)
	defer srv.Close()

	got, err := template.FetchLibraryDetails(context.Background(), newTestClient(t, srv.URL), 1)
	if err != nil {
		t.Fatalf("FetchLibraryDetails: %v", err)
	}
	if len(got) != 4 {
		t.Fatalf("got %d exercises, want 4 (custom tab included): %+v", len(got), got)
	}

	// Order follows the walk (Training tab first, Custom after), deduped by id.
	wantOrder := []int64{304, 455, 455213218267137, 900}
	for i, id := range wantOrder {
		if got[i].ID != id {
			t.Errorf("order[%d] = %d, want %d", i, got[i].ID, id)
		}
	}

	bench := got[0]
	if bench.Name != "Barbell Bench Press" || bench.Tab != "Training" {
		t.Errorf("bench identity = %+v", bench)
	}
	if bench.Muscle != "Chest" {
		t.Errorf("bench muscle = %q, want Chest", bench.Muscle)
	}
	if len(bench.SecondaryMuscles) != 2 || bench.SecondaryMuscles[0] != "Triceps" || bench.SecondaryMuscles[1] != "Shoulders" {
		t.Errorf("bench secondary = %+v", bench.SecondaryMuscles)
	}
	// "4,1,99" — 99 is unknown and drops; names come from accessories/list.
	if len(bench.Equipment) != 2 || bench.Equipment[0] != "barbell" || bench.Equipment[1] != "flat bench" {
		t.Errorf("bench equipment = %+v, want [barbell flat bench]", bench.Equipment)
	}
	if bench.Kind != "reps" || !bench.IsBarbell || bench.IsCustom || bench.Unilateral {
		t.Errorf("bench flags = kind:%q barbell:%v custom:%v unilateral:%v", bench.Kind, bench.IsBarbell, bench.IsCustom, bench.Unilateral)
	}
	if bench.MetValue != 6.0 || bench.DifficultyID != 1 || bench.RecommendedWeightKg != 9.1 {
		t.Errorf("bench metrics = %+v", bench)
	}

	plank := got[1]
	if plank.Kind != "timed" {
		t.Errorf("plank kind = %q, want timed (completionMethod 0)", plank.Kind)
	}
	if len(plank.Equipment) != 0 {
		t.Errorf("plank equipment = %+v, want none (empty CSV)", plank.Equipment)
	}

	vita := got[2]
	if vita.Kind != "level" {
		t.Errorf("vita kind = %q, want level (completionMethod 5 / dataStatType 6)", vita.Kind)
	}

	step := got[3]
	if !step.IsCustom || step.Tab != "Custom" {
		t.Errorf("step-up flags = custom:%v tab:%q, want custom + Custom tab", step.IsCustom, step.Tab)
	}
	if step.Muscle != "Glutes" || len(step.SecondaryMuscles) != 1 || step.SecondaryMuscles[0] != "Quads" {
		t.Errorf("step-up muscles = %+v/%+v", step.Muscle, step.SecondaryMuscles)
	}
	if len(step.Equipment) != 1 || step.Equipment[0] != "handles" {
		t.Errorf("step-up equipment = %+v", step.Equipment)
	}
	if step.RecommendedWeightKg != 12.0 {
		t.Errorf("step-up recommended = %v, want 12", step.RecommendedWeightKg)
	}
}

// TestFetchLibraryDetailsLeavesFrozenOutputAlone is the negative guard: the
// four-field FetchLibrary contract (GOAL.md §9.4) must not drift because the
// rich path exists — same walk, same output shape, custom tabs still skipped.
func TestFetchLibraryDetailsLeavesFrozenOutputAlone(t *testing.T) {
	srv := detailsLibraryServer(t)
	defer srv.Close()

	got, err := template.FetchLibrary(context.Background(), newTestClient(t, srv.URL), 1)
	if err != nil {
		t.Fatalf("FetchLibrary: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("got %d exercises, want 3 (the Custom tab is skipped): %+v", len(got), got)
	}
	for _, ex := range got {
		if ex.Muscle != "" {
			t.Errorf("%s: frozen output gained a muscle (%q) — the batch enrichment row shape changed", ex.Name, ex.Muscle)
		}
	}
}

func TestKindOf(t *testing.T) {
	i := func(n int) *int { return &n }
	cases := []struct {
		name string
		cm   *int
		dst  *int
		want string
	}{
		{"completionMethod 5 is level", i(5), i(1), "level"},
		{"dataStatType 6 is level (Vita)", i(1), i(6), "level"},
		{"completionMethod 0 is timed", i(0), i(1), "timed"},
		{"completionMethod 2 is timed", i(2), i(1), "timed"},
		{"completionMethod 1 is reps", i(1), i(1), "reps"},
		{"absent completionMethod is reps, never timed", nil, nil, "reps"},
		{"absent completionMethod with dataStatType 6 is level", nil, i(6), "level"},
	}
	for _, c := range cases {
		if got := template.KindOf(c.cm, c.dst); got != c.want {
			t.Errorf("%s: KindOf(%v, %v) = %q, want %q", c.name, c.cm, c.dst, got, c.want)
		}
	}
}
