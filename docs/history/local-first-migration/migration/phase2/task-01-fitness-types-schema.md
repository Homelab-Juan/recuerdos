# Task 01 — Fitness domain types + Drizzle schema + migration

## Goal
Create `lib/types/fitness.ts` domain types and `lib/db/schema/fitness.ts` Drizzle schema for all 6 fitness tables, then generate the migration. This gives the agent a schema to write repositories against.

## Context
- Convex tables exist: `fitness_routines`, `fitness_exercises`, `fitness_calendar_assignments`, `fitness_workout_logs`, `fitness_exercise_notes`, `fitness_workouts`
- Frontend types exist in `domains/workouts/types/workout.types.ts` and `domains/routines/types/routine.types.ts` — these use `Id<'fitness_*'>` from Convex and will be replaced in tasks 04–05
- Branded IDs already defined in `lib/types/branded.ts`: `RoutineId`, `ExerciseId`
- Phase 1 pattern: `lib/types/finance.ts` uses branded IDs. **Do NOT** follow the Phase 1 Drizzle pattern of `integer('id').primaryKey({ autoIncrement: true })`. Use `text('id').primaryKey()` with client-generated UUIDs instead.

## Invariants
- Domain types never import from `convex/`
- Drizzle tables use `text('id').primaryKey()` (client UUID string), NOT integer auto-increment
- Tables with boolean fields use `integer('col', { mode: 'boolean' })`
- JSON fields use `text('col', { mode: 'json' })`
- Every table has `userId` column and `isDeleted`/`deletedAt`
- Every table has `syncedAt` + `convexId` columns for sync mapping
- All file names are English

## Steps

**Step 1:** Create `lib/types/fitness.ts`

```typescript
import type { RoutineId, ExerciseId, UserId } from './branded'

export interface Routine {
  id: RoutineId
  userId: UserId
  name: string
  exercises: ExerciseRef[]
  isDeleted: boolean
  deletedAt?: number
  createdAt: number
  updatedAt: number
}

export interface ExerciseRef {
  exerciseId: ExerciseId
  name: string
  sets: number
  reps: number
  order: number
  trackSides?: boolean
  notes?: string
}

export interface CalendarAssignment {
  id: string
  userId: UserId
  dayKey: string
  routineId: RoutineId
  createdAt: number
  updatedAt: number
}

export interface WorkoutLog {
  id: string
  userId: UserId
  exerciseId: ExerciseId
  dayKey: string
  setNumber: number
  reps: number
  weight: number
  side?: 'left' | 'right'
  createdAt: number
  updatedAt: number
}

export interface ExerciseNote {
  id: string
  userId: UserId
  exerciseId: ExerciseId
  dayKey: string
  notes: string
  createdAt: number
  updatedAt: number
}

export interface Workout {
  id: string
  userId: UserId
  externalId: string
  dayKey: string
  startedAt: number
  endedAt: number
  durationSeconds: number
  name: string
  healthKitData?: Record<string, unknown>
  userMeta?: Record<string, unknown>
  source?: string
  isDeleted: boolean
  deletedAt?: number
  createdAt: number
  updatedAt: number
}
```

**Step 2:** Create `lib/db/schema/fitness.ts` with 6 Drizzle tables. Use `text('id').primaryKey()` (client UUID string) as the primary key pattern:

```typescript
import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core'

export const fitnessRoutines = sqliteTable('fitness_routines', {
  id:          text('id').primaryKey(),
  userId:      text('user_id').notNull(),
  name:        text('name').notNull(),
  exercises:   text('exercises', { mode: 'json' }),
  isDeleted:   integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  deletedAt:   integer('deleted_at'),
  createdAt:   integer('created_at').notNull(),
  updatedAt:   integer('updated_at').notNull(),
  syncedAt:    integer('synced_at'),
  convexId:    text('convex_id'),
})

// fitnessExercises, fitnessCalendarAssignments, fitnessWorkoutLogs,
// fitnessExerciseNotes, fitnessWorkouts follow the same pattern
```

Define all 6 tables:
- `fitnessRoutines` — id (text pk), userId, name, exercises (JSON), isDeleted, deletedAt, createdAt, updatedAt, syncedAt, convexId
- `fitnessExercises` — id, userId, routineId (text, references convexId of parent routine), name, sets (integer), reps (integer), order (integer), trackSides (boolean, nullable), notes, deletedAt, createdAt, updatedAt, syncedAt, convexId
- `fitnessCalendarAssignments` — id, userId, dayKey, routineId (text), createdAt, updatedAt, syncedAt, convexId
- `fitnessWorkoutLogs` — id, userId, exerciseId (text), dayKey, setNumber, reps, weight, side (text, nullable), createdAt, updatedAt, syncedAt, convexId
- `fitnessExerciseNotes` — id, userId, exerciseId (text), dayKey, notes, createdAt, updatedAt, syncedAt, convexId
- `fitnessWorkouts` — id, userId, externalId, dayKey, startedAt, endedAt, durationSeconds, name, healthKitData (JSON), userMeta (JSON), source, isDeleted, deletedAt, createdAt, updatedAt, syncedAt, convexId

**Step 3:** Update `lib/db/schema/index.ts` — add `export * from './fitness'`

**Step 4:** Run `npx drizzle-kit generate` — confirm the migration file appears in `lib/db/migrations/`

## Files to create
- `lib/types/fitness.ts`
- `lib/db/schema/fitness.ts`

## Files to modify
- `lib/db/schema/index.ts` — add export

## Acceptance criteria
- `npx tsc --noEmit` passes
- `npx drizzle-kit generate` produces a migration file with all 6 CREATE TABLE statements using TEXT primary keys
- Branded IDs are used, no Convex imports in the type file
