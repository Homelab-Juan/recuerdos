import { eq } from 'drizzle-orm'
import { syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

/**
 * Stages surfaced by `useRestore()` and consumed by `RestoreScreen`.
 *   - 'idle'      reserved for future preflight hooks
 *   - 'connecting' before the WebSocket / HTTPS connection opens
 *   - 'downloading' actively pulling from the cloud replica
 *   - 'finalizing'  applying rows locally; UI shows "almost done"
 *   - 'failed'      sync_engine dropped the restore; show Retry
 */
export type RestoreStage =
  | 'idle'
  | 'connecting'
  | 'downloading'
  | 'finalizing'
  | 'failed'

export type RestoreState = 'idle' | 'pending' | 'done' | 'failed'

const KEY = 'restoreState'

/**
 * Reads the current restore state. Returns 'idle' when the row is
 * missing (typical first-launch state) and defensively maps any
 * unrecognized string to 'idle'.
 */
export async function getRestoreState(): Promise<RestoreState> {
  const db = await getDb()
  const row = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, KEY))
    .get()
  if (!row) return 'idle'
  const value = row.value
  if (value === 'pending' || value === 'done' || value === 'failed') {
    return value
  }
  return 'idle'
}

/**
 * True when a full restore should run: we have a user but no 'done'
 * marker. The caller is responsible for having already checked
 * `userId !== null` through `useAuthState`.
 */
export async function needsRestore(): Promise<boolean> {
  const state = await getRestoreState()
  return state === 'idle' || state === 'pending' || state === 'failed'
}

async function setState(state: RestoreState): Promise<void> {
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, KEY))
    .get()
  if (existing) {
    await db.update(syncMeta).set({ value: state }).where(eq(syncMeta.key, KEY))
  } else {
    await db.insert(syncMeta).values({ key: KEY, value: state })
  }
}

export async function markRestorePending(): Promise<void> {
  await setState('pending')
}

export async function markRestoreDone(): Promise<void> {
  await setState('done')
}

export async function markRestoreFailed(): Promise<void> {
  await setState('failed')
}
