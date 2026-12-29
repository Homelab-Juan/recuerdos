package opengym

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/stozo04/speediance-cli/v2/internal/workout"
)

// genuineDetail940759 is copied verbatim from internal/workout/model_test.go —
// the real cttTrainingInfoDetail/940759 capture (issue #23), the committed,
// CI-visible ground truth the converter decodes against.
const genuineDetail940759 = `[
  {
    "actionLibraryName": "Standing Dual-Handle Hammer Curl",
    "score": 16, "completionScore": 5, "forceControlScore": 4,
    "bilateralBalanceScore": 4, "amplitudeStableScore": 3, "actionRating": 3,
    "maxWeight": 15.0, "maxWeightCount": 5, "totalCapacity": 554.0,
    "finishedReps": [
      {
        "finishedCount": 14, "targetCount": 14, "capacity": 330.0, "time": 14, "leftRight": 0, "breakTime": 60,
        "trainingInfoDetail": {
          "weights":           [15,15,15,15,15,10,10,10,10,10,10,10,10,10],
          "leftWeights":       [15,15,15,15,15,10,10,10,10,10,10,10,10,10],
          "rightWeights":      [15,15,15,15,15,10,10,10,10,10,10,10,10,10],
          "leftWatts":         [41.65,51.84,49.19,44.87,41.33,35.67,28.90,27.35,25.21,35.90,29.44,28.50,32.58,27.50],
          "rightWatts":        [26.28,55.05,54.90,47.86,39.97,37.79,33.65,28.38,24.25,28.60,29.96,29.07,33.35,27.62],
          "leftAmplitudes":    [0.46,0.68,0.65,0.71,0.69,0.65,0.62,0.67,0.70,0.73,0.74,0.72,0.71,0.73],
          "rightAmplitudes":   [0.46,0.66,0.67,0.70,0.73,0.76,0.66,0.65,0.73,0.78,0.70,0.73,0.73,0.73],
          "leftRopeSpeeds":    [0.66,0.80,0.76,0.71,0.65,0.83,0.67,0.63,0.58,0.86,0.70,0.68,0.77,0.64],
          "leftFinishedTimes": [1.13,4.69,2.79,2.94,3.16,2.17,2.82,2.59,2.96,1.26,2.95,3.03,3.01,2.87],
          "leftBreakTimes":    [1.23,0.42,0.14,0.07,0.35,0.70,0,0.14,1.61,0,0.28,0.14,1.96,0.14],
          "leftTimestamps":    [1781815035511]
        }
      },
      {
        "finishedCount": 14, "targetCount": 14, "capacity": 224.0, "leftRight": 0,
        "trainingInfoDetail": { "weights": [8,8,8,8,8,8,8,8,8,8,8,8,8,8] }
      }
    ]
  }
]`

func testWorkout(id int64, title string, startTS int64, sessionType int) workout.Workout {
	return workout.Workout{
		TrainingID: id, Title: title,
		StartTS: startTS, EndTS: startTS + 2_700_000, // +45 min, ms
		DurationSec: 2700, SessionType: sessionType,
	}
}

func programDetail(id int64, detail string) *workout.SessionDetail {
	return &workout.SessionDetail{
		TrainingID: id, Kind: "program",
		Info:   json.RawMessage(`{"completionRate":0.95}`),
		Detail: json.RawMessage(detail),
	}
}

