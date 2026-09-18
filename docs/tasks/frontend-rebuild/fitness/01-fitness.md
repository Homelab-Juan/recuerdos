# Fitness batch — workout-day collapse + routine-library + exercise-progress + renditions

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.3, §5.1, §6.2. Module
map + data flow: `docs/architecture/fitness.md`. Auth (binding): Q4
modern-only; Q6 compute-in-hook (NO new derived table / trigger / column /
migration); per-entity write-counter invalidation preserved (kickoff condition
2 — a collapse of N hooks into 1 keeps narrow `useWriteCount`/`useSwipeableTab`
scopes per entity, never a full-screen refetch on a single-entity write).
Branch: `frontend-rebuild-fitness` (from `frontend-rebuild-foundation`,
never merged/pushed).

Scope rule: everything above SQLite is open; the 6 fitness tables,
`routineRepository`/`workoutRepository`, sync engine, and the pure domain
modules (`planVsActual.ts`, `series.ts` + their tests) are BELOW the line —
adapter-only, never rewrite the math. No Convex / sync changes.

## Current fitness hooks (8)

| Hook | Role | Consumer(s) |
|---|---|---|
| `workouts/hooks/useWorkoutDay` | day orchestrator (assignment, exercises, logs, notes, prev-session, planner, volume, steps-goal save) | `WorkoutsScreen`, `useActivityOverview` |
| `workouts/hooks/useWorkoutDetail` | single imported-workout read (`getById`) + `saveUserMetadata`/`removeWorkout` | `WorkoutDetailModal` |
| `workouts/hooks/useActivityDay` | steps slice (health trackers/events → `stepsHistory`/`stepsDashboard`/`healthSetup`) + ingested `useWorkoutList` | composed into `useWorkoutDay` |
| `workouts/hooks/useWorkoutList` | shared `listWorkouts` snapshot (day-predicate pushed to repo) | `WorkoutsCard`, `useActivityDay` |
| `workouts/hooks/useWorkoutTimeSeries` | imported-workout HR/energy curves (`toWorkoutSeries`) | `WorkoutTimeSeriesView` |
| `workouts/hooks/usePlanVsActualHeatmap` | plan-vs-actual heatmap (`buildPlanVsActualHeatmap`) | `PlanVsActualView` |
| `routines/hooks/useRoutines` | routine/exercise template CRUD + reorder | `RoutinesScreen` |
| `activity/hooks/useActivityOverview` | home aggregation over `useWorkoutDay` + `useHealthTimeline` | `useHomeData` (home) |

## Hook verdicts (binding, plan §2.3) + resolution

- **Workout day** `useWorkoutDay` + `useWorkoutDetail` + `useActivityDay` →
  one `useWorkoutDay(dayKey)` query-hook. `useWorkoutDetail` **DROPPED**: its
  single-workout read is served from the day view's ingested-workout snapshot
  (compute-in-hook, Q6); its mutations move onto `useWorkoutDay` as
  `handleSaveWorkoutMetadata`/`handleDeleteWorkout`. `useActivityDay` is the
  health steps slice (cross-domain read) — **KEPT as a composable** consumed by
  `useWorkoutDay` (not a second screen hook; §1.5 activity composes).
- **Routine library** `useRoutines` → REWRITE as a routine-library management
  hook (form/mutation over `routineRepository`, narrow invalidation).
- **Timeseries** `useWorkoutTimeSeries` + `useWorkoutList` → one
  `useExerciseProgress(exerciseId)` query-hook. `useWorkoutList` stays the
  shared snapshot primitive (used by `WorkoutsCard`); `useExerciseProgress` is
  the timeseries screen query-hook built on it.
- **Plan vs actual** `usePlanVsActualHeatmap` → **KEEP** (narrow, serves view).

Final fitness surface: `useWorkoutDay` (day), `useRoutineLibrary` (library,
renamed `useRoutines`), `useExerciseProgress` (timeseries),
`usePlanVsActualHeatmap` (KEEP) = 4 screen/entity hooks, + shared
`useWorkoutList` primitive + composable `useActivityDay`. Plan §5.1 "Workouts
7 → 3" is the rough target; the 3 routes resolve to 3 query-hooks
(day/plan-vs-actual/timeseries) + 1 management hook.

## Tests that gate this (must not become NEW failures)

- `useWorkoutDay.test.ts` (source-grep): `useWorkoutDay.ts` must contain
  `useSwipeableTab(['fitness_workouts', 'fitness_workout_logs'])` and NOT the
  3-table variant — the per-entity volume scope.
