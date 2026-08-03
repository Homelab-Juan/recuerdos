import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted variables for reference-based table identification ───
const { tableTypeMap } = vi.hoisted(() => ({
  tableTypeMap: new WeakMap<object, 'queue' | 'meta'>(),
}))

// ─── Mocks (all hoisted by vitest) ───

// 0. Mock react-native-get-random-values (uses require(), incompatible with edge-runtime)
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// 1. Mock SecureStore
const secureStorage = new Map<string, string>()
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => secureStorage.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => { secureStorage.set(key, value) }),
  deleteItemAsync: vi.fn(async (key: string) => { secureStorage.delete(key) }),
}))

// 2. Mock Convex Client
const cloudStore = new Map<string, any>()
vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    mutation: vi.fn(async (_fn: any, args: any) => {
      if (args && Array.isArray(args.changes)) {
        for (const c of args.changes) cloudStore.set(c.recordId, c)
        return { accepted: args.changes.map((c: any) => c.recordId), rejected: [] }
      }
      return 'AAECAwQFBgcICQoLDA0ODw=='
    }),
    action: vi.fn(async (_fn: any, _args: any) => {
      const results: Array<{
        tableName: string; convexId: string; payload: unknown; serverTimestamp: number
      }> = []
      for (const [recordId, c] of cloudStore.entries()) {
        results.push({ tableName: c.tableName, convexId: recordId, payload: c.payload, serverTimestamp: Date.now() })
      }
      return { results, cursor: null, hasMore: false }
    }),
    connectionState: vi.fn(() => ({ isWebSocketConnected: true })),
  },
}))

// 3. Mock SyncEngine — getSyncEngine returns null so enqueueWrite's auto-push is a no-op
vi.mock('./SyncEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./SyncEngine')>()
  return { ...actual, getSyncEngine: vi.fn(() => null) }
})

// 4. Mock Database Driver — in-memory Map store with Drizzle-like chainable API
const dbStore: { syncQueue: Map<string, any>; syncMeta: Map<string, any> } = {
  syncQueue: new Map(),
  syncMeta: new Map(),
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp: string | null = null
    let currentTableType: 'queue' | 'meta' | null = null
    let currentWhere: any = null
    let pendingData: Record<string, unknown> = {}

    function resolveTable(type: 'queue' | 'meta' | null) {
      return type === 'queue' ? dbStore.syncQueue : dbStore.syncMeta
    }

    function makeWhere() {
      const result: any = {
        get: async () => {
          if (pendingOp !== 'select') return undefined
          const tm = resolveTable(currentTableType)
          for (const row of tm.values()) {
            if (!currentWhere || row[currentWhere.colName] === currentWhere.val) return row
          }
          return undefined
        },
        all: async () => {
          const tm = resolveTable(currentTableType)
          const results: any[] = []
          for (const row of tm.values()) {
            if (!currentWhere || row[currentWhere.colName] === currentWhere.val) results.push(row)
          }
          return results
        },
        then(resolve: () => void) {
          if (pendingOp === 'update') {
            const tm = resolveTable(currentTableType)
            const cn = currentWhere?.colName; const cv = currentWhere?.val
            if (cn && cv !== undefined) {
              for (const [k, row] of tm.entries()) {
                if (row[cn] === cv) { tm.set(k, { ...row, ...pendingData }); break }
              }
            }
          }
          if (pendingOp === 'delete') {
            const tm = resolveTable(currentTableType)
            if (currentWhere?.colName && currentWhere?.val !== undefined) {
              for (const [k, row] of tm.entries()) {
                if (row[currentWhere.colName] === currentWhere.val) { tm.delete(k); break }
              }
            } else { tm.clear() }
          }
          resolve()
        },
      }
      return result
    }

    const chain: any = {
      select: () => { pendingOp = 'select'; return chain },
      from: (t: object) => { currentTableType = tableTypeMap.get(t) ?? null; return chain },
      insert: (t: object) => { pendingOp = 'insert'; currentTableType = tableTypeMap.get(t) ?? null; return chain },
      update: (t: object) => { pendingOp = 'update'; currentTableType = tableTypeMap.get(t) ?? null; return chain },
      delete: (t: object) => { pendingOp = 'delete'; currentTableType = tableTypeMap.get(t) ?? null; return chain },
      set: (d: Record<string, unknown>) => { pendingData = d; return chain },
      where: (cond: any) => { currentWhere = cond; return makeWhere() },
      values: (v: any) => {
        if (pendingOp === 'insert') {
          const tm = resolveTable(currentTableType)
          tm.set(v.id ?? v.key, v)
        }
        return chain
      },
    }
    return chain
  }),
}))

// 5. Mock drizzle-orm eq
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

