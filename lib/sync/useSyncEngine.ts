import { useEffect, useRef } from 'react'
import { SyncEngine } from './SyncEngine'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { useCurrentUserId } from '@/lib/auth/useCurrentUserId'

export function useSyncEngine() {
  const userId = useCurrentUserId()
  const engineRef = useRef<SyncEngine | null>(null)

  useEffect(() => {
    if (!userId) return

    const provider = new ConvexSyncProvider()
    const engine = new SyncEngine(provider)
    engineRef.current = engine
    engine.start(30_000)

    return () => {
      engine.stop()
      engineRef.current = null
    }
  }, [userId])
}
