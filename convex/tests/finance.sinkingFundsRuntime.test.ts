/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { api } from '../_generated/api'
import schema from '../schema'

const modules = import.meta.glob(['../**/*.ts', '!../**/*.test.ts', '!../tests/**/*.ts'])
const makeChange = (tableName: string, recordId: string, operation: 'insert' | 'update' | 'delete', payload: Record<string, unknown>, clientTimestamp: number) => ({ tableName, recordId, operation, payload, clientId: 'runtime-test', clientTimestamp })

describe('sinking-fund authenticated persistence', () => {
  it('supports fund CRUD, funding serialization, ownership, tombstones, and retries', async () => {
    const t = convexTest({ schema, modules })
    const owner = await t.run((ctx) => ctx.db.insert('users', {}))
    const other = await t.run((ctx) => ctx.db.insert('users', {}))
    const now = Date.now()
    const account = await t.run((ctx) => ctx.db.insert('finance_accounts', { userId: owner, name: 'Cash', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }))
    const fundPayload = { userId: owner, name: 'Annual', amount: 1200, dueDate: '2026-12-31', cadence: 'annual', quotaMode: 'fixed', accountId: account, isActive: true, createdAt: now, updatedAt: now }
    const fundChange = makeChange('finance_sinking_funds', 'fund-client-id', 'insert', fundPayload, now)
    const first = await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [fundChange] })
    const retry = await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [fundChange] })
    expect(first.accepted).toEqual(['fund-client-id'])
    expect(retry.accepted).toEqual(['fund-client-id'])
    const fundId = first.insertIdMap['fund-client-id']
    expect(fundId).toBeDefined()
    const fundingPayload = { userId: owner, sinkingFundId: fundId, monthKey: '2026-01', fundedAmount: 100, createdAt: now, updatedAt: now }
    const funding = makeChange('finance_sinking_fund_funding', 'funding-client-id', 'insert', fundingPayload, now)
    const fundingResult = await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [funding] })
    await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [funding] })
    expect(await t.run((ctx) => ctx.db.query('finance_sinking_fund_funding').collect())).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query('finance_sinking_fund_funding').first())).toMatchObject({
      userId: owner, sinkingFundId: fundId, monthKey: '2026-01', fundedAmount: 100,
      createdAt: now, updatedAt: expect.any(Number),
    })
    const roundTrip = await t.run((ctx) => ctx.db.get('finance_sinking_funds', fundId as any))
    expect(roundTrip).toMatchObject({ name: 'Annual', amount: 1200, userId: owner })
    const update = makeChange('finance_sinking_funds', fundId, 'update', { name: 'Archived', isActive: false }, now + 1)
    await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [update] })
    expect(await t.run((ctx) => ctx.db.get('finance_sinking_funds', fundId as any))).toMatchObject({ name: 'Archived', isActive: false })
    const rejected = await t.withIdentity({ subject: other }).mutation(api.sync.index.applyChanges, { changes: [makeChange('finance_sinking_funds', fundId, 'delete', {}, now + 2)] })
    expect(rejected.rejected).toEqual([fundId])
    await t.withIdentity({ subject: owner }).mutation(api.sync.index.applyChanges, { changes: [makeChange('finance_sinking_funds', fundId, 'delete', {}, now + 3)] })
    expect(await t.run((ctx) => ctx.db.get('finance_sinking_funds', fundId as any))).toBeNull()
    expect(await t.run((ctx) => ctx.db.query('sync_deletions').collect())).toEqual(expect.arrayContaining([expect.objectContaining({ tableName: 'finance_sinking_funds', recordId: fundId, userId: owner })]))
  })
})
