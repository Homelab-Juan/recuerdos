import { initializeDatabase } from '@/lib/db/migrate'
import { markPerformanceOnce, measurePerformanceOnce } from '@/lib/performance/diagnostics'

export type StartupStage = 'created' | 'first_frame' | 'db_ready' | 'auth_ready' | 'restore_ready' | 'sync_ready'
export type StartupSnapshot = {
  stage: StartupStage
  db: 'pending' | 'ready' | 'failed'
  auth: 'pending' | 'ready' | 'offline' | 'signed_out' | 'failed'
  restore: 'pending' | 'ready' | 'skipped' | 'failed'
  sync: 'pending' | 'ready' | 'offline' | 'failed'
}

let snapshot: StartupSnapshot = { stage: 'created', db: 'pending', auth: 'pending', restore: 'pending', sync: 'pending' }
let bootstrapPromise: Promise<void> | null = null
let firstFramePromise: Promise<void> | null = null
let resolveFirstFrame: (() => void) | null = null
let firstFrameReached = false
const listeners = new Set<() => void>()

function publish(): void { listeners.forEach((listener) => listener()) }
function setSnapshot(patch: Partial<StartupSnapshot>): void { snapshot = { ...snapshot, ...patch }; publish() }

export function startLocalBootstrap(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = initializeDatabase().then(() => {
      setSnapshot({ stage: 'db_ready', db: 'ready' })
    }).catch((error) => {
      setSnapshot({ db: 'failed' })
      throw error
    })
  }
  return bootstrapPromise
}

export function markFirstFrame(): void {
  if (firstFrameReached) return
  firstFrameReached = true
  if (snapshot.stage === 'created' || snapshot.stage === 'db_ready') setSnapshot({ stage: 'first_frame' })
  markPerformanceOnce('startup.first-frame')
  measurePerformanceOnce('startup.root-to-first-frame', 'startup.root-mounted', 'startup.first-frame')
  resolveFirstFrame?.()
  resolveFirstFrame = null
}

export function waitForFirstFrame(): Promise<void> {
  if (firstFrameReached) return Promise.resolve()
  if (!firstFramePromise) firstFramePromise = new Promise((resolve) => { resolveFirstFrame = resolve })
  return firstFramePromise
}

export function markAuthReady(status: StartupSnapshot['auth']): void {
  setSnapshot({ stage: 'auth_ready', auth: status })
  markPerformanceOnce('startup.auth-ready', { status })
  measurePerformanceOnce('startup.first-frame-to-auth-ready', 'startup.first-frame', 'startup.auth-ready')
}

export function markRestoreReady(status: StartupSnapshot['restore']): void {
  setSnapshot({ stage: status === 'failed' ? snapshot.stage : 'restore_ready', restore: status })
  markPerformanceOnce('startup.restore-ready', { status })
}

export function markSyncReady(status: StartupSnapshot['sync']): void {
  setSnapshot({ stage: status === 'failed' ? snapshot.stage : 'sync_ready', sync: status })
  markPerformanceOnce('startup.first-sync-complete', { status })
  measurePerformanceOnce('startup.first-frame-to-first-sync-complete', 'startup.first-frame', 'startup.first-sync-complete')
}

export function subscribeStartup(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener) }
export function getStartupSnapshot(): StartupSnapshot { return { ...snapshot } }
