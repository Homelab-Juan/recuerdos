package finance

import (
	"time"
)

// Billing-calendar date arithmetic (M11). All dates are calendar
// dates (YYYY-MM-DD) held as UTC midnights: the rules are defined in
// whole calendar days, so UTC/AddDate arithmetic can never be
// shifted by a local timezone or a daylight-saving transition.

const dateLayout = "2006-01-02"

// ParseCalendarDate parses a strict YYYY-MM-DD calendar date.
func ParseCalendarDate(s string) (time.Time, error) {
	t, err := time.ParseInLocation(dateLayout, s, time.UTC)
	if err != nil || t.Format(dateLayout) != s {
		return time.Time{}, validationf("date must be YYYY-MM-DD")
	}
	return t, nil
}

// FormatCalendarDate renders a calendar date as YYYY-MM-DD.
func FormatCalendarDate(t time.Time) string { return t.Format(dateLayout) }

// TodayDate returns the service clock's current calendar date.
func (s *Service) today() time.Time {
	n := s.now().UTC()
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, time.UTC)
}

func daysInMonth(year int, month time.Month) int {
	// Day 0 of the next month is the last day of this one.
	return time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

// NominalCloseDate is the configured closing day clamped to the
// month's final day when the month has no such day (e.g. 31 in
// February), before any weekend adjustment.
func NominalCloseDate(year int, month time.Month, closingDay int) time.Time {
	dim := daysInMonth(year, month)
	day := closingDay
	if day > dim {
		day = dim
	}
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

// AdjustCloseWeekend applies the next-Monday rule: Saturday +2,
// Sunday +1, Monday-Friday unchanged. No holiday adjustment.
func AdjustCloseWeekend(d time.Time) time.Time {
	switch d.Weekday() {
	case time.Saturday:
		return d.AddDate(0, 0, 2)
	case time.Sunday:
		return d.AddDate(0, 0, 1)
	default:
		return d
	}
}

// EffectiveCloseForMonth returns (nominal, effective) closing dates
// for one calendar month under the configured closing day.
func EffectiveCloseForMonth(year int, month time.Month, closingDay int) (time.Time, time.Time) {
	nominal := NominalCloseDate(year, month, closingDay)
	return nominal, AdjustCloseWeekend(nominal)
}

func nextMonth(year int, month time.Month) (int, time.Month) {
	if month == time.December {
		return year + 1, time.January
	}
	return year, month + 1
}

// NextEffectiveCloseAfter returns the first effective closing date
// strictly after `after` for the given closing day. Iteration is
// month-by-month, so month-end and year rollover are exact.
func NextEffectiveCloseAfter(after time.Time, closingDay int) (nominal, effective time.Time) {
	y, m := after.Year(), after.Month()
	// Start from the month before `after` so an adjusted close that
	// rolled into this month is never skipped when `after` is that
	// rolled date; the strictly-after predicate rejects repeats.
	if m == time.January {
		y, m = y-1, time.December
	} else {
		m--
	}
	for i := 0; i < 36; i++ {
		n, e := EffectiveCloseForMonth(y, m, closingDay)
		if e.After(after) {
			return n, e
		}
		y, m = nextMonth(y, m)
	}
	// Unreachable: a monthly cadence always yields a candidate
	// within two months; the bound only guards against misuse.
	return nominal, effective
}

// NextEffectiveCloseOnOrAfter returns the first effective closing
// date on or after `from` (used for an account's first cycle). The
// scan starts in the previous month so an adjusted close that
// rolled across the month boundary is not skipped.
func NextEffectiveCloseOnOrAfter(from time.Time, closingDay int) (time.Time, time.Time) {
	n, e := NextEffectiveCloseAfter(from.AddDate(0, 0, -1), closingDay)
	return n, e
}

// ScheduledPaymentDate is the effective close plus the configured
// number of calendar days. No weekend adjustment is applied.
func ScheduledPaymentDate(effectiveClose time.Time, delayDays int) time.Time {
	return effectiveClose.AddDate(0, 0, delayDays)
}

// ValidateClosingDay enforces the 1-31 configuration range.
func ValidateClosingDay(day int) error {
	if day < 1 || day > 31 {
		return validationf("closingDay must be between 1 and 31")
	}
	return nil
}

// ValidatePaymentDelayDays enforces the configured range.
func ValidatePaymentDelayDays(days int) error {
	if days < 0 || days > 60 {
		return validationf("paymentDelayDays must be between 0 and 60")
	}
	return nil
}