// ─── Now import modules and register tables in the WeakMap ───
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { enqueueWrite } from './queue'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { convexClient } from '@/lib/convex/client'
import { ensureEncryptionKeyForUser, clearEncryptionKey } from './keyStore'

// Register table references so the mock can identify them
tableTypeMap.set(syncQueue as object, 'queue')
tableTypeMap.set(syncMeta as object, 'meta')

describe('encryption roundtrip', () => {
  beforeEach(async () => {
    dbStore.syncQueue.clear()
    dbStore.syncMeta.clear()
    cloudStore.clear()
    secureStorage.clear()
    await clearEncryptionKey()
  })

  it('enqueue → ciphertext on disk → push → pull → original payload', async () => {
    const original = { name: 'Coffee', amount: 350, kind: 'expense' }

    // Setup encryption key
    await ensureEncryptionKeyForUser('rt-user')

    // 1. enqueue (Task 13 path)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_transactions',
      recordId: 'rt-1',
      payload: original,
    })

    // 2. assert disk ciphertext
    const rows = Array.from(dbStore.syncQueue.values())
    expect(rows.length).toBe(1)
    expect(typeof rows[0].payload).toBe('string')
    expect(rows[0].payload as string).not.toContain('Coffee')
    expect((rows[0].payload as string).split('.').length).toBe(3)

    // 3. push via provider and assert cloud holds ciphertext
    const provider = new ConvexSyncProvider()
    const changes = rows.map((r) => ({
      tableName: r.tableName,
      recordId: r.recordId,
      operation: r.operation as 'insert' | 'update' | 'delete',
      payload: r.payload as Record<string, unknown>,
      clientId: r.clientId,
      clientTimestamp: r.clientTimestamp,
    }))
    await provider.push(changes)
    expect(cloudStore.get('rt-1')).toBeDefined()

    // 4. pull and assert the payload decrypts to original
    const pull = await provider.pull(0)
    expect(pull.changes.length).toBe(1)
    expect(pull.changes[0].payload).toEqual(original)
  })

  it('deferred 7-row batch: every row encrypted at insert, one push decrypts and sends all (Fix 27 cascade shape)', async () => {
    await ensureEncryptionKeyForUser('rt-user')

    // Mirrors Fix 27's deleteLoan cascade batch:
    // [rate_period, rate_period, amort, notif, tx-update, recurring, loan]
    // — 7 rows across 6 tables, all deferred into one push().
    const cascade: Array<{
      operation: 'insert' | 'update' | 'delete'
      tableName: string
      recordId: string
      payload: Record<string, unknown>
    }> = [
      { operation: 'delete', tableName: 'finance_loan_rate_periods', recordId: 'rp-1', payload: { id: 'rp-1' } },
      { operation: 'delete', tableName: 'finance_loan_rate_periods', recordId: 'rp-2', payload: { id: 'rp-2' } },
      { operation: 'delete', tableName: 'finance_loan_amortization_events', recordId: 'amort-1', payload: { id: 'amort-1' } },
      { operation: 'delete', tableName: 'finance_notifications', recordId: 'notif-1', payload: { id: 'notif-1' } },
      { operation: 'update', tableName: 'finance_transactions', recordId: 'tx-1', payload: { id: 'tx-1', loanId: null, name: 'Coffee', amount: 350 } },
      { operation: 'delete', tableName: 'finance_recurring', recordId: 'rec-1', payload: { id: 'rec-1' } },
      { operation: 'delete', tableName: 'finance_loans', recordId: 'loan-1', payload: { id: 'loan-1' } },
    ]

    for (const c of cascade) {
      await enqueueWrite({ ...c, deferPush: true })
    }

    // Every row is individually encrypted at insert time, regardless of the
    // deferred flush (deferPush defers only the push() call, not the insert).
    const rows = Array.from(dbStore.syncQueue.values())
    expect(rows.length).toBe(7)
    for (const row of rows) {
      expect(row.status).toBe('pending')
      expect(typeof row.payload).toBe('string')
      expect((row.payload as string).split('.').length).toBe(3) // iv.ct.tag
      expect(row.payload as string).not.toContain('Coffee') // no plaintext leak
    }

    // A single manual push() decrypts and sends the whole batch.
    const provider = new ConvexSyncProvider()
    const changes = rows.map((r) => ({
      tableName: r.tableName,
      recordId: r.recordId,
      operation: r.operation as 'insert' | 'update' | 'delete',
      payload: r.payload as Record<string, unknown>,
      clientId: r.clientId,
      clientTimestamp: r.clientTimestamp,
    }))
    await provider.push(changes)

    expect(cloudStore.size).toBe(7)
    expect(cloudStore.get('rp-1').payload).toEqual({ id: 'rp-1' })
    expect(cloudStore.get('rp-2').payload).toEqual({ id: 'rp-2' })
    expect(cloudStore.get('amort-1').payload).toEqual({ id: 'amort-1' })
    expect(cloudStore.get('notif-1').payload).toEqual({ id: 'notif-1' })
    // The null-carrying update round-trips through the batch intact.
    expect(cloudStore.get('tx-1').payload).toEqual({ id: 'tx-1', loanId: null, name: 'Coffee', amount: 350 })
    expect(cloudStore.get('rec-1').payload).toEqual({ id: 'rec-1' })
    expect(cloudStore.get('loan-1').payload).toEqual({ id: 'loan-1' })
  })

  it('explicit null fields survive the client encryption roundtrip (not undefined/missing/string)', async () => {
    await ensureEncryptionKeyForUser('rt-user')

    // Fix 27 §3.1 / Fix 26 §3 / Fix 28 §4.1 pattern: an update that clears an
    // optional FK. The client layer must NOT be where the null is lost — the
    // documented residual lives only at the server's cleanPayload.
    const original = { id: 'tx-9', loanId: null, name: 'Coffee', amount: 350 }
    await enqueueWrite({
      operation: 'update',
      tableName: 'finance_transactions',
      recordId: 'tx-9',
      payload: original,
      deferPush: true,
    })

    const rows = Array.from(dbStore.syncQueue.values())
    expect(rows.length).toBe(1)
    expect(rows[0].payload as string).not.toContain('Coffee')
    expect((rows[0].payload as string).split('.').length).toBe(3)

    const provider = new ConvexSyncProvider()
    const changes = rows.map((r) => ({
      tableName: r.tableName,
      recordId: r.recordId,
      operation: r.operation as 'insert' | 'update' | 'delete',
      payload: r.payload as Record<string, unknown>,
      clientId: r.clientId,
      clientTimestamp: r.clientTimestamp,
    }))
    await provider.push(changes)

    // What the mutation receives after decrypt + JSON.parse.
    const sent = cloudStore.get('tx-9').payload
    expect(Object.prototype.hasOwnProperty.call(sent, 'loanId')).toBe(true)
    expect(sent.loanId).toBeNull()
    expect(sent.name).toBe('Coffee')

    // Pull-side roundtrip keeps the null too.
    const pull = await provider.pull(0)
    const pulled = pull.changes.find((c) => c.recordId === 'tx-9')
    expect(pulled).toBeDefined()
    const pulledPayload = (pulled as NonNullable<typeof pulled>).payload as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(pulledPayload, 'loanId')).toBe(true)
    expect(pulledPayload.loanId).toBeNull()
  })

  it('a deferred batch that fails mid-flush stays encrypted at rest and retries the same rows (no re-encryption/corruption)', async () => {
    await ensureEncryptionKeyForUser('rt-user')

    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_transactions',
      recordId: 'rt-a',
      payload: { name: 'A', amount: 1 },
      deferPush: true,
    })
    await enqueueWrite({
      operation: 'update',
      tableName: 'finance_transactions',
      recordId: 'rt-b',
      payload: { name: 'B', amount: 2 },
      deferPush: true,
    })

    const rows = Array.from(dbStore.syncQueue.values())
    expect(rows.length).toBe(2)
    for (const row of rows) {
      expect(row.status).toBe('pending')
      expect((row.payload as string).split('.').length).toBe(3)
    }
    const envelopesAtRest = rows.map((r) => r.payload)

    const provider = new ConvexSyncProvider()
    const changes = rows.map((r) => ({
      tableName: r.tableName,
      recordId: r.recordId,
      operation: r.operation as 'insert' | 'update' | 'delete',
      payload: r.payload as Record<string, unknown>,
      clientId: r.clientId,
      clientTimestamp: r.clientTimestamp,
    }))

    // First flush dies mid-flight (network error). Rows stay 'pending' with
    // the identical encrypted envelopes — Fix 27's "all-or-nothing retry"
    // holds at the encryption layer, not just the queue-status layer.
    vi.mocked(convexClient.mutation).mockImplementationOnce(async () => {
      throw new Error('network')
    })
    await expect(provider.push(changes)).rejects.toThrow('network')

    const afterFail = Array.from(dbStore.syncQueue.values())
    expect(afterFail.map((r) => r.payload)).toEqual(envelopesAtRest)
    for (const row of afterFail) {
      expect(row.status).toBe('pending')
    }

    // Retry: the same envelopes are re-read and re-decrypted — never
    // re-encrypted or corrupted — and the whole batch lands.
    await provider.push(changes)
    expect(cloudStore.get('rt-a').payload).toEqual({ name: 'A', amount: 1 })
    expect(cloudStore.get('rt-b').payload).toEqual({ name: 'B', amount: 2 })

    const afterRetry = Array.from(dbStore.syncQueue.values())
    expect(afterRetry.map((r) => r.payload)).toEqual(envelopesAtRest)
  })
})
