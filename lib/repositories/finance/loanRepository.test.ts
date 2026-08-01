import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted state: table registration + in-memory stores ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: unknown
  }> = []
  let idCounter = 0
  return { tableNameByRef, stores, enqueued, idCounter }
})

function registerTable(name: string, ref: object): void {
  state.tableNameByRef.set(ref, name)
  state.stores[name] = new Map()
}

// ─── Mocks ───

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const db: any = {
      // Raw SQLite client used by SyncEngine.doPush to rewrite convex_id
      // after a successful push: `UPDATE <table> SET convex_id = ? WHERE convex_id = ?`.
      $client: {
        runAsync: async (sql: string, params: any[]) => {
          const m = sql.match(/^UPDATE\s+(\w+)/)
          const tableName = m?.[1]
          if (!tableName || !state.stores[tableName]) return { rowsAffected: 0 }
          const [convexId, clientUuid] = params
          const store = state.stores[tableName]
          for (const [key, row] of store.entries()) {
            if (row.convexId === clientUuid) store.set(key, { ...row, convexId })
          }
          return { rowsAffected: 1 }
        },
      },
      insert: (ref: object) => ({
        values: (v: Record<string, unknown>) => {
          const name = state.tableNameByRef.get(ref) as string
          const store = state.stores[name]
          const key = (v.id ?? v.convexId) as string
          store.set(key, { ...v })
          return Promise.resolve({ lastInsertRowid: 0, changes: 1 })
        },
      }),
    }
    return db
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => {
    state.idCounter += 1
    return `test-uuid-${state.idCounter}`
  }),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

// ─── Module under test ───
import { loanRepository } from './loanRepository'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
} from '@/lib/db/schema'

describe('loanRepository: local convexId on loan children (Finding #5)', () => {
  beforeEach(() => {
    registerTable('finance_loans', financeLoans)
    registerTable('finance_loan_rate_periods', financeLoanRatePeriods)
    registerTable('finance_loan_amortization_events', financeLoanAmortizationEvents)
    state.enqueued.length = 0
    state.idCounter = 0
  })

  it('sets convexId = client UUID on all three child insert sites', async () => {
    await loanRepository.create({
      userId: 'user-1',
      accountId: 'acc-1',
      name: 'Car loan',
      principal: 10000,
      startDate: '2026-01-01',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 5,
    })
    const loanRecordId = state.enqueued[0].recordId // test-uuid-1 (loan)
    expect(loanRecordId).toBe('test-uuid-1')

    await loanRepository.addRatePeriod(loanRecordId, {
      userId: 'user-1',
      startDate: '2026-07-01',
      rate: 6,
      origin: 'review',
    })

    await loanRepository.createAmortizationEvent({
      userId: 'user-1',
      loanId: loanRecordId,
      dayKey: '2026-08-15',
      amount: 2000,
      type: 'partial',
      strategy: 'reduce_installment',
      fee: { type: 'fixed', value: 50 },
    } as any)

    const rpInitial = state.stores['finance_loan_rate_periods'].get('test-uuid-2')
    const rpAdded = state.stores['finance_loan_rate_periods'].get('test-uuid-3')
    const ae = state.stores['finance_loan_amortization_events'].get('test-uuid-4')
    const loan = state.stores['finance_loans'].get('test-uuid-1')

    expect(loan.convexId).toBe('test-uuid-1')
    // Before the fix these were undefined/NULL — the push round-trip could not
    // match them via `UPDATE ... SET convex_id = ? WHERE convex_id = ?`.
    expect(rpInitial.convexId).toBe('test-uuid-2')
    expect(rpAdded.convexId).toBe('test-uuid-3')
    expect(ae.convexId).toBe('test-uuid-4')
  })

  it('simulated push round-trip rewrites child convexId to the server ID', async () => {
    await loanRepository.create({
      userId: 'user-1',
      accountId: 'acc-1',
      name: 'Car loan',
      principal: 10000,
      startDate: '2026-01-01',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 5,
    })
    const loanRecordId = state.enqueued[0].recordId // test-uuid-1

    await loanRepository.addRatePeriod(loanRecordId, {
      userId: 'user-1',
      startDate: '2026-07-01',
      rate: 6,
      origin: 'review',
    })

    await loanRepository.createAmortizationEvent({
      userId: 'user-1',
      loanId: loanRecordId,
      dayKey: '2026-08-15',
      amount: 2000,
      type: 'partial',
      strategy: 'reduce_installment',
      fee: { type: 'fixed', value: 50 },
    } as any)

    // Simulate the server accepting every queued insert and returning a real
    // Convex _id via insertIdMap, then run the exact SQL SyncEngine.doPush
    // executes to rewrite the local convex_id (lib/sync/SyncEngine.ts:358-388).
    const { getDb } = await import('@/lib/db/driver')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db: any = await getDb()
    let serverCounter = 0
    for (const q of state.enqueued) {
      const serverId = `convex-${++serverCounter}`
      await db.$client.runAsync(
        `UPDATE ${q.tableName} SET convex_id = ? WHERE convex_id = ?`,
        [serverId, q.recordId],
      )
    }

    // After the round-trip, child rows that were queued carry the real Convex _id.
    expect(state.stores['finance_loans'].get('test-uuid-1').convexId).toBe('convex-1')
    expect(state.stores['finance_loan_rate_periods'].get('test-uuid-3').convexId).toBe('convex-2')
    expect(
      state.stores['finance_loan_amortization_events'].get('test-uuid-4').convexId,
    ).toBe('convex-3')

    // The initial rate period created inside create() is NOT enqueued (it is a
    // purely local row), so it keeps the client UUID as convexId. It is still
    // non-null, which is what allows a future pull upsert to match on convexId.
    expect(state.stores['finance_loan_rate_periods'].get('test-uuid-2').convexId).toBe(
      'test-uuid-2',
    )
  })
})
