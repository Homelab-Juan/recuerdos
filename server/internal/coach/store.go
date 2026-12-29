// store.go — the per-principal coach record (migration 00017): the Go
// replacement for the pod's data/coach/<uid>.json. One row per principal;
// the key is the owner scope (ADR 0025 D4).
//
// What lives here and why:
//
//   - current_job — the single-flight slot: one job queued or running per
//     principal, with its state, so a restart can mark the orphan failed
//     and the status route can answer "the Coach is thinking".
//   - pending — the one proposal waiting for a decision, with its
//     fourteen-day expiry (enforced lazily on read, never on a timer).
//   - history — the capped job log (≤20 rows): the cadence's reviewed-at
//     source, the eta hint's durations, and the chat's "that failed" line.
//   - snapshots — the undo ring (≤3): the unit of revert. The plan itself
//     is NOT here; the apply layer writes the engine document, and only
//     the decision record lives in this row.
package coach

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// History caps (jobs.js HISTORY_MAX, coach.js SNAPSHOT_MAX).
const (
	HistoryMax  = 20
	SnapshotMax = 3
	PendingDays = 14
	LogMax      = 50
	ChatMax     = 40
)

// CurrentJob is the single-flight slot's content.
type CurrentJob struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	State     string `json:"state"` // queued | running
	Trigger   string `json:"trigger"`
	StartedAt int64  `json:"startedAt"`
}

// HistoryRow is one job's ending (or one decision), capped at HistoryMax.
type HistoryRow struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Trigger    string `json:"trigger,omitempty"`
	Outcome    string `json:"outcome"` // ready | nochange | failed | applied | dismissed | expired | reverted
	ErrorClass string `json:"errorClass,omitempty"`
	Message    string `json:"message,omitempty"`
	Reading    string `json:"reading,omitempty"`
	Accepted   *int   `json:"accepted,omitempty"`
	Rejected   *int   `json:"rejected,omitempty"`
	At         int64  `json:"at"`
	DurationMS int64  `json:"durationMs,omitempty"`
}

// ProgrammeRestore puts a programme the coach wrote back the way it was
// (or removes it when it was new).
type ProgrammeRestore struct {
	ID   string          `json:"id"`
	Prev json.RawMessage `json:"prev"`
}

// Snapshot is one undo unit: {routines, week} before an apply touched
// either, plus the per-date reschedules and the programme an apply step
// replaced. Workouts are untouched, and that is not an oversight: the log
// is what happened.
type Snapshot struct {
	At                int64                      `json:"at"`
	ProposalID        string                     `json:"proposalId,omitempty"`
	Label             string                     `json:"label,omitempty"`
	Routines          json.RawMessage            `json:"routines"`
	Week              json.RawMessage            `json:"week"`
	DayPlanRestore    map[string]json.RawMessage `json:"dayPlanRestore,omitempty"`
	DayPlanIDsRestore map[string]json.RawMessage `json:"dayPlanIdsRestore,omitempty"`
	ProgrammeRestore  *ProgrammeRestore          `json:"programmeRestore,omitempty"`
}

// coachRecord is the stored row, decoded.
type coachRecord struct {
	DailyDate  string
	DailyCount int
	CurrentJob *CurrentJob
	Pending    *Proposal
	History    []HistoryRow
	Snapshots  []Snapshot
}

// Store persists coach_records.
type Store struct{ DB *sql.DB }

