import { and, eq, lt } from 'drizzle-orm'
import { syncQueue } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Removes rows where status='synced' AND createdAt is older than 30 days.
 * Returns the number of rows removed.
 *
 * Implementation note: counts first then deletes so the return value
 * is consistent across Drizzle drivers (some don't expose
 * `.run().changes`).
 */
export async function pruneSyncedQueue(): Promise<number> {
  const db = await getDb()
  const cutoff = Date.now() - THIRTY_DAYS_MS

  const candidates = await db
    .select({ id: syncQueue.id })
    .from(syncQueue)
    .where(
      and(
        eq(syncQueue.status, 'synced'),
        lt(syncQueue.createdAt, cutoff),
      ),
    )
    .all()

  if (candidates.length === 0) return 0

  await db
    .delete(syncQueue)
    .where(
      and(
        eq(syncQueue.status, 'synced'),
        lt(syncQueue.createdAt, cutoff),
      ),
    )
    .run()

  return candidates.length
}
