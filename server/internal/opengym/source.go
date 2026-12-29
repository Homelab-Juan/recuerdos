package opengym

import (
	"context"
	"database/sql"
	"time"
)

// SQLWeightSource reads the owner's weight from the health domain's own
// tables: accepted weigh-in events joined to their reported weight
// metric (ADR 0016's canonical pipeline — openScale device and OkOK
// cloud both land here). The day is the measurement's LOCAL calendar
// day, because openGym's chart is per local day; the UTC instant is the
// fallback when a row carries no local stamp.
type SQLWeightSource struct {
	DB *sql.DB
}

const weightDaysQuery = `
SELECT substr(COALESCE(NULLIF(e.measured_local, ''), e.measured_at_utc), 1, 10) AS day,
       v.normalized_value_scaled,
       e.measured_at_utc
  FROM health_measurement_events e
  JOIN health_metric_values v
    ON v.event_id = e.id AND v.household_id = e.household_id
 WHERE e.household_id = ? AND e.owner_user_id = ?
   AND e.lifecycle_state = 'accepted'
   AND v.canonical_metric_id = 'weight'
   AND v.presence_status = 'reported'
 ORDER BY day ASC, e.measured_at_utc ASC, e.id ASC`

// WeightDays implements WeightSource. The scaled integer is grams
// (health v1 stores kilograms × 1000); rows without a usable day or a
// reported value are skipped rather than guessed at.
func (s *SQLWeightSource) WeightDays(ctx context.Context, p Principal) ([]WeightDay, error) {
	rows, err := s.DB.QueryContext(ctx, weightDaysQuery, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []WeightDay{}
	for rows.Next() {
		var (
			day    string
			scaled sql.NullInt64
			stamp  sql.NullString
		)
		if err := rows.Scan(&day, &scaled, &stamp); err != nil {
			return nil, err
		}
		if len(day) != 10 || !scaled.Valid {
			continue
		}
		at := int64(0)
		if stamp.Valid && stamp.String != "" {
			if t, terr := time.Parse(time.RFC3339Nano, stamp.String); terr == nil {
				at = t.UnixMilli()
			}
		}
		out = append(out, WeightDay{Date: day, Kg: float64(scaled.Int64) / 1000, AtMs: at})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// Compile-time check: the source satisfies the feed's interface.
var _ WeightSource = (*SQLWeightSource)(nil)
