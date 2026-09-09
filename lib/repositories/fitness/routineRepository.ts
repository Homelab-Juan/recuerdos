import { eq, and, asc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { fitnessRoutines, fitnessExercises, fitnessCalendarAssignments, fitnessWorkoutLogs, fitnessExerciseNotes } from '@/lib/db/schema'
import type { Routine, ExerciseRef } from '@/lib/types/fitness'
import type { RoutineId, ExerciseId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

function drizzleRowToRoutine(row: typeof fitnessRoutines.$inferSelect): Routine {
  return {
    id: row.id as RoutineId,
    userId: row.userId as Routine['userId'],
    name: row.name,
    exercises: (row.exercises ?? []) as ExerciseRef[],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function exerciseRowToRef(row: typeof fitnessExercises.$inferSelect): ExerciseRef {
  return {
    exerciseId: row.id as ExerciseId,
    name: row.name,
    sets: row.sets,
    reps: row.reps,
    order: row.order,
    trackSides: row.trackSides ?? undefined,
    notes: row.notes ?? undefined,
  }
}

async function rebuildRoutineExercises(
  db: Awaited<ReturnType<typeof getDb>>,
  routineId: string,
): Promise<ExerciseRef[]> {
  const rows = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.routineId, routineId))
    .all()

  const refs = rows
    .sort((a, b) => a.order - b.order)
    .map(exerciseRowToRef)

  await db
    .update(fitnessRoutines)
    .set({ exercises: refs as unknown as typeof fitnessRoutines.$inferInsert['exercises'], updatedAt: Date.now() })
    .where(eq(fitnessRoutines.id, routineId))

  return refs
}

async function list(userId: string): Promise<Routine[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.userId, userId))
    .all()

  return rows.map(drizzleRowToRoutine)
}

async function getById(id: RoutineId): Promise<Routine | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, id))
    .get()

  return row ? drizzleRowToRoutine(row) : null
}

async function create(data: Pick<Routine, 'userId' | 'name'> & { exercises?: ExerciseRef[] }): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()
  const exercises = data.exercises ?? []

  await db.insert(fitnessRoutines).values({
    id: recordId,
    userId: data.userId,
    name: data.name,
    exercises: exercises as unknown as typeof fitnessRoutines.$inferInsert['exercises'],
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  const exerciseRows = exercises.map((ex, i) => {
    const exId = generateId()
    return {
      id: exId,
      userId: data.userId,
      routineId: recordId,
      name: ex.name,
      sets: ex.sets,
      reps: ex.reps,
      order: ex.order ?? i,
      trackSides: ex.trackSides ?? null,
      notes: ex.notes ?? null,
      createdAt: now,
      updatedAt: now,
      convexId: exId,
    }
  })

  if (exerciseRows.length > 0) {
    await db.insert(fitnessExercises).values(exerciseRows)
  }

  const routine: Routine = {
    id: recordId as RoutineId,
    userId: data.userId,
    name: data.name,
    exercises,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_routines',
    recordId,
    payload: routine as unknown as Record<string, unknown>,
  })

  // Each exercise inserted as part of routine creation is a child row that
  // must also reach Convex, otherwise it is invisible to every other device
  // (Finding #17). Enqueue one insert per exercise, parent-first, with the
  // same record shape `addExercise` produces so `applyChanges` resolves
  // `routineId` through `insertIdMap` in the same push batch.
  for (let i = 0; i < exerciseRows.length; i++) {
    const row = exerciseRows[i]
    const ex = exercises[i]
    // Strategy 16-A: resolve the parent routine's FK through sync_id_map at
    // enqueue time. No-op while the routine is still unsynced (same-batch
    // insertIdMap resolves it); once it has round-tripped, the payload carries
    // the real Convex _id so a later exercise push is accepted.
    const resolvedRoutineId = await resolveFkField('fitness_routines', recordId)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'fitness_exercises',
      recordId: row.id,
      payload: {
        id: row.id,
        routineId: resolvedRoutineId,
        name: ex.name,
        sets: ex.sets,
        reps: ex.reps,
        order: ex.order ?? i,
        trackSides: ex.trackSides,
        notes: ex.notes,
        createdAt: now,
        updatedAt: now,
      } as unknown as Record<string, unknown>,
    })
  }

  return { data: routine, queued: true }
}