func writeMap(t *testing.T, doc string) *Mapping {
	t.Helper()
	path := filepath.Join(t.TempDir(), "map.json")
	if err := os.WriteFile(path, []byte(doc), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := LoadMapping(path)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func embeddedMapping(t *testing.T) *Mapping {
	t.Helper()
	m, err := LoadMapping("")
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func emptyStats() *Stats { return &Stats{ByKind: map[string]int{}} }

// TestConvertProgramSessionFaithfulRows is the anchor test: the genuine 940759
// capture converts to two rep-set rows carrying the modal weight (the plateau,
// never the peak), an honest set note for the mid-set drop, the provenance
// note, and — with the empty embedded map — custom-exercise identities.
func TestConvertProgramSessionFaithfulRows(t *testing.T) {
	w := testWorkout(940759, "Upper Body", 1718400000000, 5)
	stats := emptyStats()
	rows, err := ConvertSession(w, programDetail(940759, genuineDetail940759), writeMap(t, `{"entries":[]}`), "kg", stats)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 {
		t.Fatalf("got %d rows, want 2", len(rows))
	}
	d := w.Date()
	if d == nil {
		t.Fatal("fixture workout has no date")
	}
	for i, r := range rows {
		if r.Reps != 14 {
			t.Errorf("row %d: reps = %d, want 14", i, r.Reps)
		}
		if r.Exercise != "Standing Dual-Handle Hammer Curl" {
			t.Errorf("row %d: exercise = %q", i, r.Exercise)
		}
		if r.ExerciseID != "" || r.Category != "" {
			t.Errorf("row %d: embedded map is empty, want custom row, got id=%q category=%q", i, r.ExerciseID, r.Category)
		}
		if r.WorkoutNote != "speediance:940759" {
			t.Errorf("row %d: note = %q", i, r.WorkoutNote)
		}
		if r.Date != *d || r.StartTime != formatStamp(w.StartTS) || r.EndTime != formatStamp(w.EndTS) {
			t.Errorf("row %d: temporal fields = %q/%q/%q, want %q/%q/%q",
				i, r.Date, r.StartTime, r.EndTime, *d, formatStamp(w.StartTS), formatStamp(w.EndTS))
		}
		if r.DurationSec != 2700 {
			t.Errorf("row %d: duration = %d", i, r.DurationSec)
		}
	}
	if rows[0].SetNo != 1 || rows[1].SetNo != 2 {
		t.Errorf("set numbers = %d/%d, want 1/2 (the openGym-dialect `set` column)", rows[0].SetNo, rows[1].SetNo)
	}
	r0, r1 := rows[0], rows[1]
	if !r0.HasWeight || r0.Weight != 10 {
		t.Errorf("set 1: weight = %v (has %v), want modal 10", r0.Weight, r0.HasWeight)
	}
	if r0.SetNote != "weight change 15→10 kg" {
		t.Errorf("set 1: note = %q, want the honest drop note", r0.SetNote)
	}
	if !r1.HasWeight || r1.Weight != 8 {
		t.Errorf("set 2: weight = %v (has %v), want 8", r1.Weight, r1.HasWeight)
	}
	if r1.SetNote != "" {
		t.Errorf("set 2: note = %q, want empty (constant load)", r1.SetNote)
	}
	if stats.SetsReps != 2 || stats.SetsTimed != 0 || stats.SetsVita != 0 || stats.SetsSkipped != 0 {
		t.Errorf("stats = %+v", stats)
	}
}

// TestConvertCompletionMethods covers API_NOTES §2: duration targets (methods
// 0/2 — the seconds actually worked win over the prescribed window), timed
// windows (method 5 — finishedCount counts reps inside the window) and the
// default rep interpretation.
func TestConvertCompletionMethods(t *testing.T) {
	detail := `[
	  {"actionLibraryName":"Plank","completionMethod":0,"finishedReps":[
	    {"finishedCount":0,"targetCount":60,"time":45},
	    {"finishedCount":0,"targetCount":90}
	  ]},
	  {"actionLibraryName":"Row","completionMethod":2,"finishedReps":[
	    {"finishedCount":0,"targetCount":300,"time":0,"distance":1.1}
	  ]},
	  {"actionLibraryName":"Timed Curl","completionMethod":5,"finishedReps":[
	    {"finishedCount":15,"targetCount":20}
	  ]},
	  {"actionLibraryName":"Curl","finishedReps":[
	    {"finishedCount":12,"targetCount":12}
	  ]}
	]`
	w := testWorkout(2, "Mixed", 1718400000000, 5)
	stats := emptyStats()
	rows, err := ConvertSession(w, programDetail(2, detail), writeMap(t, `{"entries":[]}`), "kg", stats)
	if err != nil {
		t.Fatal(err)
	}
	want := []struct {
		exercise      string
		reps, seconds int64
		distance      float64
		hasDistance   bool
	}{
		{"Plank", 0, 45, 0, false}, // time 45 wins over the 60 s window
		{"Row", 0, 300, 1.1, true}, // no time recorded → the window; distance proves the work
		{"Timed Curl", 15, 20, 0, false},
		{"Curl", 12, 0, 0, false},
	}
	if len(rows) != len(want) {
		t.Fatalf("got %d rows, want %d (the second Plank set carries no trace of work: skipped)", len(rows), len(want))
	}
	for i, c := range want {
		r := rows[i]
		if r.Exercise != c.exercise || r.Reps != c.reps || r.Seconds != c.seconds {
			t.Errorf("row %d: %+v, want %s reps=%d secs=%d", i, r, c.exercise, c.reps, c.seconds)
		}
		if r.HasDistance != c.hasDistance || (c.hasDistance && r.DistanceKm != c.distance) {
			t.Errorf("row %d: distance = %v (has %v), want %v (has %v)", i, r.DistanceKm, r.HasDistance, c.distance, c.hasDistance)
		}
	}
	if stats.SetsTimed != 3 || stats.SetsReps != 1 || stats.SetsSkipped != 1 {
		t.Errorf("stats = %+v, want 3 timed + 1 rep + 1 skipped", stats)
	}
}

// TestConvertVitaResistance covers API_NOTES §3: dataStatType 6 reads the
// positional level series (CSV string or array form), the zero weights are
// ignored, and the window's finishedCount still counts reps.
func TestConvertVitaResistance(t *testing.T) {
	for _, levelForm := range []string{`"level":"10,12"`, `"level":[10,12]`} {
		detail := `[{"actionLibraryName":"Vita Twist","completionMethod":5,"dataStatType":6,` + levelForm +
			`,"finishedReps":[
		  {"finishedCount":20,"targetCount":20},{"finishedCount":20,"targetCount":20}]}]`
		w := testWorkout(3, "Vita", 1718400000000, 5)
		stats := emptyStats()
		rows, err := ConvertSession(w, programDetail(3, detail), writeMap(t, `{"entries":[]}`), "kg", stats)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 2 {
			t.Fatalf("%s: got %d rows, want 2", levelForm, len(rows))
		}
		for i, wantLevel := range []float64{10, 12} {
			r := rows[i]
			if !r.HasResistance || r.Resistance != wantLevel {
				t.Errorf("%s: set %d resistance = %v (has %v), want %v", levelForm, i, r.Resistance, r.HasResistance, wantLevel)
			}
			if r.Reps != 20 || r.Seconds != 20 {
				t.Errorf("%s: set %d reps/secs = %d/%d, want 20/20", levelForm, i, r.Reps, r.Seconds)
			}
			if r.HasWeight {
				t.Errorf("%s: set %d carries a weight, want none (Vita)", levelForm, i)
			}
		}
		if stats.SetsVita != 2 {
			t.Errorf("%s: stats = %+v", levelForm, stats)
		}
	}
}

// TestConvertSkippedSetOmitted: time 0 with finishedCount 0 was a skipped set
// (API_NOTES §2) — it produces no row.
func TestConvertSkippedSetOmitted(t *testing.T) {
	detail := `[{"actionLibraryName":"Curl","finishedReps":[
	  {"finishedCount":0,"targetCount":30,"time":0},
	  {"finishedCount":10,"targetCount":12,"time":30}]}]`
	w := testWorkout(4, "Curls", 1718400000000, 5)
	stats := emptyStats()
	rows, err := ConvertSession(w, programDetail(4, detail), writeMap(t, `{"entries":[]}`), "kg", stats)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Reps != 10 {
		t.Fatalf("got %+v, want one 10-rep row", rows)
	}
	if stats.SetsSkipped != 1 || stats.SetsReps != 1 {
		t.Errorf("stats = %+v", stats)
	}
}

// TestConvertFreeLiftSummaryRow: a null/[] detail is a totals-only session —
// exactly one summary row carries the distance and duration (owner decision:
// summary rows, never dropped), and the guided name wins when the info
// payload has one.
func TestConvertFreeLiftSummaryRow(t *testing.T) {
	w := testWorkout(7, "Free Lift", 1718400000000, 1)
	m := writeMap(t, `{"entries":[]}`)

	stats := emptyStats()
	rows, err := ConvertSession(w, &workout.SessionDetail{
		TrainingID: 7, Kind: "free",
		Info:   json.RawMessage(`{"totalDistance":5.4}`),
		Detail: json.RawMessage(`[]`),
	}, m, "kg", stats)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 {
		t.Fatalf("got %d rows, want 1 summary row", len(rows))
	}
	r := rows[0]
	if r.Exercise != "Free Lift" || r.DistanceKm != 5.4 || !r.HasDistance {
		t.Errorf("summary row = %+v", r)
	}
	if r.DurationSec != 2700 || r.WorkoutNote != "speediance:7" || r.SetNo != 1 || r.Seconds != 2700 {
		t.Errorf("summary row fields = %+v", r)
	}
	if r.Reps != 0 || r.HasWeight {
		t.Errorf("summary row carries phantom set values: %+v", r)
	}
	if stats.SummaryRows != 1 {
		t.Errorf("stats = %+v", stats)
	}

	guided, err := ConvertSession(w, &workout.SessionDetail{
		TrainingID: 7, Kind: "free",
		Info:   json.RawMessage(`{"name":"Aerobic Rowing","totalDistance":8.0}`),
		Detail: json.RawMessage(`[]`),
	}, m, "kg", emptyStats())
	if err != nil {
		t.Fatal(err)
	}
	if len(guided) != 1 || guided[0].Exercise != "Aerobic Rowing" || guided[0].DistanceKm != 8.0 {
		t.Errorf("guided summary = %+v", guided)
	}
}

// TestConvertMappingApplied: a mapped name carries openGym's id, name and
// muscle verbatim (the catalogue is the source of truth); both string and
// integer id forms round-trip; an empty opengym_name keeps the Speediance name.
func TestConvertMappingApplied(t *testing.T) {
	m := writeMap(t, `{"entries":[
	  {"speediance_id":427,"speediance_name":"Standing Dual-Handle Hammer Curl","muscle":"Arms","opengym_id":"0025","opengym_name":"dual-handle hammer curl","tier":"exact"},
	  {"speediance_id":9,"speediance_name":"Curl","muscle":"Arms","opengym_id":777,"opengym_name":"","tier":"alias"}
	]}`)
	w := testWorkout(940759, "Upper Body", 1718400000000, 5)
	rows, err := ConvertSession(w, programDetail(940759, genuineDetail940759), m, "kg", emptyStats())
	if err != nil {
		t.Fatal(err)
	}
	for i, r := range rows {
		if r.ExerciseID != "0025" || r.Exercise != "dual-handle hammer curl" || r.Category != "Arms" {
			t.Errorf("row %d: mapping not applied: %+v", i, r)
		}
	}

	curlDetail := `[{"actionLibraryName":"Curl","finishedReps":[{"finishedCount":5,"targetCount":5}]}]`
	w2 := testWorkout(9, "Curls", 1718400000000, 5)
	rows2, err := ConvertSession(w2, programDetail(9, curlDetail), m, "kg", emptyStats())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows2) != 1 || rows2[0].ExerciseID != "0777" || rows2[0].Exercise != "Curl" {
		t.Errorf("integer-id mapping wrong: %+v", rows2)
	}
}

// TestConvertAllSortsAndCounts: rows come out date-then-id sorted
// (deterministic, day-idempotent under mergeImport); a session that fails to
// resolve is counted and listed but never kills the export.
func TestConvertAllSortsAndCounts(t *testing.T) {
	ws := []workout.Workout{
		testWorkout(3, "Late", 1718600000000, 5),
		testWorkout(1, "Early", 1718400000000, 5),
		testWorkout(2, "Broken", 1718500000000, 5),
	}
	smallDetail := `[{"actionLibraryName":"Curl","finishedReps":[{"finishedCount":5,"targetCount":5}]}]`
	resolve := func(_ context.Context, w workout.Workout) (*workout.SessionDetail, error) {
		if w.TrainingID == 2 {
			return nil, errors.New("boom")
		}
		return programDetail(w.TrainingID, smallDetail), nil
	}
	rows, stats, err := ConvertAll(context.Background(), ws, resolve, writeMap(t, `{"entries":[]}`), "kg")
	if err != nil {
		t.Fatal(err)
	}
	if stats.Sessions != 2 || stats.Failed != 1 || len(stats.FailedIDs) != 1 || stats.FailedIDs[0] != 2 {
		t.Errorf("stats = %+v", stats)
	}
	if stats.ByKind["program"] != 2 {
		t.Errorf("ByKind = %+v", stats.ByKind)
	}
	if len(rows) != 2 || rows[0].WorkoutName != "Early" || rows[1].WorkoutName != "Late" {
		t.Errorf("rows not sorted: %+v", rows)
	}
	if stats.Rows != 2 || stats.Exercises != 1 || stats.MappedExercises != 0 || stats.CustomExercises != 1 {
		t.Errorf("stats = %+v", stats)
	}
}

// TestGoldenCSV pins the exact wire format: header order, cell placement, the
// drop-set note, and blank-vs-zero cells.
func TestGoldenCSV(t *testing.T) {
	w := testWorkout(940759, "Upper Body", 1718400000000, 5)
	resolve := func(_ context.Context, w workout.Workout) (*workout.SessionDetail, error) {
		return programDetail(w.TrainingID, genuineDetail940759), nil
	}
	rows, _, err := ConvertAll(context.Background(), []workout.Workout{w}, resolve, writeMap(t, `{"entries":[]}`), "kg")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := WriteCSV(&buf, rows, "kg"); err != nil {
		t.Fatal(err)
	}
	d, st, en := *w.Date(), formatStamp(w.StartTS), formatStamp(w.EndTS)
	want := "date,start_time,end_time,workout,workout_note,exercise,exercise_id,body_part,set,set_type,weight,unit,reps,distance_km,seconds,resistance_level,set_note\n" +
		fmt.Sprintf("%s,%s,%s,Upper Body,speediance:940759,Standing Dual-Handle Hammer Curl,,,1,normal,10,kg,14,,,,weight change 15→10 kg\n", d, st, en) +
		fmt.Sprintf("%s,%s,%s,Upper Body,speediance:940759,Standing Dual-Handle Hammer Curl,,,2,normal,8,kg,14,,,,\n", d, st, en)
	if buf.String() != want {
		t.Errorf("golden mismatch:\ngot:\n%s\nwant:\n%s", buf.String(), want)
	}
}

// TestCollapseWeightEdges: an all-zero channel carries no load; ties resolve
// to the first value reaching the max count (deterministic); the note reports
// first→last honestly.
func TestCollapseWeightEdges(t *testing.T) {
	if _, ok := collapseWeight(repDetail{Weights: []float64{0, 0}}, "kg"); ok {
		t.Error("all-zero channel should carry no weight (bodyweight moves)")
	}
	if _, ok := collapseWeight(repDetail{}, "kg"); ok {
		t.Error("empty channel should carry no weight")
	}
	cw, _ := collapseWeight(repDetail{Weights: []float64{10, 10, 12}}, "kg")
	if cw.value != 10 {
		t.Errorf("mode = %v, want 10", cw.value)
	}
	cw, _ = collapseWeight(repDetail{Weights: []float64{12, 10, 10}}, "kg")
	if cw.value != 10 || cw.note != "weight change 12→10 kg" {
		t.Errorf("got value=%v note=%q, want 10 + honest note", cw.value, cw.note)
	}
	cw, _ = collapseWeight(repDetail{Weights: []float64{15, 15, 10, 10}}, "kg")
	if cw.value != 15 || cw.note != "weight change 15→10 kg" {
		t.Errorf("tie: got value=%v note=%q, want first mode 15 + note", cw.value, cw.note)
	}
}

func TestIdString(t *testing.T) {
	if got := idString(json.RawMessage(`"0025"`)); got != "0025" {
		t.Errorf("string id = %q, want 0025 verbatim", got)
	}
	if got := idString(json.RawMessage(`777`)); got != "0777" {
		t.Errorf("integer id = %q, want zero-padded 0777", got)
	}
	if got := idString(json.RawMessage(`85`)); got != "0085" {
		t.Errorf("integer id = %q, want zero-padded 0085", got)
	}
	if got := idString(json.RawMessage(`11276`)); got != "11276" {
		t.Errorf("wide integer id = %q, want 11276 unchanged", got)
	}
}

// TestEmbeddedMapLoads guards the shipped map: the binary must always carry a
// valid, populated exercise map (the AI mapping pass owns its contents; this
// test fails if it ever ships broken or empty again).
func TestEmbeddedMapLoads(t *testing.T) {
	m, err := LoadMapping("")
	if err != nil {
		t.Fatalf("embedded exercise map invalid: %v", err)
	}
	if m.MappedCount() == 0 {
		t.Error("embedded exercise map has no mapped entries")
	}
}

// TestConvertWatchRecords covers the watch/health rows the live session list
// mixes in (no trainingId, no session detail): they become cardio summary
// rows keyed on healthReportTrainingId, never resolve failures, and unknown
// sport codes fall back to "Cardio" (owner renames them in openGym if he
// cares — it is the source of truth).
func TestConvertWatchRecords(t *testing.T) {
	const runningRaw = `{"trainingTime":1819,"calorie":322,"startTime":"2026-12-16 15:00:19","endTime":"2026-12-16 15:30:39","startTimestamp":1797433219,"endTimestamp":1797435039,"isFinish":1,"mileage":1.54,"sportType":38,"physicalTrainingType":38,"belongUserHealth":true,"healthType":2,"healthReportTrainingId":"6b267799e4b04f0c13c32784:20261216"}`
	running := workout.Workout{
		TrainingID: 0, StartTS: 1797433219, EndTS: 1797435039,
		DurationSec: 1819, ProviderRaw: json.RawMessage(runningRaw),
	}
	noResolve := func(_ context.Context, w workout.Workout) (*workout.SessionDetail, error) {
		t.Errorf("watch record must not resolve a session (got id %d)", w.TrainingID)
		return nil, nil
	}
	rows, stats, err := ConvertAll(context.Background(), []workout.Workout{running}, noResolve, writeMap(t, `{"entries":[]}`), "kg")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || stats.WatchRows != 1 || stats.Sessions != 0 || stats.Failed != 0 {
		t.Fatalf("rows=%d stats=%+v", len(rows), stats)
	}
	r := rows[0]
	if r.Exercise != "Running" || r.WorkoutName != "Running" {
		t.Errorf("exercise/name = %q/%q, want Running", r.Exercise, r.WorkoutName)
	}
	if !r.HasDistance || r.DistanceKm != 1.54 || r.DurationSec != 1819 {
		t.Errorf("totals = %+v", r)
	}
	if r.Seconds != 1819 {
		t.Errorf("seconds = %d, want the record's duration (a timed cardio set)", r.Seconds)
	}
	if r.WorkoutNote != "speediance:health:6b267799e4b04f0c13c32784:20261216" || r.SetNo != 1 {
		t.Errorf("provenance/setno = %q/%d", r.WorkoutNote, r.SetNo)
	}
	if r.Date == "" {
		t.Errorf("date = %q, want the record's local day", r.Date)
	}

	// Unknown sport code (39) with mileage → "Cardio" + distance, bare provenance.
	unknown := workout.Workout{
		TrainingID: 0, StartTS: 1797433219, EndTS: 1797435039, DurationSec: 2253,
		ProviderRaw: json.RawMessage(`{"trainingTime":2253,"mileage":2.38,"sportType":39,"belongUserHealth":true}`),
	}
	rows2, stats2, err := ConvertAll(context.Background(), []workout.Workout{unknown}, noResolve, writeMap(t, `{"entries":[]}`), "kg")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows2) != 1 || rows2[0].Exercise != "Cardio" || rows2[0].WorkoutNote != "speediance:health" ||
		!rows2[0].HasDistance || rows2[0].DistanceKm != 2.38 || stats2.WatchRows != 1 {
		t.Errorf("unknown sport = %+v stats=%+v", rows2, stats2)
	}

	// No id AND not a watch record → an honest failure, not a phantom row.
	bad := workout.Workout{TrainingID: 0, ProviderRaw: json.RawMessage(`{"trainingId":0}`)}
	_, stats3, err := ConvertAll(context.Background(), []workout.Workout{bad}, noResolve, writeMap(t, `{"entries":[]}`), "kg")
	if err != nil {
		t.Fatal(err)
	}
	if stats3.Failed != 1 || stats3.WatchRows != 0 || stats3.FailedErr == "" {
		t.Errorf("stats = %+v", stats3)
	}
}