- `useWorkoutDay.runtime.test.ts`: mounts `useWorkoutDay(day, false)`; mocks
  `./useActivityDay`, `@/lib/repositories` (no `useWriteCount`), `@/shared/ui/
  components` (`useSwipeableTab`). Requires the return shape
  (`routineId`, `displayContext`, `displayExercises/Logs/Notes/Previous*`,
  `isLoading/isRefreshing/error`, `handleLog`, `handleSaveNote`) and the
  dependent-query activation / day-switch reset / optimistic-reconcile
  semantics. `useWorkoutDay` must keep importing `./useActivityDay` and
  `@/lib/repositories` (never `useWriteCount` from that barrel).
- `useWorkoutList.test.ts` (source-grep): `useWorkoutList.ts` keeps
  `queryKey:'fitness.workouts.list'`, `userId: userId ?? undefined`,
  `resourceKey:`limit=…`, `listWorkouts(userId, {…dayKey`); `WorkoutsCard`
  keeps `useWorkoutList` and passes `dayKey` (no `.filter((workout)`).
- `useActivityDay.test.ts` (runtime): `./useActivityDay` keeps
  `refreshSteps` + aggregate `isLoading/isRefreshing/error`.
- `planVsActual.test.ts`, `series.test.ts` (pure math — untouched),
  `PlanVsActualView.test.ts`, `WorkoutDetailModal.test.ts` (if any).

## Sub-batches (each independently shippable, gate after each)

### A — workout-day hook collapse + screen
1. `useWorkoutDay(selectedDayKey, plannerVisible = false, pastDays = 14)` —
   drop dead `_weekOffset` (fitness.md §6 Q8: confirmed unused); keep the five
   narrow `useSwipeableTab` per-entity scopes and the `./useActivityDay`
   composition; keep the optimistic sequence reconciliation.
2. Expose the day's ingested workouts + add `handleSaveWorkoutMetadata(id,
   {url,lugar})` and `handleDeleteWorkout(id)` (mutations on the day
   query-hook; `fitness_workouts` write scope already covered).
3. `WorkoutsCard.onWorkoutPress` → pass the tapped workout object; the screen
   stores it and hands it to `WorkoutDetailModal` as a prop + the two mutation
   callbacks. `WorkoutDetailModal` no longer imports `useWorkoutDetail`.
4. Delete `useWorkoutDetail.ts`; remove from `workouts/hooks/index.ts`.
5. Update `WorkoutsScreen` (drop `weekOffset`) and `useActivityOverview`
   (`useWorkoutDay(selectedDayKey, false)`).

### B — routine-library management hook
REWRITE `useRoutines` → `useRoutineLibrary`: routine list + selected-routine
exercises read (narrow `useSwipeableTab(['fitness_routines','fitness_exercises'])`)
+ form/mutation callbacks (create/rename/delete routine; add/save-edit/
delete/reorder exercise) over `routineRepository`. `RoutinesScreen` consumes the
one management hook; public return shape preserved so the screen is a thin
consumer. (Renames the export; keep a `useRoutines` alias only if a test
references the old name — check first.)

### C — timeseries `useExerciseProgress` + KEEP plan-vs-actual
`useWorkoutTimeSeries` → `useExerciseProgress(exerciseId?)`: reads
`useWorkoutList` shared snapshot → `toWorkoutSeries` (pure, unchanged).
`WorkoutTimeSeriesView` consumes it. `usePlanVsActualHeatmap` untouched (KEEP).
Delete `useWorkoutTimeSeries.ts`; update `workouts/hooks/index.ts`.

### D — desktop/mobile renditions + final axe
Per §2.3 table: Day — desktop day column + routine-library side panel /
mobile day-first inline; Plan-vs-actual — desktop full heatmap / mobile
week-strip + summary (verify existing `useWideLayout` split); Timeseries —
desktop multi-series / mobile one-exercise selector; Routine library —
desktop side panel / mobile section. All color via `useTheme()` tokens; new
user strings in `i18n/es.ts` + `i18n/en.ts`.

## Gates (after EACH sub-batch)
`node scripts/rebuild-gate.mjs fitness --axe`: tsc 0; lint 0 errors (2
pre-existing warnings OK); vitest — no new failure vs `fitness/baseline.txt`
(must equal Foundation baseline: 15 failed / same 10 files); axe 7 routes ×
modern/modern-dark = 14 runs, 0 violations.

## Deviations from plan (recorded here as they arise)
(none yet)
