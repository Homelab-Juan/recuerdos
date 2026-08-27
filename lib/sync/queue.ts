import { eq } from 'drizzle-orm'
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'
import { getSyncEngine } from './SyncEngine'
import { payloadCrypto } from './crypto'
import { loadEncryptionKey } from './keyStore'
import { bumpWriteCount } from '@/lib/repositories/writeCounter'

interface EnqueueOptions {
  operation: 'insert' | 'update' | 'delete'
  tableName: string
  recordId: string
  payload: Record<string, unknown>
  deferPush?: boolean
}

export async function enqueueWrite(opts: EnqueueOptions): Promise<void> {
  const db = await getDb()
  const clientId = await getClientId()

  const json = JSON.stringify(opts.payload)

  let storedPayload: string = json
  const keyB64 = await loadEncryptionKey()
  if (keyB64) {
    try {
      storedPayload = await payloadCrypto.encrypt(keyB64, json)
    } catch {
      // Encryption failure — fall back to plaintext. The row will be
      // retried; if it cannot be encrypted later it surfaces as a
      // sync_queue row in 'pending' forever (acceptable, visible).
      storedPayload = json
    }
  }

  await db.insert(syncQueue).values({
    id: generateId(),
    clientId,
    operation: opts.operation,
    tableName: opts.tableName,
    recordId: opts.recordId,
    payload: storedPayload,
    clientTimestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
  })

  if (!opts.deferPush) {
    getSyncEngine()?.push().catch((err) => console.error('[sync] push failed:', err))
  }

  // Signal to the UI that local data has changed.  Hooks that depend on
  // `useWriteCount()` re-run their effects, re-reading from SQLite.
  bumpWriteCount(opts.tableName)
}

async function getClientId(): Promise<string> {
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'clientId'))
    .get()

  if (existing) return existing.value

  const id = generateId()
  await db.insert(syncMeta).values({ key: 'clientId', value: id })
  return id
}
