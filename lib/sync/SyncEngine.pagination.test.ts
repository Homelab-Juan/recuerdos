import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { PullResult, SyncChange, SyncProvider } from './SyncProvider'

// ─── Hoisted state: the sync_meta row SyncEngine.pull() reads/writes, plus
// every insert SyncEngine.applyPulledRecords performs, plus a WeakMap from
// Drizzle table reference → table name so the fake driver can identify them. ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const metaRow: { key: string; value: string } = { key: 'lastPulledAt', value: '0' }
  const inserts: Array<{ table: string; data: Record<string, unknown> }> = []
  return { tableNameByRef, metaRow, inserts }
})

// Mock the rebuild/bump side effects so the tests only exercise pull()'s
// page-loop control flow.
vi.mock('@/lib/repositories/finance/triggers', () => ({
  rebuildFinanceAccountBalances: vi.fn(),
  rebuildFinanceMonthlySummaries: vi.fn(),
}))

vi.mock('@/lib/repositories/writeCounter', () => ({
  bumpWriteCount: vi.fn(),
}))

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp: 'select' | 'insert' | 'update' | null = null
    let pendingTable: object | null = null
    let pendingSetData: Record<string, unknown> | null = null

    const chain: any = {
      select: () => { pendingOp = 'select'; return chain },
      from: (t: object) => { pendingTable = t; return chain },
      insert: (t: object) => { pendingOp = 'insert'; pendingTable = t; return chain },
      update: (t: object) => { pendingOp = 'update'; pendingTable = t; return chain },
      set: (d: Record<string, unknown>) => { pendingSetData = d; return chain },
      values: (v: any) => {
        if (pendingOp === 'insert') {
          const name = state.tableNameByRef.get(pendingTable as object) ?? 'unknown'
          if (name === 'sync_meta') {
            if (v.key === 'lastPulledAt') {
              state.metaRow.key = v.key
              state.metaRow.value = String(v.value)
            }
          } else if (name === 'finance_transactions') {
            state.inserts.push({ table: name, data: v })
          }
        }
        return chain
      },
      where: (cond: any) => {
        const isMetaSelect = cond.colName === 'key' && cond.val === 'lastPulledAt'
        const result: any = {
          get: async () => {
            if (pendingOp === 'select' && isMetaSelect) {
              return { ...state.metaRow }
            }
            return undefined
          },
          all: async () => [],
          then: async (resolve: () => void) => {
            if (pendingOp === 'update' && pendingSetData && isMetaSelect) {
              state.metaRow.value = String(pendingSetData.value)
            }
            resolve()
          },
        }
        return result
      },
    }
    return chain
  }),
}))

// Let SyncEngine's eq() calls resolve to { colName, val } so the fake driver
// can evaluate them.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (col: any, val: any) => {
      const colName = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
      return { colName, val }
    },
  }
})

import { syncMeta, financeTransactions } from '@/lib/db/schema'
import { SyncEngine } from './SyncEngine'

state.tableNameByRef.set(syncMeta as object, 'sync_meta')
state.tableNameByRef.set(financeTransactions as object, 'finance_transactions')

function txChange(serverTimestamp: number, recordId: string): SyncChange {
  return {
    tableName: 'finance_transactions',
    recordId,
    operation: 'insert',
    payload: {
      userId: 'user-1',
      accountId: 'account-1',
      amount: 10,
      kind: 'expense',
      occurredAt: serverTimestamp,
      dayKey: '2026-01-01',
      createdAt: serverTimestamp,
      updatedAt: serverTimestamp,
    },
    clientId: 'test-client',
    clientTimestamp: serverTimestamp,
  }
}

function page(
  changes: SyncChange[],
  timestamp: number,
  cursor: string | null,
  hasMore: boolean,
): PullResult {
  return { changes, timestamp, cursor, hasMore }
}

class FakeProvider implements SyncProvider {
  public calls: Array<{ since: number; cursor: string | undefined }> = []
  constructor(private readonly sequence: PullResult[]) {}

  async pull(since: number, cursor?: string): Promise<PullResult> {
    this.calls.push({ since, cursor })
    const next = this.sequence.shift()
    if (!next) throw new Error('unexpected provider.pull call')
    return next
  }

  push = vi.fn()
  subscribe = vi.fn(() => () => {})
  authenticate = vi.fn(async () => {})
  isOnline = vi.fn(() => true)
}

const STORED = '1000000'
const EFFECTIVE = 1_000_000 - 300_000

describe('SyncEngine.pull: multi-page drain (Finding #9 pagination, client side)', () => {
  beforeEach(() => {
    state.metaRow.key = 'lastPulledAt'
    state.metaRow.value = STORED
    state.inserts.length = 0
  })

  it('loops over every page and lands the full set locally', async () => {
    const provider = new FakeProvider([
      page([txChange(1_000_100, 'tx-1'), txChange(1_000_100, 'tx-2')], 1_000_100, 'page-1', true),
      page([txChange(1_000_100, 'tx-3'), txChange(1_000_100, 'tx-4')], 1_000_100, 'page-2', true),
      page([txChange(1_000_100, 'tx-5')], 1_000_100, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Three pull calls, each continuing from the previous page's cursor. The
    // `since` (watermark cursor) stays fixed across pages — the page cursor
    // ("how much of what's new fits in one response") is orthogonal.
    expect(provider.calls).toHaveLength(3)
    expect(provider.calls[0]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[1]).toEqual({ since: EFFECTIVE, cursor: 'page-1' })
    expect(provider.calls[2]).toEqual({ since: EFFECTIVE, cursor: 'page-2' })

    // All five changes from all three pages landed locally.
    expect(state.inserts).toHaveLength(5)
    expect(state.inserts.map((i) => i.data.convexId).sort()).toEqual(
      ['tx-1', 'tx-2', 'tx-3', 'tx-4', 'tx-5'],
    )

    // Cursor metadata advances to the last page's timestamp.
    expect(state.metaRow.value).toBe('1000100')
  })

  it('continues past empty pages using the returned cursor without advancing the watermark', async () => {
    const provider = new FakeProvider([
      page([], 1_900_000, 'page-1', true),
      page([txChange(1_000_100, 'tx-1')], 1_000_100, 'page-2', true),
      page([txChange(1_000_100, 'tx-2')], 1_000_100, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Page 1 is empty and was retried with the same cursor (call 2), and the
    // retry returned a non-empty page whose cursor ("page-2") drives the next
    // call. The empty page's own timestamp/cursor never advance the loop.
    expect(provider.calls).toHaveLength(3)
    expect(provider.calls[0]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[1]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[2]).toEqual({ since: EFFECTIVE, cursor: 'page-2' })

    expect(state.inserts).toHaveLength(2)
    expect(state.metaRow.value).toBe('1000100')
  })
})
