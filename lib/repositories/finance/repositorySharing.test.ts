/// <reference types="vite/client" />

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, beforeEach, vi } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

// ─── In-memory Drizzle-ish DB ───

const TABLES = new Map<any, any[]>()

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond.type === 'eq') {
    return getRowValue(row, cond.colName) === cond.val
  }
  if (cond.type === 'ne') {
    return getRowValue(row, cond.colName) !== cond.val
  }
  if (cond.type === 'inArray') {
    const val = getRowValue(row, cond.colName)
    return cond.vals.includes(val)
  }
  if (cond.type === 'isNotNull') {
    return getRowValue(row, cond.colName) != null
  }
  if (cond.type === 'or') {
    return cond.conds.some((c: any) => evaluateCondition(row, c))
  }
  return true
}

function createFakeDb() {
  function buildQueryResult(table: any, conditions: any[]) {
    return {
      all: async () => {
        const rows = TABLES.get(table) ?? []
        return rows.filter((row) => evaluateCondition(row, conditions))
      },
      get: async () => {
        const rows = TABLES.get(table) ?? []
        return rows.find((row) => evaluateCondition(row, conditions))
      },
      then: (resolve: any, reject: any) =>
        buildQueryResult(table, conditions).all().then(resolve, reject),
    }
  }

  function queryBuilder(table?: any): any {
    return {
      select: () => queryBuilder(table),
      from: (t: any) => {
        const resultWithOrderBy = (conds: any[]) => ({
          ...buildQueryResult(t, conds),
          orderBy: () => buildQueryResult(t, conds),
        })
        return {
          where: (conds: any) => {
            const conditions = Array.isArray(conds) ? conds : [conds]
            return resultWithOrderBy(conditions)
          },
          then: (resolve: any, reject: any) =>
            Promise.resolve(TABLES.get(t) ?? []).then(resolve, reject),
        }
      },
      insert: () => queryBuilder(table),
      delete: () => queryBuilder(table),
      where: (conds: any) => {
        const conditions = Array.isArray(conds) ? conds : [conds]
        return buildQueryResult(table, conditions)
      },
      values: () => queryBuilder(table),
      orderBy: () => queryBuilder(table),
    }
  }

  return queryBuilder(undefined)
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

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
    inArray: (col: any, vals: any[]) => ({
      type: 'inArray',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      vals,
    }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    desc: (col: any) => col,
    sql: (strings: TemplateStringsArray, ...values: any[]) => {
      if (strings.some((s) => s.includes('IS NOT NULL'))) {
        return {
          type: 'isNotNull',
          colName: values[0] && typeof values[0] === 'object' && 'name' in values[0]
            ? values[0].name
            : String(values[0]),
        }
      }
      return { type: 'sql', strings, values }
    },
  }
})

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => 'test-gen-id'),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(),
}))

vi.mock('@/lib/kvStore', () => ({
  setStringItem: vi.fn(() => true),
  getStringItem: vi.fn(() => null),
  removeItem: vi.fn(() => true),
}))

// ─── Contract tests (source-level) ───

describe('categoryRepository: direct grant integration', () => {
  const src = read('lib/repositories/finance/categoryRepository.ts');

  it('imports getVisibleCategoryIds from grantRepository', () => {
    expect(src).toContain('getVisibleCategoryIds');
    expect(src).toContain("from './grantRepository'");
  });

  it('uses getVisibleCategoryIds in list()', () => {
    expect(src).toContain('getVisibleCategoryIds(userId)');
  });
});

describe('storeRepository: direct grant integration', () => {
  const src = read('lib/repositories/finance/storeRepository.ts');

  it('imports getVisibleStoreIds from grantRepository', () => {
    expect(src).toContain('getVisibleStoreIds');
    expect(src).toContain("from './grantRepository'");
  });

  it('uses getVisibleStoreIds in list()', () => {
    expect(src).toContain('getVisibleStoreIds(userId)');
  });
});

describe('budgetRepository: direct grant integration', () => {
  const src = read('lib/repositories/finance/budgetRepository.ts');

  it('imports getVisibleBudgetIds from grantRepository', () => {
    expect(src).toContain('getVisibleBudgetIds');
    expect(src).toContain("from './grantRepository'");
  });

  it('uses getVisibleBudgetIds in list()', () => {
    expect(src).toContain('getVisibleBudgetIds(userId)');
  });
});

// ─── Functional tests ───

