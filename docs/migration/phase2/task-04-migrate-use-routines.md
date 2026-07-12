# Task 04 — Migrate `useRoutines` hook

## Goal
Replace Convex queries/mutations in `domains/routines/hooks/useRoutines.ts` with repository calls. The public API must remain identical so `RoutinesScreen.tsx` requires zero changes.

## Context
- Current `useRoutines.ts` uses `useCachedQuery(api.workout.routines.listAll)`, `useCachedQuery(api.workout.routines.getExercises)`, and 7 Convex mutations
- It manages `selectedId` state tracking which routine is active, with auto-select logic
- Returns: `routines`, `selectedId`, `setSelectedId`, `selectedRoutine`, `exercises`, `handleCreate`, `handleDelete`, `handleAddExercise`, `handleSaveEdit`, `handleDeleteExercise`, `handleReorder`, `commitRename`
- Study the migrated `useTransactions.ts` (Phase 1 output) as the canonical hook pattern
- Branded IDs `RoutineId` and `ExerciseId` replace `Id<'fitness_routines'>` and `Id<'fitness_exercises'>`

## Invariants
- Screens never import repositories directly — screens import hooks only
- The hook's public API must be identical (same return shape, same method signatures)
- `selectedId` must still be tracked locally (it's UI state, not server state)

## Steps

**Step 1:** Update `domains/routines/types/routine.types.ts` — replace Convex `Id<'fitness_*'>` with branded IDs from `@/lib/types/branded`. The `Routine` and `Exercise` shapes remain the same but use `RoutineId` and `ExerciseId` instead of Convex `Id` types. The `_id` field becomes `id`.

**Step 2:** Rewrite `useRoutines.ts` following the `useTransactions.ts` pattern:
- Replace `useCachedQuery(api.workout.routines.listAll)` → `routineRepository.list(userId)` called in a `useCallback` + `useEffect` with `useState`
- Replace `useCachedQuery(api.workout.routines.getExercises, ...)` → `routineRepository.listExercises(selectedRoutineId)` called when `selectedRoutineId` changes
- Replace each `useConvexMutation(...)` — wrap the corresponding `routineRepository.*` method in a `useCallback`
- Preserve the `selectedId` auto-select logic (select first routine on load, reset on delete)
- Call `load()` after every mutation to refresh state

## Files to modify
- `domains/routines/hooks/useRoutines.ts`
- `domains/routines/types/routine.types.ts`

## Acceptance criteria
- `RoutinesScreen.tsx` works identically (no changes to it)
- `npx tsc --noEmit` passes
- All Convex imports are removed from the hook
- Creating, renaming, deleting routines and exercises all write to SQLite + sync_queue
