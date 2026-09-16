import { asc, desc, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { syncMeta, syncQueue } from '@/lib/db/schema'

export interface SyncMetrics {
  pendingCount: number
  conflictCount: number
  lastSyncedAt: number | null
  /**
   * Milliseconds since the oldest `pending` row was enqueued, or
   * `null` when no rows are pending.
   */
  queueAge: number | null
  /**
   * Wall-clock milliseconds of the last completed pull (from
   * `sync_meta.lastPulledAt`), or `null` if no successful pull has
   * happened on this device.
   */
  lastPulledAt: number | null
}

/**
 * Sanctioned read of sync-queue health metrics. Domain hooks (e.g.
 * `useSyncStatus`) must use this instead of raw `getDb()` reads of
 * `syncQueue`/`syncMeta` — those are sync-internal tables with no
 * repository by design (option B4a).
 */
export async function getSyncMetrics(): Promise<SyncMetrics> {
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

  const metaRow = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'lastPulledAt'))
    .get()
  const lastPulledAt = metaRow ? parseInt(metaRow.value, 10) || null : null

  return {
    pendingCount: pending.length,
    conflictCount: conflict.length,
    lastSyncedAt: lastSynced.length > 0 ? lastSynced[0].createdAt : null,
    queueAge,
    lastPulledAt,
  }
}
