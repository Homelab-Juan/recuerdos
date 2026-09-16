import { useState, useEffect, useCallback, useRef } from 'react'
import { getSyncMetrics, getSyncEngine } from '@/lib/sync'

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
      setStatus(await getSyncMetrics())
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
