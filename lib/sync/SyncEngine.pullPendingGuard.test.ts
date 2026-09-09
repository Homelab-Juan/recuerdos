import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { PullResult, SyncChange, SyncProvider } from './SyncProvider'

// ─── Hoisted state: a miniature local DB (sync_meta kv, finance_transactions
// keyed by convexId, pending sync_queue rows) plus a log of applied writes. ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const meta = new Map<string, string>()
  const localTx = new Map<string, Record<string, unknown>>()
  const queue: Array<{ tableName: string; recordId: string; status: string }> = []
  const applied: Array<{ op: string; table: string; id: string }> = []
  return { tableNameByRef, meta, localTx, queue, applied }
})

vi.mock('@/lib/repositories/finance/triggers', () => ({
  rebuildFinanceAccountBalances: vi.fn(),
  rebuildFinanceMonthlySummaries: vi.fn(),
}))

vi.mock('@/lib/repositories/writeCounter', () => ({
  bumpWriteCount: vi.fn(),
}))

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const nameOf = (ref: object) => state.tableNameByRef.get(ref) ?? 'unknown'
    return {
      select: (_cols?: unknown) => ({
        from: (ref: object) => ({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          where: (cond: any) => ({
            get: async () => {
              const name = nameOf(ref)
              if (name === 'sync_meta') {
                const key = cond?.val
                const value = typeof key === 'string' ? state.meta.get(key) : undefined
                return value === undefined ? undefined : { key, value }
              }
              if (name === 'finance_transactions' && cond?.colName === 'convex_id') {
                const row = state.localTx.get(cond.val)
                return row ? { ...row } : undefined
              }
              return undefined
            },
            all: async () => {
              if (nameOf(ref) === 'sync_queue') {
                return state.queue
                  .filter((q) => q.status === 'pending')
                  .map((q) => ({ tableName: q.tableName, recordId: q.recordId }))
              }
              return []
            },
          }),
        }),
      }),
      insert: (ref: object) => ({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        values: async (v: any) => {
          const name = nameOf(ref)
          if (name === 'sync_meta' && v?.key) {
            state.meta.set(v.key, String(v.value))
          } else if (name === 'finance_transactions' && v?.convexId) {
            state.localTx.set(v.convexId, { ...v })
            state.applied.push({ op: 'insert', table: name, id: String(v.convexId) })
          }
          return { changes: 1 }
        },
      }),
      update: (ref: object) => ({
        set: (d: Record<string, unknown>) => ({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          where: async (cond: any) => {
            const name = nameOf(ref)
            if (
              name === 'sync_meta' &&
              cond?.colName === 'key' &&
              typeof cond?.val === 'string' &&
              d &&
              'value' in d
            ) {
              state.meta.set(cond.val, String((d as { value: unknown }).value))
            } else if (name === 'finance_transactions' && cond?.colName === 'convex_id') {
              const row = state.localTx.get(cond.val)
              if (row) {
                state.localTx.set(cond.val, { ...row, ...d })
                state.applied.push({ op: 'update', table: name, id: String(cond.val) })
              }
            }
            return { changes: 1 }
          },
        }),
      }),
      delete: (ref: object) => ({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        where: async (cond: any) => {
          const name = nameOf(ref)
          if (name === 'finance_transactions' && cond?.colName === 'convex_id') {
            const existed = state.localTx.delete(cond.val)
            if (existed) state.applied.push({ op: 'delete', table: name, id: String(cond.val) })
            return { changes: existed ? 1 : 0 }
          }
          return { changes: 0 }
        },
      }),
    }
  }),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    eq: (col: any, val: any) => {
      const colName = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
      return { colName, val }
    },
  }
})

import { syncMeta, syncQueue, financeTransactions } from '@/lib/db/schema'
import { SyncEngine } from './SyncEngine'
import { setSyncLogSink, type SyncLogRow } from './logger'

state.tableNameByRef.set(syncMeta as object, 'sync_meta')
state.tableNameByRef.set(syncQueue as object, 'sync_queue')
state.tableNameByRef.set(financeTransactions as object, 'finance_transactions')

const STORED = 10_000_000
const EFFECTIVE = STORED - 300_000

function txUpdate(recordId: string, amount: number, docUpdatedAt: number): SyncChange {
  return {
    tableName: 'finance_transactions',
    recordId,
    operation: 'update',
    payload: {
      userId: 'user-1',
      accountId: 'account-1',
      amount,
      kind: 'expense',
      occurredAt: docUpdatedAt,
      dayKey: '2026-01-01',
      createdAt: docUpdatedAt,
      updatedAt: docUpdatedAt,
    },
    clientId: 'test-client',
    // Post-fix server semantics: the provider stamps the document's own
    // updatedAt, so the cursor below is a document watermark, not query time.
    clientTimestamp: docUpdatedAt,
  }
}

