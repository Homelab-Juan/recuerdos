package opengym

import (
	"testing"
)

func TestReverseMapKeysMatchDocumentSpelling(t *testing.T) {
	m, err := LoadMapping("")
	if err != nil {
		t.Fatal(err)
	}
	idx, err := ReverseMap(m)
	if err != nil {
		t.Fatal(err)
	}
	// Catalogue integers spell zero-padded (the document's id column).
	e, ok := idx["0171"]
	if !ok {
		t.Fatalf("0171 missing from the reverse index")
	}
	if e.SpeedianceID <= 0 || e.SpeedianceName == "" {
		t.Fatalf("reverse entry incomplete: %+v", e)
	}
	if len(idx) >= len(m.Entries) {
		t.Fatalf("index should collapse duplicates: %d vs %d", len(idx), len(m.Entries))
	}
}

func ptrF(v float64) *float64 { return &v }
func ptrI(v int) *int         { return &v }

func TestBuildPlansConvertsModesAndSkipsCustoms(t *testing.T) {
	m, err := LoadMapping("")
	if err != nil {
		t.Fatal(err)
	}
	idx, err := ReverseMap(m)
	if err != nil {
		t.Fatal(err)
	}
	routines := []OGRoutine{
		{
			ID: "r1", Name: "Push Day",
			Ex: []OGRoutineEx{
				{ID: "0171", Sets: 2, Mode: "reps", Reps: ptrF(10), Weight: ptrF(12.5)},
				{ID: "1365", Sets: 1, Mode: "time", Sec: ptrI(60)},
				{ID: "ims0we2hazrh", Sets: 3, Mode: "reps", Reps: ptrF(8)}, // openGym custom
			},
		},
		{
			ID: "r2", Name: "Cardio Day",
			Ex: []OGRoutineEx{{ID: "10677", Sets: 1, Mode: "cardio", Min: ptrI(30)}},
		},
		{
			ID: "r3", Name: "Nothing convertible",
			Ex: []OGRoutineEx{{ID: "ims_else", Sets: 1, Mode: "reps"}},
		},
	}
	plans, rep, err := BuildPlans(routines, idx)
	if err != nil {
		t.Fatal(err)
	}
	// Two customs skipped (r1's Lat Stretch-shaped one and r3's only
	// exercise), which is also why r3 ends up empty.
	if rep.Routines != 3 || rep.Built != 2 || rep.SkippedEmpty != 1 || rep.ExercisesSkipped != 2 {
		t.Fatalf("unexpected report: %+v", rep)
	}
	push := plans[0]
	if push.Name != "Push Day" || len(push.Exercises) != 2 {
		t.Fatalf("push plan wrong: %+v", push)
	}
	strength := push.Exercises[0]
	if len(strength.Sets) != 2 || strength.Sets[0].Reps != 10 || strength.Sets[0].Weight != 12.5 {
		t.Fatalf("strength sets wrong: %+v", strength)
	}
	timed := push.Exercises[1]
	if timed.Sets[0].Seconds == nil || *timed.Sets[0].Seconds != 60 || timed.Sets[0].Reps != 0 {
		t.Fatalf("timed set wrong: %+v", timed)
	}
	cardio := plans[1].Exercises[0]
	if cardio.Sets[0].Seconds == nil || *cardio.Sets[0].Seconds != 1800 {
		t.Fatalf("cardio minutes must convert to seconds: %+v", cardio)
	}
	if rep.Sets != 2+1+1 {
		t.Fatalf("set count wrong: %+v", rep)
	}
}

func TestBuildPlansDefaultSets(t *testing.T) {
	m, _ := LoadMapping("")
	idx, _ := ReverseMap(m)
	plans, _, err := BuildPlans([]OGRoutine{{ID: "r", Name: "Default", Ex: []OGRoutineEx{{ID: "0171", Sets: 0, Mode: "reps"}}}}, idx)
	if err != nil {
		t.Fatal(err)
	}
	if len(plans) != 1 || len(plans[0].Exercises[0].Sets) != 3 {
		t.Fatalf("openGym's default of 3 sets must apply: %+v", plans)
	}
}
