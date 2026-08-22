import { and, eq, inArray, lt } from 'drizzle-orm'
import { syncQueue, syncLogs } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

const INFO_DEBUG_LEVELS = ['info', 'debug'] as const
const WARN_ERROR_LEVELS = ['warn', 'error'] as const
const INFO_DEBUG_CAP = 5000
const WARN_ERROR_CAP = 500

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
    .select()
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

/**
 * Removes sync_logs rows per two-tier retention:
 *   - info/debug: older than 7 days OR beyond 5,000 rows
 *   - warn/error: older than 30 days OR beyond 500 rows
 * Returns the total number of rows removed. Never throws — prune is non-fatal.
 */
export async function pruneSyncLogs(): Promise<number> {
  try {
    const db = await getDb()
    const now = Date.now()

    let removed = 0
    removed += await pruneTier(
      db,
      INFO_DEBUG_LEVELS,
      now - SEVEN_DAYS_MS,
      INFO_DEBUG_CAP,
    )
    removed += await pruneTier(
      db,
      WARN_ERROR_LEVELS,
      now - THIRTY_DAYS_MS,
      WARN_ERROR_CAP,
    )
    return removed
  } catch {
    return 0
  }
}

async function pruneTier(
  db: Awaited<ReturnType<typeof getDb>>,
  levels: readonly string[],
  ageCutoff: number,
  cap: number,
): Promise<number> {
  let removed = 0

  // Age-based prune: count candidates, then delete the same set.
  const aged = await db
    .select()
    .from(syncLogs)
    .where(and(inArray(syncLogs.level, levels), lt(syncLogs.ts, ageCutoff)))
    .all()

  if (aged.length > 0) {
    await db
      .delete(syncLogs)
      .where(and(inArray(syncLogs.level, levels), lt(syncLogs.ts, ageCutoff)))
      .run()
    removed += aged.length
  }

  // Cap-based prune: count remaining rows; if over the cap, delete the oldest excess.
  const remaining = await db
    .select()
    .from(syncLogs)
    .where(inArray(syncLogs.level, levels))
    .all()

  if (remaining.length > cap) {
    const excess = remaining.length - cap
    const oldest = await db
      .select()
      .from(syncLogs)
      .where(inArray(syncLogs.level, levels))
      .orderBy(syncLogs.ts)
      .limit(excess)
      .all()

    if (oldest.length > 0) {
      const ids = oldest.map((r) => r.id)
      await db.delete(syncLogs).where(inArray(syncLogs.id, ids)).run()
      removed += ids.length
    }
  }

  return removed
}
