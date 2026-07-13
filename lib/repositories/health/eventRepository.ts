import { eq, and, desc, asc, gte, sql } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { healthEvents } from '@/lib/db/schema'
import type { HealthEvent, TrackerType } from '@/lib/types/health'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToEvent(row: typeof healthEvents.$inferSelect): HealthEvent {
  return {
    id: row.id,
    userId: row.userId as HealthEvent['userId'],
    trackerId: row.trackerId,
    trackerType: row.trackerType as TrackerType,
    occurredAt: row.occurredAt,
    dayKey: row.dayKey,
    parentEventId: row.parentEventId ?? undefined,
    cycleDay: row.cycleDay ?? undefined,
    cycleLength: row.cycleLength ?? undefined,
    data: row.data as HealthEvent['data'],
    source: row.source ?? undefined,
    deletedAt: row.deletedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export interface EventListOptions {
  limit?: number
  since?: number
}

async function listByTracker(userId: string, trackerId: string, opts?: EventListOptions): Promise<HealthEvent[]> {
  const db = await getDb()
  const conditions: (ReturnType<typeof eq> | ReturnType<typeof gte> | ReturnType<typeof sql>)[] = [
    eq(healthEvents.userId, userId),
    eq(healthEvents.trackerId, trackerId),
    sql`${healthEvents.deletedAt} is null`,
  ]

  if (opts?.since) {
    conditions.push(gte(healthEvents.occurredAt, opts.since))
  }

  const rows = await db
    .select()
    .from(healthEvents)
    .where(and(...conditions))
    .orderBy(desc(healthEvents.occurredAt))
    .limit(opts?.limit ?? 100)
    .all()

  return rows.map(drizzleRowToEvent)
}

async function listByDay(userId: string, dayKey: string): Promise<HealthEvent[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(healthEvents)
    .where(and(
      eq(healthEvents.userId, userId),
      eq(healthEvents.dayKey, dayKey),
      sql`${healthEvents.deletedAt} is null`,
    ))
    .orderBy(asc(healthEvents.occurredAt))
    .all()

  return rows.map(drizzleRowToEvent)
}

async function listByParent(userId: string, parentEventId: string): Promise<HealthEvent[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(healthEvents)
    .where(and(
      eq(healthEvents.userId, userId),
      eq(healthEvents.parentEventId, parentEventId),
      sql`${healthEvents.deletedAt} is null`,
    ))
    .orderBy(asc(healthEvents.cycleDay ?? 999))
    .all()

  return rows.map(drizzleRowToEvent)
}

async function getById(id: string): Promise<HealthEvent | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(healthEvents)
    .where(eq(healthEvents.id, id))
    .get()

  return row ? drizzleRowToEvent(row) : null
}

async function create(data: Omit<HealthEvent, 'createdAt' | 'updatedAt' | 'id'>): Promise<WriteResult<HealthEvent>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(healthEvents).values({
    id: recordId,
    userId: data.userId,
    trackerId: data.trackerId,
    trackerType: data.trackerType,
    occurredAt: data.occurredAt,
    dayKey: data.dayKey,
    parentEventId: data.parentEventId ?? null,
    cycleDay: data.cycleDay ?? null,
    cycleLength: data.cycleLength ?? null,
    data: data.data,
    source: data.source ?? null,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const event: HealthEvent = {
    ...data,
    id: recordId,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'health_events',
    recordId,
    payload: event as unknown as Record<string, unknown>,
  })

  return { data: event, queued: true }
}

async function update(id: string, patch: Partial<Pick<HealthEvent, 'data' | 'cycleDay' | 'cycleLength' | 'source'>>): Promise<WriteResult<HealthEvent>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(healthEvents)
    .where(eq(healthEvents.id, id))
    .get()

  if (!existing) {
    throw new Error(`Event not found: ${id}`)
  }

  const updateData: Partial<typeof healthEvents.$inferInsert> = { updatedAt: now }
  if (patch.data !== undefined) updateData.data = patch.data
  if (patch.cycleDay !== undefined) updateData.cycleDay = patch.cycleDay
  if (patch.cycleLength !== undefined) updateData.cycleLength = patch.cycleLength
  if (patch.source !== undefined) updateData.source = patch.source

  await db
    .update(healthEvents)
    .set(updateData)
    .where(eq(healthEvents.id, id))

  const updated = drizzleRowToEvent({ ...existing, ...updateData })

  await enqueueWrite({
    operation: 'update',
    tableName: 'health_events',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: string): Promise<WriteResult<HealthEvent>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(healthEvents)
    .where(eq(healthEvents.id, id))
    .get()

  if (!existing) {
    throw new Error(`Event not found: ${id}`)
  }

  await db
    .update(healthEvents)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(healthEvents.id, id))

  const deleted = drizzleRowToEvent({ ...existing, deletedAt: now, updatedAt: now })

  await enqueueWrite({
    operation: 'delete',
    tableName: 'health_events',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
  })

  return { data: deleted, queued: true }
}

export const eventRepository = {
  listByTracker,
  listByDay,
  listByParent,
  getById,
  create,
  update,
  softDelete,
}
