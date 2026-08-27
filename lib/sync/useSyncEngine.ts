import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { SyncEngine, setSyncEngine } from './SyncEngine'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { useAuthState } from '@/lib/auth'
import { ensureEncryptionKeyForUser } from './keyStore'
import { convexClient } from '@/lib/convex/client'
import { pruneSyncedQueue, pruneSyncLogs } from './prune'

export type SyncStatus = 'ok' | 'error' | 'initializing'

export function useSyncEngine(): { syncStatus: SyncStatus; syncInitError: Error | null } {
  const { isLoaded, isAuthenticated, userId } = useAuthState()
  const engineRef = useRef<SyncEngine | null>(null)
  const subRef = useRef<ReturnType<typeof AppState.addEventListener> | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('initializing')
  const [syncInitError, setSyncInitError] = useState<Error | null>(null)

  useEffect(() => {
    if (!isLoaded || !isAuthenticated || !userId) return

    let cancelled = false

    const uid: string = userId
    async function init() {
      await ensureEncryptionKeyForUser(uid, convexClient)
      if (cancelled) return

      const provider = new ConvexSyncProvider()
      const engine = new SyncEngine(provider)
      engineRef.current = engine
      setSyncEngine(engine)
      await engine.start(300_000)
      if (cancelled) {
        engine.stop()
        return
      }

      subRef.current = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return
        void pruneSyncedQueue().catch(() => {})
        void pruneSyncLogs().catch(() => {})
        void engine.sync('appstate')
      })

      void pruneSyncedQueue().catch(() => {})
      void pruneSyncLogs().catch(() => {})
    }

    void (async () => {
      try {
        setSyncStatus('initializing')
        await init()
        setSyncStatus('ok')
      } catch (err) {
        console.error('[sync] engine init failed:', err, { userId })
        setSyncInitError(err instanceof Error ? err : new Error(String(err)))
        try {
          await new Promise((r) => setTimeout(r, 3000))
          if (cancelled) return
          await init()
          setSyncStatus('ok')
          setSyncInitError(null)
        } catch (err2) {
          console.error('[sync] engine init retry failed:', err2, { userId })
          setSyncInitError(err2 instanceof Error ? err2 : new Error(String(err2)))
          setSyncStatus('error')
        }
      }
    })()

    return () => {
      cancelled = true
      subRef.current?.remove()
      subRef.current = null
      if (engineRef.current) {
        engineRef.current.stop()
        engineRef.current = null
      }
    }
  }, [isLoaded, isAuthenticated, userId])

  return { syncStatus, syncInitError }
}
