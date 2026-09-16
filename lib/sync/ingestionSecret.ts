import { convexClient } from '@/lib/convex/client'
import { api } from '@/lib/convex/queries'
import { getSyncMetaValue, setSyncMetaValue } from './syncMeta'

const INGESTION_SECRET_KEY = 'ingestionSecret'

/**
 * Cached read of the external ingestion secret (sync-module-owned
 * `syncMeta` key). Domain hooks must use this instead of a raw
 * `getDb()` read.
 */
export async function getCachedIngestionSecret(): Promise<string | null> {
  return getSyncMetaValue(INGESTION_SECRET_KEY)
}

/**
 * Sanctioned path for the `ensureExternalIngestionSecret` credential
 * mutation: returns the cached secret when present, otherwise issues it
 * via Convex and caches it in `syncMeta`. These are sync credentials
 * (backend behavior for `publicIngestion`), so the sync module owns the
 * call — domain hooks must not call `convexClient.mutation(...)` directly
 * (option B4a).
 */
export async function ensureExternalIngestionSecret(): Promise<string> {
  const cached = await getCachedIngestionSecret()
  if (cached !== null) return cached

  const { secret } = await convexClient.mutation(
    api.users.ensureExternalIngestionSecret,
    {},
  )
  await setSyncMetaValue(INGESTION_SECRET_KEY, secret)
  return secret
}

/**
 * Sanctioned path for the `regenerateExternalIngestionSecret` credential
 * mutation: always rotates via Convex and re-caches in `syncMeta`.
 */
export async function regenerateExternalIngestionSecret(): Promise<string> {
  const { secret } = await convexClient.mutation(
    api.users.regenerateExternalIngestionSecret,
    {},
  )
  await setSyncMetaValue(INGESTION_SECRET_KEY, secret)
  return secret
}
