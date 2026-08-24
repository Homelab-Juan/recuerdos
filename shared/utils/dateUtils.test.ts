import { describe, expect, it } from 'vitest'
import { nextBusinessDay, previousBusinessDay } from './dateUtils'

const thu = new Date(2026, 7, 20) // Thu Aug 20 2026
const fri = new Date(2026, 7, 21) // Fri Aug 21 2026
const sat = new Date(2026, 7, 22) // Sat Aug 22 2026
const sun = new Date(2026, 7, 23) // Sun Aug 23 2026
const mon = new Date(2026, 7, 24) // Mon Aug 24 2026

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('nextBusinessDay', () => {
  it('weekday passes through unchanged', () => {
    expect(iso(nextBusinessDay(thu))).toBe('2026-08-20')
    expect(iso(nextBusinessDay(fri))).toBe('2026-08-21')
  })

  it('Saturday moves to Monday', () => {
    expect(iso(nextBusinessDay(sat))).toBe('2026-08-24')
  })

  it('Sunday moves to Monday', () => {
    expect(iso(nextBusinessDay(sun))).toBe('2026-08-24')
  })

  it('does not mutate the input date', () => {
    const before = new Date(sat)
    nextBusinessDay(sat)
    expect(sat.getTime()).toBe(before.getTime())
  })
})

describe('previousBusinessDay', () => {
  it('weekday passes through unchanged', () => {
    expect(iso(previousBusinessDay(thu))).toBe('2026-08-20')
    expect(iso(previousBusinessDay(fri))).toBe('2026-08-21')
  })

  it('Saturday moves to Friday', () => {
    expect(iso(previousBusinessDay(sat))).toBe('2026-08-21')
  })

  it('Sunday moves to Friday', () => {
    expect(iso(previousBusinessDay(sun))).toBe('2026-08-21')
  })
})
