package opengym

import (
	"math"
	"sort"
)

// BodyweightDay is openGym's weigh-in entry (frontend weigh-ins.js): one
// entry per local calendar day, `w` in kilograms, `t` the wall-clock ms.
type BodyweightDay struct {
	D string  `json:"d"`
	W float64 `json:"w"`
	T int64   `json:"t"`
}

// WeightDay is one Recuerdos-authoritative weight row: the local calendar
// day, the kilograms, and the measurement's wall-clock ms (0 when the
// source carries none).
type WeightDay struct {
	Date string
	Kg   float64
	AtMs int64
}

// MergeReport counts what the merge decided, for the honest answer.
type MergeReport struct {
	// Pushed: days Recuerdos has and openGym did not.
	Pushed int
	// Replaced: days openGym had with a different value — Recuerdos wins
	// the weight (ADR 0025 D1), so the house's scale is authoritative.
	Replaced int
	// Preserved: openGym-only days kept as-is (never deleted by the feed).
	Preserved int
	// Unchanged: nothing to write (openGym already agrees, or there is
	// nothing to push); the feed skips the PUT entirely.
	Unchanged bool
}

// kgEqual compares at openGym's own display granularity (0.1 kg): two
// scales agreeing inside a tenth are the same day, not a replacement.
func kgEqual(a, b float64) bool {
	return math.Round(a*10) == math.Round(b*10)
}

// latestPerDay collapses same-day rows to the newest measurement (the
// house's scale may report twice a day; openGym holds one entry per day).
func latestPerDay(incoming []WeightDay) []WeightDay {
	byDate := make(map[string]WeightDay, len(incoming))
	order := make([]string, 0, len(incoming))
	for _, row := range incoming {
		if row.Date == "" {
			continue
		}
		prev, seen := byDate[row.Date]
		if !seen {
			order = append(order, row.Date)
		}
		if !seen || row.AtMs >= prev.AtMs {
			byDate[row.Date] = row
		}
	}
	out := make([]WeightDay, 0, len(order))
	for _, d := range order {
		out = append(out, byDate[d])
	}
	return out
}

// MergeWeight produces the bodyweight array the feed writes: openGym's own
// days preserved, Recuerdos's days upserted (new days added, divergent
// days replaced, agreeing days left alone), sorted by calendar day.
func MergeWeight(existing []BodyweightDay, incoming []WeightDay) ([]BodyweightDay, MergeReport) {
	index := make(map[string]BodyweightDay, len(existing))
	for _, day := range existing {
		if day.D != "" {
			index[day.D] = day
		}
	}
	report := MergeReport{}
	merged := latestPerDay(incoming)
	seen := make(map[string]bool, len(merged))
	for _, row := range merged {
		seen[row.Date] = true
		if prev, ok := index[row.Date]; ok {
			if kgEqual(prev.W, row.Kg) {
				continue
			}
			report.Replaced++
		} else {
			report.Pushed++
		}
	}
	out := make([]BodyweightDay, 0, len(index)+len(merged))
	for date, day := range index {
		if !seen[date] {
			report.Preserved++
			out = append(out, day)
		}
	}
	for _, row := range merged {
		out = append(out, BodyweightDay{D: row.Date, W: row.Kg, T: row.AtMs})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].D < out[j].D })
	report.Unchanged = report.Pushed == 0 && report.Replaced == 0
	return out, report
}