function txInsert(recordId: string, amount: number, docUpdatedAt: number): SyncChange {
  return { ...txUpdate(recordId, amount, docUpdatedAt), operation: 'insert' }
}

function txDelete(recordId: string): SyncChange {
  return {
    tableName: 'finance_transactions',
    recordId,
    operation: 'delete',
    payload: {},
    clientId: 'test-client',
    clientTimestamp: 9_800_000,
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

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function seedLocalTx(convexId: string, amount: number): void {
  state.localTx.set(convexId, {
    id: 1,
    convexId,
    userId: 'user-1',
    accountId: 'account-1',
    amount,
    kind: 'expense',
    occurredAt: 9_700_000,
    dayKey: '2026-01-01',
  })
}

function seedPending(recordId: string): void {
  state.queue.push({ tableName: 'finance_transactions', recordId, status: 'pending' })
}

describe('SyncEngine.pull: pending-queue guard + document-watermark cursor (interaction)', () => {
  beforeEach(() => {
    state.meta.clear()
    state.meta.set('lastPulledAt', String(STORED))
    state.localTx.clear()
    state.queue.length = 0
    state.applied.length = 0
    setSyncLogSink(null)
  })

  it('one cycle: skips a pulled update for a pending edit, applies the rest, pins the cursor for retry, then recovers the undecryptable row', async () => {
    // Local edit (amount 111) still waiting in the outbox.
    seedLocalTx('cx-1', 111)
    seedPending('cx-1')

    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    // Page 1: server version of cx-1 (stale amount 100, doc time inside the
    // overlap window) + an unrelated new row cx-2. Cursor is a document
    // watermark (max doc updatedAt), not query time.
    // Page 2: provider-side decrypt skip — an undecryptable row with document
    // time 9_600_000 pins the timestamp to 9_599_999 so it is retried.
    // Run 2 (key arrived): the previously-undecryptable row cx-3 is delivered.
    // Its document time (9_600_000) sits below the original overlap floor
    // (9_700_000): a query-time cursor would have skipped it forever.
    const provider = new FakeProvider([
      page([txUpdate('cx-1', 100, 9_800_000), txInsert('cx-2', 50, 10_000_100)], 10_000_100, 'p1', true),
      page([], 9_599_999, null, false),
      page([txInsert('cx-3', 70, 9_600_000)], 9_600_000, null, false),
    ])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    // Bug A: the pending local edit survives the pull landing in the same cycle.
    expect(state.localTx.get('cx-1')?.amount).toBe(111)
    expect(state.applied.filter((a) => a.id === 'cx-1')).toHaveLength(0)
    // The pending outbox row is untouched — the next push still sends the edit.
    expect(state.queue).toHaveLength(1)
    expect(state.queue[0]).toMatchObject({ tableName: 'finance_transactions', recordId: 'cx-1' })

    // Unrelated rows still apply in the same cycle.
    expect(state.localTx.get('cx-2')?.amount).toBe(50)

    // Bug B (engine side): the ciphertext rewind is persisted so the skipped
    // row is retried instead of skipped — not advanced past it.
    expect(state.meta.get('lastPulledAt')).toBe('9599999')

    await flush()
    const skips = captured.filter((r) => r.event === 'apply_skipped_pending')
    expect(skips.length).toBeGreaterThanOrEqual(1)
    expect(skips[0].tableName).toBe('finance_transactions')

    // Key arrives: the next cycle re-fetches from below the skipped row's
    // document time and the row lands locally (no permanent skip).
    await (engine as any).pull()
    expect(provider.calls[2]).toEqual({ since: 9_599_999 - 300_000, cursor: undefined })
    expect(state.localTx.get('cx-3')?.amount).toBe(70)
    expect(state.meta.get('lastPulledAt')).toBe('9600000')
  })

  it('skips a pulled hard delete for a record with a pending update', async () => {
    // Local edit still waiting in the outbox; the server tombstone must not
    // remove the local row (which would then reject-and-park the edit).
    seedLocalTx('cx-9', 200)
    seedPending('cx-9')

    const provider = new FakeProvider([page([txDelete('cx-9')], 10_000_100, null, false)])
    const engine = new SyncEngine(provider)

    await (engine as any).pull()

    expect(state.localTx.get('cx-9')?.amount).toBe(200)
    expect(state.applied.filter((a) => a.id === 'cx-9')).toHaveLength(0)
    expect(state.queue).toHaveLength(1)
  })
})
