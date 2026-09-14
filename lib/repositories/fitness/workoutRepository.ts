import { eq, and, between, sql, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  fitnessCalendarAssignments,
  fitnessWorkoutLogs,
  fitnessExerciseNotes,
  fitnessWorkouts,
} from '@/lib/db/schema'
import type { CalendarAssignment, WorkoutLog, ExerciseNote, Workout, WorkoutDetail } from '@/lib/types/fitness'
import type { RoutineId, ExerciseId } from '@/lib/types/branded'
import type { WriteResult, ListOptions } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

function drizzleRowToAssignment(row: typeof fitnessCalendarAssignments.$inferSelect): CalendarAssignment {
  return {
    id: row.convexId ?? row.id,
    userId: row.userId as CalendarAssignment['userId'],
    dayKey: row.dayKey,
    routineId: row.routineId as RoutineId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function drizzleRowToLog(row: typeof fitnessWorkoutLogs.$inferSelect): WorkoutLog {
  return {
    id: row.convexId ?? row.id,
    userId: row.userId as WorkoutLog['userId'],
    exerciseId: row.exerciseId as ExerciseId,
    dayKey: row.dayKey,
    setNumber: row.setNumber,
    reps: row.reps,
    weight: row.weight,
    side: row.side as WorkoutLog['side'] ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function drizzleRowToNote(row: typeof fitnessExerciseNotes.$inferSelect): ExerciseNote {
  return {
    id: row.convexId ?? row.id,
    userId: row.userId as ExerciseNote['userId'],
    exerciseId: row.exerciseId as ExerciseId,
    dayKey: row.dayKey,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function drizzleRowToWorkout(row: typeof fitnessWorkouts.$inferSelect): Workout {
  return {
    id: row.convexId ?? row.id,
    userId: row.userId as Workout['userId'],
    externalId: row.externalId,
    dayKey: row.dayKey,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    durationSeconds: row.durationSeconds,
    name: row.name,
    healthKitData: row.healthKitData as Workout['healthKitData'] ?? undefined,
    userMeta: row.userMeta as Workout['userMeta'] ?? undefined,
    source: row.source ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function drizzleRowToWorkoutDetail(row: typeof fitnessWorkouts.$inferSelect): WorkoutDetail {
  const healthKit = (row.healthKitData ?? {}) as Record<string, unknown>
  const userMeta = (row.userMeta ?? {}) as Record<string, unknown>

  return {
    id: row.convexId ?? row.id,
    userId: row.userId as WorkoutDetail['userId'],
    externalId: row.externalId,
    dayKey: row.dayKey,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    durationSeconds: row.durationSeconds,
    name: row.name,
    activeEnergyKJ: typeof healthKit.activeEnergyBurnedKJ === 'number' ? healthKit.activeEnergyBurnedKJ : undefined,
    avgHeartRate: typeof healthKit.avgHeartRate === 'number' ? healthKit.avgHeartRate : undefined,
    maxHeartRate: typeof healthKit.maxHeartRate === 'number' ? healthKit.maxHeartRate : undefined,
    minHeartRate: typeof healthKit.minHeartRate === 'number' ? healthKit.minHeartRate : undefined,
    userMetaUrl: typeof userMeta.url === 'string' ? userMeta.url : undefined,
    userMetaLugar: typeof userMeta.lugar === 'string' ? userMeta.lugar : undefined,
  }
}

async function getAssignmentForDay(userId: string, dayKey: string): Promise<CalendarAssignment | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(fitnessCalendarAssignments)
    .where(and(eq(fitnessCalendarAssignments.userId, userId), eq(fitnessCalendarAssignments.dayKey, dayKey)))
    .get()

  return row ? drizzleRowToAssignment(row) : null
}

async function getAssignmentsForRange(userId: string, startKey: string, endKey: string): Promise<CalendarAssignment[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(fitnessCalendarAssignments)
    .where(
      and(
        eq(fitnessCalendarAssignments.userId, userId),
        between(fitnessCalendarAssignments.dayKey, startKey, endKey),
      ),
    )
    .all()

  return rows.map(drizzleRowToAssignment)
}

async function assignRoutine(userId: string, dayKey: string, routineId: RoutineId): Promise<WriteResult<CalendarAssignment>> {
  const db = await getDb()
  const now = Date.now()

  // Atomic upsert against the (user_id, day_key) unique index: two assigns to
  // the same day converge on one row instead of racing a get-then-write (the
  // duplicate-assignment race from MIGRATION_PROPOSALS.md, Proposal 1). The
  // cross-device race is closed server-side in `applyChanges` (lookup
  // by_user_day, update-instead-of-insert, last-writer-wins on updatedAt).
  const insertId = generateId()

  const result = await db
    .insert(fitnessCalendarAssignments)
    .values({
      id: insertId,
      userId,
      dayKey,
      routineId,
      createdAt: now,
      updatedAt: now,
      // Repo convention: seed convexId = local id; the push write-back
      // rewrites it to the real Convex _id after the first successful push.
      convexId: insertId,
    })
    .onConflictDoUpdate({
      target: [fitnessCalendarAssignments.userId, fitnessCalendarAssignments.dayKey],
      set: { routineId, updatedAt: now },
    })
    .returning({
      id: fitnessCalendarAssignments.id,
      convexId: fitnessCalendarAssignments.convexId,
      createdAt: fitnessCalendarAssignments.createdAt,
      updatedAt: fitnessCalendarAssignments.updatedAt,
    })

  const row = result[0]
  if (!row) {
    throw new Error(`assignRoutine upsert returned no row for ${userId} ${dayKey}`)
  }

  // The DO UPDATE set-list never touches id/convexId/createdAt, so on conflict
  // the returning row is the winner: the pre-existing row's durable identity
  // and creation time, with this call's routineId + updatedAt.
  const recordId = row.convexId ?? row.id
  const assignment: CalendarAssignment = {
    id: recordId,
    userId: userId as CalendarAssignment['userId'],
    dayKey,
    routineId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }

  // Strategy 16-A: the local row keeps the client routineId (text-PK parents
  // keep their client-UUID `id` forever), but the payload resolves it to the
  // real Convex `_id` when the routine has already round-tripped. Falls back
  // to the raw value when no mapping exists yet — the same-batch insertIdMap
  // resolves it server-side.
  const resolvedRoutineId = await resolveFkField('fitness_routines', routineId)

  // True iff the upsert took the insert branch this call: only the insert path
  // produces the freshly generated local id. A conflicting re-assign (even
  // with identical values) takes the update branch and re-enqueues an
  // update, keeping the queued op in sync with the row's server state.
  const inserted = row.id === insertId

  if (inserted) {
    await enqueueWrite({
      operation: 'insert',
      tableName: 'fitness_calendar_assignments',
      recordId,
      payload: { ...assignment, routineId: resolvedRoutineId } as unknown as Record<string, unknown>,
    })
  } else {
    await enqueueWrite({
      operation: 'update',
      tableName: 'fitness_calendar_assignments',
      recordId,
      payload: { ...assignment, routineId: resolvedRoutineId } as unknown as Record<string, unknown>,
    })
  }

  return { data: assignment, queued: true }
}

async function unassignDay(userId: string, dayKey: string): Promise<void> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(fitnessCalendarAssignments)
    .where(and(eq(fitnessCalendarAssignments.userId, userId), eq(fitnessCalendarAssignments.dayKey, dayKey)))
    .get()

  if (!existing) return

  await db.delete(fitnessCalendarAssignments).where(eq(fitnessCalendarAssignments.id, existing.id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'fitness_calendar_assignments',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })
}

async function getLogsForDay(userId: string, dayKey: string): Promise<WorkoutLog[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(fitnessWorkoutLogs)
    .where(and(eq(fitnessWorkoutLogs.userId, userId), eq(fitnessWorkoutLogs.dayKey, dayKey)))
    .all()

  return rows.map(drizzleRowToLog)
}

async function logSet(
  userId: string,
  data: { exerciseId: ExerciseId; dayKey: string; setNumber: number; reps: number; weight: number; side?: 'left' | 'right' },
): Promise<WriteResult<WorkoutLog>> {
  const db = await getDb()
  const now = Date.now()

  const conditions = [
    eq(fitnessWorkoutLogs.exerciseId, data.exerciseId),
    eq(fitnessWorkoutLogs.dayKey, data.dayKey),
    eq(fitnessWorkoutLogs.setNumber, data.setNumber),
  ]
  if (data.side) {
    conditions.push(eq(fitnessWorkoutLogs.side, data.side))
  } else {
    conditions.push(sql`${fitnessWorkoutLogs.side} IS NULL`)
  }

  const existing = await db
    .select()
    .from(fitnessWorkoutLogs)
    .where(and(...conditions))
    .get()

  if (existing) {
    await db
      .update(fitnessWorkoutLogs)
      .set({ reps: data.reps, weight: data.weight, updatedAt: now })
      .where(eq(fitnessWorkoutLogs.id, existing.id))

    const updated: WorkoutLog = {
      id: existing.convexId ?? existing.id,
      userId: userId as WorkoutLog['userId'],
      exerciseId: data.exerciseId,
      dayKey: data.dayKey,
      setNumber: data.setNumber,
      reps: data.reps,
      weight: data.weight,
      side: data.side,
      createdAt: existing.createdAt,
      updatedAt: now,
    }

    // Strategy 16-A: local row keeps the client exerciseId; the payload
    // resolves it to the real Convex `_id` once the exercise round-tripped.
    const resolvedExerciseId = await resolveFkField('fitness_exercises', data.exerciseId)
    await enqueueWrite({
      operation: 'update',
      tableName: 'fitness_workout_logs',
      recordId: existing.convexId ?? existing.id,
      payload: { ...updated, exerciseId: resolvedExerciseId } as unknown as Record<string, unknown>,
    })

    return { data: updated, queued: true }
  }

  const recordId = generateId()

  await db.insert(fitnessWorkoutLogs).values({
    id: recordId,
    userId,
    exerciseId: data.exerciseId,
    dayKey: data.dayKey,
    setNumber: data.setNumber,
    reps: data.reps,
    weight: data.weight,
    side: data.side ?? null,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const created: WorkoutLog = {
    id: recordId,
    userId: userId as WorkoutLog['userId'],
    exerciseId: data.exerciseId,
    dayKey: data.dayKey,
    setNumber: data.setNumber,
    reps: data.reps,
    weight: data.weight,
    side: data.side,
    createdAt: now,
    updatedAt: now,
  }

  const resolvedExerciseId = await resolveFkField('fitness_exercises', data.exerciseId)
  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_workout_logs',
    recordId,
    payload: { ...created, exerciseId: resolvedExerciseId } as unknown as Record<string, unknown>,
  })

  return { data: created, queued: true }
}

async function getNotesForDay(userId: string, dayKey: string): Promise<ExerciseNote[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(fitnessExerciseNotes)
    .where(and(eq(fitnessExerciseNotes.userId, userId), eq(fitnessExerciseNotes.dayKey, dayKey)))
    .all()

  return rows.map(drizzleRowToNote)
}

async function upsertNote(
  userId: string,
  data: { exerciseId: ExerciseId; dayKey: string; notes: string },
): Promise<WriteResult<ExerciseNote>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessExerciseNotes)
    .where(
      and(
        eq(fitnessExerciseNotes.exerciseId, data.exerciseId),
        eq(fitnessExerciseNotes.dayKey, data.dayKey),
      ),
    )
    .get()

  if (existing) {
    await db
      .update(fitnessExerciseNotes)
      .set({ notes: data.notes, updatedAt: now })
      .where(eq(fitnessExerciseNotes.id, existing.id))

    const updated: ExerciseNote = {
      id: existing.convexId ?? existing.id,
      userId: userId as ExerciseNote['userId'],
      exerciseId: data.exerciseId,
      dayKey: data.dayKey,
      notes: data.notes,
      createdAt: existing.createdAt,
      updatedAt: now,
    }

    // Strategy 16-A: local row keeps the client exerciseId; the payload
    // resolves it to the real Convex `_id` once the exercise round-tripped.
    const resolvedExerciseId = await resolveFkField('fitness_exercises', data.exerciseId)
    await enqueueWrite({
      operation: 'update',
      tableName: 'fitness_exercise_notes',
      recordId: existing.convexId ?? existing.id,
      payload: { ...updated, exerciseId: resolvedExerciseId } as unknown as Record<string, unknown>,
    })

    return { data: updated, queued: true }
  }

  const recordId = generateId()

  await db.insert(fitnessExerciseNotes).values({
    id: recordId,
    userId,
    exerciseId: data.exerciseId,
    dayKey: data.dayKey,
    notes: data.notes,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const created: ExerciseNote = {
    id: recordId,
    userId: userId as ExerciseNote['userId'],
    exerciseId: data.exerciseId,
    dayKey: data.dayKey,
    notes: data.notes,
    createdAt: now,
    updatedAt: now,
  }

  const resolvedExerciseId = await resolveFkField('fitness_exercises', data.exerciseId)
  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_exercise_notes',
    recordId,
    payload: { ...created, exerciseId: resolvedExerciseId } as unknown as Record<string, unknown>,
  })

  return { data: created, queued: true }
}

interface VolumeRow {
  dayKey: string
  volume: number
}

async function getVolumeForRange(userId: string, startKey: string, endKey: string): Promise<VolumeRow[]> {
  const db = await getDb()
  const rows = await db
    .select({
      dayKey: fitnessWorkoutLogs.dayKey,
      volume: sql<number>`SUM(${fitnessWorkoutLogs.reps} * ${fitnessWorkoutLogs.weight})`,
    })
    .from(fitnessWorkoutLogs)
    .where(
      and(
        eq(fitnessWorkoutLogs.userId, userId),
        between(fitnessWorkoutLogs.dayKey, startKey, endKey),
      ),
    )
    .groupBy(fitnessWorkoutLogs.dayKey)
    .all()

  return (rows as unknown as VolumeRow[]).map(r => ({ dayKey: r.dayKey, volume: Number(r.volume) }))
}

async function getPreviousLogsForExercises(
  userId: string,
  exerciseIds: string[],
  beforeDayKey: string,
): Promise<WorkoutLog[]> {
  const db = await getDb()
  const results = await Promise.all(
    exerciseIds.map(async (exerciseId) => {
      // Find the latest log for this exercise strictly before beforeDayKey
      const mostRecent = await db
        .select()
        .from(fitnessWorkoutLogs)
        .where(
          and(
            eq(fitnessWorkoutLogs.userId, userId),
            eq(fitnessWorkoutLogs.exerciseId, exerciseId),
            sql`${fitnessWorkoutLogs.dayKey} < ${beforeDayKey}`,
          ),
        )
        .orderBy(desc(fitnessWorkoutLogs.dayKey), desc(fitnessWorkoutLogs.createdAt))
        .get()

      if (!mostRecent) return []

      // Fetch every set logged on that day for this exercise
      const prevDayLogs = await db
        .select()
        .from(fitnessWorkoutLogs)
        .where(
          and(
            eq(fitnessWorkoutLogs.userId, userId),
            eq(fitnessWorkoutLogs.exerciseId, exerciseId),
            eq(fitnessWorkoutLogs.dayKey, mostRecent.dayKey),
          ),
        )
        .all()

      return prevDayLogs.map(drizzleRowToLog)
    }),
  )

  return results.flat()
}

async function getPreviousNotesForExercises(
  userId: string,
  exerciseIds: string[],
  beforeDayKey: string,
): Promise<ExerciseNote[]> {
  const db = await getDb()
  const results = await Promise.all(
    exerciseIds.map(async (exerciseId) => {
      const row = await db
        .select()
        .from(fitnessExerciseNotes)
        .where(
          and(
            eq(fitnessExerciseNotes.userId, userId),
            eq(fitnessExerciseNotes.exerciseId, exerciseId),
            sql`${fitnessExerciseNotes.dayKey} < ${beforeDayKey}`,
          ),
        )
        .orderBy(desc(fitnessExerciseNotes.dayKey), desc(fitnessExerciseNotes.createdAt))
        .get()

      return row ? drizzleRowToNote(row) : null
    }),
  )

  return results.filter((r): r is ExerciseNote => r !== null)
}

async function listWorkouts(userId: string, opts?: ListOptions & { dayKey?: string }): Promise<Workout[]> {
  const db = await getDb()

  const conditions = [
    eq(fitnessWorkouts.userId, userId),
  ]

  if (opts?.dayKey) {
    conditions.push(eq(fitnessWorkouts.dayKey, opts.dayKey))
  }

  if (opts?.since) {
    conditions.push(sql`${fitnessWorkouts.createdAt} >= ${opts.since}`)
  }

  const limit = opts?.limit ?? 100
  const offset = opts?.offset ?? 0

  const rows = await db
    .select()
    .from(fitnessWorkouts)
    .where(and(...conditions))
    .orderBy(desc(fitnessWorkouts.createdAt))
    .limit(limit)
    .offset(offset)
    .all()

  return rows.map(drizzleRowToWorkout)
}

async function getById(userId: string, workoutId: string): Promise<WorkoutDetail | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(fitnessWorkouts)
    .where(and(eq(fitnessWorkouts.id, workoutId), eq(fitnessWorkouts.userId, userId)))
    .get()

  return row ? drizzleRowToWorkoutDetail(row) : null
}

async function updateUserMetadata(
  userId: string,
  workoutId: string,
  data: { url?: string; lugar?: string },
): Promise<WriteResult<Workout>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessWorkouts)
    .where(and(eq(fitnessWorkouts.id, workoutId), eq(fitnessWorkouts.userId, userId)))
    .get()

  if (!existing) {
    throw new Error(`Workout not found: ${workoutId}`)
  }

  // Mirrors the server-side overwrite semantics of
  // `convex/workout/workouts.updateWorkoutUserMetadata`: `userMeta` is built
  // solely from the provided fields, so an omitted value clears it locally.
  const userMeta: Record<string, string> = {}
  if (data.url !== undefined) userMeta.url = data.url
  if (data.lugar !== undefined) userMeta.lugar = data.lugar

  await db
    .update(fitnessWorkouts)
    .set({ userMeta, updatedAt: now })
    .where(eq(fitnessWorkouts.id, existing.id))

  const updated: Workout = {
    id: existing.convexId ?? existing.id,
    userId: userId as Workout['userId'],
    externalId: existing.externalId,
    dayKey: existing.dayKey,
    startedAt: existing.startedAt,
    endedAt: existing.endedAt,
    durationSeconds: existing.durationSeconds,
    name: existing.name,
    healthKitData: existing.healthKitData as Workout['healthKitData'] ?? undefined,
    userMeta,
    source: existing.source ?? undefined,
    createdAt: existing.createdAt,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'update',
    tableName: 'fitness_workouts',
    recordId: updated.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteWorkout(userId: string, workoutId: string): Promise<WriteResult<void>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(fitnessWorkouts)
    .where(and(eq(fitnessWorkouts.id, workoutId), eq(fitnessWorkouts.userId, userId)))
    .get()

  if (!existing) {
    throw new Error(`Workout not found: ${workoutId}`)
  }

  // Local hard delete (the local `fitness_workouts` table has no `deletedAt`
  // column). `applyChanges` already handles a hard `delete` for this table via
  // `ctx.db.delete`, so the enqueued delete resolves server-side cleanly.
  await db
    .delete(fitnessWorkouts)
    .where(eq(fitnessWorkouts.id, existing.id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'fitness_workouts',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: undefined as void, queued: true }
}

/**
 * Local-first import of a watch/app workout (Apple HealthKit style).
 *
 * This is the client-side write path for `fitness_workouts`: insert locally
 * and enqueue an `insert` for the sync push. `applyChanges` accepts client
 * inserts for this table (ownership: `payload.userId` must equal the caller;
 * see `convex/tests/sync.applyChanges.test.ts` "remaining client-writable
 * sync tables"), and the push write-back rewrites `convexId` to the real
 * Convex `_id` after the first successful push — the same convention as
 * `assignRoutine`/`logSet` above.
 *
 * Idempotent on the ingestion natural key `(userId, externalId)`: a repeated
 * import returns the existing row instead of duplicating it.
 */
async function importWorkout(
  userId: string,
  data: {
    externalId: string
    dayKey: string
    startedAt: number
    endedAt: number
    durationSeconds: number
    name: string
    healthKitData?: Record<string, unknown>
    userMeta?: Record<string, unknown>
    source?: string
  },
): Promise<WriteResult<Workout>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessWorkouts)
    .where(and(eq(fitnessWorkouts.userId, userId), eq(fitnessWorkouts.externalId, data.externalId)))
    .get()

  if (existing) return { data: drizzleRowToWorkout(existing), queued: false }

  const recordId = generateId()

  await db.insert(fitnessWorkouts).values({
    id: recordId,
    userId,
    externalId: data.externalId,
    dayKey: data.dayKey,
    startedAt: data.startedAt,
    endedAt: data.endedAt,
    durationSeconds: data.durationSeconds,
    name: data.name,
    healthKitData: data.healthKitData ?? null,
    userMeta: data.userMeta ?? null,
    source: data.source ?? null,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const created: Workout = {
    id: recordId,
    userId: userId as Workout['userId'],
    externalId: data.externalId,
    dayKey: data.dayKey,
    startedAt: data.startedAt,
    endedAt: data.endedAt,
    durationSeconds: data.durationSeconds,
    name: data.name,
    ...(data.healthKitData ? { healthKitData: data.healthKitData } : {}),
    // userMeta is REQUIRED by the Convex schema (all-optional object) — an
    // omitted value rejects the sync push, so default to {}.
    userMeta: data.userMeta ?? {},
    ...(data.source ? { source: data.source } : {}),
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_workouts',
    recordId,
    payload: created as unknown as Record<string, unknown>,
  })

  return { data: created, queued: true }
}

export const workoutRepository = {
  getAssignmentForDay,
  getAssignmentsForRange,
  assignRoutine,
  unassignDay,
  getLogsForDay,
  logSet,
  getNotesForDay,
  upsertNote,
  getVolumeForRange,
  listWorkouts,
  getPreviousLogsForExercises,
  getPreviousNotesForExercises,
  getById,
  updateUserMetadata,
  deleteWorkout,
  importWorkout,
}
