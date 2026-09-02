import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => {
  const enqueued: Array<Record<string, unknown>> = []
  const tables = new Map<any, any[]>()
  let idCounter = 0
  let genCounter = 0
  return { enqueued, tables, idCounter, genCounter }
})

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  const colName = (col: any) => (col && typeof col === 'object' && 'name' in col ? col.name : String(col))
  return {
    ...actual,
    eq: (col: any, val: any) => ({ type: 'eq', colName: colName(col), val }),
    ne: (col: any, val: any) => ({ type: 'ne', colName: colName(col), val }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    inArray: (col: any, vals: any[]) => ({ type: 'inArray', colName: colName(col), vals }),
    desc: (col: any) => col,
    asc: (col: any) => col,
    gte: (col: any, val: any) => ({ type: 'gte', colName: colName(col), val }),
    lte: (col: any, val: any) => ({ type: 'lte', colName: colName(col), val }),
    lt: (col: any, val: any) => ({ type: 'lt', colName: colName(col), val }),
    isNotNull: (col: any) => ({ type: 'isNotNull', colName: colName(col) }),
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
  generateId: vi.fn(() => `gen-${++state.genCounter}`),
}))

vi.mock('@/lib/sync/syncIdMap', () => ({
  resolveFkField: vi.fn(async (_table: string, value: unknown) => value),
}))

vi.mock('./grantRepository', () => ({
  getVisibleAccountIds: vi.fn(async () => []),
}))

vi.mock('./budgetRuleLinking', () => ({
  resolveOrCreateBudgetRule: vi.fn(async () => null),
  recomputeCategoryRuleAmount: vi.fn(async () => {}),
}))

vi.mock('./goalRepository', () => ({
  goalRepository: {
    update: vi.fn(async () => ({ queued: true })),
    deleteGoal: vi.fn(async () => ({ queued: true })),
  },
}))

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
      all: async () => (state.tables.get(table) ?? []).filter((row) => evaluateCondition(row, conditions)),
      get: async () => (state.tables.get(table) ?? []).find((row) => evaluateCondition(row, conditions)),
      then: (resolve: any, reject: any) => result.all().then(resolve, reject),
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
  }
}

import { recurringRepository } from './recurringRepository'
import { financeRecurring } from '@/lib/db/schema'
import { expectedOccurrencesInMonth } from '@/lib/finance/budgetMath'
import type { Recurring } from '@/lib/types/finance'

const USER = 'user-1'

function recurringRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  state.idCounter += 1
  return {
    id: state.idCounter,
    convexId: `row-${state.idCounter}`,
    userId: USER,
    accountId: 'acc-1',
    categoryId: 'cat-1',
    name: 'Item',
    amount: 100,
    kind: 'expense',
    frequency: 'yearly',
    dayOfMonth: 1,
    dayOfWeek: null,
    daysOfMonth: null,
    interval: null,
    monthOfYear: 7,
    weekendRule: null,
    hour: 0,
    activateFromDayKey: null,
    isActive: true,
    cycleStatus: null,
    cycleStartDayKey: null,
    cycleEndDayKey: null,
    closingTime: null,
    timezone: null,
    cycleLocale: null,
    creditAccountId: null,
    loanId: null,
    budgetRuleId: null,
    parentRecurringId: null,
    installmentPercent: null,
    createdAt: 1000,
    updatedAt: 1000,
    syncedAt: null,
    ...overrides,
  }
}

function createData(overrides: Partial<Recurring> = {}): Omit<Recurring, 'createdAt' | 'updatedAt'> {
  return {
    userId: USER as Recurring['userId'],
    accountId: 'acc-1' as Recurring['accountId'],
    categoryId: 'cat-1' as Recurring['categoryId'],
    name: 'Item',
    amount: 100,
    kind: 'expense' as Recurring['kind'],
    frequency: 'yearly' as Recurring['frequency'],
    dayOfMonth: 1,
    monthOfYear: 7,
    hour: 0,
    isActive: true,
    ...overrides,
  }
}

function clearState() {
  state.tables.clear()
  state.enqueued.length = 0
  state.genCounter = 0
  state.idCounter = 0
}

const source = readFileSync(resolve(__dirname, 'recurringRepository.ts'), 'utf8')

describe('recurringRepository.list', () => {
  it('excludes bookkeeping billing-cycle rows from user-facing recurring lists', () => {
    expect(source).toContain("ne(financeRecurring.kind, 'billing_cycle')")
  })
})

describe('recurringRepository installment split support', () => {
  it('maps split fields and exposes grouped provisioning/year projection paths', () => {
    expect(source).toContain('parentRecurringId: (row.parentRecurringId ?? undefined)')
    expect(source).toContain('installmentPercent: row.installmentPercent')
    expect(source).toContain('listProvisioningObligations')
    expect(source).toContain('getYearProjection')
    expect(source).toContain('expectedOccurrencesInMonth')
  })
})

describe('recurringRepository linked-goal sync', () => {
  it('propagates recurring changes to a linked "Ahorro para gasto" goal on update', () => {
    expect(source).toContain('await syncLinkedGoals(')
    expect(source).toContain('targetAmount: recurring.amount')
    expect(source).toContain('estimatedGoalDayKey: nextDue')
    expect(source).toContain('recurringId, recurring.id')
  })

  it('deletes a linked goal when its recurring is deleted', () => {
    expect(source).toContain('await deleteLinkedGoals(id)')
    expect(source).toContain('goalRepository.deleteGoal')
  })
})

describe('recurringRepository.listManual', () => {
  it('exports listManual on recurringRepository', () => {
    expect(source).toContain('listManual,')
  })

  it('filters active manual recurring rows', () => {
    expect(source).toContain("r.frequency === 'manual'")
  })

  it('excludes manual recurring items from findNextDueDates', () => {
    expect(source).toContain("if (r.frequency === 'manual')")
    expect(source).toContain('return [];')
  })
})

