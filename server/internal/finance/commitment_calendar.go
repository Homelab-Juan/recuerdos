package finance

import (
	"time"
)

// Commitment scheduling calendar (M12). All dates are calendar
// dates (YYYY-MM-DD) held as UTC midnights, exactly like the M11
// billing calendar: whole-calendar-day arithmetic can never be
// shifted by a local timezone or a daylight-saving transition.

// frequencyMonths maps month-based frequencies to their interval.
// Weekly/biweekly live in whole days instead.
func frequencyMonths(freq string) (int, bool) {
	switch freq {
	case FreqMonthly:
		return 1, true
	case FreqBimonthly:
		return 2, true
	case FreqQuarterly:
		return 3, true
	case FreqSemiannual:
		return 6, true
	case FreqAnnually:
		return 12, true
	}
	return 0, false
}

func frequencyDays(freq string) (int, bool) {
	switch freq {
	case FreqWeekly:
		return 7, true
	case FreqBiweekly:
		return 14, true
	}
	return 0, false
}

func validFrequency(freq string) bool {
	if _, ok := frequencyMonths(freq); ok {
		return true
	}
	_, ok := frequencyDays(freq)
	return ok
}

func validWeekendPolicy(p string) bool {
	return p == WeekendKeep || p == WeekendNextWorkingDay
}

// AdjustWeekend applies a commitment weekend policy to a nominal
// date: keep preserves Sat/Sun; next_working_day moves Saturday +2
// and Sunday +1 to Monday (the M11 next-Monday rule), possibly
// crossing a month boundary. Mon–Fri are unchanged under both.
func AdjustWeekend(nominal time.Time, policy string) time.Time {
	if policy == WeekendNextWorkingDay {
		return AdjustCloseWeekend(nominal)
	}
	return nominal
}

// NominalDateForSequence returns the nominal (unadjusted) due date
// of the 1-based sequence step from the anchor firstDue. For
// month-based frequencies the anchor's day-of-month is clamped to
// each target month's last day when missing (31st -> Feb 28/29)
// without ever changing the anchor for later steps.
func NominalDateForSequence(firstDue time.Time, freq string, seq int) time.Time {
	if seq < 1 {
		seq = 1
	}
	if days, ok := frequencyDays(freq); ok {
		return firstDue.AddDate(0, 0, (seq-1)*days)
	}
	months, _ := frequencyMonths(freq)
	anchorDay := firstDue.Day()
	total := (firstDue.Year()*12 + int(firstDue.Month()) - 1) + (seq-1)*months
	year, monthIdx := total/12, total%12
	month := time.Month(monthIdx + 1)
	day := anchorDay
	if dim := daysInMonth(year, month); day > dim {
		day = dim
	}
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

// EffectiveDate resolves policy-adjusted vs override precedence: an
// individual override always wins over the commitment policy.
func EffectiveDate(policyAdjusted time.Time, override *string) string {
	if override != nil && *override != "" {
		return *override
	}
	return FormatCalendarDate(policyAdjusted)
}

// commitmentHorizonEnd bounds recurring occurrence generation to a
// rolling 12-month window past today — never unlimited future rows.
func commitmentHorizonEnd(today time.Time) time.Time {
	return today.AddDate(0, 12, 0)
}

const maxOccurrenceSteps = 600

// sequenceRange returns the 1-based sequence numbers whose nominal
// dates fall in [firstDue, limit] for the frequency, bounded by
// maxOccurrenceSteps. For installments limit is the last nominal
// date (total-steps bound applies instead); see generateOccurrences.
func nominalOnOrBefore(firstDue time.Time, freq string, limit time.Time) int {
	n := 0
	for seq := 1; seq <= maxOccurrenceSteps; seq++ {
		if NominalDateForSequence(firstDue, freq, seq).After(limit) {
			break
		}
		n = seq
	}
	return n
}
