import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuthState } from '@/lib/auth'
import {
  getRestoreState,
  markRestoreDone,
  markRestoreFailed,
  markRestorePending,
  needsRestore,
  type RestoreStage,
} from '@/lib/sync/restoreState'
import { getSyncEngine, type SyncEngine } from '@/lib/sync/SyncEngine'

export interface RestoreController {
  status: 'idle' | 'pending' | 'done' | 'failed'
  stage: RestoreStage | null
  /** Manually re-trigger the restore (used by the Retry button). */
  retry: () => void
}

async function waitForEngine(
  maxRetries = 20,
  delayMs = 250,
): Promise<SyncEngine> {
  for (let i = 0; i < maxRetries; i++) {
    const engine = getSyncEngine()
    if (engine) return engine
    await new Promise((r) => setTimeout(r, delayMs))
  }
  throw new Error('SyncEngine not available')
}

async function runRestore(setStage: (s: RestoreStage) => void): Promise<void> {
  try {
    await markRestorePending()
    setStage('connecting')
    const engine = await waitForEngine()
    setStage('downloading')
    await engine.pullAll(setStage)
    await markRestoreDone()
    setStage('finalizing')
    // Tiny delay so the UI shows "almost done" briefly.
    await new Promise(r => setTimeout(r, 250))
  } catch (e) {
    console.error('[restore] failed to restore data:', e)
    await markRestoreFailed()
    setStage('failed')
    throw e
  }
}

export function useRestore(): RestoreController {
  const { isLoaded, isAuthenticated } = useAuthState()
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle')
  const [stage, setStage] = useState<RestoreStage | null>(null)
  const triggeredRef = useRef(false)

  // Initial detection
  useEffect(() => {
    if (!isLoaded || !isAuthenticated) return
    if (triggeredRef.current) return
    void (async () => {
      const current = await getRestoreState()
      const required = await needsRestore()
      if (!required) {
        setStatus('done')
        return
      }
      triggeredRef.current = true
      setStatus('pending')
      try {
        await runRestore(setStage)
        setStatus('done')
      } catch {
        setStatus('failed')
      }
    })()
  }, [isLoaded, isAuthenticated])

  const retry = useCallback(() => {
    triggeredRef.current = false
    setStatus('pending')
    void runRestore(setStage)
      .then(() => setStatus('done'))
      .catch(() => setStatus('failed'))
  }, [])

  return { status, stage, retry }
}