describe('categoryRepository.list() with grants', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('returns owned + directly-shared categories via category-root grant', async () => {
    const { categoryRepository } = await import('./categoryRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    const now = Date.now()

    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-b',
        granteeId: 'user-a',
        domain: 'finance',
        resourceType: 'category',
        resourceId: 'cat-juegos',
        createdAt: now,
        updatedAt: now,
      },
    ])

    TABLES.set(financeTransactionsTable, [])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-a',
        name: 'Comida',
        convexId: 'cat-comida',
        createdAt: now,
        updatedAt: now,
        isSystem: false,
      },
      {
        id: 2,
        userId: 'user-b',
        name: 'Juegos',
        convexId: 'cat-juegos',
        createdAt: now,
        updatedAt: now,
        isSystem: false,
      },
      {
        id: 3,
        userId: 'user-b',
        name: 'Ropa',
        convexId: 'cat-ropa',
        createdAt: now,
        updatedAt: now,
        isSystem: false,
      },
    ])

    const result = await categoryRepository.list('user-a')
    const names = result.map((c: any) => c.name)
    expect(names).toContain('Comida')
    expect(names).toContain('Juegos')
  })

  it('returns only owned categories when no grants exist', async () => {
    const { categoryRepository } = await import('./categoryRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    const now = Date.now()

    TABLES.set(shareGrantsTable, [])
    TABLES.set(financeTransactionsTable, [])

    TABLES.set(financeCategoriesTable, [
      { id: 1, userId: 'user-a', name: 'Comida', convexId: 'cat-comida', createdAt: now, updatedAt: now, isSystem: false },
      { id: 2, userId: 'user-b', name: 'Juegos', convexId: 'cat-juegos', createdAt: now, updatedAt: now, isSystem: false },
    ])

    const result = await categoryRepository.list('user-a')
    const names = result.map((c: any) => c.name)
    expect(names).toEqual(['Comida'])
  })

  it('surfaces the parent category when only a child is used on a shared account', async () => {
    const { categoryRepository } = await import('./categoryRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    const now = Date.now()

    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-b',
        granteeId: 'user-a',
        domain: 'finance',
        resourceType: 'account',
        resourceId: 'acc-1',
        createdAt: now,
        updatedAt: now,
      },
    ])

    // Only the child (Comunidad) is referenced by the shared-account
    // transaction; the parent (Calderon) is a pure container linked via
    // parentIds. The list must still surface the parent so the budget
    // bubble/list can build the full tree path.
    TABLES.set(financeTransactionsTable, [
      {
        id: 1,
        userId: 'user-b',
        accountId: 'acc-1',
        categoryId: 'cat-comunidad',
        dayKey: '2026-01-15',
        amount: 10,
        isSplit: false,
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-b',
        name: 'Calderon',
        convexId: 'cat-calderon',
        parentIds: [],
        createdAt: now,
        updatedAt: now,
        isSystem: false,
      },
      {
        id: 2,
        userId: 'user-b',
        name: 'Comunidad',
        convexId: 'cat-comunidad',
        parentIds: ['cat-calderon'],
        createdAt: now,
        updatedAt: now,
        isSystem: false,
      },
    ])

    const result = await categoryRepository.list('user-a')
    const names = result.map((c: any) => c.name)
    expect(names).toContain('Comunidad')
    expect(names).toContain('Calderon')
  })
})

describe('storeRepository.list() with grants', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('returns owned + directly-shared stores via store-root grant', async () => {
    const { storeRepository } = await import('./storeRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeStoresTable = (await import('@/lib/db/schema')).financeStores
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    const now = Date.now()

    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-b',
        granteeId: 'user-a',
        domain: 'finance',
        resourceType: 'store',
        resourceId: 'store-mercadona',
        createdAt: now,
        updatedAt: now,
      },
    ])

    TABLES.set(financeTransactionsTable, [])

    TABLES.set(financeStoresTable, [
      {
        id: 1,
        userId: 'user-a',
        name: 'Carrefour',
        convexId: 'store-carrefour',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        userId: 'user-b',
        name: 'Mercadona',
        convexId: 'store-mercadona',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 3,
        userId: 'user-b',
        name: 'Aldi',
        convexId: 'store-aldi',
        createdAt: now,
        updatedAt: now,
      },
    ])

    const result = await storeRepository.list('user-a')
    const names = result.map((s: any) => s.name)
    expect(names).toContain('Carrefour')
    expect(names).toContain('Mercadona')
    expect(names).not.toContain('Aldi')
  })

  it('returns only owned stores when no grants exist', async () => {
    const { storeRepository } = await import('./storeRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeStoresTable = (await import('@/lib/db/schema')).financeStores
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    const now = Date.now()

    TABLES.set(shareGrantsTable, [])
    TABLES.set(financeTransactionsTable, [])

    TABLES.set(financeStoresTable, [
      { id: 1, userId: 'user-a', name: 'Carrefour', convexId: 'store-carrefour', createdAt: now, updatedAt: now },
      { id: 2, userId: 'user-b', name: 'Mercadona', convexId: 'store-mercadona', createdAt: now, updatedAt: now },
    ])

    const result = await storeRepository.list('user-a')
    const names = result.map((s: any) => s.name)
    expect(names).toEqual(['Carrefour'])
  })
})

describe('budgetRepository.list() with grants', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('returns owned + directly-shared budgets via budget-root grant', async () => {
    const { budgetRepository } = await import('./budgetRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetsTable = (await import('@/lib/db/schema')).financeBudgets
    const now = Date.now()

    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-b',
        granteeId: 'user-a',
        domain: 'finance',
        resourceType: 'budget',
        resourceId: 'budget-viajes',
        createdAt: now,
        updatedAt: now,
      },
    ])

    TABLES.set(financeBudgetsTable, [
      {
        id: 1,
        userId: 'user-a',
        name: 'Casa',
        convexId: 'budget-casa',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        userId: 'user-b',
        name: 'Viajes',
        convexId: 'budget-viajes',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 3,
        userId: 'user-b',
        name: 'Ocio',
        convexId: 'budget-ocio',
        createdAt: now,
        updatedAt: now,
      },
    ])

    const result = await budgetRepository.list('user-a')
    const names = result.map((b: any) => b.name)
    expect(names).toContain('Casa')
    expect(names).toContain('Viajes')
    expect(names).not.toContain('Ocio')
  })

  it('returns only owned budgets when no grants exist', async () => {
    const { budgetRepository } = await import('./budgetRepository')
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetsTable = (await import('@/lib/db/schema')).financeBudgets
    const now = Date.now()

    TABLES.set(shareGrantsTable, [])
    TABLES.set(financeBudgetsTable, [
      {
        id: 1,
        userId: 'user-a',
        name: 'Casa',
        convexId: 'budget-casa',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        userId: 'user-b',
        name: 'Viajes',
        convexId: 'budget-viajes',
        createdAt: now,
        updatedAt: now,
      },
    ])

    const result = await budgetRepository.list('user-a')
    const names = result.map((b: any) => b.name)
    expect(names).toEqual(['Casa'])
  })
})
