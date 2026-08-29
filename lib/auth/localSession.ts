import { getItem, removeItem, setItem } from '@/lib/kvStore'
import type { UserId } from '@/lib/types/branded'

export type CachedSession = {
  userId: UserId
  verifiedAt: number
  sessionGeneration: string
}

const CACHE_KEY = 'local-session-scope'

function newGeneration(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isCachedSession(value: unknown): value is CachedSession {
  if (!value || typeof value !== 'object') return false
  const session = value as Record<string, unknown>
  return typeof session.userId === 'string' &&
    typeof session.verifiedAt === 'number' &&
    typeof session.sessionGeneration === 'string'
}

export const localSessionStore = {
  readCachedSession(): CachedSession | null {
    const value = getItem<unknown>(CACHE_KEY)
    return isCachedSession(value) ? value : null
  },
  writeVerifiedSession(userId: UserId): CachedSession {
    const session: CachedSession = { userId, verifiedAt: Date.now(), sessionGeneration: newGeneration() }
    setItem(CACHE_KEY, session)
    return session
  },
  clearCachedSession(): void {
    removeItem(CACHE_KEY)
  },
}
