package opengym

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"time"
)

// E2b (ADR 0025 D3): the headless history push. The CSV bridge lands the
// history with one click; `opengym-push` lands it headless — the same
// converted rows become openGym's workout DOCUMENT (the state-file shape,
// verified against the v1.4.7 importer's own output) and upsert into the
// scoped state document over its revision. openGym keeps its UI; nobody
// re-types anything.
//
// Document shapes (frontend import-apps/import-csv, v1.4.7):
//
//	workout   { id, d, start, end, routineId, name, entries, prs, note, vol }
//	entry     { id, sets, topW }
//	set       strength { w, r, done, note? } · timed { sec, w, done } ·
//	           cardio { min, speed, done }
//	customEx  { id, n, custom, eq, tg, desc, bp }
//
// The session key is the importer's own-dialect one (date|start-time|
// workout-name), so a push builds exactly the workouts a re-import would.

// DocSet is one logged set in the shape openGym stores it.
type DocSet struct {
	W     *float64 `json:"w,omitempty"`
	R     *int     `json:"r,omitempty"`
	Sec   *int     `json:"sec,omitempty"`
	Min   *float64 `json:"min,omitempty"`
	Speed *float64 `json:"speed,omitempty"`
	Done  bool     `json:"done"`
	Note  string   `json:"note,omitempty"`
}

// DocEntry is one exercise inside a pushed workout.
type DocEntry struct {
	ID   string   `json:"id"`
	Sets []DocSet `json:"sets"`
	TopW any      `json:"topW"`
}

// DocWorkout is one session in openGym's state document.
type DocWorkout struct {
	ID        string     `json:"id"`
	D         string     `json:"d"`
	Start     int64      `json:"start"`
	End       int64      `json:"end"`
	RoutineID any        `json:"routineId"`
	Name      string     `json:"name"`
	Entries   []DocEntry `json:"entries"`
	PRs       []any      `json:"prs"`
	Note      string     `json:"note"`
	Vol       float64    `json:"vol"`
}

// DocCustomEx is one custom exercise (openGym's own id scheme).
type DocCustomEx struct {
	ID     string `json:"id"`
	N      string `json:"n"`
	Custom bool   `json:"custom"`
	Eq     string `json:"eq"`
	Tg     string `json:"tg"`
	Desc   string `json:"desc"`
	Bp     string `json:"bp"`
}

// Doc is the part of the state document the push owns. mergeScoped keeps
// every untouched category (routines, plans, bodyweight), so a PUT
// carrying only workouts + customEx never disturbs openGym's side.
type Doc struct {
	Workouts []DocWorkout  `json:"workouts"`
	CustomEx []DocCustomEx `json:"customEx"`
}

// PushReport counts what a merge decided.
type PushReport struct {
	Built     int
	Upserted  int // provenance note matched: replaced, id preserved
	Added     int // new sessions
	Preserved int // openGym-only workouts kept as-is
	Customs   int // custom exercises added by name
}

const stampLayout = "2006-01-02 15:04"

func round2(v float64) float64 { return math.Round(v*100) / 100 }

// shortID is a deterministic openGym-looking id: the same input always
// produces the same id, so a failed push retried later never duplicates.
func shortID(prefix, seed string) string {
	sum := sha256.Sum256([]byte(seed))
	return prefix + hex.EncodeToString(sum[:])[:9]
}

