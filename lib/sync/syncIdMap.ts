import { and, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { syncIdMap } from '@/lib/db/schema'

// Strategy 16-A — persistent client-UUID → Convex `_id` map.
//
// `convex/sync/index.ts` `insertIdMap` only resolves client UUIDs → Convex
// `_id` for parents inserted in the *same* `applyChanges` batch. A child
// enqueued in a later push batch (or built after its parent already
// round-tripped) can carry a client UUID in an FK column that the server
// can no longer resolve.
//
// `sync_id_map` is written by the SyncEngine push write-back for every
// accepted insert — all tables, text-PK and convexId-keyed alike — and
// queried here when a repository builds a child FK at enqueue time:
//
//   const resolvedRoutineId = await resolveFkField('fitness_routines', routineId)
//
// If the parent has round-tripped, the durable `convexId` is returned; if
// not (parent created in the same session/batch and still unsynced), the
// raw client UUID is returned unchanged and the existing per-batch
// `insertIdMap` resolves it server-side.

/**
 * Resolve a parent's client UUID to its durable Convex `_id` via `sync_id_map`.
 * Returns the input value unchanged when there is no map entry (parent has not
 * round-tripped yet, or the value is already a real Convex `_id`), or when the
 * map lookup is unavailable (e.g. an old database or a test double) — the
 * caller keeps today's behavior in that case.
 */
export async function resolveFkField(
  tableName: string,
  value: string | null | undefined,
): Promise<string | null | undefined> {
  if (!value) return value
  try {
    const db = await getDb()
    const row = await db
      .select()
      .from(syncIdMap)
      .where(
        and(eq(syncIdMap.tableName, tableName), eq(syncIdMap.clientUuid, value)),
      )
      .get()
    return row?.convexId ?? value
  } catch (err) {
    // Non-fatal: fall back to the raw value so the child is pushed exactly as
    // it would have been before the map existed (same-batch insertIdMap path).
    console.warn('[sync-id-map] resolveFkField lookup failed, using raw value', { tableName, value, err })
    return value
  }
}

/**
 * Persist one client-UUID → Convex `_id` mapping for an accepted insert.
 * Best-effort: a failure here must not break the push (the local `convex_id`
 * patch and queue status update still proceed).
 */
export async function recordIdMapping(
  tableName: string,
  clientUuid: string,
  convexId: string,
): Promise<void> {
  try {
    const db = await getDb()
    await db
      .insert(syncIdMap)
      .values({ tableName, clientUuid, convexId, syncedAt: Date.now() })
      .onConflictDoNothing({ target: syncIdMap.clientUuid })
  } catch (err) {
    console.warn('[sync-id-map] recordIdMapping failed, skipping', { tableName, clientUuid, err })
  }
}
