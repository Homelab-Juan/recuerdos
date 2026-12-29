package opengym

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stozo04/speediance-cli/v2/internal/workout"
)

// Row is one exported CSV row: one logged set, or one summary row for a
// totals-only session (owner decision 2026-12-28: rowing/ski totals and
// freestyle Free Lift sessions import as summary rows, never dropped).
//
// The Has* flags distinguish "absent" from a real zero — the openGym importer
// reads a blank cell as absent, so a timed set must not carry a phantom 0
// reps and a bodyweight move must not carry a phantom 0 weight.
type Row struct {
	Date          string
	WorkoutName   string
	StartTime     string
	EndTime       string
	DurationSec   int64
	SetNo         int
	Exercise      string
	ExerciseID    string
	Category      string
	Weight        float64
	HasWeight     bool
	Reps          int64
	Seconds       int64
	Resistance    float64
	HasResistance bool
	DistanceKm    float64
	HasDistance   bool
	WorkoutNote   string
	SetNote       string
}

// Stats is the export report (stderr + --dry-run).
type Stats struct {
	Sessions        int
	ByKind          map[string]int
	Failed          int
	FailedIDs       []int64 // up to 20, for honest diagnostics
	FailedErr       string  // the first failure's message
	Rows            int
	WatchRows       int // watch/health records exported as cardio summary rows
	SetsReps        int
	SetsTimed       int
	SetsVita        int
	SetsSkipped     int
	SummaryRows     int
	Exercises       int // distinct exercise identities seen in rows
	MappedExercises int
	CustomExercises int
}

// exerciseEntry mirrors one cttTrainingInfoDetail exercise object: one
// finishedReps entry = one set. completionMethod, dataStatType and the Vita
// level series live on the exercise object (API_NOTES §2–§3).
type exerciseEntry struct {
	ActionLibraryName string `json:"actionLibraryName"`
	// CompletionMethod is a pointer on purpose: ABSENT means "rep target"
	// (the genuine 940759 capture carries none and counts reps), while an
	// explicit 0 means "duration elapses" (API_NOTES §2). A plain int would
	// collapse both into 0 and read every rep set as a duration set.
	CompletionMethod *int            `json:"completionMethod"`
	DataStatType     int             `json:"dataStatType"`
	Level            json.RawMessage `json:"level"`
	FinishedReps     []repEntry      `json:"finishedReps"`
}

// repEntry is one logged set. Distance appears on rowing/ski interval reps;
// the weight channels live in trainingInfoDetail as per-REP arrays (§4–§5).
type repEntry struct {
	FinishedCount int       `json:"finishedCount"`
	TargetCount   int       `json:"targetCount"`
	Time          int       `json:"time"`
	Distance      float64   `json:"distance"`
	Detail        repDetail `json:"trainingInfoDetail"`
}

type repDetail struct {
	Weights      []float64 `json:"weights"`
	LeftWeights  []float64 `json:"leftWeights"`
	RightWeights []float64 `json:"rightWeights"`
}

// freeInfo is the freeTraining totals payload of a totals-only session.
type freeInfo struct {
	Name          string   `json:"name"`
	TotalDistance *float64 `json:"totalDistance"`
}

// watchRecord mirrors a watch/health row of the session list: no trainingId,
// no session detail — totals only (mileage, duration, calories). sportType 38
// (running) and 55 (walking) were observed on the live account (2026-12-29
// verification); every other sport code falls back to "Cardio" — the owner
// renames those in openGym if he cares, because openGym is the source of truth.
var watchSportNames = map[int]string{38: "Running", 55: "Walking"}

type watchRecord struct {
	SportType              int     `json:"sportType"`
	HealthType             int     `json:"healthType"`
	BelongUserHealth       bool    `json:"belongUserHealth"`
	HealthReportTrainingID string  `json:"healthReportTrainingId"`
	Mileage                float64 `json:"mileage"`
}

func isWatchRecord(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var r watchRecord
	if err := json.Unmarshal(raw, &r); err != nil {
		return false
	}
	return r.SportType > 0 || r.HealthType > 0 || r.BelongUserHealth
}

