package opengym

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

var madrid = time.FixedZone("Madrid", 3600)

func TestBuildWorkoutsGroupsSetsAndSplitsSessions(t *testing.T) {
	rows := []Row{
		{Date: "2026-10-03", StartTime: "2026-10-03 12:10", EndTime: "2026-10-03 13:12",
			WorkoutName: "Press Day", WorkoutNote: "speediance:111",
			Exercise: "Cable Chest Press", ExerciseID: "0171", SetNo: 1, Weight: 12, HasWeight: true, Reps: 16},
		{Date: "2026-10-03", StartTime: "2026-10-03 12:10", EndTime: "2026-10-03 13:12",
			WorkoutName: "Press Day", WorkoutNote: "speediance:111",
			Exercise: "Cable Chest Press", ExerciseID: "0171", SetNo: 2, Weight: 10, HasWeight: true, Reps: 12},
		{Date: "2026-10-03", StartTime: "2026-10-03 12:10", EndTime: "2026-10-03 13:12",
			WorkoutName: "Press Day", WorkoutNote: "speediance:111",
			Exercise: "Upper Back Stretch", ExerciseID: "1365", SetNo: 1, Seconds: 60},
		{Date: "2026-10-03", StartTime: "2026-10-03 12:10", EndTime: "2026-10-03 13:12",
			WorkoutName: "Press Day", WorkoutNote: "speediance:111",
			Exercise: "Lat Stretch", ExerciseID: "", SetNo: 1, Weight: 5, HasWeight: true, Reps: 10, SetNote: "slow"},
		// Same day, later start: the importer's session key splits it.
		{Date: "2026-10-03", StartTime: "2026-10-03 18:00", EndTime: "2026-10-03 18:30",
			WorkoutName: "Evening", WorkoutNote: "speediance:222",
			Exercise: "Cable Chest Press", ExerciseID: "0171", SetNo: 1, Weight: 20, HasWeight: true, Reps: 5},
		// Cardio summary row: minutes + km/h.
		{Date: "2026-06-12", StartTime: "2026-06-12 15:46", EndTime: "2026-06-12 16:59",
			WorkoutName: "Running", WorkoutNote: "speediance:health:abc",
			Exercise: "Running", ExerciseID: "10677", SetNo: 1, Seconds: 3812, DistanceKm: 6.92, HasDistance: true},
	}

	built, customs, rep, err := BuildWorkouts(rows, madrid)
	if err != nil {
		t.Fatal(err)
	}
	if rep.Built != 3 {
		t.Fatalf("expected 3 workouts (session split), got %d", rep.Built)
	}
	press := built[0]
	if press.Name != "Press Day" || press.D != "2026-10-03" || press.Note != "speediance:111" {
		t.Fatalf("workout identity lost: %+v", press)
	}
	if press.Start <= 0 || press.End <= press.Start {
		t.Fatalf("stamps lost: %+v", press)
	}
	if len(press.Entries) != 3 {
		t.Fatalf("expected 3 entries, got %d", len(press.Entries))
	}
	pressEntry := press.Entries[0]
	if pressEntry.ID != "0171" || len(pressEntry.Sets) != 2 {
		t.Fatalf("exercise entry wrong: %+v", pressEntry)
	}
	if *pressEntry.Sets[0].W != 12 || *pressEntry.Sets[0].R != 16 || !pressEntry.Sets[0].Done {
		t.Fatalf("strength set wrong: %+v", pressEntry.Sets[0])
	}
	timed := press.Entries[1]
	if timed.ID != "1365" || timed.Sets[0].Sec == nil || *timed.Sets[0].Sec != 60 || timed.Sets[0].W == nil || *timed.Sets[0].W != 0 {
		t.Fatalf("timed set wrong: %+v", timed)
	}
	customEntry := press.Entries[2]
	if len(customs) != 1 || customs[0].N != "Lat Stretch" || !customs[0].Custom {
		t.Fatalf("custom exercise lost: %+v", customs)
	}
	if customEntry.ID != customs[0].ID {
		t.Fatalf("entry must reference the custom id: %+v vs %+v", customEntry, customs[0])
	}
	if customEntry.Sets[0].Note != "slow" {
		t.Fatalf("set note lost: %+v", customEntry.Sets[0])
	}
	// The volume includes every strength set, customs included.
	if press.Vol != 12*16+10*12+5*10 {
		t.Fatalf("volume wrong: %v", press.Vol)
	}
	if built[1].Note != "speediance:222" || built[1].Name != "Evening" {
		t.Fatalf("same-day second session must be its own workout: %+v", built[1])
	}
	cardio := built[2]
	if cardio.Entries[0].Sets[0].Min == nil || cardio.Entries[0].Sets[0].Speed == nil {
		t.Fatalf("cardio set shape wrong: %+v", cardio.Entries[0].Sets[0])
	}
	if *cardio.Entries[0].Sets[0].Min != 63.53 || *cardio.Entries[0].Sets[0].Speed != 6.54 {
		t.Fatalf("cardio math wrong: %+v", cardio.Entries[0].Sets[0])
	}
}

