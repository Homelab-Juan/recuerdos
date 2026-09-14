import fs from 'fs'
import path from 'path'
import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted state: in-memory fake DB + captured enqueueWrite calls ───────

const state = vi.hoisted(() => {
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: Record<string, unknown>
  }> = []
  const tables = new Map<any, any[]>()
  return { enqueued, tables }
})

// Drizzle operators are mocked so the query builders produce plain objects the
// in-memory fake DB can evaluate (same approach as emergencyFundRepository.test.ts).
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (col: any, val: any) => ({
      type: 'eq',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    ne: (col: any, val: any) => ({
      type: 'ne',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    inArray: (col: any, vals: any[]) => ({
      type: 'inArray',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      vals,
    }),
    desc: (col: any) => col,
    asc: (col: any) => col,
  }
})

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => `gen-${Date.now()}-${Math.random()}`),
}))

vi.mock('@/lib/sync/syncIdMap', () => ({
  resolveFkField: vi.fn(async (_field: string, value: unknown) => value),
}))

// ─── In-memory fake DB ─────────────────────────────────────────────────────

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  if (cond.type === 'ne') return getRowValue(row, cond.colName) !== cond.val
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName))
  if (cond.type === 'or') return cond.conds.some((c: any) => evaluateCondition(row, c))
  return true
}

function createFakeDb(): any {
  function buildQueryResult(table: any, conditions: any[]) {
    const result = {
      all: async () => {
        const rows = state.tables.get(table) ?? []
        return rows.filter((row) => evaluateCondition(row, conditions))
      },
      get: async () => {
        const rows = state.tables.get(table) ?? []
        return rows.find((row) => evaluateCondition(row, conditions))
      },
      then: (resolve: any, reject: any) =>
        result.all().then(resolve, reject),
    }
    return {
      ...result,
      orderBy: () => result,
    }
  }

  return {
    select: () => ({
      from: (table: any) => ({
        where: (cond: any) => buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
      }),
    }),
    insert: (table: any) => ({
      values: (v: Record<string, unknown>) => {
        const rows = state.tables.get(table) ?? []
        rows.push({ ...v })
        state.tables.set(table, rows)
        return { changes: 1 }
      },
    }),
    update: (table: any) => ({
      set: (v: Record<string, unknown>) => ({
        where: async (cond: any) => {
          const rows = state.tables.get(table) ?? []
          const conditions = Array.isArray(cond) ? cond : [cond]
          let changes = 0
          for (const row of rows) {
            if (evaluateCondition(row, conditions)) {
              Object.assign(row, { ...v })
              changes++
            }
          }
          return { changes }
        },
      }),
    }),
    delete: (table: any) => ({
      where: async (cond: any) => {
        const rows = state.tables.get(table) ?? []
        const conditions = Array.isArray(cond) ? cond : [cond]
        const kept = rows.filter((row) => !evaluateCondition(row, conditions))
        state.tables.set(table, kept)
        return { changes: rows.length - kept.length }
      },
    }),
  }
}

// ─── Module under test ──────────────────────────────────────────────────────

import { wealthRepository } from './wealthRepository'
import { financeWealthAllocations } from '@/lib/db/schema'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'wealthRepository.ts'), 'utf8')

const USER = 'user-1'
const OTHER = 'user-2'

function allocRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'line-1',
    userId: USER,
    transactionId: 'tx-1',
    pillar: 'savings',
    purpose: 'fixed',
    amount: 25,
    goalId: null,
    assetId: null,
    reserveId: null,
    recurringId: null,
    order: 0,
    createdAt: 100,
    updatedAt: 100,
    syncedAt: null,
    convexId: 'line-1',
    ...overrides,
  }
}

