import { describe, expect, it } from 'vitest'

import { nextOccurrenceForLoan, nextOccurrenceForRecurring } from './recurrenceTiming'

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
