import { eq, and, desc, asc, gte } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { healthEvents } from '@/lib/db/schema'
import type { HealthEvent, TrackerType } from '@/lib/types/health'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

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
  const conditions: (ReturnType<typeof eq> | ReturnType<typeof gte>)[] = [
    eq(healthEvents.userId, userId),
    eq(healthEvents.trackerId, trackerId),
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

  // Strategy 16-A: health_trackers/health_events are text-PK tables — the
  // parent's local `id` stays the client UUID forever. The local event row
  // keeps the raw trackerId (so local joins against the tracker's UUID id
  // work), but the enqueued payload resolves trackerId/parentEventId to the
  // real Convex `_id` once the parents have round-tripped.
  const [trackerId, parentEventId] = await Promise.all([
    resolveFkField('health_trackers', data.trackerId),
    resolveFkField('health_events', data.parentEventId),
  ])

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
    payload: {
      ...event,
      trackerId: (trackerId ?? data.trackerId) as string,
      ...(parentEventId ? { parentEventId } : {}),
    } as unknown as Record<string, unknown>,
  })

  return { data: event, queued: true }
}

async function update(id: string, patch: Partial<Pick<HealthEvent, 'data' | 'cycleDay' | 'cycleLength' | 'source' | 'dayKey' | 'occurredAt'>>): Promise<WriteResult<HealthEvent>> {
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
  if (patch.dayKey !== undefined) updateData.dayKey = patch.dayKey
  if (patch.occurredAt !== undefined) updateData.occurredAt = patch.occurredAt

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

async function deleteEvent(id: string): Promise<WriteResult<HealthEvent>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(healthEvents)
    .where(eq(healthEvents.id, id))
    .get()

  if (!existing) {
    throw new Error(`Event not found: ${id}`)
  }

  await db
    .delete(healthEvents)
    .where(eq(healthEvents.id, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'health_events',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: drizzleRowToEvent(existing), queued: true }
}

export const eventRepository = {
  listByTracker,
  listByDay,
  listByParent,
  getById,
  create,
  update,
  delete: deleteEvent,
}