describe('wealth repository local-first contract', () => {
  it('writes groups, assets, and allocation lines through SQLite and sync queue', () => {
    expect(SOURCE).toContain('financeInvestmentGroups')
    expect(SOURCE).toContain('financeInvestmentAssets')
    expect(SOURCE).toContain('financeWealthAllocations')
    expect(SOURCE.match(/enqueueWrite\(/g)?.length).toBeGreaterThanOrEqual(4)
    expect(SOURCE).not.toContain("from 'convex/")
  })

  it('queues deletion of replaced allocation lines before inserting replacements', () => {
    expect(SOURCE).toMatch(/oldRows[\s\S]*operation: 'delete'[\s\S]*finance_wealth_allocations/)
  })
})

describe('wealth repository stable-id lookups after push write-back', () => {
  beforeEach(() => {
    state.tables.clear()
    state.enqueued.length = 0
  })

  // Regression test: text-PK wealth tables keep the client UUID in `id`
  // forever, while push write-back rewrites `convex_id` to the server _id.
  // Mutations keyed on convexId alone can no longer find a pushed row when
  // the caller holds the stable local id (the UI list reads row.id).
  async function createPushedAsset(): Promise<string> {
    const created = await wealthRepository.createAsset({
      userId: USER, name: 'TaskF asset', assetType: 'other', isActive: true,
    })
    const stableId = String(created.data.id)
    // Simulate SyncEngine push write-back: convex_id rewritten to server _id.
    const { eq: eqOp } = await import('drizzle-orm')
    const { financeInvestmentAssets } = await import('@/lib/db/schema')
    const db: any = await (await import('@/lib/db/driver')).getDb()
    await db.update(financeInvestmentAssets).set({ convexId: 'server-asset-1' }).where(eqOp(financeInvestmentAssets.convexId, stableId))
    return stableId
  }

  it('updateAsset finds the row by stable local id after convex_id was rewritten', async () => {
    const stableId = await createPushedAsset()
    const result = await wealthRepository.updateAsset(stableId as never, { isActive: false })
    expect(result.data.isActive).toBe(false)
  })

  it('deleteAsset finds the row by stable local id after convex_id was rewritten', async () => {
    const stableId = await createPushedAsset()
    const result = await wealthRepository.deleteAsset(stableId as never)
    expect(result.data.id).toBe(stableId)
  })
})

describe('wealth repository reserve ledger read (m0019)', () => {
  beforeEach(() => {
    state.tables.clear()
    state.enqueued.length = 0
    state.tables.set(financeWealthAllocations, [
      // In scope: reserve in the requested set + one of the three ledger purposes.
      allocRow({ id: 'line-a', reserveId: 'res-1', purpose: 'reserve_withdrawal', amount: -400, recurringId: 'rec-1' }),
      allocRow({ id: 'line-b', reserveId: 'res-2', purpose: 'provisioning_drawdown', amount: -126.82, recurringId: 'rec-2' }),
      allocRow({ id: 'line-c', reserveId: 'res-1', purpose: 'emergency_fund', amount: -50 }),
      // Out of scope: wrong purpose on an in-set reserve.
      allocRow({ id: 'line-d', reserveId: 'res-1', purpose: 'fixed', amount: 25 }),
      // Out of scope: reserve outside the requested set.
      allocRow({ id: 'line-e', reserveId: 'res-3', purpose: 'reserve_withdrawal', amount: -10 }),
      // Out of scope: another user's line on an in-set reserve.
      allocRow({ id: 'line-f', userId: OTHER, reserveId: 'res-1', purpose: 'reserve_withdrawal', amount: -5 }),
      // Out of scope: legacy line without any reserve reference.
      allocRow({ id: 'line-g', reserveId: null, purpose: 'emergency_fund', amount: -30 }),
    ])
  })

  it('returns only lines on the given reserves with the three ledger purposes', async () => {
    const lines = await wealthRepository.listReserveLedgerLines(USER, ['res-1', 'res-2'])
    expect(lines.map((l) => l.id).sort()).toEqual(['line-a', 'line-b', 'line-c', 'line-g'])
    const b = lines.find((l) => l.id === 'line-b')
    // `createdAt` rides along: the reserve-ledger replay orders events by it (ADR-05).
    expect(b).toEqual({
      id: 'line-b',
      transactionId: 'tx-1',
      pillar: 'savings',
      purpose: 'provisioning_drawdown',
      amount: -126.82,
      recurringId: 'rec-2',
      reserveId: 'res-2',
      order: 0,
      createdAt: 100,
    })
  })

  it('scopes by user: a user only sees their own lines on the given reserves', async () => {
    const lines = await wealthRepository.listReserveLedgerLines(OTHER, ['res-1'])
    expect(lines.map((l) => l.id)).toEqual(['line-f'])
  })

  it('returns an empty set for an empty reserve id list', async () => {
    expect(await wealthRepository.listReserveLedgerLines(USER, [])).toEqual([])
  })
})