func msOf(stamp string, loc *time.Location) int64 {
	if stamp == "" {
		return 0
	}
	t, err := time.ParseInLocation(stampLayout, stamp, loc)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

func floatPtr(v float64) *float64 { return &v }
func intPtr(v int) *int           { return &v }

// BuildWorkouts groups the converted rows into openGym's workout
// document. Unmapped exercise names become custom exercises (merged by
// name, so a re-push never forks one). The mapping decides ids; the
// location turns the local stamps into the ms openGym stores.
func BuildWorkouts(rows []Row, loc *time.Location) ([]DocWorkout, []DocCustomEx, PushReport, error) {
	if loc == nil {
		loc = time.Local
	}
	type sessionKey struct{ date, start, name string }
	var order []sessionKey
	bySession := map[sessionKey][]Row{}
	for _, r := range rows {
		k := sessionKey{r.Date, r.StartTime, r.WorkoutName}
		if _, seen := bySession[k]; !seen {
			order = append(order, k)
		}
		bySession[k] = append(bySession[k], r)
	}

	// Unmapped names become customs, one entry per name.
	customByID := map[string]string{}
	var customOrder []string
	for _, r := range rows {
		if r.ExerciseID != "" || r.Exercise == "" {
			continue
		}
		if _, seen := customByID[r.Exercise]; !seen {
			customByID[r.Exercise] = shortID("pc", r.Exercise)
			customOrder = append(customOrder, r.Exercise)
		}
	}
	customs := make([]DocCustomEx, 0, len(customOrder))
	for _, name := range customOrder {
		customs = append(customs, DocCustomEx{ID: customByID[name], N: name, Custom: true, Eq: "custom"})
	}

	out := make([]DocWorkout, 0, len(order))
	for _, k := range order {
		group := bySession[k]
		var entries []DocEntry
		entryIndex := map[string]int{}
		var vol float64
		for _, r := range group {
			id := r.ExerciseID
			if id == "" {
				id = customByID[r.Exercise]
			}
			pos, ok := entryIndex[id]
			if !ok {
				pos = len(entries)
				entryIndex[id] = pos
				entries = append(entries, DocEntry{ID: id})
			}
			set := DocSet{Done: true}
			switch {
			case r.HasDistance && r.DistanceKm > 0:
				// Cardio (watch/health summaries): minutes + km/h.
				set.Min = floatPtr(round2(float64(r.Seconds) / 60))
				speed := 0.0
				if r.Seconds > 0 {
					speed = r.DistanceKm / (float64(r.Seconds) / 3600)
				}
				set.Speed = floatPtr(round2(speed))
			case r.Seconds > 0 && r.Reps <= 1:
				// Timed set: the seconds ride the row, weight stays 0.
				w := 0.0
				if r.HasWeight {
					w = r.Weight
				}
				set.W = floatPtr(w)
				set.Sec = intPtr(int(r.Seconds))
			default:
				w := 0.0
				if r.HasWeight {
					w = r.Weight
				}
				rp := int(r.Reps)
				set.W = floatPtr(w)
				set.R = intPtr(rp)
				if r.SetNote != "" {
					set.Note = r.SetNote
				}
				vol += w * float64(rp)
			}
			entries[pos].Sets = append(entries[pos].Sets, set)
		}
		out = append(out, DocWorkout{
			ID:      shortID("pw", k.name+"|"+k.start+"|"+k.date),
			D:       k.date,
			Start:   msOf(k.start, loc),
			End:     msOf(lastEndTime(group), loc),
			Name:    k.name,
			Entries: entries,
			Note:    group[0].WorkoutNote,
			Vol:     round2(vol),
		})
	}
	return out, customs, PushReport{Built: len(out)}, nil
}

// lastEndTime is the group's end stamp: rows of one session share it.
func lastEndTime(group []Row) string {
	end := ""
	for _, r := range group {
		if r.EndTime > end {
			end = r.EndTime
		}
	}
	return end
}

// MergeWorkouts upserts the built workouts into the stored document by
// provenance note: a matching note is replaced but keeps its openGym id
// (the UI's mappings live there), a new note is appended, and openGym-only
// workouts (manual, coach-created — no Speediance note) are preserved.
// Custom exercises merge by name the same way.
func MergeWorkouts(existing []DocWorkout, built []DocWorkout, existingCustoms, builtCustoms []DocCustomEx) (*Doc, PushReport) {
	rep := PushReport{Built: len(built)}
	index := map[string]int{}
	for i, w := range existing {
		if w.Note != "" {
			index[w.Note] = i
		}
	}
	merged := make([]DocWorkout, len(existing))
	copy(merged, existing)
	for _, b := range built {
		if i, ok := index[b.Note]; ok {
			b.ID = merged[i].ID // the stored id wins: the UI's mappings live there
			merged[i] = b
			rep.Upserted++
			continue
		}
		merged = append(merged, b)
		rep.Added++
	}
	rep.Preserved = len(existing) - rep.Upserted

	custIndex := map[string]int{}
	for i, c := range existingCustoms {
		custIndex[c.N] = i
	}
	cust := make([]DocCustomEx, len(existingCustoms))
	copy(cust, existingCustoms)
	for _, c := range builtCustoms {
		if i, ok := custIndex[c.N]; ok {
			// openGym owns a custom's attributes (body part, notes, its own
			// id): the stored entry stays as it is — the build only needs to
			// know the id, and rewriting the attributes made every push touch
			// customEx and bump the revision.
			continue
		}
		cust = append(cust, c)
		rep.Customs++
	}
	return &Doc{Workouts: merged, CustomEx: cust}, rep
}

// MarshalState renders the PUT body's state: the two categories the push
// owns, arrays never null (openGym's PUT rejects non-list shapes).
func MarshalState(d *Doc) map[string]any {
	workouts := d.Workouts
	if workouts == nil {
		workouts = []DocWorkout{}
	}
	customs := d.CustomEx
	if customs == nil {
		customs = []DocCustomEx{}
	}
	return map[string]any{"workouts": workouts, "customEx": customs}
}