// convertWatchRow turns one watch/health record into a single cardio summary
// row (owner decision 2026-12-28: totals-only sessions import as summary
// rows, never dropped). The provenance note keys on the record's stable
// healthReportTrainingId, so re-exports dedup like every other row. The
// sport name goes through the exercise map like every other row: the
// cardio-summary names (Running/Walking/Cardio) are curated catalogue
// entries, so the CSV and the headless push reference the same identities.
func convertWatchRow(w workout.Workout, m *Mapping) (Row, bool) {
	d := w.Date()
	if d == nil {
		return Row{}, false
	}
	var r watchRecord
	_ = json.Unmarshal(w.ProviderRaw, &r) // isWatchRecord already proved it decodes
	name := watchSportNames[r.SportType]
	if name == "" {
		name = "Cardio"
	}
	note := "speediance:health"
	if r.HealthReportTrainingID != "" {
		note += ":" + r.HealthReportTrainingID
	}
	row := Row{
		Date: *d, WorkoutName: name,
		StartTime: formatStamp(w.StartTS), EndTime: formatStamp(w.EndTS),
		DurationSec: w.DurationSec, SetNo: 1, Seconds: w.DurationSec,
		WorkoutNote: note,
	}
	applyMapping(&row, name, m)
	if r.Mileage > 0 {
		row.DistanceKm = r.Mileage
		row.HasDistance = true
	}
	return row, true
}

// AllHistoryStart bounds the "full history" export; no account is older.
var AllHistoryStart = time.Date(2000, 1, 1, 0, 0, 0, 0, time.Local)

// ConvertAll converts a session list into CSV rows sorted by date then id —
// deterministic output, and idempotent under openGym's mergeImport (existing
// days win, so re-exporting the full history only ever adds new days).
// resolve fetches each session's detail (the caller wires it to the API client
// and picks the namespace dispatch — api.ModeForType); watch/health records
// (no training id) bypass it entirely and become cardio summary rows. A
// session that fails to resolve or decode is counted and skipped: one broken
// session never kills a years-long export.
func ConvertAll(ctx context.Context, ws []workout.Workout, resolve func(context.Context, workout.Workout) (*workout.SessionDetail, error), m *Mapping, unit string) ([]Row, Stats, error) {
	sorted := append([]workout.Workout(nil), ws...)
	sort.SliceStable(sorted, func(i, j int) bool {
		di, dj := sorted[i].Date(), sorted[j].Date()
		if (di == nil) != (dj == nil) {
			return di != nil
		}
		if di != nil && dj != nil && *di != *dj {
			return *di < *dj
		}
		return sorted[i].TrainingID < sorted[j].TrainingID
	})

	stats := Stats{ByKind: map[string]int{}}
	var rows []Row
	for _, w := range sorted {
		if w.TrainingID == 0 {
			if !isWatchRecord(w.ProviderRaw) {
				noteFailure(&stats, 0, errors.New("no training id and not a watch record"))
				continue
			}
			r, ok := convertWatchRow(w, m)
			if !ok {
				noteFailure(&stats, 0, errors.New("watch record without a usable timestamp"))
				continue
			}
			stats.WatchRows++
			rows = append(rows, r)
			continue
		}
		sd, err := resolve(ctx, w)
		if err != nil {
			noteFailure(&stats, w.TrainingID, err)
			continue
		}
		stats.Sessions++
		stats.ByKind[sd.Kind]++
		rs, err := ConvertSession(w, sd, m, unit, &stats)
		if err != nil {
			noteFailure(&stats, w.TrainingID, err)
			continue
		}
		rows = append(rows, rs...)
	}
	stats.Rows = len(rows)

	seen := map[string]bool{}
	for _, r := range rows {
		key := r.Exercise + "\x00" + r.ExerciseID
		if seen[key] {
			continue
		}
		seen[key] = true
		stats.Exercises++
		if r.ExerciseID != "" {
			stats.MappedExercises++
		} else {
			stats.CustomExercises++
		}
	}
	return rows, stats, nil
}

func noteFailure(stats *Stats, id int64, err error) {
	stats.Failed++
	if stats.FailedErr == "" && err != nil {
		stats.FailedErr = fmt.Sprintf("id %d: %v", id, err)
	}
	if len(stats.FailedIDs) < 20 {
		stats.FailedIDs = append(stats.FailedIDs, id)
	}
}

