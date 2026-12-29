package opengym

import (
	"encoding/csv"
	"io"
	"strconv"
)

// header is openGym's OWN export dialect — a subset of WORKOUT_COLUMNS
// (upstream frontend/src/lib/export-csv.js). The `exercise_id` + `set_type`
// pair makes the importer's detectSource read the file as openGym's own
// export, which buys two things the generic dialect cannot: `exercise_id`
// round-trips as an exact catalogue hit (no name-matching fallback), and
// full `start_time` stamps keep two same-day sessions two workouts (the
// openGym session key is date|start-time|workout-name). `set_type` is
// "normal" on every row — Speediance carries no warm-up/failure signal, and
// the column's presence is what the detection keys on.
func header() []string {
	return []string{
		"date", "start_time", "end_time", "workout", "workout_note",
		"exercise", "exercise_id", "body_part", "set", "set_type",
		"weight", "unit", "reps", "distance_km", "seconds",
		"resistance_level", "set_note",
	}
}

// WriteCSV writes the rows in openGym's own export dialect. Empty numeric
// cells stay empty: the importer reads blank as absent, never as zero — a
// timed set carries no phantom 0 reps, a bodyweight move no phantom 0 weight.
// The `unit` column carries the file's weight unit on every row (the
// Speediance account unit), exactly as openGym's own export does.
func WriteCSV(w io.Writer, rows []Row, unit string) error {
	cols := header()
	cw := csv.NewWriter(w)
	if err := cw.Write(cols); err != nil {
		return err
	}
	cells := make([]string, len(cols))
	for _, r := range rows {
		cells[0] = r.Date
		cells[1] = r.StartTime
		cells[2] = r.EndTime
		cells[3] = r.WorkoutName
		cells[4] = r.WorkoutNote
		cells[5] = r.Exercise
		cells[6] = r.ExerciseID
		cells[7] = r.Category
		cells[8] = intCell(int64(r.SetNo))
		cells[9] = "normal"
		cells[10] = floatCell(r.Weight, r.HasWeight)
		cells[11] = unit
		cells[12] = intCell(r.Reps)
		cells[13] = floatCell(r.DistanceKm, r.HasDistance)
		cells[14] = intCell(r.Seconds)
		cells[15] = floatCell(r.Resistance, r.HasResistance)
		cells[16] = r.SetNote
		if err := cw.Write(cells); err != nil {
			return err
		}
	}
	cw.Flush()
	return cw.Error()
}

func intCell(v int64) string {
	if v == 0 {
		return ""
	}
	return strconv.FormatInt(v, 10)
}

func floatCell(v float64, has bool) string {
	if !has {
		return ""
	}
	return formatNumber(v)
}

// formatNumber trims to the shortest decimal representation: 15 stays "15",
// 82.5 stays "82.5", 7.5 stays "7.5".
func formatNumber(f float64) string {
	return strconv.FormatFloat(f, 'f', -1, 64)
}
