import { describe, expect, it } from 'vitest'

import {
  activeMonthSetForInterval,
  nextOccurrenceForLoan,
  nextOccurrenceForRecurring,
  nextOccurrencesForRecurring,
  resolveIntervalAnchorMonth,
} from './recurrenceTiming'

const aug24_2026 = new Date(2026, 7, 24) // Mon Aug 24 2026

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('nextOccurrenceForRecurring (intervalMonths) does not hang', () => {
  it('day of month already passed this month advances to the next interval month', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 10, interval: 6 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2027-02-10')
  })

  it('day of month equal to today advances to the next interval month', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 24, interval: 6 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2027-02-24')
  })

  it('day of month in the future is used within the current month', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 25, interval: 6 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2026-08-25')
  })

  it('clamps to the last day of shorter months', () => {
    // day 31, interval 2; Aug 31 is valid (future), so this stays in August
    const forAug = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 31, interval: 2 },
      new Date(2026, 6, 15), // Jul 15
    )
    // July 31 is future
    expect(iso(forAug)).toBe('2026-07-31')
  })

  it('terminates for a day later in the month on an interval grid', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 5, interval: 12 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2027-08-05')
  })

  it('anchors to an explicit monthOfYear (Feb, interval 6) and rolls to the next occurrence', () => {
    // Anchor Feb, interval 6 → fires Feb + Aug. Next after Dec 5 is Feb.
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 20, monthOfYear: 2, interval: 6 },
      new Date(2026, 11, 5), // Dec 5 2026
    )
    expect(iso(next)).toBe('2027-02-20')
  })

  it('anchors to monthOfYear and returns the same year month when it is still upcoming', () => {
    // Anchor Sep, interval 3 → Sep, Dec, Mar... Next after Jun 10 is Sep.
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 15, monthOfYear: 9, interval: 3 },
      new Date(2026, 5, 10), // Jun 10 2026
    )
    expect(iso(next)).toBe('2026-09-15')
  })

  it('falls back to the createdAt month when monthOfYear is unset', () => {
    // createdAt = March 2025 (month 3); interval 4 → Mar, Jul, Nov...
    const createdAt = new Date(2025, 2, 10).getTime()
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 5, interval: 4, createdAt },
      new Date(2026, 7, 3), // Aug 3 2026
    )
    // Next in Mar/Jul/Nov sequence strictly after Aug 3 2026 → Nov 2026
    expect(iso(next)).toBe('2026-11-05')
  })

  it('never hangs for a non-divisor interval (5), returning a bounded future date', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 24, monthOfYear: 8, interval: 5 },
      aug24_2026,
    )
    expect(next.getTime()).toBeGreaterThan(aug24_2026.getTime())
    expect(isFinite(next.getTime())).toBe(true)
  })
})

describe('nextOccurrenceForRecurring (intervalYears) does not hang', () => {
  it('returns the current cycle when due today', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalYears', dayOfMonth: 24, monthOfYear: 8, interval: 2 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2026-08-24')
  })

  it('day already passed this year advances by interval years', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'intervalYears', dayOfMonth: 10, monthOfYear: 8, interval: 2 },
      aug24_2026,
    )
    expect(iso(next)).toBe('2028-08-10')
  })
})

describe('nextOccurrenceForRecurring (other frequencies)', () => {
  it('keeps manual recurring items dispatchable without inventing a calendar date', () => {
    const now = new Date(2026, 7, 24, 12);
    expect(nextOccurrenceForRecurring({ frequency: 'manual' }, now)).toEqual(now);
  });

  it('monthly: due day not yet reached returns this month', () => {
    expect(iso(nextOccurrenceForRecurring({ frequency: 'monthly', dayOfMonth: 25 }, aug24_2026))).toBe('2026-08-25')
  })

  it('monthly: day 0 = last day of month', () => {
    // Aug last day is 31
    expect(iso(nextOccurrenceForRecurring({ frequency: 'monthly', dayOfMonth: 0 }, new Date(2026, 7, 10)))).toBe('2026-08-31')
  })

  it('weekly: next matching weekday', () => {
    // Aug 24 2026 is a Monday (0). Recurring on Friday (5).
    const next = nextOccurrenceForRecurring({ frequency: 'weekly', dayOfWeek: 5 }, aug24_2026)
    expect(next.getDay()).toBe(5)
    expect(next.getTime()).toBeGreaterThan(aug24_2026.getTime())
  })
})

