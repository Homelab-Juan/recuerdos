package finance

import (
	"testing"
	"time"
)

func d(y int, m time.Month, day int) time.Time {
	return time.Date(y, m, day, 0, 0, 0, 0, time.UTC)
}

func TestCreditCalendarRules(t *testing.T) {
	cases := []struct {
		y         int
		m         time.Month
		day       int
		nominal   time.Time
		effective time.Time
	}{
		{2026, time.December, 26, d(2026, 12, 26), d(2026, 12, 28)}, // Sat -> Mon
		{2026, time.December, 27, d(2026, 12, 27), d(2026, 12, 28)}, // Sun -> Mon
		{2026, time.December, 28, d(2026, 12, 28), d(2026, 12, 28)}, // Mon
		{2026, time.December, 25, d(2026, 12, 25), d(2026, 12, 25)}, // Fri
		{2026, time.January, 31, d(2026, 1, 31), d(2026, 2, 2)},     // Sat 31 -> Mon Feb 2
		{2024, time.February, 31, d(2024, 2, 29), d(2024, 2, 29)},   // leap: clamp to 29 (Thu)
		{2026, time.February, 31, d(2026, 2, 28), d(2026, 3, 2)},    // non-leap: clamp 28 (Sat) -> Mon Mar 2
		{2026, time.February, 30, d(2026, 2, 28), d(2026, 3, 2)},
		{2026, time.April, 31, d(2026, 4, 30), d(2026, 4, 30)},    // clamp 30 (Thu)
		{2026, time.May, 31, d(2026, 5, 31), d(2026, 6, 1)},       // Sun -> Mon Jun 1
		{2026, time.October, 31, d(2026, 10, 31), d(2026, 11, 2)}, // Sat -> Mon Nov 2
		{2026, time.January, 1, d(2026, 1, 1), d(2026, 1, 1)},     // Thu
	}
	for _, c := range cases {
		nom, eff := EffectiveCloseForMonth(c.y, c.m, c.day)
		if !nom.Equal(c.nominal) || !eff.Equal(c.effective) {
			t.Errorf("close day %d in %04d-%02d: got nominal %s effective %s, want %s/%s",
				c.day, c.y, c.m, FormatCalendarDate(nom), FormatCalendarDate(eff),
				FormatCalendarDate(c.nominal), FormatCalendarDate(c.effective))
		}
		if eff.Weekday() == time.Saturday || eff.Weekday() == time.Sunday {
			t.Errorf("effective close %s landed on a weekend", eff)
		}
	}
}

func TestCreditCalendarEveryClosingDay(t *testing.T) {
	// For every configured day 1..31 across leap/non-leap years the
	// effective close is a weekday within 2 days of the clamped
	// nominal close, and nominal never exceeds the month length.
	for year := 2023; year <= 2028; year++ {
		for month := time.January; month <= time.December; month++ {
			dim := daysInMonth(year, month)
			for day := 1; day <= 31; day++ {
				nom, eff := EffectiveCloseForMonth(year, month, day)
				wantDay := day
				if wantDay > dim {
					wantDay = dim
				}
				if nom.Year() != year || nom.Month() != month || nom.Day() != wantDay {
					t.Fatalf("nominal for %04d-%02d day %d = %s", year, month, day, nom)
				}
				if eff.Weekday() == time.Saturday || eff.Weekday() == time.Sunday {
					t.Fatalf("effective weekend for %04d-%02d day %d = %s", year, month, day, eff)
				}
				gap := int(eff.Sub(nom).Hours() / 24)
				if gap < 0 || gap > 2 {
					t.Fatalf("gap %d for %04d-%02d day %d", gap, year, month, day)
				}
			}
		}
	}
}

func TestCreditCalendarPaymentDelayAndConsecutiveCycles(t *testing.T) {
	// Spec example: close Mon 28 Dec 2026 + 5 calendar days = Sat 2 Jan 2027 (no weekend adjustment).
	pay := ScheduledPaymentDate(d(2026, 12, 28), 5)
	if FormatCalendarDate(pay) != "2027-01-02" || pay.Weekday() != time.Saturday {
		t.Fatalf("payment date = %s (%s)", pay, pay.Weekday())
	}
	if got := ScheduledPaymentDate(d(2026, 1, 31), 0); FormatCalendarDate(got) != "2026-01-31" {
		t.Fatalf("zero delay = %s", got)
	}
	// Consecutive cycles for closing day 26 never collide or go backwards.
	prev := d(2026, 11, 26)
	for i := 0; i < 24; i++ {
		_, eff := NextEffectiveCloseAfter(prev, 26)
		if !eff.After(prev) {
			t.Fatalf("cycle %d not after %s: %s", i, prev, eff)
		}
		if eff.Weekday() == time.Saturday || eff.Weekday() == time.Sunday {
			t.Fatalf("cycle %d weekend: %s", i, eff)
		}
		prev = eff
	}
	// First cycle on-or-after a creation date, including a rolled
	// close (Sat 31 Jan 2026 -> Mon 2 Feb) seen from 1 Feb.
	_, eff := NextEffectiveCloseOnOrAfter(d(2026, 2, 1), 31)
	if FormatCalendarDate(eff) != "2026-02-02" {
		t.Fatalf("rolled first close from Feb 1 = %s, want 2026-02-02", eff)
	}
	_, eff = NextEffectiveCloseOnOrAfter(d(2026, 12, 27), 26)
	if FormatCalendarDate(eff) != "2026-12-28" {
		t.Fatalf("first close from Dec 27 (day 26) = %s, want 2026-12-28", eff)
	}
	_, eff = NextEffectiveCloseAfter(d(2026, 12, 28), 26)
	if FormatCalendarDate(eff) != "2027-01-26" {
		t.Fatalf("next close after Dec 28 = %s, want 2027-01-26", eff)
	}
}

func TestCreditCalendarTimezoneIndependence(t *testing.T) {
	// Calendar arithmetic is defined on UTC calendar dates; parsing
	// and formatting round-trip identically under any zone because
	// the engine never converts through local time.
	for _, zone := range []string{"UTC", "America/New_York", "Pacific/Auckland", "Asia/Kathmandu"} {
		loc, err := time.LoadLocation(zone)
		if err != nil {
			t.Skipf("zone %s unavailable: %v", zone, err)
		}
		p, err := time.ParseInLocation(dateLayout, "2026-12-26", loc)
		if err != nil {
			t.Fatal(err)
		}
		utcMidnight := time.Date(p.Year(), p.Month(), p.Day(), 0, 0, 0, 0, time.UTC)
		eff := AdjustCloseWeekend(utcMidnight)
		if FormatCalendarDate(eff) != "2026-12-28" {
			t.Fatalf("zone %s: effective = %s", zone, eff)
		}
		// DST transitions (Mar/Oct) cannot shift a calendar date:
		// AddDate on a UTC midnight is exact day arithmetic.
		if got := FormatCalendarDate(ScheduledPaymentDate(d(2026, 3, 28), 2)); got != "2026-03-30" {
			t.Fatalf("DST-adjacent payment date = %s", got)
		}
	}
	if err := ValidateClosingDay(0); err == nil {
		t.Fatal("closing day 0 accepted")
	}
	if err := ValidateClosingDay(32); err == nil {
		t.Fatal("closing day 32 accepted")
	}
	if err := ValidatePaymentDelayDays(-1); err == nil {
		t.Fatal("negative delay accepted")
	}
	if err := ValidatePaymentDelayDays(61); err == nil {
		t.Fatal("delay 61 accepted")
	}
}
