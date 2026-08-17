import { describe, expect, it } from 'vitest'
import { buildWealthBudgetRows } from './wealthBudgetRows'

describe('buildWealthBudgetRows', () => {
  it('keeps fixed, goal, asset, and free rows separate', () => {
    const rows = buildWealthBudgetRows('investment', [{ transactionId: 'tx', monthKey: '2026-08', lines: [
      { pillar: 'investment', purpose: 'fixed', amount: 100, order: 0 },
      { pillar: 'investment', purpose: 'asset', assetId: 'a', amount: 50, order: 1 },
      { pillar: 'investment', purpose: 'free', amount: 20, order: 2 },
    ] }], { goals: {}, assets: { a: 'ETF' }, fixed: 'Fixed', free: 'Free' }, 100)
    expect(rows.map((row) => [row.name, row.planned, row.realized])).toEqual([['Fixed', 100, 100], ['ETF', 0, 50], ['Free', 0, 20]])
  })
})
