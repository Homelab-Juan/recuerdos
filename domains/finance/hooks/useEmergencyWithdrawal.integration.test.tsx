import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create } from 'react-test-renderer'
import { financeEmergencyFunds, financeEmergencyFundAllocations, financeWealthAllocations } from '@/lib/db/schema'
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { useEmergencyWithdrawal, type EmergencyWithdrawalInput } from './useEmergencyWithdrawal'

const state = vi.hoisted(() => ({
  enqueued: [] as Array<{ operation: string; tableName: string; recordId: string }>,
  tables: new Map<any, any[]>(),
}))

vi.mock('drizzle-orm', () => ({
  eq: (col: any, val: any) => ({ type: 'eq', colName: col.name, val }),
  and: (...conditions: any[]) => conditions,
}))
vi.mock('@/lib/db/driver', () => ({ getDb: vi.fn(async () => createFakeDb()) }))
vi.mock('@/lib/sync/queue', () => ({ enqueueWrite: vi.fn(async (write: any) => state.enqueued.push(write)) }))
vi.mock('@/lib/sync/syncIdMap', () => ({ resolveFkField: vi.fn(async (_field: string, value: unknown) => value) }))
vi.mock('@/lib/sync/idGenerator', () => ({ generateId: vi.fn(() => 'generated-line') }))

function getValue(row: Record<string, unknown>, name: string): unknown {
  return name in row ? row[name] : row[name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())]
}

function matches(row: Record<string, unknown>, condition: any): boolean {
  if (Array.isArray(condition)) return condition.every((item) => matches(row, item))
  return condition.type !== 'eq' || getValue(row, condition.colName) === condition.val
}

function createFakeDb(): any {
  const query = (table: any, condition: any) => {
    const result = {
      all: async () => (state.tables.get(table) ?? []).filter((row) => matches(row, condition)),
      get: async () => (state.tables.get(table) ?? []).find((row) => matches(row, condition)),
    }
    return { ...result, then: (resolve: any, reject: any) => result.all().then(resolve, reject) }
  }
  return {
    select: () => ({ from: (table: any) => ({ where: (condition: any) => query(table, condition) }) }),
    insert: (table: any) => ({ values: (row: any) => {
      state.tables.set(table, [...(state.tables.get(table) ?? []), { ...row }])
      return { changes: 1 }
    } }),
    delete: (table: any) => ({ where: async (condition: any) => {
      state.tables.set(table, (state.tables.get(table) ?? []).filter((row) => !matches(row, condition)))
      return { changes: 1 }
    } }),
  }
}

function renderWithdraw(): (params: EmergencyWithdrawalInput) => Promise<unknown> {
  let withdraw!: (params: EmergencyWithdrawalInput) => Promise<unknown>
  function Harness() {
    withdraw = useEmergencyWithdrawal().withdraw
    return null
  }
  let root: ReturnType<typeof create> | undefined
  act(() => { root = create(<Harness />) })
  void root
  return withdraw
}

describe('useEmergencyWithdrawal integration contract', () => {
  beforeEach(() => {
    state.tables.clear()
    state.enqueued.length = 0
    vi.spyOn(transactionRepository, 'create').mockResolvedValue({ id: 'tx-withdrawal' } as never)
  })

  it('keeps the reserve plan book byte-identical and writes exactly one transaction and ledger line', async () => {
    state.tables.set(financeEmergencyFunds, [{ id: 'fund-1', totalAllocated: 850 }])
    const allocationRows = [
      { id: 'reserve-row-1', userId: 'user-1', emergencyFundId: 'fund-1', accountId: 'account-1', amount: 500 },
      { id: 'reserve-row-2', userId: 'user-1', emergencyFundId: 'fund-1', accountId: 'account-2', amount: 350 },
    ]
    state.tables.set(financeEmergencyFundAllocations, structuredClone(allocationRows))
    const fundSnapshot = structuredClone(state.tables.get(financeEmergencyFunds))
    const allocationSnapshot = structuredClone(state.tables.get(financeEmergencyFundAllocations))

    const withdraw = renderWithdraw()
    await withdraw({ userId: 'user-1', accountId: 'account-1', amount: 300, reason: 'Urgent repair', reserveId: 'fund-1', now: Date.parse('2026-01-15T12:00:00Z') })

    expect(state.tables.get(financeEmergencyFunds)).toEqual(fundSnapshot)
    expect(state.tables.get(financeEmergencyFundAllocations)).toEqual(allocationSnapshot)
    expect(transactionRepository.create).toHaveBeenCalledTimes(1)
    expect(transactionRepository.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 300, name: 'Urgent repair', accountId: 'account-1' }))
    expect(state.tables.get(financeWealthAllocations)).toEqual([expect.objectContaining({ transactionId: 'tx-withdrawal', purpose: 'reserve_withdrawal', amount: -300, reserveId: 'fund-1', recurringId: null })])
    expect(state.enqueued).toEqual([expect.objectContaining({ operation: 'insert', tableName: 'finance_wealth_allocations' })])
  })
})