func (s *Store) read(ctx context.Context, p Principal) (coachRecord, error) {
	var (
		dailyDate  sql.NullString
		dailyCount int
		current    sql.NullString
		pending    sql.NullString
		history    string
		snapshots  string
	)
	err := s.DB.QueryRowContext(ctx, `
		SELECT daily_date, daily_count, current_job, pending, history, snapshots
		FROM coach_records
		WHERE household_id = ? AND owner_user_id = ?`,
		p.HouseholdID, p.UserID).Scan(&dailyDate, &dailyCount, &current, &pending, &history, &snapshots)
	if errors.Is(err, sql.ErrNoRows) {
		return coachRecord{}, nil
	}
	if err != nil {
		return coachRecord{}, err
	}
	rec := coachRecord{DailyCount: dailyCount}
	if dailyDate.Valid {
		rec.DailyDate = dailyDate.String
	}
	if current.Valid && len(current.String) > 0 {
		var cj CurrentJob
		if json.Unmarshal([]byte(current.String), &cj) == nil {
			rec.CurrentJob = &cj
		}
	}
	if pending.Valid && len(pending.String) > 0 {
		var pr Proposal
		if json.Unmarshal([]byte(pending.String), &pr) == nil {
			rec.Pending = &pr
		}
	}
	if len(history) > 0 {
		_ = json.Unmarshal([]byte(history), &rec.History)
	}
	if len(snapshots) > 0 {
		_ = json.Unmarshal([]byte(snapshots), &rec.Snapshots)
	}
	return rec, nil
}

func (s *Store) write(ctx context.Context, p Principal, rec coachRecord, now time.Time) error {
	currentJSON := ""
	if rec.CurrentJob != nil {
		if b, err := json.Marshal(rec.CurrentJob); err == nil {
			currentJSON = string(b)
		}
	}
	pendingJSON := ""
	if rec.Pending != nil {
		if b, err := json.Marshal(rec.Pending); err == nil {
			pendingJSON = string(b)
		}
	}
	historyJSON, err := json.Marshal(orEmptySlice(rec.History))
	if err != nil {
		return err
	}
	snapshotsJSON, err := json.Marshal(orEmptySlices(rec.Snapshots))
	if err != nil {
		return err
	}
	_, err = s.DB.ExecContext(ctx, `
		INSERT INTO coach_records (household_id, owner_user_id, daily_date, daily_count, current_job, pending, history, snapshots, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (household_id, owner_user_id) DO UPDATE SET
			daily_date = excluded.daily_date, daily_count = excluded.daily_count,
			current_job = excluded.current_job, pending = excluded.pending,
			history = excluded.history, snapshots = excluded.snapshots,
			updated_at = excluded.updated_at`,
		p.HouseholdID, p.UserID, nilIfEmpty(rec.DailyDate), rec.DailyCount,
		nilIfEmpty(currentJSON), nilIfEmpty(pendingJSON),
		string(historyJSON), string(snapshotsJSON),
		now.UTC().Format(time.RFC3339Nano))
	return err
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func orEmptySlice(rows []HistoryRow) []HistoryRow {
	if rows == nil {
		return []HistoryRow{}
	}
	return rows
}

func orEmptySlices(rows []Snapshot) []Snapshot {
	if rows == nil {
		return []Snapshot{}
	}
	return rows
}

// bumpDaily: the day's spending count, counted at enqueue (the cap bounds
// what one principal can spend of the owner's provider account, whether or
// not the job ever finishes).
func bumpDaily(rec coachRecord, today string) coachRecord {
	if rec.DailyDate == today {
		rec.DailyCount++
	} else {
		rec.DailyDate = today
		rec.DailyCount = 1
	}
	return rec
}

// capState: what the daily cap reads.
func capState(rec coachRecord, today string, limit int) (used, limitOut int) {
	used = 0
	if rec.DailyDate == today {
		used = rec.DailyCount
	}
	return used, limit
}

// appendHistory: one row, capped (the oldest goes first).
func appendHistory(rows []HistoryRow, row HistoryRow) []HistoryRow {
	rows = append(rows, row)
	if len(rows) > HistoryMax {
		rows = rows[len(rows)-HistoryMax:]
	}
	return rows
}

// pushSnapshot: one undo unit, capped (their SNAPSHOT_MAX ring).
func pushSnapshot(snaps []Snapshot, snap Snapshot) []Snapshot {
	snaps = append(snaps, snap)
	if len(snaps) > SnapshotMax {
		snaps = snaps[len(snaps)-SnapshotMax:]
	}
	return snaps
}

// todayISO: the principal's day for the daily cap (UTC, like their
// toISOString — the cap is a spending bound, not a scheduling one).
func todayISO(t time.Time) string { return t.UTC().Format("2006-01-02") }

func fmtMs(t time.Time) int64 { return t.UnixMilli() }
