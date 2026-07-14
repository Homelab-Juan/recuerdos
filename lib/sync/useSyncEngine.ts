import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { SyncEngine, setSyncEngine } from './SyncEngine'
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
    setSyncEngine(engine)
    engine.start(30_000)

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') engine.sync()
    })

    return () => {
      sub.remove()
      engine.stop()
      engineRef.current = null
    }
  }, [userId])
}
