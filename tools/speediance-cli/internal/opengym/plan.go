package opengym

import (
	"encoding/json"
	"fmt"
	"strconv"
)

// E4 (ADR 0025 D3): the publish adapter's first link. openGym owns the
// routines (the coach drafts them there); this converts them into the
// frozen plan JSON `opengym-plan` writes and `push <plan.json>` then
// publishes with the M13 confirmed-publish rules (exact preview,
// explicit confirm, create-only, unknown-outcome blocks retries). The
// reverse exercise index is the map read backwards: openGym catalogue
// ids -> Speediance library ids, because the frozen plan speaks
// Speediance.

// OGRoutine is one openGym routine as the state document stores it.
type OGRoutine struct {
	ID   string        `json:"id"`
	Name string        `json:"name"`
	Ex   []OGRoutineEx `json:"ex"`
}

// OGRoutineEx is one planned exercise: openGym's id plus its targets.
type OGRoutineEx struct {
	ID     string   `json:"id"`
	Sets   int      `json:"sets"`
	Mode   string   `json:"mode"`
	Reps   *float64 `json:"reps"`
	Weight *float64 `json:"weight"`
	Sec    *int     `json:"sec"`
	Min    *int     `json:"min"`
}

// PlanFile is the frozen plan shape (speediance-cli/internal/template).
type PlanFile struct {
	Name      string       `json:"name"`
	Exercises []PlanFileEx `json:"exercises"`
}

// PlanFileEx is one planned exercise in the frozen shape.
type PlanFileEx struct {
	ID        string        `json:"id"`
	Title     string        `json:"title"`
	Objective string        `json:"objective,omitempty"`
	Sets      []PlanFileSet `json:"sets"`
}

// PlanFileSet is one planned set in the frozen shape.
type PlanFileSet struct {
	Reps    int     `json:"reps"`
	Weight  float64 `json:"weight"`
	Mode    *int    `json:"mode,omitempty"`
	Rest    *int    `json:"rest,omitempty"`
	Seconds *int    `json:"seconds,omitempty"`
}

// PlanReport counts what a conversion decided.
type PlanReport struct {
	Routines         int
	Built            int
	SkippedEmpty     int // routines with no convertible exercise
	ExercisesSkipped int // openGym customs: no Speediance counterpart
	Sets             int
}

// ReverseIndex maps openGym catalogue ids onto Speediance library
// entries. Duplicate groups collapse to the first entry — every
// duplicate shares a target (the map's own invariant).
type ReverseIndex map[string]MapEntry

// ReverseMap builds the openGym-id -> Speediance-entry index.
func ReverseMap(m *Mapping) (ReverseIndex, error) {
	if m == nil {
		return nil, fmt.Errorf("reverse map: nil mapping")
	}
	out := ReverseIndex{}
	for _, e := range m.Entries {
		if len(e.OpenGymID) == 0 || string(e.OpenGymID) == "null" {
			continue
		}
		key, err := openGymIDKey(e.OpenGymID)
		if err != nil {
			return nil, fmt.Errorf("reverse map: %s: %w", e.SpeedianceName, err)
		}
		if _, seen := out[key]; !seen {
			out[key] = e
		}
	}
	return out, nil
}

// openGymIDKey spells an id the way the document stores it: catalogue
// integers zero-padded to the minimum width 4 (idString), strings as-is.
func openGymIDKey(raw json.RawMessage) (string, error) {
	s := idString(raw)
	if s == "" || s == "null" {
		return "", fmt.Errorf("unusable opengym id %s", raw)
	}
	return s, nil
}

// BuildPlans converts openGym routines into frozen plan files. Modes
// follow openGym's vocabulary: "time" carries seconds, "cardio" carries
// minutes (converted to seconds; the frozen shape has no cardio set),
// anything else is reps with weight. openGym customs have no Speediance
// counterpart and are skipped, counted, never invented.
func BuildPlans(routines []OGRoutine, idx ReverseIndex) ([]PlanFile, PlanReport, error) {
	rep := PlanReport{Routines: len(routines)}
	out := make([]PlanFile, 0, len(routines))
	for _, r := range routines {
		var exercises []PlanFileEx
		skipped := 0
		for _, ex := range r.Ex {
			entry, ok := idx[ex.ID]
			if !ok {
				skipped++
				continue
			}
			count := ex.Sets
			if count <= 0 {
				count = 3 // openGym's own default for a fresh routine
			}
			weight := 0.0
			if ex.Weight != nil {
				weight = *ex.Weight
			}
			set := PlanFileSet{Reps: 0, Weight: weight}
			switch ex.Mode {
			case "time":
				sec := 45
				if ex.Sec != nil {
					sec = *ex.Sec
				}
				set.Seconds = &sec
			case "cardio":
				mins := 20
				if ex.Min != nil {
					mins = *ex.Min
				}
				sec := mins * 60
				set.Seconds = &sec
			default:
				reps := 10
				if ex.Reps != nil {
					reps = int(*ex.Reps)
				}
				set.Reps = reps
			}
			sets := make([]PlanFileSet, 0, count)
			for i := 0; i < count; i++ {
				sets = append(sets, set)
			}
			rep.Sets += count
			exercises = append(exercises, PlanFileEx{
				ID:    strconv.FormatInt(entry.SpeedianceID, 10),
				Title: entry.SpeedianceName,
				Sets:  sets,
			})
		}
		rep.ExercisesSkipped += skipped
		if len(exercises) == 0 {
			rep.SkippedEmpty++
			continue
		}
		out = append(out, PlanFile{Name: r.Name, Exercises: exercises})
		rep.Built++
	}
	return out, rep, nil
}
