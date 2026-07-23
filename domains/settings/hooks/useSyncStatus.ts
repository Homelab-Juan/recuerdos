import { useState, useEffect, useCallback, useRef } from 'react'
import { getDb } from '@/lib/db/driver'
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { eq, asc, desc } from 'drizzle-orm'
import { getSyncEngine } from '@/lib/sync/SyncEngine'

export interface SyncStatus {
  pendingCount: number
  conflictCount: number
  lastSyncedAt: number | null
  /**
   * Milliseconds since the oldest `pending` row was enqueued, or
   * `null` when no rows are pending. Useful to detect a stuck queue:
   * `queueAge > 60_000` typically warrants a "sync taking longer than
   * expected" message.
   */
  queueAge: number | null
  /**
   * Wall-clock milliseconds of the last completed pull (from
   * `sync_meta.lastPulledAt`), or `null` if no successful pull has
   * happened on this device.
   */
  lastPulledAt: number | null
}

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
    queueAge: null,
    lastPulledAt: null,
  })
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const db = await getDb()
      const now = Date.now()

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

      // Read the oldest pending row to compute queue age.
      let queueAge: number | null = null
      if (pending.length > 0) {
        const oldestRows = await db
          .select()
          .from(syncQueue)
          .where(eq(syncQueue.status, 'pending'))
          .orderBy(asc(syncQueue.clientTimestamp))
          .limit(1)
          .all()
        if (oldestRows.length > 0) {
          queueAge = Math.max(0, now - oldestRows[0].clientTimestamp)
        }
      }

      // Read sync_meta.lastPulledAt.
      const metaRow = await db
        .select()
        .from(syncMeta)
        .where(eq(syncMeta.key, 'lastPulledAt'))
        .get()
      const lastPulledAt = metaRow ? parseInt(metaRow.value, 10) || null : null

      setStatus({
        pendingCount: pending.length,
        conflictCount: conflict.length,
        lastSyncedAt: lastSynced.length > 0 ? lastSynced[0].createdAt : null,
        queueAge,
        lastPulledAt,
      })
    } catch {
      // DB not ready yet — silently ignore (initial mount race)
    }
  }, [])

  useEffect(() => {
    refresh()
    timerRef.current = setInterval(refresh, 5000)

    // Refresh once when SyncEngine.isSyncing flips — gives immediate
    // feedback at the moment work starts/ends.
    const engine = getSyncEngine()
    let unsub: (() => void) | null = null
    let lastValue: boolean | undefined
    if (engine) {
      lastValue = engine.isSyncing
      unsub = engine.subscribeIsSyncing(() => {
        if (engine.isSyncing !== lastValue) {
          lastValue = engine.isSyncing
          void refresh()
        }
      })
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      unsub?.()
    }
  }, [refresh])

  return status
}
