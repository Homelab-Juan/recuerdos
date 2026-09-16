import { eq } from 'drizzle-orm'
import { syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

/**
 * Generic key-value accessor over the sync-internal `sync_meta` table.
 *
 * This is the sanctioned path for reading/writing sync-module-owned keys
 * (e.g. `lastPulledAt`, `ingestionSecret`). Domain hooks must use this
 * instead of raw `getDb()` reads of `syncMeta` — no repository exists for
 * this table by design (option B4a).
 */
export async function getSyncMetaValue(key: string): Promise<string | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, key))
    .get()
  return row?.value ?? null
}

export async function setSyncMetaValue(key: string, value: string): Promise<void> {
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, key))
    .get()

  if (existing) {
    await db.update(syncMeta).set({ value }).where(eq(syncMeta.key, key))
  } else {
    await db.insert(syncMeta).values({ key, value })
  }
}