// ConvertSession turns one resolved session into rows. A null/[] detail means
// a totals-only session (freestyle Free Lift): one summary row carries its
// distance and duration. Otherwise every finishedReps entry becomes one set
// row, decoded by the rules in API_NOTES §2–§6:
//
//   - completionMethod 1 (and absent — the genuine 940759 capture carries
//     none): finishedCount is the rep count.
//   - completionMethod 0/2 (duration, row/ski): the seconds actually worked
//     when present, else the prescribed window.
//   - completionMethod 5 (timed/Vita): finishedCount counts reps achieved
//     inside the targetCount-second window.
//   - dataStatType 6 (Vita): intensity is the positional level series, not
//     resistance; the zero weights are ignored.
//   - a set with no trace of work — time 0, finishedCount 0 AND distance 0
//     (the skip signature of API_NOTES §2, extended so rowing intervals
//     whose distance proves the work survive) — is omitted.
func ConvertSession(w workout.Workout, sd *workout.SessionDetail, m *Mapping, unit string, stats *Stats) ([]Row, error) {
	date := ""
	if d := w.Date(); d != nil {
		date = *d
	}
	name := strings.TrimSpace(w.Title)
	if name == "" {
		name = fmt.Sprintf("Speediance session %d", w.TrainingID)
	}
	provenance := fmt.Sprintf("speediance:%d", w.TrainingID)

	detail := rawNonEmpty(sd.Detail)
	if detail == nil || string(detail) == "[]" {
		var info freeInfo
		_ = json.Unmarshal(rawNonEmpty(sd.Info), &info)
		exName := strings.TrimSpace(info.Name)
		if exName == "" {
			exName = name
		}
		row := Row{
			Date: date, WorkoutName: name,
			StartTime: formatStamp(w.StartTS), EndTime: formatStamp(w.EndTS),
			DurationSec: w.DurationSec, SetNo: 1, Seconds: w.DurationSec,
			WorkoutNote: provenance,
		}
		applyMapping(&row, exName, m)
		if info.TotalDistance != nil {
			row.DistanceKm = *info.TotalDistance
			row.HasDistance = true
		}
		if stats != nil {
			stats.SummaryRows++
		}
		return []Row{row}, nil
	}

	var entries []exerciseEntry
	if err := json.Unmarshal(detail, &entries); err != nil {
		return nil, fmt.Errorf("session %d detail decode: %w", w.TrainingID, err)
	}

	var rows []Row
	for _, ex := range entries {
		exName := strings.TrimSpace(ex.ActionLibraryName)
		if exName == "" {
			exName = name
		}
		method := 1 // absent completionMethod = a rep target (API_NOTES §2)
		if ex.CompletionMethod != nil {
			method = *ex.CompletionMethod
		}
		if method == 0 && ex.DataStatType == 6 {
			method = 5 // Vita: a timed window whose finishedCount counts reps inside it
		}
		levels := parseLevels(ex.Level)
		setNo := 0
		for i, rep := range ex.FinishedReps {
			if rep.Time == 0 && rep.FinishedCount == 0 && rep.Distance == 0 {
				if stats != nil {
					stats.SetsSkipped++
				}
				continue
			}
			setNo++
			row := Row{
				Date: date, WorkoutName: name,
				StartTime: formatStamp(w.StartTS), EndTime: formatStamp(w.EndTS),
				DurationSec: w.DurationSec, SetNo: setNo, WorkoutNote: provenance,
			}
			applyMapping(&row, exName, m)
			switch method {
			case 0, 2:
				sec := rep.Time
				if sec == 0 {
					sec = rep.TargetCount
				}
				row.Seconds = int64(sec)
				if stats != nil {
					stats.SetsTimed++
				}
			case 5:
				row.Reps = int64(rep.FinishedCount)
				row.Seconds = int64(rep.TargetCount)
				if stats != nil {
					stats.SetsTimed++
				}
			default:
				row.Reps = int64(rep.FinishedCount)
				if stats != nil {
					stats.SetsReps++
				}
			}
			switch {
			case ex.DataStatType == 6:
				if i < len(levels) {
					row.Resistance = levels[i]
					row.HasResistance = true
					if stats != nil {
						stats.SetsVita++
					}
				}
			default:
				if cw, ok := collapseWeight(rep.Detail, unit); ok {
					row.Weight = cw.value
					row.HasWeight = true
					row.SetNote = cw.note
				}
			}
			if rep.Distance > 0 {
				row.DistanceKm = rep.Distance
				row.HasDistance = true
			}
			rows = append(rows, row)
		}
	}
	return rows, nil
}

// collapsedWeight is one set's representative load plus an honest note when
// the load changed inside the set.
type collapsedWeight struct {
	value float64
	note  string
}

