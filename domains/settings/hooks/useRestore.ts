import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuthState } from '@/lib/auth'
import { hasLocalData } from '@/lib/db/localDataReadiness'
import {
  markRestoreDone,
  markRestoreFailed,
  markRestorePending,
  needsRestore,
  type RestoreStage,
} from '@/lib/sync/restoreState'
import { getSyncEngine, type SyncEngine } from '@/lib/sync/SyncEngine'
import { markRestoreReady, waitForFirstFrame } from '@/lib/startup/startupCoordinator'

export interface RestoreController {
  status: 'idle' | 'pending' | 'done' | 'failed'
  stage: RestoreStage | null
  /** Manually re-trigger the restore (used by the Retry button). */
  retry: () => void
  /** True once SQLite has data that can render the authenticated app. */
  localDataReady: 'checking' | 'ready' | 'empty' | 'error'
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

async function runRestore(
  userId: string,
  setStage: (s: RestoreStage) => void,
  isActive: () => boolean,
): Promise<void> {
  try {
    if (!isActive()) return
    await markRestorePending(userId)
    if (!isActive()) return
    const updateStage = (stage: RestoreStage) => {
      if (isActive()) setStage(stage)
    }
    updateStage('connecting')
    const engine = await waitForEngine()
    if (!isActive()) return
    updateStage('downloading')
    await engine.pullAll(updateStage)
    if (!isActive()) return
    await markRestoreDone(userId)
    if (!isActive()) return
    updateStage('finalizing')
    // Tiny delay so the UI shows "almost done" briefly.
    await new Promise(r => setTimeout(r, 250))
  } catch (e) {
    console.error('[restore] failed to restore data:', e)
    if (isActive()) {
      await markRestoreFailed(userId)
      if (isActive()) { setStage('failed'); markRestoreReady('failed') }
    }
    throw e
  }
}

export function useRestore(): RestoreController {
  const { isLoaded, isAuthenticated, userId } = useAuthState()
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle')
  const [stage, setStage] = useState<RestoreStage | null>(null)
  const [localDataReady, setLocalDataReady] = useState<RestoreController['localDataReady']>('checking')
  const triggeredRef = useRef(false)
  const restorePromiseRef = useRef<Promise<void> | null>(null)
  const activeUserRef = useRef(userId)
  const mountedRef = useRef(true)
  const operationGenerationRef = useRef(0)
  activeUserRef.current = userId

  // Initial detection
  useEffect(() => {
    let cancelled = false
    const generation = ++operationGenerationRef.current
    mountedRef.current = true
    // Every auth identity gets an independent preflight and operation guard.
    // Do this before the async preflight so a previous user's result cannot
    // suppress this user's check.
    triggeredRef.current = false
    restorePromiseRef.current = null
    setStage(null)
    setStatus('idle')
    setLocalDataReady('checking')
    const active = () => mountedRef.current && !cancelled && generation === operationGenerationRef.current && Boolean(userId) && isAuthenticated && activeUserRef.current === userId
    if (!isLoaded || !isAuthenticated) {
      return () => { cancelled = true; mountedRef.current = false }
    }
    if (!userId) return () => { cancelled = true; mountedRef.current = false }
    const initialPromise = (async () => {
      await waitForFirstFrame()
      let ready: boolean
      let required: boolean
      try {
        ready = await hasLocalData(userId)
        // Keep marker lookup inside the preflight guard: it reads SQLite too
        // and must fail the active operation rather than leaving it pending.
        required = !ready || await needsRestore(userId)
      } catch {
        if (active()) {
          setLocalDataReady('error')
          setStatus('failed')
          setStage('failed')
        }
        return
      }
      if (!active()) return
      setLocalDataReady(ready ? 'ready' : 'empty')
      // A completed marker must not suppress the fallback pull when the local
      // database is empty (for example after reinstall or data loss).
      if (!active()) return
      if (!required) {
        setStatus('done')
        markRestoreReady('skipped')
        return
      }
      triggeredRef.current = true
      setStatus('pending')
      try {
        // Keep the initial operation promise as the owner of the dedupe slot.
        // The restore promise itself must not replace it before preflight has
        // settled, otherwise the operation cleanup cannot release the slot.
        await runRestore(userId, setStage, active)
        if (active()) {
          // A successful empty pull is still a completed restore. Do not
          // re-block the shell by querying the empty database again.
          setLocalDataReady('ready')
          setStatus('done')
          markRestoreReady('ready')
        }
      } catch {
        if (active()) setStatus('failed')
      }
    })()
    void initialPromise.finally(() => {
      if (restorePromiseRef.current === initialPromise) restorePromiseRef.current = null
    })
    restorePromiseRef.current = initialPromise
    return () => {
      cancelled = true
      mountedRef.current = false
      if (generation === operationGenerationRef.current) {
        operationGenerationRef.current++
        restorePromiseRef.current = null
      }
    }
  }, [isLoaded, isAuthenticated, userId])

  const retry = useCallback(() => {
    if (!userId || restorePromiseRef.current) return
    const generation = operationGenerationRef.current
    const isRetryActive = () => mountedRef.current && generation === operationGenerationRef.current && Boolean(userId) && isAuthenticated && activeUserRef.current === userId
    triggeredRef.current = false
    setStatus('pending')
    const promise = runRestore(userId, setStage, isRetryActive)
    restorePromiseRef.current = promise
    void promise.then(() => {
        if (isRetryActive()) { setLocalDataReady('ready'); setStatus('done'); markRestoreReady('ready') }
    }).catch(() => { if (isRetryActive()) setStatus('failed') }).finally(() => {
      if (restorePromiseRef.current === promise) restorePromiseRef.current = null
    })
  }, [userId, isAuthenticated])

  return { status, stage, retry, localDataReady }
}
