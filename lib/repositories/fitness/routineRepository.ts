import { eq, and, asc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { fitnessRoutines, fitnessExercises, fitnessCalendarAssignments } from '@/lib/db/schema'
import type { Routine, ExerciseRef } from '@/lib/types/fitness'
import type { RoutineId, ExerciseId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToRoutine(row: typeof fitnessRoutines.$inferSelect): Routine {
  return {
    id: (row.convexId ?? row.id) as RoutineId,
    userId: row.userId as Routine['userId'],
    name: row.name,
    exercises: (row.exercises ?? []) as ExerciseRef[],
    isDeleted: row.isDeleted,
    deletedAt: row.deletedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function exerciseRowToRef(row: typeof fitnessExercises.$inferSelect): ExerciseRef {
  return {
    exerciseId: (row.convexId ?? row.id) as ExerciseId,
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
    .filter(e => !e.deletedAt)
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
    .where(and(eq(fitnessRoutines.userId, userId), eq(fitnessRoutines.isDeleted, false)))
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
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    convexId: recordId,
  })

  if (exercises.length > 0) {
    await db.insert(fitnessExercises).values(
      exercises.map((ex, i) => ({
        id: generateId(),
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
        convexId: generateId(),
      })),
    )
  }

  const routine: Routine = {
    id: recordId as RoutineId,
    userId: data.userId,
    name: data.name,
    exercises,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_routines',
    recordId,
    payload: routine as unknown as Record<string, unknown>,
  })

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

async function softDelete(id: RoutineId): Promise<WriteResult<Routine>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(fitnessRoutines)
    .where(eq(fitnessRoutines.id, id))
    .get()

  if (!existing) throw new Error(`Routine not found: ${id}`)

  const exercises = await db
    .select()
    .from(fitnessExercises)
    .where(eq(fitnessExercises.routineId, id))
    .all()

  for (const ex of exercises) {
    await db
      .update(fitnessExercises)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(fitnessExercises.id, ex.id))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_exercises',
      recordId: ex.convexId ?? ex.id,
      payload: { id: ex.convexId ?? ex.id, deletedAt: now },
    })
  }

  const assignments = await db
    .select()
    .from(fitnessCalendarAssignments)
    .where(eq(fitnessCalendarAssignments.routineId, id))
    .all()

  for (const a of assignments) {
    await db.delete(fitnessCalendarAssignments).where(eq(fitnessCalendarAssignments.id, a.id))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'fitness_calendar_assignments',
      recordId: a.convexId ?? a.id,
      payload: { id: a.convexId ?? a.id },
    })
  }

  const previous = drizzleRowToRoutine(existing)

  await db
    .update(fitnessRoutines)
    .set({ isDeleted: true, deletedAt: now, updatedAt: now })
    .where(eq(fitnessRoutines.id, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'fitness_routines',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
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

  return rows.filter(e => !e.deletedAt).map(exerciseRowToRef)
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

  await enqueueWrite({
    operation: 'insert',
    tableName: 'fitness_exercises',
    recordId: exId,
    payload: {
      id: exId,
      routineId,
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

  await db
    .update(fitnessExercises)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(fitnessExercises.id, exerciseId))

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
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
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
    await enqueueWrite({
      operation: 'update',
      tableName: 'fitness_exercises',
      recordId: item.id,
      payload: { id: item.id, order: item.order, updatedAt: now } as unknown as Record<string, unknown>,
    })
  }

  return { data: updated, queued: true }
}

export const routineRepository = {
  list,
  getById,
  create,
  update,
  softDelete,
  listExercises,
  addExercise,
  updateExercise,
  deleteExercise,
  reorderExercises,
}