// collapseWeight reduces a set's per-rep weight arrays to one representative
// load. leftWeights/rightWeights carry the true per-handle resistance; the
// top-level weights array is cable tension on dual-cable moves (API_NOTES
// §4) and only a fallback. The representative is the modal value — the
// plateau of a ramp, never the peak — and a change inside the set becomes a
// set note instead of a silent guess. An all-zero channel (bodyweight moves
// carry no load) yields no weight at all.
func collapseWeight(d repDetail, unit string) (collapsedWeight, bool) {
	channel := d.LeftWeights
	if len(channel) == 0 {
		channel = d.RightWeights
	}
	if len(channel) == 0 {
		channel = d.Weights
	}
	if len(channel) == 0 {
		return collapsedWeight{}, false
	}
	allZero := true
	for _, v := range channel {
		if v != 0 {
			allZero = false
			break
		}
	}
	if allZero {
		return collapsedWeight{}, false
	}
	counts := make(map[float64]int, len(channel))
	mode, modeCount := channel[0], 0
	for _, v := range channel {
		counts[v]++
		if counts[v] > modeCount {
			mode, modeCount = v, counts[v]
		}
	}
	cw := collapsedWeight{value: mode}
	if len(counts) > 1 {
		cw.note = fmt.Sprintf("weight change %s→%s",
			formatNumber(channel[0]), formatNumber(channel[len(channel)-1]))
		if unit != "" {
			cw.note += " " + unit
		}
	}
	return cw, true
}

// parseLevels reads the Vita intensity series: an array of numbers or a CSV
// string ("10,12,14,16"), positional against the set order (API_NOTES §3).
func parseLevels(raw json.RawMessage) []float64 {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return nil
	}
	var arr []float64
	if err := json.Unmarshal([]byte(s), &arr); err == nil {
		return arr
	}
	var str string
	if err := json.Unmarshal([]byte(s), &str); err == nil {
		parts := strings.Split(str, ",")
		out := make([]float64, 0, len(parts))
		for _, p := range parts {
			f, err := parseFloatTrimmed(p)
			if err != nil {
				return nil
			}
			out = append(out, f)
		}
		return out
	}
	return nil
}

func parseFloatTrimmed(s string) (float64, error) {
	var f float64
	_, err := fmt.Sscanf(strings.TrimSpace(s), "%g", &f)
	return f, err
}

// applyMapping fills the row's exercise identity from the map: a mapped row
// carries openGym's id and name verbatim (the catalogue is the source of
// truth); an unmapped name stays a custom exercise for openGym to create.
func applyMapping(row *Row, name string, m *Mapping) {
	row.Exercise = name
	if e, ok := m.Lookup(name); ok {
		row.ExerciseID = idString(e.OpenGymID)
		if e.OpenGymName != "" {
			row.Exercise = e.OpenGymName
		}
		row.Category = e.Muscle
	}
}

// idString renders a mapped openGym id the way the catalogue spells it: the
// wire ids are zero-padded strings of minimum width 4 ("0025", "0085"), while
// the map document stores them as JSON integers. Padding integers keeps
// `exercise id` an exact catalogue hit (openGym's EXIDX) instead of a
// name-matching fallback; a string form passes through verbatim.
func idString(raw json.RawMessage) string {
	s := strings.TrimSpace(string(raw))
	if strings.HasPrefix(s, `"`) {
		return strings.Trim(s, `"`)
	}
	if n, err := strconv.Atoi(s); err == nil {
		return fmt.Sprintf("%04d", n)
	}
	return s
}

// rawNonEmpty returns raw unchanged, or nil for null/empty/whitespace.
func rawNonEmpty(raw json.RawMessage) json.RawMessage {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return nil
	}
	return raw
}

// formatStamp renders a session timestamp the way openGym's own export does
// ("YYYY-MM-DD HH:MM", local). The importer's parseWhen reads it back, and the
// full stamp is what keeps two same-day sessions two workouts (the openGym
// session key is date|start-time|workout-name). Values above 1e12 are
// milliseconds (the same edge workout.Workout.Date handles). Absent → "".
func formatStamp(ts int64) string {
	if ts == 0 {
		return ""
	}
	sec := ts
	if ts > 1_000_000_000_000 {
		sec = ts / 1000
	}
	return time.Unix(sec, 0).Format("2006-01-02 15:04")
}
