/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, vi } from 'vitest'

// Regression test: deleteTransaction cascade must enqueue allocation deletes
// with the resolved Convex `_id`, not the raw local text PK.
//
// Local `finance_wealth_allocations.id` keeps the client UUID forever — the
// push write-back only patches `convex_id` (SyncEngine.ts). The server delete
// branch does `ctx.db.get("finance_wealth_allocations", recordId)` and rejects
// on miss (convex/sync/applyChanges.ts), so enqueueing the raw local id
// orphans the server allocation row. Same `convexId ?? id` pattern already
// used for the transaction row itself in deleteTransaction.

// ─── Hoisted in-memory Drizzle-ish DB + enqueue capture ─────────────────────
// Same approach as loanLifecycleDelete.test.ts: a fresh chainable DB is
// returned on every getDb() call but all chains read/write the same hoisted
// stores. `then` resolves filtered rows for selects (deleteTransaction awaits
// the allocation select directly, without `.all()`/`.get()`).
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: Record<string, unknown>
  }> = []
  return { tableNameByRef, stores, enqueued }
})

function register(name: string, ref: object): void {
  state.tableNameByRef.set(ref, name)
  state.stores[name] = new Map()
}

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evalCond(row: Record<string, unknown>, cond: any): boolean {
  if (cond == null) return true
  if (Array.isArray(cond)) return cond.every((c) => evalCond(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  if (cond.type === 'or') return cond.conds.some((c: any) => evalCond(row, c))
  return true
}

function createFakeDb(): any {
  const ctx: {
    op: string | null
    table: object | null
    where: any
    setData: Record<string, unknown> | null
  } = { op: null, table: null, where: null, setData: null }

  const rows = () => {
    const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
    const store = state.stores[name]
    if (!store) return []
    return [...store.values()].filter((row) => evalCond(row, ctx.where))
  }

  const makeResult = () => ({
    orderBy: () => makeResult(),
    get: async () => rows()[0] ?? undefined,
    all: async () => rows(),
    then(resolve: (v?: unknown) => void, reject: (e?: unknown) => void) {
      try {
        const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
        const store = state.stores[name]
        if (store && ctx.op === 'delete') {
          for (const [k, row] of store.entries()) {
            if (evalCond(row, ctx.where)) store.delete(k)
          }
          resolve()
        } else {
          resolve(rows())
        }
      } catch (e) {
        reject(e)
      }
    },
  })

  const chain: any = {
    select: () => { ctx.op = 'select'; return chain },
    insert: (t: object) => { ctx.op = 'insert'; ctx.table = t; return chain },
    update: (t: object) => { ctx.op = 'update'; ctx.table = t; return chain },
    delete: (t: object) => { ctx.op = 'delete'; ctx.table = t; return chain },
    from: (t: object) => { ctx.table = t; ctx.where = null; return chain },
    values: (v: any) => {
      if (ctx.op === 'insert') {
        const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
        const store = state.stores[name]
        if (store) {
          for (const row of Array.isArray(v) ? v : [v]) {
            store.set((row.id ?? row.convexId) as string, { ...row })
          }
        }
      }
      return chain
    },
    set: (d: Record<string, unknown>) => { ctx.setData = d; return chain },
    where: (cond: any) => { ctx.where = cond; return makeResult() },
  }
  return chain
}

// ─── Mocks ───
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push({ ...opts })
  }),
}))

vi.mock('@/lib/repositories/finance/triggers', () => ({
  applyTransactionTriggers: vi.fn(),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  const colName = (col: any) =>
    col && typeof col === 'object' && 'name' in col ? col.name : String(col)
  return {
    ...actual,
    eq: (col: any, val: any) => ({ type: 'eq', colName: colName(col), val }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    desc: (col: any) => col,
    asc: (col: any) => col,
  }
})

// ─── Module under test ───
import { transactionRepository } from './transactionRepository'
import {
  financeTransactions,
  financeWealthAllocations,
  syncIdMap,
} from '@/lib/db/schema'

const USER = 'user-1'
const TX_LOCAL_ID = 'local-tx-uuid'
const TX_CONVEX_ID = 'convex-tx-1'
const ALLOC_LOCAL_ID = 'local-alloc-uuid'
const ALLOC_CONVEX_ID = 'convex-alloc-1'

function registerAll(): void {
  register('sync_id_map', syncIdMap)
  register('finance_transactions', financeTransactions)
  register('finance_wealth_allocations', financeWealthAllocations)
}

function seedPostPushWriteback(): void {
  // Post-push state: local `id` keeps the client UUID forever, `convex_id`
  // carries the server `_id` (SyncEngine push write-back).
  state.stores['finance_transactions'].set(TX_LOCAL_ID, {
    id: TX_LOCAL_ID,
    convexId: TX_CONVEX_ID,
    userId: USER,
    accountId: 'acc-1',
    amount: 100,
    kind: 'expense',
    dayKey: '2026-09-01',
    occurredAt: 1,
    createdAt: 1,
    updatedAt: 1,
  })
  state.stores['finance_wealth_allocations'].set(ALLOC_LOCAL_ID, {
    id: ALLOC_LOCAL_ID,
    convexId: ALLOC_CONVEX_ID,
    userId: USER,
    transactionId: TX_CONVEX_ID,
    pillar: 'savings',
    purpose: 'fixed',
    amount: 25,
    order: 0,
    createdAt: 1,
    updatedAt: 1,
  })
}

describe('transactionRepository.deleteTransaction allocation-cascade ids', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    seedPostPushWriteback()
  })

  it('enqueues the allocation delete with the resolved convexId, not the raw local id', async () => {
    await transactionRepository.deleteTransaction(TX_CONVEX_ID)
    const allocDelete = state.enqueued.find(
      (e) => e.tableName === 'finance_wealth_allocations' && e.operation === 'delete',
    )
    expect(allocDelete).toBeDefined()
    expect(allocDelete!.recordId).toBe(ALLOC_CONVEX_ID)
    expect(allocDelete!.payload.id).toBe(ALLOC_CONVEX_ID)
    expect(allocDelete!.recordId).not.toBe(ALLOC_LOCAL_ID)
  })

  it('falls back to the local id for an allocation that never synced (no convexId)', async () => {
    state.stores['finance_wealth_allocations'].set('local-only', {
      id: 'local-only',
      convexId: null,
      userId: USER,
      transactionId: TX_CONVEX_ID,
      pillar: 'savings',
      purpose: 'fixed',
      amount: 10,
      order: 1,
      createdAt: 1,
      updatedAt: 1,
    })
    await transactionRepository.deleteTransaction(TX_CONVEX_ID)
    const fallback = state.enqueued.find((e) => e.recordId === 'local-only')
    expect(fallback?.payload.id).toBe('local-only')
  })
})
