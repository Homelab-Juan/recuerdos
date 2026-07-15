import { useState, useEffect, useCallback, useRef } from 'react'
import { getDb } from '@/lib/db/driver'
import { syncQueue } from '@/lib/db/schema'
import { eq, desc } from 'drizzle-orm'

export interface SyncStatus {
  pendingCount: number
  conflictCount: number
  lastSyncedAt: number | null
}

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
  })
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const db = await getDb()
      const pending = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'pending'))
        .all()
      const conflict = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'conflict'))
        .all()
      const lastSynced = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'synced'))
        .orderBy(desc(syncQueue.createdAt))
        .limit(1)
        .all()

      setStatus({
        pendingCount: pending.length,
        conflictCount: conflict.length,
        lastSyncedAt: lastSynced.length > 0 ? lastSynced[0].createdAt : null,
      })
    } catch {
      // DB not ready yet — silently ignore
    }
  }, [])

  useEffect(() => {
    refresh()
    timerRef.current = setInterval(refresh, 5000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [refresh])

  return status
}
