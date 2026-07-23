# Task 05 — Clean up soft-delete remnants in health/fitness repositories

**Spec section:** Recent `remove-soft-deletes` commits  
**Files modified:** `lib/repositories/health/eventRepository.ts`, `lib/repositories/health/trackerRepository.ts`, `lib/repositories/fitness/routineRepository.ts`, `lib/repositories/fitness/workoutRepository.ts`, `lib/db/schema/health.ts`, `lib/db/schema/fitness.ts`  
**Files created:** none  
**Done when:** Health and fitness repositories use hard deletes consistently, matching the finance hard-delete direction.

## Problem

Recent commits purged soft deletes (`isDeleted`/`deletedAt`) from finance, but health and fitness repositories still reference them:

- `lib/repositories/health/eventRepository.ts`: `deletedAt` filtering and `softDelete` method.
- `lib/repositories/health/trackerRepository.ts`: `deletedAt` filtering.
- `lib/repositories/fitness/routineRepository.ts`: `isDeleted`, `deletedAt`, and `softDelete` method.
- `lib/repositories/fitness/workoutRepository.ts`: `isDeleted`, `deletedAt`.
- `lib/db/schema/health.ts`: `deletedAt` column on `health_events` and `health_tracker_items`.
- `lib/db/schema/fitness.ts`: `isDeleted` and `deletedAt` columns on `fitness_routines`, `fitness_exercises`, `fitness_workouts`.

## Invariants

- All domains use hard deletes for user data.
- Sync push sends `delete` operations, not `update` with `deletedAt`.
- Local SQLite schema does not contain soft-delete columns for health/fitness.

## Steps

### Step 1 — Update health repositories

In `eventRepository.ts`:

1. Replace `softDelete` with `delete` that calls `db.delete(healthEvents).where(eq(healthEvents.id, id))`.
2. Remove `deletedAt` from queries and mapping.
3. Update `enqueueWrite` to use `operation: 'delete'`.

In `trackerRepository.ts`:

1. Remove `deletedAt` filtering from queries.
2. Replace soft delete with hard delete.

### Step 2 — Update fitness repositories

In `routineRepository.ts` and `workoutRepository.ts`:

1. Remove `isDeleted` and `deletedAt` from mapping and queries.
2. Replace `softDelete` with hard delete.
3. Update sync push to use `operation: 'delete'`.

### Step 3 — Update schemas and migrations

1. Remove `deletedAt` from `health_events` and `health_tracker_items`.
2. Remove `isDeleted` and `deletedAt` from `fitness_routines`, `fitness_exercises`, and `fitness_workouts`.
3. Generate a new Drizzle migration.
4. Regenerate `lib/db/migrations/index.ts`.

### Step 4 — Update consumers

Find callers of `eventRepository.softDelete`, `routineRepository.softDelete`, etc., and replace with `delete`.

## Acceptance criteria

1. No `isDeleted`/`deletedAt` references remain in health/fitness repositories or schemas.
2. `npx tsc --noEmit` passes.
3. `npm run test -- --run` baseline passes.
4. Sync push uses `delete` operation for health/fitness deletions.

## Notes for agent

- This is a breaking schema change. Existing local databases will need the migration to drop columns. SQLite supports `DROP COLUMN` in recent versions; test on target platforms.
- If dropping columns is risky, consider a two-step migration: first stop reading the columns, then drop them in a later release.
- The finance domain already went through this process; use it as a reference.
