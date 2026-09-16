/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, vi } from 'vitest'

// Regression test for UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md §4,
// option B2a: `useSplitTransaction` read the parent `updatedAt` via a raw
// drizzle query because `transactionRepository.getById` returns a
// `TransactionRow` that intentionally omits `updatedAt`.
//
// The new `transactionRepository.getUpdatedAtByConvexId` is the sanctioned
// path for that single field. These tests pin the reason it exists:
// `getById` exposes no `updatedAt`, while `getUpdatedAtByConvexId` returns
// exactly that column (and throws when the transaction is missing).

// ─── Hoisted in-memory Drizzle-ish DB ───────────────────────────────────────
// Same approach as transactionDeleteCascade.test.ts: a fresh chainable DB is
// returned on every getDb() call but all chains read the same hoisted
// stores. Unlike the cascade fake, the base chain also implements `then` so
// `loadCategoryIdMap` (a bare `await db.select().from(...)` with no `.where`)
// resolves to rows.
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  return { tableNameByRef, stores }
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
  // Each select() starts an independent query object: `getById` issues two
  // queries in one Promise.all, so per-query state (not one shared ctx)
  // is required. Note the root itself must NOT be thenable — otherwise
  // `await getDb()` would assimilate it and resolve to rows instead of
  // the db.
  const makeQuery = () => {
    const ctx: { table: object | null; where: any } = {
      table: null,
      where: null,
    }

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
          resolve(rows())
        } catch (e) {
          reject(e)
        }
      },
    })

    const query: any = {
      from: (t: object) => {
        ctx.table = t
        ctx.where = null
        return query
      },
      where: (cond: any) => {
        ctx.where = cond
        return makeResult()
      },
      // Bare `await db.select().from(...)` (as in loadCategoryIdMap)
      // resolves to the filtered rows.
      then(resolve: (v?: unknown) => void, reject: (e?: unknown) => void) {
        try {
          resolve(rows())
        } catch (e) {
          reject(e)
        }
      },
    }
    return query
  }

  return {
    select: (..._args: unknown[]) => makeQuery(),
  }
}

// ─── Mocks ───
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(),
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
import { financeTransactions, financeCategories } from '@/lib/db/schema'

const TX_CONVEX_ID = 'convex-tx-1'
const UPDATED_AT = 1726300000000

function seed(): void {
  register('finance_transactions', financeTransactions)
  register('finance_categories', financeCategories)
  state.stores['finance_transactions'].set('local-tx-uuid', {
    id: 'local-tx-uuid',
    convexId: TX_CONVEX_ID,
    userId: 'user-1',
    accountId: 'acc-1',
    amount: 100,
    kind: 'expense',
    dayKey: '2026-09-01',
    occurredAt: 1,
    createdAt: 1,
    updatedAt: UPDATED_AT,
  })
}

describe('transactionRepository.getUpdatedAtByConvexId', () => {
  beforeEach(() => {
    seed()
  })

  it('returns the updatedAt column getById intentionally omits', async () => {
    const row = await transactionRepository.getById(TX_CONVEX_ID)
    expect(row).not.toBeNull()
    // The documented reason the hook could not use getById: the mapped
    // TransactionRow carries no updatedAt.
    expect(row).not.toHaveProperty('updatedAt')

    await expect(
      transactionRepository.getUpdatedAtByConvexId(TX_CONVEX_ID),
    ).resolves.toBe(UPDATED_AT)
  })

  it('throws when the transaction does not exist', async () => {
    await expect(
      transactionRepository.getUpdatedAtByConvexId('missing-id'),
    ).rejects.toThrow('Movimiento no encontrado')
  })
})
