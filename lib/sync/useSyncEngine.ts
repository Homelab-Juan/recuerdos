import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { SyncEngine, setSyncEngine } from './SyncEngine'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { useAuthState } from '@/lib/auth'
import { ensureEncryptionKeyForUser } from './keyStore'
import { convexClient } from '@/lib/convex/client'
import { pruneSyncedQueue } from './prune'

export function useSyncEngine() {
  const { isLoaded, isAuthenticated, userId } = useAuthState()
  const engineRef = useRef<SyncEngine | null>(null)
  const subRef = useRef<ReturnType<typeof AppState.addEventListener> | null>(null)

  useEffect(() => {
    if (!isLoaded || !isAuthenticated || !userId) return

    let cancelled = false

    void (async () => {
      await ensureEncryptionKeyForUser(userId, convexClient)
      if (cancelled) return

      const provider = new ConvexSyncProvider()
      const engine = new SyncEngine(provider)
      engineRef.current = engine
      setSyncEngine(engine)
      engine.start(60_000)

      subRef.current = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return
        void pruneSyncedQueue().catch(() => {})
        void engine.sync()
      })

      void pruneSyncedQueue().catch(() => {})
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
}
