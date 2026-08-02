import { eq, and } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { userPreferences } from '@/lib/db/schema'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

async function set(key: string, value: string, userId: string): Promise<void> {
  const db = await getDb()
  const now = Date.now()

  // Strategy 16-A: `activeBudgetId` references a finance_budgets row whose
  // local `id` (a text-PK) stays the client UUID forever. Resolve the stored
  // value to the real Convex `_id` once the budget has round-tripped so other
  // devices' `getActive` can resolve it too.
  const resolvedValue =
    key === 'activeBudgetId'
      ? ((await resolveFkField('finance_budgets', value)) ?? value)
      : value

  const existing = await db
    .select()
    .from(userPreferences)
    .where(and(eq(userPreferences.userId, userId), eq(userPreferences.key, key)))
    .get()

  if (existing) {
    await db
      .update(userPreferences)
      .set({ value: resolvedValue, updatedAt: now })
      .where(eq(userPreferences.id, existing.id))

    await enqueueWrite({
      operation: 'update',
      tableName: 'user_preferences',
      recordId: existing.convexId ?? existing.id,
      payload: { userId, key, value: resolvedValue, updatedAt: now },
    })
  } else {
    const recordId = generateId()
    await db.insert(userPreferences).values({
      id: recordId,
      userId,
      key,
      value: resolvedValue,
      convexId: recordId,
      updatedAt: now,
    })

    await enqueueWrite({
      operation: 'insert',
      tableName: 'user_preferences',
      recordId,
      payload: { userId, key, value: resolvedValue, updatedAt: now },
    })
  }
}

async function get(key: string, userId: string): Promise<string | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(userPreferences)
    .where(and(eq(userPreferences.userId, userId), eq(userPreferences.key, key)))
    .get()

  return row?.value ?? null
}

export const userPreferencesRepository = { set, get }