async function update(
  id: RoutineId,
  data: Partial<Pick<Routine, 'name'>>,
): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, id))
    .get()

  if (!existing) throw new Error(`Routine not found: ${id}`)

  const patch: Partial<typeof fitnessRoutines.$inferInsert> = { updatedAt: now }
  if (data.name !== undefined) patch.name = data.name

  await db.update(fitnessRoutines).set(patch).where(eq(fitnessRoutines.id, id))

  const updated = drizzleRowToRoutine({ ...existing, ...patch, exercises: existing.exercises ?? [] })

  await enqueueWrite({
    operation: 'update',
    tableName: 'fitness_routines',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteRoutine(id: RoutineId): Promise<WriteResult<Routine>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, id))
    .get()

  if (!existing) throw new Error(`Routine not found: ${id}`)

  const previous = drizzleRowToRoutine(existing)
  const exercises = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.routineId, id))
    .all()

  const assignments = await db
    .select()
    .from(fitnessCalendarAssignments)
    .where(eq(fitnessCalendarAssignments.routineId, id))
    .all()

  // Workout logs and exercise notes are keyed by exercise id, so they would
  // otherwise survive the exercise delete below and keep inflating
  // `getVolumeForRange` (which aggregates every log of the user).
  const logs = (
    await Promise.all(
      exercises.map((ex) =>
        db
          .select()
          .from(fitnessWorkoutLogs)
          .where(eq(fitnessWorkoutLogs.exerciseId, ex.id))
          .all(),
      ),
    )
  ).flat()

  const notes = (
    await Promise.all(
      exercises.map((ex) =>
        db
          .select()
          .from(fitnessExerciseNotes)
          .where(eq(fitnessExerciseNotes.exerciseId, ex.id))
          .all(),
      ),
    )
  ).flat()

  await db.transaction(async (tx) => {
    for (const ex of exercises) {
      await tx.delete(fitnessExercises).where(eq(fitnessExercises.id, ex.id))
    }

    for (const log of logs) {
      await tx.delete(fitnessWorkoutLogs).where(eq(fitnessWorkoutLogs.id, log.id))
    }

    for (const note of notes) {
      await tx.delete(fitnessExerciseNotes).where(eq(fitnessExerciseNotes.id, note.id))
    }

    for (const a of assignments) {
      await tx.delete(fitnessCalendarAssignments).where(eq(fitnessCalendarAssignments.id, a.id))
    }

    await tx.delete(fitnessRoutines).where(eq(fitnessRoutines.id, id))
    return Promise.resolve()
  })

  for (const ex of exercises) {
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_exercises',
      recordId: ex.convexId ?? ex.id,
      payload: { id: ex.convexId ?? ex.id },
    })
  }

  for (const a of assignments) {
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_calendar_assignments',
      recordId: a.convexId ?? a.id,
      payload: { id: a.convexId ?? a.id },
    })
  }

  for (const log of logs) {
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_workout_logs',
      recordId: log.convexId ?? log.id,
      payload: { id: log.convexId ?? log.id },
    })
  }

  for (const note of notes) {
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_exercise_notes',
      recordId: note.convexId ?? note.id,
      payload: { id: note.convexId ?? note.id },
    })
  }

  await enqueueWrite({
    operation: 'delete',
    tableName: 'fitness_routines',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: previous, queued: true }
}

async function listExercises(routineId: RoutineId): Promise<ExerciseRef[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.routineId, routineId))
    .orderBy(asc(fitnessExercises.order))
    .all()

  return rows.map(exerciseRowToRef)
}

