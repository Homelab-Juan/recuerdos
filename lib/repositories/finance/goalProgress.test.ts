import { describe, expect, it } from 'vitest'
import { mergeGoalRealized } from './goalProgress'
import type { WealthAllocationLine } from '@/lib/types/wealth'

const line = (partial: Partial<WealthAllocationLine> = {}): WealthAllocationLine => ({ pillar: 'savings', purpose: 'goal', amount: 0, order: 0, ...partial })

describe('mergeGoalRealized', () => {
  it('counts each transaction exactly once, preferring legacy goalAllocations', () => {
    const legacy = new Map([['goal-a', 500]])
    const wealth = new Map<string, WealthAllocationLine[]>([
      ['tx-1', [line({ goalId: 'goal-a', amount: 300 })]],
      ['tx-2', [line({ goalId: 'goal-a', amount: 100 })]],
    ])
    // tx-1 has legacy goalAllocations → its wealth line must be skipped.
    expect(mergeGoalRealized(legacy, new Set(['tx-1']), wealth).get('goal-a')).toBe(600)
  })

  it('adds signed wealth lines for transactions without legacy allocations', () => {
    const wealth = new Map<string, WealthAllocationLine[]>([
      ['tx-1', [line({ goalId: 'goal-a', amount: 200 })]],
    ])
    expect(mergeGoalRealized(new Map(), new Set(), wealth).get('goal-a')).toBe(200)
  })

  it('reduces progress from a negative (withdrawal) line', () => {
    const wealth = new Map<string, WealthAllocationLine[]>([
      ['tx-1', [
        line({ goalId: 'goal-a', amount: 150 }),
        line({ goalId: 'goal-a', amount: -70, order: 1 }),
      ]],
    ])
    expect(mergeGoalRealized(new Map(), new Set(), wealth).get('goal-a')).toBe(80)
  })

  it('ignores non-goal lines', () => {
    const wealth = new Map<string, WealthAllocationLine[]>([
      ['tx-1', [
        line({ purpose: 'free', amount: -50 }),
        line({ purpose: 'fixed', amount: 30 }),
      ]],
    ])
    expect([...mergeGoalRealized(new Map(), new Set(), wealth).entries()]).toEqual([])
  })

  it('merges into the legacy map without mutating it', () => {
    const legacy = new Map([['goal-a', 10]])
    const wealth = new Map<string, WealthAllocationLine[]>([['tx-1', [line({ goalId: 'goal-b', amount: 5 })]]])
    const merged = mergeGoalRealized(legacy, new Set(), wealth)
    expect(merged.get('goal-a')).toBe(10)
    expect(merged.get('goal-b')).toBe(5)
    expect(legacy.size).toBe(1)
  })
})