describe('activeMonthSetForInterval', () => {
  it('returns the stable yearly set for intervals that divide 12', () => {
    expect(activeMonthSetForInterval(8, 6)).toEqual([2, 8])
    expect(activeMonthSetForInterval(2, 6)).toEqual([2, 8])
    expect(activeMonthSetForInterval(1, 2)).toEqual([1, 3, 5, 7, 9, 11])
    expect(activeMonthSetForInterval(1, 3)).toEqual([1, 4, 7, 10])
    expect(activeMonthSetForInterval(5, 4)).toEqual([1, 5, 9])
    expect(activeMonthSetForInterval(9, 12)).toEqual([9])
  })

  it('returns null for intervals that do not divide 12', () => {
    expect(activeMonthSetForInterval(3, 5)).toBeNull()
    expect(activeMonthSetForInterval(3, 7)).toBeNull()
    expect(activeMonthSetForInterval(3, 11)).toBeNull()
  })
})

describe('resolveIntervalAnchorMonth', () => {
  it('prefers an explicit monthOfYear', () => {
    expect(resolveIntervalAnchorMonth(8, new Date(2025, 0, 1).getTime(), aug24_2026)).toBe(8)
  })

  it('falls back to the createdAt month', () => {
    // createdAt March
    expect(resolveIntervalAnchorMonth(undefined, new Date(2025, 2, 1).getTime(), aug24_2026)).toBe(3)
  })

  it('falls back to the current month', () => {
    expect(resolveIntervalAnchorMonth(undefined, undefined, aug24_2026)).toBe(8)
  })
})

describe('nextOccurrencesForRecurring', () => {
  it('returns sequential upcoming dates for an intervalMonths cadence', () => {
    const dates = nextOccurrencesForRecurring(
      { frequency: 'intervalMonths', dayOfMonth: 24, monthOfYear: 8, interval: 6 },
      4,
      aug24_2026,
    )
    expect(dates.map(iso)).toEqual(['2027-02-24', '2027-08-24', '2028-02-24', '2028-08-24'])
  })

  it('returns sequential upcoming dates for an intervalYears cadence', () => {
    const dates = nextOccurrencesForRecurring(
      { frequency: 'intervalYears', dayOfMonth: 1, monthOfYear: 8, interval: 2 },
      3,
      new Date(2026, 7, 5), // Aug 5 2026, so Aug 1 2026 already passed
    )
    expect(dates.map(iso)).toEqual(['2028-08-01', '2030-08-01', '2032-08-01'])
  })

  it('returns the expected count', () => {
    const dates = nextOccurrencesForRecurring(
      { frequency: 'monthly', dayOfMonth: 10 },
      3,
      aug24_2026,
    )
    expect(dates.map(iso)).toEqual(['2026-09-10', '2026-10-10', '2026-11-10'])
  })
})

describe('nextOccurrenceForRecurring (weekend rule)', () => {
  it('moves a Saturday due date to the following Monday (rule "next")', () => {
    // Aug 24 2026 is a Monday. Use day 22 = Saturday.
    const next = nextOccurrenceForRecurring(
      { frequency: 'monthly', dayOfMonth: 22, weekendRule: 'next' },
      new Date(2026, 7, 20), // Thu Aug 20 2026
    )
    // Aug 22 2026 is Saturday → next business day = Monday Aug 24.
    expect(iso(next)).toBe('2026-08-24')
  })

  it('moves a Sunday due date to the following Monday (rule "next")', () => {
    // Aug 23 2026 is Sunday.
    const next = nextOccurrenceForRecurring(
      { frequency: 'monthly', dayOfMonth: 23, weekendRule: 'next' },
      new Date(2026, 7, 20),
    )
    expect(iso(next)).toBe('2026-08-24')
  })

  it('leaves a weekday due date unchanged (rule "next")', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'monthly', dayOfMonth: 25, weekendRule: 'next' },
      new Date(2026, 7, 20), // Tue Aug 25 2026
    )
    expect(iso(next)).toBe('2026-08-25')
  })

  it('moves a Saturday due date to the previous Friday (rule "previous")', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'monthly', dayOfMonth: 22, weekendRule: 'previous' },
      new Date(2026, 7, 20),
    )
    expect(iso(next)).toBe('2026-08-21')
  })

  it('no rule leaves the due date on the weekend', () => {
    const next = nextOccurrenceForRecurring(
      { frequency: 'monthly', dayOfMonth: 22 },
      new Date(2026, 7, 20),
    )
    expect(iso(next)).toBe('2026-08-22')
  })
})

describe('nextOccurrenceForLoan', () => {
  it('payment day future returns this month', () => {
    expect(iso(nextOccurrenceForLoan(25, aug24_2026))).toBe('2026-08-25')
  })

  it('payment day reached returns next month', () => {
    expect(iso(nextOccurrenceForLoan(24, aug24_2026))).toBe('2026-09-24')
  })

  it('clamps to last day of short months', () => {
    expect(iso(nextOccurrenceForLoan(31, new Date(2026, 1, 10)))).toBe('2026-02-28')
  })
})
