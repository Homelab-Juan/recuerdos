import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeSavings } from '@/lib/db/schema'
import type { Saving } from '@/lib/types/finance'
import type { SavingId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToSaving(row: typeof financeSavings.$inferSelect): Saving {
  return {
    userId: row.userId as Saving['userId'],
    name: row.name,
    targetAmount: row.targetAmount,
    targetDate: row.targetDate ?? undefined,
    totalSaved: row.totalSaved ?? undefined,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Saving[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeSavings)
    .where(
      and(
        eq(financeSavings.userId, userId),
        eq(financeSavings.isDeleted, false),
      ),
    )
    .orderBy(desc(financeSavings.createdAt))

  return rows.map(drizzleRowToSaving)
}

async function getById(id: SavingId): Promise<Saving | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeSavings)
    .where(eq(financeSavings.convexId, id))
    .get()

  return row ? drizzleRowToSaving(row) : null
}

async function create(
  data: Omit<Saving, 'createdAt' | 'updatedAt'>,
): Promise<WriteResult<Saving>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeSavings).values({
    id: recordId,
    userId: data.userId,
    name: data.name,
    targetAmount: data.targetAmount,
    targetDate: data.targetDate ?? null,
    totalSaved: data.totalSaved ?? null,
    isDeleted: data.isDeleted,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const saving: Saving = {
    ...data,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_savings',
    recordId,
    payload: saving as unknown as Record<string, unknown>,
  })

  return { data: saving, queued: true }
}

async function update(
  id: SavingId,
  patch: Partial<Omit<Saving, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Saving>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeSavings)
    .where(eq(financeSavings.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Saving not found: ${id}`)
  }

  const previous = drizzleRowToSaving(existing)

  await db
    .update(financeSavings)
    .set({
      ...patch,
      targetDate: patch.targetDate ?? existing.targetDate,
      updatedAt: now,
    } as unknown as typeof financeSavings.$inferInsert)
    .where(eq(financeSavings.convexId, id))

  const updated: Saving = { ...previous, ...patch, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_savings',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: SavingId): Promise<WriteResult<Saving>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeSavings)
    .where(eq(financeSavings.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Saving not found: ${id}`)
  }

  const previous = drizzleRowToSaving(existing)

  await db
    .update(financeSavings)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeSavings.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_savings',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
  })

  return { data: previous, queued: true }
}

export const savingRepository = { list, getById, create, update, softDelete }