async function addExercise(
  routineId: RoutineId,
  data: { userId: string; name: string; sets: number; reps: number; trackSides?: boolean; notes?: string },
): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()
  const exId = generateId()

  const existing = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.routineId, routineId))
    .all()

  const nextOrder = existing.length > 0 ? Math.max(...existing.map(e => e.order)) + 1 : 0

  await db.insert(fitnessExercises).values({
    id: exId,
    userId: data.userId,
    routineId,
    name: data.name,
    sets: data.sets,
    reps: data.reps,
    order: nextOrder,
    trackSides: data.trackSides ?? null,
    notes: data.notes ?? null,
    createdAt: now,
    updatedAt: now,
    convexId: exId,
  })

  await rebuildRoutineExercises(db, routineId)

  const routine = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, routineId))
    .get()

  const updated = drizzleRowToRoutine(routine!)

  // Strategy 16-A: the local exercise row keeps the client routineId (the
  // routine's local `id` is the client UUID for text-PK tables and never
  // changes), but the enqueued payload resolves the FK to the real Convex
  // `_id` when the routine has already round-tripped — otherwise this insert
  // would be rejected in a later push batch.
  const resolvedRoutineId = await resolveFkField('fitness_routines', routineId)
  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_exercises',
    recordId: exId,
    payload: {
      id: exId,
      routineId: resolvedRoutineId,
      name: data.name,
      sets: data.sets,
      reps: data.reps,
      order: nextOrder,
      trackSides: data.trackSides,
      notes: data.notes,
      createdAt: now,
      updatedAt: now,
    } as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function updateExercise(
  exerciseId: ExerciseId,
  data: Partial<Pick<ExerciseRef, 'name' | 'sets' | 'reps' | 'trackSides' | 'notes'>>,
): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.id, exerciseId))
    .get()

  if (!existing) throw new Error(`Exercise not found: ${exerciseId}`)

  const patch: Partial<typeof fitnessExercises.$inferInsert> = { updatedAt: now }
  if (data.name !== undefined) patch.name = data.name
  if (data.sets !== undefined) patch.sets = data.sets
  if (data.reps !== undefined) patch.reps = data.reps
  if (data.trackSides !== undefined) patch.trackSides = data.trackSides
  if (data.notes !== undefined) patch.notes = data.notes

  await db.update(fitnessExercises).set(patch).where(eq(fitnessExercises.id, exerciseId))

  await rebuildRoutineExercises(db, existing.routineId!)

  const routine = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, existing.routineId!))
    .get()

  const updated = drizzleRowToRoutine(routine!)

  await enqueueWrite({
    operation: 'update',
    tableName: 'fitness_exercises',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, ...data } as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteExercise(exerciseId: ExerciseId): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.id, exerciseId))
    .get()

  if (!existing) throw new Error(`Exercise not found: ${exerciseId}`)

  await db.delete(fitnessExercises).where(eq(fitnessExercises.id, exerciseId))

  await rebuildRoutineExercises(db, existing.routineId!)

  const routine = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, existing.routineId!))
    .get()

  const updated = drizzleRowToRoutine(routine!)

  await enqueueWrite({
    operation: 'delete',
    tableName: 'fitness_exercises',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: updated, queued: true }
}

async function reorderExercises(
  items: { id: ExerciseId; order: number }[],
): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()
  let routineId: string | undefined

  for (const item of items) {
    await db
      .update(fitnessExercises)
      .set({ order: item.order, updatedAt: now })
      .where(eq(fitnessExercises.id, item.id))

    if (!routineId) {
      const row = await db
        .select()
        .from(fitnessExercises)
        .where(eq(fitnessExercises.id, item.id))
        .get()
      routineId = row?.routineId ?? undefined
    }
  }

  if (!routineId) throw new Error('No valid exercise IDs provided')

  await rebuildRoutineExercises(db, routineId)

  const routine = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, routineId))
    .get()

  const updated = drizzleRowToRoutine(routine!)

  for (const item of items) {
    const existing = await db
      .select()
      .from(fitnessExercises)
      .where(eq(fitnessExercises.id, item.id))
      .get()
    const resolvedId = existing?.convexId ?? item.id
    await enqueueWrite({
      operation: 'update',
      tableName: 'fitness_exercises',
      recordId: resolvedId,
      payload: { id: resolvedId, order: item.order, updatedAt: now } as unknown as Record<string, unknown>,
    })
  }

  return { data: updated, queued: true }
}

export const routineRepository = {
  list,
  getById,
  create,
  update,
  delete: deleteRoutine,
  listExercises,
  addExercise,
  updateExercise,
  deleteExercise,
  reorderExercises,
}
