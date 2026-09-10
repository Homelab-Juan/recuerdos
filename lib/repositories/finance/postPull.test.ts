import { beforeEach, describe, expect, it, vi } from 'vitest'
import { rebuildFinanceDerivedData } from './postPull'
import {
  rebuildFinanceAccountBalances,
  rebuildFinanceMonthlySummaries,
} from './triggers'

vi.mock('./triggers', () => ({
  rebuildFinanceAccountBalances: vi.fn(),
  rebuildFinanceMonthlySummaries: vi.fn(),
}))

describe('rebuildFinanceDerivedData', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does nothing when no finance transactions were pulled', async () => {
    const changedTables = new Set<string>(['finance_accounts'])
    await rebuildFinanceDerivedData({} as never, changedTables)
    expect(rebuildFinanceAccountBalances).not.toHaveBeenCalled()
    expect(rebuildFinanceMonthlySummaries).not.toHaveBeenCalled()
    expect(changedTables.has('finance_account_balances')).toBe(false)
    expect(changedTables.has('finance_monthly_summaries')).toBe(false)
  })

  it('rebuilds balances and summaries and marks both derived tables changed', async () => {
    const db = {} as never
    const changedTables = new Set<string>(['finance_transactions'])
    await rebuildFinanceDerivedData(db, changedTables)
    expect(rebuildFinanceAccountBalances).toHaveBeenCalledWith(db)
    expect(rebuildFinanceMonthlySummaries).toHaveBeenCalledWith(db)
    expect(changedTables.has('finance_account_balances')).toBe(true)
    expect(changedTables.has('finance_monthly_summaries')).toBe(true)
  })
})
