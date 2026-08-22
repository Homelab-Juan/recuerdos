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
// cursor control flow.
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

describe('SyncEngine.pull: cursor overlap and empty-page retry (Phase A)', () => {
  beforeEach(() => {
    state.metaRow.key = 'lastPulledAt'
    state.metaRow.value = STORED
    state.inserts.length = 0
  })

  it('applies the 300_000 overlap once and recovers a near-cursor row', async () => {
    const provider = new FakeProvider([
      page([txChange(999_500, 'tx-1')], 999_500, 'terminal-cursor', false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Exactly one call, and it queried from the overlap start, never from the
    // stored cursor and never from a value below the overlap start.
    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0].since).toBe(EFFECTIVE)
    expect(provider.calls[0].since).not.toBe(1_000_000)
    expect(provider.calls[0].since).toBeGreaterThanOrEqual(EFFECTIVE)

    // A non-empty page advances the metadata to the page's own timestamp.
    expect(state.metaRow.value).toBe('999500')
    // The change reached the apply path exactly once.
    expect(state.inserts).toHaveLength(1)
    expect(state.inserts[0].table).toBe('finance_transactions')
  })

  it('recovers the empty-page race via a same-cursor retry', async () => {
    const provider = new FakeProvider([
      page([], 2_000_000, null, false),
      page([txChange(1_000_060, 'tx-race')], 1_000_060, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Two calls, both from the same overlap start and the same original page
    // cursor — the retry must not reuse the empty result's cursor or timestamp.
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[0]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[1]).toEqual({ since: EFFECTIVE, cursor: undefined })

    // Final cursor is the second (non-empty) page's timestamp, never the first
    // empty result's 2_000_000.
    expect(state.metaRow.value).toBe('1000060')

    // The transaction change was applied exactly once.
    expect(state.inserts).toHaveLength(1)
    expect(state.inserts[0].table).toBe('finance_transactions')
  })

  it('does not advance the cursor when both retry responses are empty', async () => {
    const provider = new FakeProvider([
      page([], 2_000_000, null, false),
      page([], 2_000_001, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Exactly two calls with the same original cursor.
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[0]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[1]).toEqual({ since: EFFECTIVE, cursor: undefined })

    // The stored cursor is untouched.
    expect(state.metaRow.value).toBe(STORED)
  })

  it('preserves the ciphertext rewind (empty page below the stored cursor)', async () => {
    const provider = new FakeProvider([
      page([], 899_999, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // A decoded-empty page with timestamp < storedSince is a rewind signal:
    // no retry, and the lower timestamp is persisted.
    expect(provider.calls).toHaveLength(1)
    expect(state.metaRow.value).toBe('899999')
  })

  it('lets a later non-empty page advance after an earlier empty page', async () => {
    const provider = new FakeProvider([
      page([], 1_900_000, 'page-1', true),
      page([], 1_900_001, 'page-2', true),
      page([txChange(1_000_100, 'tx-later')], 1_000_100, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Call 1 (initial cursor) → empty with hasMore → retried with the same
    // cursor (call 2), then the next page (call 3) uses the retry's returned
    // cursor "page-2". No infinite retry.
    expect(provider.calls).toHaveLength(3)
    expect(provider.calls[0]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[1]).toEqual({ since: EFFECTIVE, cursor: undefined })
    expect(provider.calls[2]).toEqual({ since: EFFECTIVE, cursor: 'page-2' })

    // The empty page did not write metadata; the later non-empty page did.
    expect(state.metaRow.value).toBe('1000100')
    expect(state.inserts).toHaveLength(1)
    expect(state.inserts[0].table).toBe('finance_transactions')
  })
})
