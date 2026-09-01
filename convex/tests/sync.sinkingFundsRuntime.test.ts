/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { internal } from '../_generated/api'
import schema from '../schema'

const modules = import.meta.glob(['../**/*.ts', '!../**/*.test.ts', '!../tests/**/*.ts'])
describe('sinking-fund pull runtime', () => {
  it('honors real page boundaries, exclusive cursor progression, ownership, and tombstones', async () => {
    const t = convexTest({ schema, modules })
    const owner = await t.run((ctx) => ctx.db.insert('users', {}))
    const other = await t.run((ctx) => ctx.db.insert('users', {}))
    const now = Date.now()
    const account = await t.run((ctx) => ctx.db.insert('finance_accounts', { userId: owner, name: 'Cash', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }))
    const fund = await t.run((ctx) => ctx.db.insert('finance_sinking_funds', { userId: owner, name: 'Fund', amount: 500, dueDate: '2026-12-31', cadence: 'annual', quotaMode: 'fixed', accountId: account, isActive: true, createdAt: now, updatedAt: now + 2 }))
    const atCursor = await t.run((ctx) => ctx.db.insert('finance_sinking_funds', { userId: owner, name: 'At cursor', amount: 25, dueDate: '2026-12-31', cadence: 'annual', quotaMode: 'fixed', accountId: account, isActive: true, createdAt: now, updatedAt: now + 1 }))
    const beforeCursor = await t.run((ctx) => ctx.db.insert('finance_sinking_fund_funding', { userId: owner, sinkingFundId: fund, monthKey: '2025-12', fundedAmount: 40, createdAt: now, updatedAt: now }))
    const funding = await t.run((ctx) => ctx.db.insert('finance_sinking_fund_funding', { userId: owner, sinkingFundId: fund, monthKey: '2026-01', fundedAmount: 50, createdAt: now, updatedAt: now + 3 }))
    await t.run(async (ctx) => { await ctx.db.insert('finance_sinking_funds', { userId: other, name: 'Other', amount: 1, dueDate: '2026-12-31', cadence: 'annual', quotaMode: 'fixed', accountId: account, isActive: true, createdAt: now, updatedAt: now + 4 }); await ctx.db.insert('sync_deletions', { userId: owner, tableName: 'finance_sinking_funds', recordId: 'deleted-fund', deletedAt: now + 5 }) })
    const pull = async (cursor?: string | null) => t.withIdentity({ subject: owner }).query(internal.sync.index.getChangesSinceImpl, { since: now + 1, cursor, batchSize: 1 })
    let cursor: string | null = null
    const rows: Array<{ tableName: string; recordId: string; operation: string; payload: Record<string, unknown> }> = []
    for (let i = 0; i < 100; i++) { const page = await pull(cursor); rows.push(...page.results as typeof rows); if (!page.hasMore) break; expect(page.cursor).not.toBe(cursor); cursor = page.cursor }
    expect(rows.filter((row) => row.tableName.startsWith('finance_sinking'))).toEqual(expect.arrayContaining([expect.objectContaining({ recordId: fund, operation: 'insert' }), expect.objectContaining({ recordId: funding, operation: 'insert' })]))
    expect(rows.some((row) => row.recordId === atCursor)).toBe(false)
    expect(rows.some((row) => row.recordId === beforeCursor)).toBe(false)
    for (const row of rows.filter((row) => row.tableName.startsWith('finance_sinking'))) {
      if (row.operation !== 'delete') expect(row.payload).toEqual(expect.objectContaining({ userId: owner, createdAt: expect.any(Number), updatedAt: expect.any(Number) }))
    }
    expect(rows.filter((row) => row.operation !== 'delete').every((row) => row.payload.userId === owner)).toBe(true)
    expect(rows.some((row) => row.operation === 'delete' && row.recordId === 'deleted-fund')).toBe(true)
  })
})