func TestMergeWorkoutsUpsertsByIdPreservesManual(t *testing.T) {
	existing := []DocWorkout{
		{ID: "X1", Note: "speediance:111", Name: "Old"},
		{ID: "M1", Note: "", Name: "Manual"},
	}
	built := []DocWorkout{
		{ID: "PWNEW", Note: "speediance:111", Name: "New"},
		{ID: "PW2", Note: "speediance:222", Name: "Fresh"},
	}
	existingCustoms := []DocCustomEx{{ID: "C1", N: "Lat Stretch", Custom: true, Eq: "custom", Bp: "back"}}
	builtCustoms := []DocCustomEx{
		{ID: "PCX", N: "Lat Stretch", Custom: true, Eq: "custom"}, // bp "" — openGym owns it
		{ID: "PCY", N: "Jump Twists", Custom: true},
	}

	doc, rep := MergeWorkouts(existing, built, existingCustoms, builtCustoms)
	if rep.Built != 2 || rep.Upserted != 1 || rep.Added != 1 || rep.Preserved != 1 || rep.Customs != 1 {
		t.Fatalf("unexpected report: %+v", rep)
	}
	if len(doc.Workouts) != 3 {
		t.Fatalf("expected 3 workouts, got %d", len(doc.Workouts))
	}
	if doc.Workouts[0].ID != "X1" || doc.Workouts[0].Name != "New" {
		t.Fatalf("upsert must keep the stored id and replace content: %+v", doc.Workouts[0])
	}
	if doc.Workouts[1].ID != "M1" || doc.Workouts[1].Name != "Manual" {
		t.Fatalf("manual workout must be preserved: %+v", doc.Workouts[1])
	}
	if doc.Workouts[2].ID != "PW2" || doc.Workouts[2].Note != "speediance:222" {
		t.Fatalf("new session must be appended: %+v", doc.Workouts[2])
	}
	if len(doc.CustomEx) != 2 || doc.CustomEx[0].ID != "C1" || doc.CustomEx[1].N != "Jump Twists" {
		t.Fatalf("custom merge wrong: %+v", doc.CustomEx)
	}
	// openGym's own attributes survive a push untouched.
	if doc.CustomEx[0].Bp != "back" {
		t.Fatalf("push rewrote openGym's custom attributes: %+v", doc.CustomEx[0])
	}
}

func TestMarshalStateNeverNullsArrays(t *testing.T) {
	state := MarshalState(&Doc{})
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != `{"customEx":[],"workouts":[]}` {
		t.Fatalf("empty arrays must not be null: %s", raw)
	}
}

func TestPushClientContract(t *testing.T) {
	var putBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			_ = json.NewEncoder(w).Encode(map[string]any{"state": nil, "rev": 0})
		case http.MethodPut:
			_ = json.NewDecoder(r.Body).Decode(&putBody)
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{"error": "conflict", "rev": 4})
		}
	}))
	t.Cleanup(srv.Close)

	c := NewPushClient(srv.URL, "ogt_x")
	c.HC = srv.Client()
	doc, err := c.Fetch(context.Background())
	if err != nil || doc.Raw != nil || doc.Rev != 0 {
		t.Fatalf("null state fetch: doc=%+v err=%v", doc, err)
	}
	res, conflict, err := c.Put(context.Background(), map[string]any{"state": 1}, 0, "")
	if err != nil || !conflict || res != nil {
		t.Fatalf("conflict put: res=%+v conflict=%v err=%v", res, conflict, err)
	}
	if putBody["baseRev"] != float64(0) {
		t.Fatalf("put body lost the revision: %+v", putBody)
	}

	// No token: the honest error, no request.
	bare := NewPushClient(srv.URL, "")
	if _, err := bare.Fetch(context.Background()); err == nil {
		t.Fatal("expected missing-token error")
	}
}
