# Task 19 — Migrate workouts/activity remaining Convex reads to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/workouts/hooks/useWorkoutDay.ts`, `domains/workouts/hooks/useActivityDay.ts`, `domains/workouts/components/WorkoutsCard.tsx`  
**Files created:** none  
**Done when:** Workouts and activity hooks/components no longer call `useCachedQuery` for health/workout data.

## Problem

Remaining Convex reads:

- `useWorkoutDay.ts`: `api["health/steps"].setMonthlyStepsGoal` (mutation), `api["health/steps"].listStepsHistory` (query).
- `useActivityDay.ts`: `api["health/steps"].listStepsHistory`, `api["health/dashboard"].getSetupState`, `api["health/steps"].getStepsDashboard`.
- `WorkoutsCard.tsx`: `api.workout.workouts.getWorkoutsForUser`.

## Invariants

- Steps data moves to `eventRepository` (health events).
- Workout list data moves to `workoutRepository`.
- Setup state moves to `trackerRepository`.

## Steps

### Step 1 — Steps history

Steps are health events. Use `eventRepository.listByTracker(userId, stepsTrackerId, ...)`.

### Step 2 — Steps dashboard/setup

Use `trackerRepository.getDashboardData(userId, dayKey)` or `trackerRepository.list(userId, { type: 'steps' })`.

### Step 3 — Workouts list

Use `workoutRepository.listWorkouts(userId, ...)`.

### Step 4 — Monthly steps goal mutation

Replace `useConvexMutation(api["health/steps"].setMonthlyStepsGoal)` with `trackerRepository.update(stepsTrackerId, { config: { ... } })`.

## Acceptance criteria

1. No `useCachedQuery` or `useConvexMutation` for health/workout in the three files.
2. `npx tsc --noEmit` passes.
3. Workouts and activity screens still work.

## Notes for agent

- This task depends on Task 07/08 (health repository completeness).
- The steps tracker config shape must match what the UI expects.
