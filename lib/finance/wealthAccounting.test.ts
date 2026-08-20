import { describe, expect, it } from 'vitest'
import { allocationTotal, buildDefaultWealthAllocation, calculateTransferImpact, hasValidAllocation, hasValidWithdrawalAllocation, transferCreatesWealthAllocation, withdrawalTotal } from './wealthAccounting'
import type { WealthAllocationLine } from '@/lib/types/wealth'

describe('wealth transfer accounting', () => {
  it('handles all wealth crossing cases', () => {
    expect(calculateTransferImpact('checking', 'savings', 100)).toEqual({ savings: 100, investment: 0 })
    expect(calculateTransferImpact('checking', 'investment', 100)).toEqual({ savings: 0, investment: 100 })
    expect(calculateTransferImpact('savings', 'checking', 100)).toEqual({ savings: -100, investment: 0 })
    expect(calculateTransferImpact('investment', 'checking', 100)).toEqual({ savings: 0, investment: -100 })
    expect(calculateTransferImpact('savings', 'investment', 100)).toEqual({ savings: -100, investment: 100 })
    expect(calculateTransferImpact('investment', 'savings', 100)).toEqual({ savings: 100, investment: -100 })
    expect(calculateTransferImpact('savings', 'savings', 100)).toEqual({ savings: 0, investment: 0 })
    expect(calculateTransferImpact('investment', 'investment', 100)).toEqual({ savings: 0, investment: 0 })
    expect(calculateTransferImpact('credit', 'checking', 100)).toEqual({ savings: 0, investment: 0 })
    expect(calculateTransferImpact('credit', 'savings', 100)).toEqual({ savings: 100, investment: 0 })
  })

  it('only prompts allocation for a net wealth change', () => {
    expect(transferCreatesWealthAllocation('savings', 'savings', 100)).toBe(false)
    expect(transferCreatesWealthAllocation('checking', 'savings', 100)).toBe(true)
  })
})

describe('wealth allocation defaults', () => {
  it('fills fixed, nearest goal, then free', () => {
    const lines = buildDefaultWealthAllocation(700, { pillar: 'savings', fixedRemaining: 300, goals: [
      { id: 'later', targetAmount: 500, currentAmount: 0, targetDayKey: '2027-01-01' },
      { id: 'near', targetAmount: 200, currentAmount: 0, targetDayKey: '2026-09-01' },
    ] })
    expect(lines.map(({ purpose, amount, goalId }) => ({ purpose, amount, goalId }))).toEqual([
      { purpose: 'fixed', amount: 300, goalId: undefined },
      { purpose: 'goal', amount: 200, goalId: 'near' },
      { purpose: 'free', amount: 200, goalId: undefined },
    ])
    expect(allocationTotal(lines)).toBe(700)
  })

  it('supports no goal and amounts smaller than fixed', () => {
    expect(buildDefaultWealthAllocation(50, { pillar: 'savings', fixedRemaining: 100, goals: [] })).toMatchObject([{ purpose: 'fixed', amount: 50 }])
    expect(buildDefaultWealthAllocation(150, { pillar: 'investment', fixedRemaining: 0, goals: [] })).toMatchObject([{ purpose: 'free', amount: 150 }])
  })

  it('validates editable totals exactly', () => {
    const lines = buildDefaultWealthAllocation(100, { pillar: 'savings', fixedRemaining: 100, goals: [] })
    expect(hasValidAllocation(lines, 100)).toBe(true)
    expect(hasValidAllocation([{ ...lines[0], amount: 99 }], 100)).toBe(false)
  })
})

describe('wealth withdrawals', () => {
  const line = (partial: Partial<WealthAllocationLine> = {}): WealthAllocationLine => ({ pillar: 'savings', purpose: 'free', amount: 0, order: 0, ...partial })

  it('sums the absolute value of negative lines', () => {
    expect(withdrawalTotal([
      line({ purpose: 'goal', goalId: 'one', amount: -70 }),
      line({ amount: -30, order: 1 }),
    ])).toBe(100)
    expect(withdrawalTotal([line({ amount: 0 })])).toBe(0)
  })

  it('validates a full withdrawal split across goals and free', () => {
    const lines = [
      line({ purpose: 'goal', goalId: 'one', amount: -70 }),
      line({ amount: -30, order: 1 }),
    ]
    expect(hasValidWithdrawalAllocation(lines, 100)).toBe(true)
    expect(hasValidWithdrawalAllocation(lines, 99)).toBe(false)
    expect(hasValidWithdrawalAllocation([line({ amount: 70 })], 70)).toBe(false)
    expect(hasValidWithdrawalAllocation([], 100)).toBe(false)
    expect(hasValidWithdrawalAllocation([line({ amount: -100 })], 100)).toBe(true)
  })
})
