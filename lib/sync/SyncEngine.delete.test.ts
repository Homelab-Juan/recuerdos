import { describe, expect, it, vi, beforeEach } from 'vitest'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import type { SyncChange } from './SyncProvider'
import { financeMonthlySummaries, financeTransactions } from '@/lib/db/schema'

// ─── Hoisted state: capture (table, where-cond) pairs that SyncEngine's
// delete branch passes to the driver, without executing real SQL. ───
const state = vi.hoisted(() => {
  const deletes: Array<{ table: unknown; cond: unknown }> = []
  let deleteChanges = 1
  return { deletes, get deleteChanges() { return deleteChanges }, set deleteChanges(value: number) { deleteChanges = value } }
})

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const db: any = {
      delete: (table: any) => ({
        where: (cond: any) => {
          state.deletes.push({ table, cond })
          return Promise.resolve({ changes: state.deleteChanges })
        },
      }),
    }
    return db
  }),
}))

import { SyncEngine } from './SyncEngine'

const dialect = new SQLiteSyncDialect()

/** Render the delete statement a real driver would execute for (table, cond). */
function renderDelete(table: unknown, cond: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql = dialect.buildDeleteQuery({
    table: table as any,
    where: cond as any,
    withList: [],
    returning: undefined,
  })
  return dialect.sqlToQuery(sql).sql
}

function deleteChange(
  tableName: string,
  recordId: string,
  payload: Record<string, unknown>,
): SyncChange {
  return {
    tableName,
    recordId,
    operation: 'delete',
    payload,
    clientId: 'test-client',
    clientTimestamp: Date.now(),
  }
}

describe('SyncEngine.applyPulledRecords: finance_monthly_summaries delete (Finding #2)', () => {
  beforeEach(() => {
    state.deletes.length = 0
    state.deleteChanges = 1
  })

  it('deletes a monthly summary row keyed by (userId, monthKey), not convexId', async () => {
    const engine = new SyncEngine({} as never)
    await (engine as any).applyPulledRecords([
      deleteChange('finance_monthly_summaries', 'unused-record-id', {
        userId: 'user-1',
        monthKey: '2026-01',
      }),
    ])

    expect(state.deletes).toHaveLength(1)
    expect(state.deletes[0].table).toBe(financeMonthlySummaries)

    const sql = renderDelete(state.deletes[0].table, state.deletes[0].cond)
    // Pre-fix the generic branch rendered `delete from ... where  = ?` — an
    // invalid statement (finance_monthly_summaries has no convex_id column).
    // Post-fix it matches the table's real local key.
    expect(sql).toContain('"finance_monthly_summaries"')
    expect(sql).toContain('"user_id"')
    expect(sql).toContain('"month_key"')
    expect(sql).not.toMatch(/where\s*=\s*\?/)
  })

  it('skips a monthly-summary delete whose payload lacks userId/monthKey (no throw, no invalid SQL)', async () => {
    const engine = new SyncEngine({} as never)
    // Tombstone deletes arrive with an empty payload (see convex/sync/index.ts
    // toSyncRow). Mirroring the insert/update special case, this must not
    // throw and must not emit a broken `WHERE = ?` delete.
    await (engine as any).applyPulledRecords([
      deleteChange('finance_monthly_summaries', 'unused-record-id', {}),
    ])

    expect(state.deletes).toHaveLength(0)
  })

  it('keeps the generic convexId delete for every other table (regression guard)', async () => {
    const engine = new SyncEngine({} as never)
    await (engine as any).applyPulledRecords([
      deleteChange('finance_transactions', 'convex-tx-1', {}),
    ])

    expect(state.deletes).toHaveLength(1)
    expect(state.deletes[0].table).toBe(financeTransactions)
    const sql = renderDelete(state.deletes[0].table, state.deletes[0].cond)
    expect(sql).toContain('"finance_transactions"')
    expect(sql).toContain('"convex_id"')
  })

  it('does not report a table change when a generic delete affects zero rows', async () => {
    state.deleteChanges = 0
    const engine = new SyncEngine({} as never)
    const changedTables = await (engine as any).applyPulledRecords([
      deleteChange('finance_transactions', 'missing-tx', {}),
    ])

    expect(changedTables.has('finance_transactions')).toBe(false)
  })

  it('does not report a table change when a monthly-summary delete affects zero rows', async () => {
    state.deleteChanges = 0
    const engine = new SyncEngine({} as never)
    const changedTables = await (engine as any).applyPulledRecords([
      deleteChange('finance_monthly_summaries', 'unused-record-id', {
        userId: 'user-1',
        monthKey: '2026-01',
      }),
    ])

    expect(changedTables.has('finance_monthly_summaries')).toBe(false)
  })
})
