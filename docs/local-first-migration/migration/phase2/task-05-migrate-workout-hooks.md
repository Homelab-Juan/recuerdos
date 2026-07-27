# Task 05 — Migrate `useWorkoutDay` + `useActivityDay` hooks

## Goal
Replace Convex queries/mutations in `domains/workouts/hooks/useWorkoutDay.ts` and `useActivityDay.ts` with repository calls. Public API unchanged.

## Context
- `useWorkoutDay` is the most complex fitness hook (~343 lines)
- It subscribes to: calendar context, exercises, session data, previous logs/notes, planner routines, volume range, steps goals
- It exposes mutations: `handleLog`, `handleSaveNote`, `handleAssignRoutine`, `handleUnassignDay`, `handleSaveStepsGoal`
- `useActivityDay` fetches ingested workouts + steps history + health setup + steps dashboard
- The steps goals/health setup data comes from the health domain — for Phase 2, this hook still reads from Convex (health is Block B, tasks 06–10). Use a dual pattern: fitness data from repos, health data from Convex (temporarily).
- Steps-related Convex subscriptions must coexist with repository reads without causing React render errors or hook ordering violations. The simplest approach: keep `useCachedQuery` calls for steps/health data at the same position in the hook, and replace only the fitness-specific subscriptions.

## Invariants
- React hook call order must not change conditionally — keep Convex hooks in the same position, just add `'skip'` when the data comes from repositories
- The public return shape must be identical
- Screens (`WorkoutsScreen.tsx`) require zero changes

## Steps

**Step 1:** Update `domains/workouts/types/workout.types.ts` — replace `Id<'fitness_*'>` with branded IDs from `@/lib/types/branded`. The `_id` field becomes `id`.

**Step 2:** Rewrite `useWorkoutDay.ts`:
- Calendar context: `workoutRepository.getAssignmentForDay(userId, dayKey)` → useState/useEffect
- Exercises: `routineRepository.listExercises(routineId)` when routineId is available
- Session data (logs + notes): `workoutRepository.getLogsForDay(userId, dayKey)` + `workoutRepository.getNotesForDay(userId, dayKey)` combined into one state
- Previous logs/notes: same repository methods with a different dayKey range
- Planner routines: `routineRepository.list(userId)` when `plannerVisible` is true
- Volume range: `workoutRepository.getVolumeForRange(userId, startKey, endKey)`
- Mutations: wrap `workoutRepository.*` and `routineRepository.*` in useCallback
- **Keep** the Convex steps/health subscriptions (`useCachedQuery` for stepsHistory, stepsDashboard, healthSetup, monthlyGoalsData) — these remain as-is and will be migrated in tasks 09–10. They stay at the same position in the hook to avoid ordering violations.

**Step 3:** Rewrite `useActivityDay.ts`:
- Ingested workouts: `workoutRepository.listWorkouts(userId, { dayKey })`
- Steps/health data: keep Convex subscriptions temporarily

## Files to modify
- `domains/workouts/hooks/useWorkoutDay.ts`
- `domains/workouts/hooks/useActivityDay.ts`
- `domains/workouts/types/workout.types.ts`

## Acceptance criteria
- `WorkoutsScreen.tsx` works identically (no changes to it)
- Routine assignment, log set, save note all write to SQLite + sync_queue
- Steps-related Convex subscriptions coexist with repository reads without React render errors or hook ordering violations
- `npx tsc --noEmit` passes
