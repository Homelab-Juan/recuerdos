// lib/sync/keyStore.test.ts
import { describe, expect, it, beforeEach, vi } from 'vitest'

const { MOCK_SALT, ensureSyncSalt, getSyncSalt } = vi.hoisted(() => {
  const salt = 'AAECAwQFBgcICQoLDA0ODw=='
  return {
    MOCK_SALT: salt,
    ensureSyncSalt: vi.fn(async () => salt),
    getSyncSalt: vi.fn(async () => salt),
  }
})

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}))

vi.mock('@/convex/_generated/api', () => ({
  api: {
    users: {
      ensureSyncSalt,
      getSyncSalt,
    },
  },
}))

vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    mutation: vi.fn(async (fn: any) => fn()),
    query: vi.fn(async (fn: any) => fn()),
  },
}))

import { clearEncryptionKey, ensureEncryptionKeyForUser, loadEncryptionKey } from './keyStore'

describe('keyStore', () => {
  beforeEach(async () => {
    ensureSyncSalt.mockClear()
    getSyncSalt.mockClear()
    await clearEncryptionKey()
  })

  it('derives + caches a key', async () => {
    const key = await ensureEncryptionKeyForUser('user_a')
    expect(key.length).toBeGreaterThan(0)
    const cached = await loadEncryptionKey()
    expect(cached).toBe(key)
    expect(ensureSyncSalt).toHaveBeenCalledTimes(1)
  })

  it('produces the same key for the same userId across calls', async () => {
    const k1 = await ensureEncryptionKeyForUser('user_a')
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_a')
    expect(k1).toBe(k2)
  })

  it('produces different keys for different userIds', async () => {
    const k1 = await ensureEncryptionKeyForUser('user_a')
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_b')
    expect(k1).not.toBe(k2)
  })

  it('a second device with the same userId derives the identical key', async () => {
    const k1 = await ensureEncryptionKeyForUser('user_a')
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_a')
    expect(k1).toBe(k2)
  })
})
