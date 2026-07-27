# Task 02 — Fitness repositories

## Goal
Create `lib/repositories/fitness/routineRepository.ts` and `workoutRepository.ts` implementing full CRUD + soft-delete for all 6 fitness tables, following the pattern from `transactionRepository.ts`.

## Context
- Study `lib/repositories/finance/transactionRepository.ts` and `accountRepository.ts` for the exact CRUD pattern
- `enqueueWrite` is called on every mutation with `tableName` set to the Convex table name
- Fitness tables have no denormalized aggregates (no triggers needed)
- Routines use soft-delete with cascade to exercises + calendar assignments
- Exercises within a routine have an `order` field for sorting
- Branded IDs: `RoutineId`, `ExerciseId` from `@/lib/types/branded`

## Invariants
- Repositories never import from `convex/`
- All writes go through repository → `enqueueWrite`
- IDs use `generateId()` from `lib/sync/idGenerator.ts`
- Every table has `userId` column for multi-tenant isolation

## Steps

**Step 1:** Create `lib/repositories/fitness/routineRepository.ts`

Methods:
- `list(userId)` — returns all non-deleted routines (isDeleted !== true)
- `getById(id: RoutineId)` — returns routine or null
- `create(data)` — generates UUID, sets createdAt/updatedAt, inserts into fitnessRoutines, enqueues write
- `update(id: RoutineId, patch)` — patches routine fields, enqueues
- `softDelete(id: RoutineId)` — sets deletedAt + updatedAt, enqueues
- `listExercises(routineId: RoutineId)` — returns exercises for a routine, ordered by `order`
- `addExercise(routineId: RoutineId, data)` — inserts exercise with next `order`, enqueues
- `updateExercise(exerciseId: ExerciseId, patch)` — patches exercise, enqueues
- `deleteExercise(exerciseId: ExerciseId)` — soft-deletes exercise, enqueues
- `reorderExercises(items: { id: ExerciseId; order: number }[])` — updates order fields in a transaction, enqueues each

**Step 2:** Create `lib/repositories/fitness/workoutRepository.ts`

Methods:
- `getAssignmentForDay(userId, dayKey)` — returns CalendarAssignment or null
- `getAssignmentsForRange(userId, startKey, endKey)` — returns assignments in a dayKey range
- `assignRoutine(userId, dayKey, routineId)` — upsert assignment (find existing by userId+dayKey, update or insert), enqueues
- `unassignDay(userId, dayKey)` — deletes assignment by userId+dayKey, enqueues
- `getLogsForDay(userId, dayKey)` — returns all workout logs for a day
- `logSet(userId, data)` — upsert a log row (match on exerciseId+dayKey+setNumber+side), enqueues
- `getNotesForDay(userId, dayKey)` — returns all exercise notes for a day
- `upsertNote(userId, data)` — upsert exercise note (match on exerciseId+dayKey), enqueues
- `getVolumeForRange(userId, startKey, endKey)` — aggregated volume (SUM reps × weight) grouped by dayKey
- `listWorkouts(userId, opts?)` — returns non-deleted workouts, filtered by dayKey range

**Step 3:** Update `lib/repositories/index.ts` — add exports:
```typescript
export { routineRepository } from './fitness/routineRepository'
export { workoutRepository } from './fitness/workoutRepository'
```

## Files to create
- `lib/repositories/fitness/routineRepository.ts`
- `lib/repositories/fitness/workoutRepository.ts`

## Files to modify
- `lib/repositories/index.ts` — add exports

## Acceptance criteria
- `npx tsc --noEmit` passes
- Every mutating method calls `enqueueWrite` as the last step
- Repository files never import from `convex/`
- All methods use `getDb()` from `@/lib/db/driver`
