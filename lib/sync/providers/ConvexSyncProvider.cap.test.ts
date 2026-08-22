import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted state: per-test control of keyStore + crypto behavior. ───
const { keyState, decryptImpl } = vi.hoisted(() => ({
  keyState: { key: null as string | null },
  decryptImpl: vi.fn(async (_keyB64: string, _envelope: string) => 'plain'),
}))

vi.mock('react-native-get-random-values', () => ({ default: {} }))

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}))

vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    action: vi.fn(async () => ({ results: [], cursor: null, hasMore: false })),
    mutation: vi.fn(),
    watchQuery: vi.fn(),
    connectionState: vi.fn(() => ({ isWebSocketConnected: true })),
  },
}))

vi.mock('../keyStore', () => ({
  loadEncryptionKey: vi.fn(async () => keyState.key),
}))

vi.mock('../crypto', () => ({
  payloadCrypto: { decrypt: decryptImpl },
}))

// Benign fake driver so the logger's persistence + client-id reads never throw.
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const query: any = {
      select: () => query,
      from: () => query,
      insert: () => query,
      update: () => query,
      delete: () => query,
      set: () => query,
      values: () => query,
      where: () => query,
      limit: () => query,
      get: async () => undefined,
      all: async () => [],
    }
    return query
  }),
}))

import { ConvexSyncProvider } from './ConvexSyncProvider'
import { convexClient } from '@/lib/convex/client'
import { setSyncLogSink, type SyncLogRow } from '../logger'

// isEnvelope requires exactly 3 dot-separated base64 parts.
const ENVELOPE = 'aGVsbG8.aGVsbG8.aGVsbG8'
const CAP = 50
const TOTAL = 60

function seedRows(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    tableName: 'finance_transactions',
    convexId: `tx-${i}`,
    payload: ENVELOPE,
    operation: 'insert' as const,
    serverTimestamp: 1000 + i,
  }))
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('ConvexSyncProvider pull per-record log cap', () => {
  beforeEach(() => {
    keyState.key = null
    decryptImpl.mockReset()
    setSyncLogSink(null)
    vi.mocked(convexClient.action).mockReset()
  })

  it('caps ciphertext_no_key warns at 50 and emits one warn aggregate with count 60', async () => {
    const results = seedRows(TOTAL)
    vi.mocked(convexClient.action).mockResolvedValue({ results, cursor: null, hasMore: false } as any)

    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    const provider = new ConvexSyncProvider()
    const pull = await provider.pull(0)
    await flush()

    const noKeyRows = captured.filter((r) => r.event === 'ciphertext_no_key')
    const aggregate = captured.filter((r) => r.event === 'ciphertext_no_key_aggregate')
    const decryptFailed = captured.filter((r) => r.event === 'payload_decrypt_failed')

    expect(noKeyRows.length).toBe(CAP)
    expect(noKeyRows.every((r) => r.level === 'warn')).toBe(true)
    expect(decryptFailed.length).toBe(0)
    expect(aggregate.length).toBe(1)
    expect(aggregate[0].level).toBe('warn')
    expect(JSON.parse(aggregate[0].data!)).toEqual({ count: TOTAL })

    // Rewind still works: timestamp does not advance past the earliest skipped row.
    expect(pull.timestamp).toBe(999)
    expect(pull.changes.length).toBe(0)
  })

  it('caps payload_decrypt_failed warns at 50 and emits one warn aggregate with count 60', async () => {
    keyState.key = 'aGtleQ=='
    decryptImpl.mockRejectedValue(new Error('decrypt boom'))
    const results = seedRows(TOTAL)
    vi.mocked(convexClient.action).mockResolvedValue({ results, cursor: null, hasMore: false } as any)

    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    const provider = new ConvexSyncProvider()
    const pull = await provider.pull(0)
    await flush()

    const decryptFailed = captured.filter((r) => r.event === 'payload_decrypt_failed')
    const aggregate = captured.filter((r) => r.event === 'payload_decrypt_failed_aggregate')
    const noKeyRows = captured.filter((r) => r.event === 'ciphertext_no_key')

    expect(decryptFailed.length).toBe(CAP)
    expect(noKeyRows.length).toBe(0)
    expect(aggregate.length).toBe(1)
    expect(aggregate[0].level).toBe('warn')
    expect(JSON.parse(aggregate[0].data!)).toEqual({ count: TOTAL })

    expect(pull.timestamp).toBe(999)
    expect(pull.changes.length).toBe(0)
  })
})