describe('recurringRepository installment split (behavioral)', () => {
  beforeEach(() => clearState())

  it('create rejects a split child whose parent is still an active posting row', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: true }),
    ])
    await expect(recurringRepository.create(createData({
      name: 'IBI July', amount: 126.82, isActive: true,
      parentRecurringId: 'parent-1' as Recurring['parentRecurringId'], installmentPercent: 63.16,
    }))).rejects.toThrow('parent_inactive_required')
    expect(state.tables.get(financeRecurring)).toHaveLength(1)
    expect(state.enqueued).toEqual([])
  })

  it('create rejects a split child whose amount disagrees with parent x percent', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: false }),
      recurringRow({ convexId: 'child-1', name: 'IBI July', amount: 126.82, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 63.16 }),
    ])
    await expect(recurringRepository.create(createData({
      name: 'IBI October', amount: 120, monthOfYear: 10, isActive: true,
      parentRecurringId: 'parent-1' as Recurring['parentRecurringId'], installmentPercent: 36.84,
    }))).rejects.toThrow('amount_mismatch')
    expect(state.tables.get(financeRecurring)).toHaveLength(2)
    expect(state.enqueued).toEqual([])
  })

  it('create accepts a valid split child, persists the parent link, and enqueues it', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: false }),
      recurringRow({ convexId: 'child-1', name: 'IBI July', amount: 126.82, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 63.16 }),
    ])
    const result = await recurringRepository.create(createData({
      name: 'IBI October', amount: 73.97, monthOfYear: 10, isActive: true,
      parentRecurringId: 'parent-1' as Recurring['parentRecurringId'], installmentPercent: 36.84,
    }))
    expect(result.queued).toBe(true)
    const rows = state.tables.get(financeRecurring)!
    expect(rows).toHaveLength(3)
    expect(rows[2]).toMatchObject({
      name: 'IBI October', amount: 73.97, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 36.84,
    })
    expect(state.enqueued).toHaveLength(1)
    expect(state.enqueued[0]).toMatchObject({ operation: 'insert', tableName: 'finance_recurring' })
    expect(state.enqueued[0].payload).toMatchObject({ parentRecurringId: 'parent-1', installmentPercent: 36.84, amount: 73.97 })
  })

  it('update keeps the split parent an inactive container and rejects child amount drift', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: false }),
      recurringRow({ convexId: 'child-1', name: 'IBI July', amount: 126.82, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 63.16 }),
    ])
    await expect(recurringRepository.update('parent-1' as never, { isActive: true })).rejects.toThrow('parent_inactive_required')
    expect(state.tables.get(financeRecurring)![0].isActive).toBe(false)
    expect(state.enqueued).toEqual([])
    await expect(recurringRepository.update('child-1' as never, { amount: 100 })).rejects.toThrow('amount_mismatch')
    expect(state.tables.get(financeRecurring)![1].amount).toBe(126.82)
    expect(state.enqueued).toEqual([])
  })

  it('listProvisioningObligations groups split children under the parent and keeps flat irregulars separate', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: false }),
      recurringRow({ convexId: 'child-1', name: 'IBI July', amount: 126.82, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 63.16 }),
      recurringRow({ convexId: 'child-2', name: 'IBI October', amount: 73.97, monthOfYear: 10, isActive: true, parentRecurringId: 'parent-1', installmentPercent: 36.84 }),
      recurringRow({ convexId: 'flat-1', name: 'Seguro coche', amount: 550, isActive: true }),
      recurringRow({ convexId: 'flat-2', name: 'Hipoteca', amount: 210, frequency: 'monthly', isActive: true }),
    ])
    const groups = await recurringRepository.listProvisioningObligations(USER)
    expect(groups).toHaveLength(2)
    const split = groups.find((group) => group.parent.id === 'parent-1')
    expect(split?.children.map((child) => child.id)).toEqual(['child-1', 'child-2'])
    expect(split?.children.map((child) => child.amount)).toEqual([126.82, 73.97])
    const flat = groups.find((group) => group.parent.id === 'flat-1')
    expect(flat?.children.map((child) => child.id)).toEqual(['flat-1'])
  })

  it('getYearProjection takes the split grid from the children, not the parent row', async () => {
    state.tables.set(financeRecurring, [
      recurringRow({ convexId: 'parent-1', name: 'IBI', amount: 200.79, isActive: false, dayOfMonth: 28 }),
      recurringRow({ convexId: 'child-1', name: 'IBI July', amount: 126.82, isActive: true, dayOfMonth: 28, parentRecurringId: 'parent-1', installmentPercent: 63.16 }),
      recurringRow({ convexId: 'child-2', name: 'IBI October', amount: 73.97, monthOfYear: 10, isActive: true, dayOfMonth: 28, parentRecurringId: 'parent-1', installmentPercent: 36.84 }),
    ])
    const today = new Date()
    const { byCategoryMonth, yearTotalByCategory } = await recurringRepository.getYearProjection(USER, today.getFullYear())
    const monthKey = today.toISOString().slice(0, 7)
    const occurrences = expectedOccurrencesInMonth({ frequency: 'yearly', dayOfMonth: 28 }, monthKey, today)
    const expected = (126.82 + 73.97) * occurrences
    expect(yearTotalByCategory['cat-1']).toBeCloseTo(expected, 2)
    if (expected > 0) {
      expect(byCategoryMonth['cat-1']?.[monthKey]).toBeCloseTo(expected, 2)
      expect(yearTotalByCategory['cat-1']).not.toBeCloseTo(2 * expected, 2)
    }
  })
})
