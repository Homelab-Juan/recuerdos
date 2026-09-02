import { describe, expect, it } from 'vitest'
import { buildPriorityWealthAllocation, DEFAULT_WEALTH_ALLOCATION_PRIORITY } from './wealthAllocationPriority'

describe('buildPriorityWealthAllocation', () => {
  const goals = [
    { id: 'one', suggestedMonthly: 50, remaining: 1000, purpose: 'goal' as const },
    { id: 'two', suggestedMonthly: 30, remaining: 1000, purpose: 'goal' as const },
  ]

  it('fills goals in order and sends the remainder to free', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['goal', 'free'], goals)).toMatchObject([
      { purpose: 'goal', goalId: 'one', amount: 50 },
      { purpose: 'goal', goalId: 'two', amount: 30 },
      { purpose: 'free', amount: 20 },
    ])
  })

  it('respects emergency_fund before expense_saving before goal (default priority)', () => {
    // Decision #4: the default order is unchanged (emergency first) and the
    // priority type carries no `provisioning` entry — provisioning reserves
    // are never an allocation source.
    expect(DEFAULT_WEALTH_ALLOCATION_PRIORITY[0]).toBe('emergency_fund')
    expect(DEFAULT_WEALTH_ALLOCATION_PRIORITY).not.toContain('provisioning' as never)

    const all = [
      { id: 'ef', suggestedMonthly: 40, remaining: 1000, purpose: 'emergency_fund' as const },
      { id: 'es', suggestedMonthly: 30, remaining: 1000, purpose: 'expense_saving' as const },
      { id: 'one', suggestedMonthly: 50, remaining: 1000, purpose: 'goal' as const },
    ]
    const lines = buildPriorityWealthAllocation(100, 'savings', DEFAULT_WEALTH_ALLOCATION_PRIORITY, all)
    expect(lines.slice(0, 3).map((l) => l.goalId)).toEqual(['ef', 'es', 'one'])
    expect(lines.map((l) => l.purpose)).toEqual(['emergency_fund', 'expense_saving', 'goal', 'free'])
  })

  it('places a free destination first when configured', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['free', 'goal'], goals)).toEqual([
      { pillar: 'savings', purpose: 'free', amount: 100, order: 0 },
    ])
  })

  it('caps a goal at its remaining target', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['goal', 'free'], [{ id: 'one', suggestedMonthly: 50, remaining: 20, purpose: 'goal' }])).toMatchObject([
      { purpose: 'goal', goalId: 'one', amount: 20 },
      { purpose: 'free', amount: 80 },
    ])
  })
})
