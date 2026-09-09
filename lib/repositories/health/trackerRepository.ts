import { eq, and, asc, desc, isNull } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { healthTrackers, healthEvents, healthTrackerItems } from '@/lib/db/schema'
import type { HealthTracker, HealthEvent, HealthTrackerItem, TrackerType } from '@/lib/types/health'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

function drizzleRowToTracker(row: typeof healthTrackers.$inferSelect): HealthTracker {
  return {
    id: row.id,
    userId: row.userId as HealthTracker['userId'],
    type: row.type as TrackerType,
    name: row.name,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    config: (row.config as Record<string, unknown> | null) ?? undefined,
    lastEventAt: row.lastEventAt ?? undefined,
    archivedAt: row.archivedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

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

export interface TrackerListOptions {
  enabled?: boolean
  type?: TrackerType
}

async function list(userId: string, opts?: TrackerListOptions): Promise<HealthTracker[]> {
  const db = await getDb()
  const conditions = [eq(healthTrackers.userId, userId)]

  if (opts?.enabled !== undefined) {
    conditions.push(eq(healthTrackers.enabled, opts.enabled))
  }
  if (opts?.type) {
    conditions.push(eq(healthTrackers.type, opts.type))
  }

  const rows = await db
    .select()
    .from(healthTrackers)
    .where(and(...conditions))
    .orderBy(asc(healthTrackers.sortOrder))
    .all()

  return rows.map(drizzleRowToTracker)
}

async function getById(id: string): Promise<HealthTracker | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(healthTrackers)
    .where(eq(healthTrackers.id, id))
    .get()

  return row ? drizzleRowToTracker(row) : null
}

async function create(data: Omit<HealthTracker, 'createdAt' | 'updatedAt' | 'id'>): Promise<WriteResult<HealthTracker>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(healthTrackers).values({
    id: recordId,
    userId: data.userId,
    type: data.type,
    name: data.name,
    enabled: data.enabled,
    sortOrder: data.sortOrder,
    config: data.config ?? null,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const tracker: HealthTracker = {
    ...data,
    id: recordId,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'health_trackers',
    recordId,
    payload: tracker as unknown as Record<string, unknown>,
  })

  return { data: tracker, queued: true }
}

async function update(id: string, patch: Partial<Pick<HealthTracker, 'name' | 'enabled' | 'sortOrder' | 'config'>>): Promise<WriteResult<HealthTracker>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(healthTrackers)
    .where(eq(healthTrackers.id, id))
    .get()

  if (!existing) {
    throw new Error(`Tracker not found: ${id}`)
  }

  const updateData: Partial<typeof healthTrackers.$inferInsert> = { updatedAt: now }
  if (patch.name !== undefined) updateData.name = patch.name
  if (patch.enabled !== undefined) updateData.enabled = patch.enabled
  if (patch.sortOrder !== undefined) updateData.sortOrder = patch.sortOrder
  if (patch.config !== undefined) updateData.config = patch.config

  await db
    .update(healthTrackers)
    .set(updateData)
    .where(eq(healthTrackers.id, id))

  const updated = drizzleRowToTracker({ ...existing, ...updateData })

  // Strategy 16-A: resolve the pre-push client UUID to the durable Convex
  // _id when an earlier batch already round-tripped (sync_id_map). The
  // server update branch does a direct get(recordId) with no insertIdMap
  // fallback, so a bare client UUID is rejected and parks as conflict.
  // Falls back to today's value when no mapping exists yet.
  const resolvedRecordId = (await resolveFkField('health_trackers', existing.convexId ?? existing.id)) ?? existing.convexId ?? existing.id

  await enqueueWrite({
    operation: 'update',
    tableName: 'health_trackers',
    recordId: resolvedRecordId,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function archive(id: string): Promise<WriteResult<HealthTracker>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(healthTrackers)
    .where(eq(healthTrackers.id, id))
    .get()

  if (!existing) {
    throw new Error(`Tracker not found: ${id}`)
  }

  await db
    .update(healthTrackers)
    .set({ archivedAt: now, updatedAt: now })
    .where(eq(healthTrackers.id, id))

  const archived = drizzleRowToTracker({ ...existing, archivedAt: now, updatedAt: now })

  const resolvedRecordId = (await resolveFkField('health_trackers', existing.convexId ?? existing.id)) ?? existing.convexId ?? existing.id

  await enqueueWrite({
    operation: 'update',
    tableName: 'health_trackers',
    recordId: resolvedRecordId,
    payload: { id: existing.convexId ?? existing.id, archivedAt: now, updatedAt: now },
  })

  return { data: archived, queued: true }
}

export async function getDashboardData(userId: string, dayKey: string): Promise<{
  trackers: HealthTracker[]
  todayEvents: HealthEvent[]
  activeCycleDay: HealthEvent | null
  latestWeight: HealthEvent | null
  stepsGoal: number | null
  referenceData: {
    medications: string[]
    sideEffects: string[]
  }
}> {
  const db = await getDb()

  const trackerRows = await db
    .select()
    .from(healthTrackers)
    .where(and(
      eq(healthTrackers.userId, userId),
      eq(healthTrackers.enabled, true),
    ))
    .all()

  const trackers = trackerRows.map(drizzleRowToTracker)

  const eventRows = await db
    .select()
    .from(healthEvents)
    .where(and(
      eq(healthEvents.userId, userId),
      eq(healthEvents.dayKey, dayKey),
    ))
    .all()

  const todayEvents = eventRows.map(drizzleRowToEvent)

  const cycleRows = await db
    .select()
    .from(healthEvents)
    .where(and(
      eq(healthEvents.userId, userId),
      eq(healthEvents.trackerType, 'medication'),
      isNull(healthEvents.parentEventId),
    ))
    .orderBy(desc(healthEvents.occurredAt))
    .limit(1)
    .all()

  const activeCycleDay = cycleRows.length > 0 ? drizzleRowToEvent(cycleRows[0]) : null

  const weightRows = todayEvents.filter(e => e.trackerType === 'weight')
  const latestWeight = weightRows.length > 0 ? weightRows[weightRows.length - 1] : null

  const stepsTracker = trackers.find(t => t.type === 'steps')
  const stepsGoal = stepsTracker?.config?.goal ? (stepsTracker.config.goal as number) : null

  const itemRows = await db
    .select()
    .from(healthTrackerItems)
    .where(and(
      eq(healthTrackerItems.userId, userId),
      eq(healthTrackerItems.status, 'active'),
    ))
    .all()

  const medications: string[] = []
  const sideEffects: string[] = []

  for (const item of itemRows) {
    if (item.trackerType === 'medication' && item.name) {
      medications.push(item.name)
    }
    if (item.trackerType === 'measurement' && item.name) {
      sideEffects.push(item.name)
    }
  }

  return {
    trackers,
    todayEvents,
    activeCycleDay,
    latestWeight,
    stepsGoal,
    referenceData: {
      medications,
      sideEffects,
    },
  }
}

export const trackerRepository = {
  list,
  getById,
  create,
  update,
  archive,
  getDashboardData,
}
