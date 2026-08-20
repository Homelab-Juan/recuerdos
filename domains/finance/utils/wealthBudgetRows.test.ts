import { describe, expect, it } from 'vitest'
import { buildWealthBudgetRows } from './wealthBudgetRows'

describe('buildWealthBudgetRows', () => {
  it('keeps fixed, goal, asset, and free rows separate', () => {
    const rows = buildWealthBudgetRows('investment', [{ transactionId: 'tx', monthKey: '2026-08', lines: [
      { pillar: 'investment', purpose: 'fixed', amount: 100, order: 0 },
      { pillar: 'investment', purpose: 'asset', assetId: 'a', amount: 50, order: 1 },
      { pillar: 'investment', purpose: 'free', amount: 20, order: 2 },
    ] }], { goals: {}, assets: { a: 'ETF' }, fixed: 'Fixed', free: 'Free', goal: 'Goal', asset: 'Asset' }, 100)
    expect(rows.map((row) => [row.name, row.planned, row.realized])).toEqual([['Fixed', 100, 100], ['ETF', 0, 50], ['Free', 0, 20]])
  })

  it('falls back to localized goal and asset labels for unknown targets', () => {
    const rows = buildWealthBudgetRows('savings', [{ transactionId: 'tx', monthKey: '2026-08', lines: [
      { pillar: 'savings', purpose: 'goal', goalId: 'unknown', amount: 10, order: 0 },
    ] }], { goals: {}, assets: {}, fixed: 'Fijo', free: 'Libre', goal: 'Meta', asset: 'Activo' }, 0)
    expect(rows[0].name).toBe('Meta')
  })

  it('uses planned goal pace for P and allocation lines for R', () => {
    const rows = buildWealthBudgetRows('savings', [{ transactionId: 'tx', monthKey: '2026-08', lines: [
      { pillar: 'savings', purpose: 'goal', goalId: 'goal-1', amount: 12, order: 0 },
    ] }], { goals: { 'goal-1': 'Seguro de coche' }, assets: {}, fixed: 'Fijo', free: 'Libre', goal: 'Meta', asset: 'Activo' }, 0, { 'goal-1': 50 })
    expect(rows).toContainEqual(expect.objectContaining({ name: 'Seguro de coche', planned: 50, realized: 12, targetId: 'goal-1' }))
  })

  it('adds a planned goal row even before the first allocation', () => {
    const rows = buildWealthBudgetRows('savings', [], { goals: { 'goal-1': 'Seguro de coche' }, assets: {}, fixed: 'Fijo', free: 'Libre', goal: 'Meta', asset: 'Activo' }, 0, { 'goal-1': 50 })
    expect(rows).toContainEqual(expect.objectContaining({ name: 'Seguro de coche', planned: 50, realized: 0, targetId: 'goal-1' }))
  })
})
