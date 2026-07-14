import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'
import { eq } from 'drizzle-orm'
import { getSyncEngine } from './SyncEngine'

interface EnqueueOptions {
  operation: 'insert' | 'update' | 'delete'
  tableName: string
  recordId: string
  payload: Record<string, unknown>
}

export async function enqueueWrite(opts: EnqueueOptions): Promise<void> {
  const db = await getDb()
  const clientId = await getClientId()

  await db.insert(syncQueue).values({
    id: generateId(),
    clientId,
    operation: opts.operation,
    tableName: opts.tableName,
    recordId: opts.recordId,
    payload: opts.payload,
    clientTimestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
  })

  getSyncEngine()?.push()
}

async function getClientId(): Promise<string> {
  const db = await getDb()
  const existing = await db.select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'clientId'))
    .get()

  if (existing) return existing.value

  const id = generateId()
  await db.insert(syncMeta).values({ key: 'clientId', value: id })
  return id
}
