import { describe, expect, it } from 'vitest'
import { buildPriorityWealthAllocation } from './wealthAllocationPriority'

describe('buildPriorityWealthAllocation', () => {
  const goals = [
    { id: 'one', suggestedMonthly: 50, remaining: 1000 },
    { id: 'two', suggestedMonthly: 30, remaining: 1000 },
  ]

  it('fills goals in order and sends the remainder to free', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['goal', 'free'], 40, goals)).toMatchObject([
      { purpose: 'goal', goalId: 'one', amount: 50 },
      { purpose: 'goal', goalId: 'two', amount: 30 },
      { purpose: 'free', amount: 20 },
    ])
  })

  it('respects the configured top-level priority', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['free', 'goal', 'fixed'], 40, goals)).toEqual([
      { pillar: 'savings', purpose: 'free', amount: 100, order: 0 },
    ])
  })

  it('caps a goal at its remaining target', () => {
    expect(buildPriorityWealthAllocation(100, 'savings', ['goal', 'free'], 0, [{ id: 'one', suggestedMonthly: 50, remaining: 20 }])).toMatchObject([
      { purpose: 'goal', goalId: 'one', amount: 20 },
      { purpose: 'free', amount: 80 },
    ])
  })
})
