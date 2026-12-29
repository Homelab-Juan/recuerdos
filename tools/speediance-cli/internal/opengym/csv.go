package opengym

import (
	"encoding/csv"
	"io"
	"strconv"
)

// header is the openGym generic-dialect column set ("Your own CSV", upstream
// docs/DATA_IMPORTS.md): header matching is case/punctuation-insensitive, so
// these names bind to the importer's accepted aliases. `exercise id` makes a
// mapped row lossless; `workout notes` carries the speediance:<training_id>
// provenance Recuerdos dedups on; `duration sec` is the Strong-style
// whole-session length; `seconds` is a timed set's duration.
func header(unit string) []string {
	return []string{
		"date", "workout name", "start time", "end time", "duration sec",
		"exercise", "exercise id", "category", "weight " + unit,
		"reps", "seconds", "resistance level", "distance km",
		"workout notes", "set note",
	}
}

// WriteCSV writes the rows in openGym's generic import dialect. Empty numeric
// cells stay empty: the importer reads blank as absent, never as zero — a
// timed set carries no phantom 0 reps, a bodyweight move no phantom 0 weight.
func WriteCSV(w io.Writer, rows []Row, unit string) error {
	cols := header(unit)
	cw := csv.NewWriter(w)
	if err := cw.Write(cols); err != nil {
		return err
	}
	cells := make([]string, len(cols))
	for _, r := range rows {
		cells[0] = r.Date
		cells[1] = r.WorkoutName
		cells[2] = r.StartTime
		cells[3] = r.EndTime
		cells[4] = intCell(r.DurationSec)
		cells[5] = r.Exercise
		cells[6] = r.ExerciseID
		cells[7] = r.Category
		cells[8] = floatCell(r.Weight, r.HasWeight)
		cells[9] = intCell(r.Reps)
		cells[10] = intCell(r.Seconds)
		cells[11] = floatCell(r.Resistance, r.HasResistance)
		cells[12] = floatCell(r.DistanceKm, r.HasDistance)
		cells[13] = r.WorkoutNote
		cells[14] = r.SetNote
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
