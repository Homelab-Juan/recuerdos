import { describe, expect, it } from 'vitest'
import { buildSinkingFundTimeline, calculateAggregateCoverage, calculateCoverage, calculateMonthlyQuota, calculateSelectedMonthFunding, calculateSinkingFundProgress, getSinkingFundOccurrences } from './sinkingFundMath'

const fund = (overrides: Partial<any> = {}) => ({ id: 'fund', userId: 'user', name: 'Fund', amount: 1200, dueDate: '2026-11-30', cadence: 'annual', quotaMode: 'fixed', accountId: 'account', isActive: true, createdAt: 0, updatedAt: 0, ...overrides }) as any

describe('sinking fund math', () => {
  it('uses fixed and inclusive due-date quotas, including the due month', () => {
    expect(calculateMonthlyQuota({ targetAmount: 1200, quotaMode: 'fixed', today: '2026-01-01' }).quota).toBe(100)
    expect(calculateMonthlyQuota({ targetAmount: 1200, quotaMode: 'due_date', dueDate: '2026-04-01', today: '2026-01-15' })).toMatchObject({ quota: 300, monthsRemaining: 4 })
    expect(calculateMonthlyQuota({ targetAmount: 1200, quotaMode: 'due_date', dueDate: '2026-01-01', today: '2026-02-01' })).toMatchObject({ quota: 0, pastDue: true })
  })
  it('generates annual and cross-year semi-annual occurrences once', () => {
    expect(getSinkingFundOccurrences(fund(), { startMonth: '2026-01', endMonth: '2027-12' }).map(x => x.month)).toEqual(['2026-11', '2027-11'])
    expect(getSinkingFundOccurrences(fund({ cadence: 'semi_annual' }), { startMonth: '2026-01', endMonth: '2027-12' }).map(x => x.month)).toEqual(['2026-11', '2027-05', '2027-11'])
  })
  it('aggregates duplicate funding and ignores archived funds', () => {
    const entries = buildSinkingFundTimeline([fund(), fund({ id: 'archived', isActive: false })], 2026, '2026-01-01', [{ fundId: 'fund', month: '2026-11', amount: 40 }, { fundId: 'fund', month: '2026-11', amount: 35 }])
    expect(entries[10]).toMatchObject({ month: '2026-11', required: 100, funded: 75, remaining: 25 })
  })
   it('keeps rollover and catch-up additive to recorded funding', () => expect(calculateSelectedMonthFunding(fund(), '2026-11', [], { rollover: 20, catchUp: 30 })).toMatchObject({ funded: 50, rollover: 20, catchUp: 30 }))
  it('reports progress and gross coverage states', () => {
    expect(calculateSinkingFundProgress(100, 125)).toMatchObject({ state: 'overfunded', percentage: 100 })
    expect(calculateCoverage(100, 40).state).toBe('partial')
    expect(calculateAggregateCoverage([40, { required: 60 }], 100).state).toBe('covered')
  })

  it('anchors semi-annual recurrence at due month and crosses years', () => {
    expect(getSinkingFundOccurrences(fund({ cadence: 'semi_annual', dueDate: '2026-11-30' }), { startMonth: '2026-01', endMonth: '2027-12' }).map(x => x.month)).toEqual(['2026-11', '2027-05', '2027-11'])
  })

  it('returns one canonical timeline entry per month for duplicate funds', () => {
    const entries = buildSinkingFundTimeline([fund(), fund()], 2026, '2026-01-01', [
      { fundId: 'fund', month: '2026-11', amount: 40 },
      { fundId: 'fund', month: '2026-11', amount: 35 },
      { fundId: 'fund', month: 'bad', amount: 100 } as any,
    ])
    expect(entries).toHaveLength(11)
    expect(new Set(entries.map(entry => entry.month)).size).toBe(entries.length)
    expect(entries[10]).toMatchObject({ month: '2026-11', required: 100, funded: 75, remaining: 25 })
  })

  it('handles invalid boundaries, zero amounts, archived funds, and zero coverage', () => {
    expect(calculateMonthlyQuota({ targetAmount: Number.NaN, quotaMode: 'fixed', today: '2026-01-01' })).toMatchObject({ quota: 0, valid: false })
    expect(calculateMonthlyQuota({ targetAmount: 100, quotaMode: 'due_date', dueDate: '2026-02-30', today: '2026-01-01' })).toMatchObject({ quota: 0, valid: false })
    expect(buildSinkingFundTimeline([fund({ amount: 0, isActive: false })], 2026, '2026-01-01')).toEqual([])
    expect(calculateCoverage(100, 0)).toMatchObject({ state: 'uncovered', covered: 0, shortfall: 100 })
    expect(calculateCoverage(0, 100).state).toBe('not_required')
  })

  it('keeps explicit rollover and catch-up separate from recorded funding', () => {
    expect(calculateSelectedMonthFunding(fund(), '2026-11', [{ fundId: 'fund', month: '2026-11', amount: 25 }], { rollover: 20, catchUp: 30 })).toMatchObject({ funded: 75, rollover: 20, catchUp: 30 })
  })

  it('rejects malformed ranges, records, and non-finite balances without throwing', () => {
    expect(() => getSinkingFundOccurrences(fund(), { startMonth: '2026-13', endMonth: '2026-11' })).not.toThrow()
    expect(getSinkingFundOccurrences(fund(), { startMonth: '2026-13', endMonth: '2026-11' })).toEqual([])
    expect(calculateSelectedMonthFunding(null as any, 'bad' as any, [{ fundId: 'fund', month: 'bad', amount: Infinity } as any])).toMatchObject({ required: 0, funded: 0 })
    expect(calculateCoverage(100, Number.NaN)).toMatchObject({ available: 0, state: 'uncovered' })
  })

  it('marks past-due timeline months and ignores archived historical funding', () => {
    const entries = buildSinkingFundTimeline([fund(), fund({ id: 'old', isActive: false })], 2026, '2026-12-01', [
      { fundId: 'old', month: '2026-11', amount: 99 },
    ])
    expect(entries[10]).toMatchObject({ month: '2026-11', pastDue: true, required: 100, funded: 0 })
  })

  it('uses due-date quota for each anchored occurrence and deduplicates month keys', () => {
    const occurrences = getSinkingFundOccurrences(fund({ quotaMode: 'due_date' }), { startMonth: '2026-01', endMonth: '2027-12' })
    expect(occurrences.map(item => item.month)).toEqual(['2026-11', '2027-11'])
    expect(occurrences.map(item => item.quota)).toEqual([1200 / 11, 1200 / 11])
  })

  it('marks only the actual due month across later recurrences', () => {
    const occurrences = getSinkingFundOccurrences(fund({ cadence: 'semi_annual' }), { startMonth: '2026-01', endMonth: '2027-12' })
    expect(occurrences.map(item => [item.month, item.dueMonth])).toEqual([
      ['2026-11', true], ['2027-05', false], ['2027-11', false],
    ])
  })

  it('ignores null or malformed selected-month options without throwing', () => {
    expect(() => calculateSelectedMonthFunding(fund(), '2026-11', [], null as any)).not.toThrow()
    expect(calculateSelectedMonthFunding(fund(), '2026-11', [], null as any)).toMatchObject({ required: 100, pastDue: false })
  })
})
