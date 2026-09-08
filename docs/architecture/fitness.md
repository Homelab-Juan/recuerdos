---
domain: fitness
status: draft
last_reviewed: 2026-09-08
owner: juan
related: [./sync.md]
---

# Fitness

## 1. What it does (3-5 line summary)

Fitness is the app's training tracker: reusable routine templates with ordered exercises, a calendar that assigns one routine per day, per-set logging (reps × weight, optional left/right side), per-exercise daily notes, previous-session recall, per-day volume aggregation, and read-only imported workouts (Apple HealthKit via server ingestion) with heart-rate/energy detail plus editable user metadata (url, lugar). The daily screen also embeds the steps dashboard (goal, gauge, history strip), which is health data rendered inside the fitness UI. Everything renders from local SQLite first; Convex is transport plus server-side ingestion.

## 2. Module map

| Path | Responsibility |
|---|---|
| `app/workouts/_layout.tsx`, `app/workouts/index.tsx` | Thin route shell (`ProtectedRoute` + error boundary); renders `WorkoutsRoutinesScreen` from `domains/activity`. No `app/routines` route exists. |
| `domains/activity/screens/WorkoutsRoutinesScreen.tsx` | Swipeable tab container: Workouts tab + Routines tab. The only entry point for all fitness UI. |
| `domains/activity/hooks/useActivityOverview.ts` | Home-screen cards: composes `useWorkoutDay` (today's routine + steps) with health `useHealthTimeline`; consumed by `domains/home/hooks/useHomeData`. |
| `domains/activity/types/activity.types.ts` | `ActivityCard` / `SummaryMetric` card types for the home aggregation. |
| `domains/workouts/WorkoutsScreen.tsx` | Daily screen: day strip, steps goal card, steps gauge, assigned-routine card, `ExerciseCard` list, `WorkoutsCard`, planner + detail modals. |
| `domains/workouts/hooks/useWorkoutDay.ts` | Day orchestrator: assignment, routine name, exercises, logs, notes, previous session, volume range, steps-goal save (via health `trackerRepository`), optimistic log/note writes with sequence reconciliation, dev-latency probes. |
| `domains/workouts/hooks/useActivityDay.ts` | Steps slice: ingested workouts (`useWorkoutList`) + health steps tracker/events → `stepsHistory`, `stepsDashboard`, `healthSetup`; legacy steps-config normalization. |
| `domains/workouts/hooks/useWorkoutList.ts` | Shared local snapshot `workoutRepository.listWorkouts(userId, { limit })`; used by `WorkoutsCard` and `useActivityDay`. |
| `domains/workouts/hooks/useWorkoutDetail.ts` | Single-workout read (`getById`) + `saveUserMetadata` / `removeWorkout` passthrough to repository. |
| `domains/workouts/components/` | `DayStripDatePicker` (day strip with steps/workout dots), `DayCard`, `DayPlannerModal` (assign routine / rest day), `ExerciseCard`, `ExerciseForm`, `SetRow`, `WorkoutsCard` (synced-workouts list, client-side day filter), `modals/WorkoutDetailModal` (HR/energy detail, YouTube embed, url/lugar edit, delete). |
| `domains/workouts/types/workout.types.ts` | UI shapes `Log`, `Exercise`, `NoteDoc`, `Routine` (subset projections of repo types). |
| `domains/routines/RoutinesScreen.tsx`, `domains/routines/hooks/useRoutines.ts` | Template management: routine rail, rename, exercise CRUD, drag reorder; all through `routineRepository`. |
| `domains/routines/components/` | `RoutineRail`, `ExerciseRow`, `CreateRoutineModal`, `EditExerciseModal`. |
| `domains/routines/types/routine.types.ts` | `Routine` / `Exercise` domain shapes (adds `routineId` to exercises). |
| `lib/db/schema/fitness.ts` | 6 text-PK tables: `fitness_routines` (with `exercises` JSON snapshot), `fitness_exercises`, `fitness_calendar_assignments`, `fitness_workout_logs`, `fitness_exercise_notes`, `fitness_workouts` (`healthKitData`/`userMeta` JSON). All carry `userId`, `createdAt`, `updatedAt`, `syncedAt`, `convexId`. |
| `lib/repositories/fitness/routineRepository.ts` | Routine/exercise CRUD + `rebuildRoutineExercises` (rewrites embedded `exercises` JSON); every write enqueues sync; Strategy 16-A FK resolution on child payloads. |
| `lib/repositories/fitness/workoutRepository.ts` | Assignments (day upsert), set logging (natural-key upsert), note upsert, volume aggregation, previous-session lookups, workout list/get/update-metadata/delete; every write enqueues sync. |
| `lib/types/fitness.ts` | Canonical `Routine`, `ExerciseRef`, `CalendarAssignment`, `WorkoutLog`, `ExerciseNote`, `Workout`, flattened `WorkoutDetail`. |
| `convex/schema.ts` (`fitness_*`) | Server tables + indexes (`by_user_day`, `by_exercise_day`, `by_routine_order`, …); server `fitness_routines` has no `exercises` snapshot, server `fitness_exercises` has no `userId`. |
| `convex/sync/applyChanges.ts` (`fitness_*` branches) | Per-table insert/update/delete with ownership checks; drops local-only fields (`id`, `convexId`, `createdAt`, `syncedAt`, `exercises`, `userId` on exercises); same-batch `insertIdMap` FK remap for routine/exercise parents. |
| `convex/sync/strategies.ts` + `convex/sync/getChangesSince.ts` | Pull scoping: `user` for routines/assignments/logs/notes/workouts; `via_routines` for exercises (enumerated per owned routine, `userId` synthesized onto rows). |
| `convex/publicIngestion.ts` + `convex/http.ts` | `POST /public/workout-ingest`: validates HealthKit-style payloads, upserts `fitness_workouts` by `(userId, externalId)`, skips `Interior Caminar` and unparseable dates. |
| `convex/shared/workoutData.ts` | Validators/types for ingested heart-rate and active-energy arrays. |
| `convex/migrations.ts` | `backfillUpdatedAt_*` for 5 fitness tables (routines, exercises, assignments, logs, notes; no workouts entry). |
| `i18n/en.ts` + `i18n/es.ts` | `workouts.*`, `routines.*`, `healthWorkouts.*`, `activity.*`, `tabs.workouts`/`tabs.routines` strings. |

## 3. Data flow

```mermaid
flowchart LR
    Screen[WorkoutsScreen / RoutinesScreen] --> Hook[useWorkoutDay / useRoutines / useWorkoutList / useWorkoutDetail]
    Hook -->|read via useStaleWhileRevalidate + useSwipeableTab writeCount| Repo[routineRepository / workoutRepository]
    Hook -->|logSet / upsertNote / assignRoutine / routine CRUD| Repo
    Repo -->|insert/update/delete row| SQLite[(SQLite)]
    Repo -->|rebuildRoutineExercises: embedded exercises JSON| SQLite
    Repo -->|enqueueWrite + resolveFkField Strategy 16-A| Queue[sync_queue]
    Queue --> Engine[SyncEngine.drain]
    Engine -->|applyChanges, insertIdMap FK remap| Convex[(Convex)]
    Convex -->|getChangesSince: user + via_routines| Engine
    Engine -->|server-wins upsert, id=convexId on fresh inserts| SQLite
    Ingest[HealthKit JSON → /public/workout-ingest] -->|upsert by userId+externalId| Convex
    SQLite -->|writeCount re-render| Hook
    Health[health_trackers / health_events] -->|trackerRepository / eventRepository| Hook
```

Explain the diagram: writes always land in SQLite first via the repository (e.g. `logSet` upserts the set row by its natural key, `assignRoutine` upserts by `(userId, dayKey)`, routine edits go through `rebuildRoutineExercises` for the embedded snapshot), then `enqueueWrite` appends an encrypted queue row, so the UI re-renders immediately via `useStaleWhileRevalidate` + swipeable-tab write counts without waiting for the network. `SyncEngine.drain()` pushes to `applyChanges`, which enforces ownership (exercises authorized through their parent routine) and remaps client-UUID FKs via same-batch `insertIdMap` plus the durable `sync_id_map`. Pull is `user`-scoped except `fitness_exercises`, which is enumerated per owned routine (`via_routines`) with `userId` synthesized onto rows the server never stores. Imported workouts never originate on-device: HealthKit JSON hits the public HTTP endpoint, upserts server-side by `(userId, externalId)`, and reaches devices only through pull. Conflict behavior is inherited from sync: no field merge, server wins. Steps data is not fitness-owned: `useActivityDay` reads health trackers/events and `useWorkoutDay.handleSaveStepsGoal` writes the steps goal back through the health `trackerRepository`.

## 4. Dependencies

- **Depends on:** [sync](./sync.md) (every repository write calls `enqueueWrite`; `SyncEngine` push/pull, `sync_id_map` FK resolution, `TABLE_MAP` entries, `user`/`via_routines` pull strategies, `applyChanges` ownership checks); health domain (no per-domain doc exists yet to link — `trackerRepository` + `eventRepository` reads in `useActivityDay`, steps-goal writes in `useWorkoutDay`, `useHealthTimeline` in `useActivityOverview`); app shell (`lib/db` driver + schema, `lib/auth` user id, `lib/repositories/writeCounter` + `useSwipeableTab`/`useStaleWhileRevalidate` reactivity, `shared/utils` date/number helpers, `i18n` strings). Future link: `[health](./health.md)`.
- **Depended on by:** home (`domains/home/hooks/useHomeData` → `useActivityOverview` → `useWorkoutDay`); settings restore/status UI reads fitness tables (`hasLocalData` probes all six fitness tables; `useSyncStatus` counts fitness queue rows); no finance/hogar/social imports of fitness repositories were found.
- **External dependencies:** Convex backend (`applyChanges`/`getChangesSince`, public `/public/workout-ingest` HTTP endpoint); no on-device HealthKit API import was found among the files read — device data arrives as server-ingested JSON.

## 5. Actual state

- **Done and stable:** local-first routine/exercise/assignment/log/note CRUD through repositories with sync enqueue on every write; Strategy 16-A FK handling (local rows keep client UUIDs, payloads resolve through `sync_id_map`, same-batch `insertIdMap` remap server-side); natural-key upserts for sets and notes with optimistic UI + sequence reconciliation in `useWorkoutDay`; previous-session recall, volume aggregation, day-strip dots; routine delete cascading exercises + assignments locally with one queued delete per row; server ownership checks with parent-mediated exercise authorization; `via_routines` pull for user-less exercise rows; ingestion upsert by `(userId, externalId)`; routine/exercise/workout repository unit tests plus hook runtime tests.
- **Half-done / known tech debt:** two identity conventions in one domain — `routineRepository` keys everything by local `id` while `workoutRepository` surfaces `convexId ?? id` but looks up the `id` column (see open questions 1–2); `rebuildRoutineExercises` rewrites the embedded `exercises` snapshot + `updatedAt` locally without enqueueing the routine, while the server strips and never stores that snapshot; `WorkoutsCard` filters by day client-side over a capped `listWorkouts` with no day predicate in the repository; `getPreviousLogsForExercises`/`getPreviousNotesForExercises` fan out ~2 queries per exercise (N+1); steps-goal state lives in health tracker config with legacy-key normalization duplicated in `useActivityDay` and `useWorkoutDay`; `deleteRoutine` orphans logs/notes pointing at deleted exercises (no cascade); calendar uniqueness is app-layer get-then-write with no server constraint.
- **Ghost code (exists but unused, or unclear if used):** `useWorkoutDay` third parameter `_weekOffset` (the screen computes a week offset and passes it; the hook never reads it); `domains/workouts/constants/navItems.ts` (`WORKOUT_NAV_ITEMS`, no consumer found among files read); tiny test files that read like stubs (`useWorkoutDay.test.ts` 16 lines, `useWorkoutList.test.ts` 19 lines, `DayStripDatePicker.test.ts` 15 lines, `WorkoutDetailModal.test.ts` 26 lines, `WorkoutsScreen.test.ts` 28 lines); `devLog` latency probes in `useWorkoutDay` (`__DEV__` console only); server-mutation names in comments with no matching Convex module (`convex/workout/workouts.*`, "assignRoutine mutation").

## 6. Open questions / things that don't add up

1. Workout identity split (most serious): `drizzleRowToLog/Note/Workout/Assignment` return `convexId ?? id`, but `getById`, `updateUserMetadata`, and `deleteWorkout` match `eq(fitnessWorkouts.id, workoutId)`. After the originating device's push round-trips, local `id` stays the client UUID while the listed id becomes the Convex `_id` — so opening, renaming metadata on, or deleting a synced workout by its listed id misses (`getById` → null) or throws `Workout not found` on that device. Second devices work (pull inserts set `id = convexId`). Is the lookup missing a `convexId` fallback, or should mappers return local `id` like `routineRepository` does?
2. `reorderExercises` enqueues each reorder with `recordId: item.id` (raw local id, no `convexId ?? id` fallback) while `updateExercise`/`deleteExercise` use `existing.convexId ?? existing.id`. After round-trip, reorder pushes address a client UUID the server never stored (`ctx.db.get` → null → reject → 3 strikes → `conflict`). Is reorder silently broken for synced exercises?
3. `rebuildRoutineExercises` bumps the local routine's `exercises` JSON + `updatedAt` without `enqueueWrite`, and `applyChanges` strips `exercises` on routine push — the server never stores the snapshot. On a fresh device the pulled routine row has no `exercises`, so `Routine.exercises` reads `[]` even after exercises arrive via `via_routines`. Which consumers read the embedded snapshot vs `listExercises`, and is the snapshot vestigial or load-bearing?
4. Three comments reference a server direct-mutation path that does not exist: `updateUserMetadata` cites `convex/workout/workouts.updateWorkoutUserMetadata`, `WorkoutDetail` cites `convex/workout/workouts.getWorkoutDetail`, and the schema comment says calendar uniqueness is enforced "via upsert in assignRoutine mutation" — but there is no `convex/workout/` directory; only the sync path and `publicIngestion` remain. Was a direct-mutation layer deleted, and are the comments (and the "mirrors server overwrite semantics" claim) still accurate?
5. `logSet`/`upsertNote` existing-row lookups are not scoped by `userId` (exercise + day + set + side only) while every read is user-scoped. UUID exercise ids make collisions unlikely, but is the missing predicate intentional?
6. `deleteRoutine` cascades local exercises + assignments and enqueues each delete, but leaves `fitness_workout_logs`/`fitness_exercise_notes` rows keyed by the deleted exercise ids orphaned. Do previous-session lookups and volume aggregates then reference ghost exercises, and should the cascade (local + queued) cover them?
7. `WorkoutsCard` applies the `dayKey` filter client-side over `listWorkouts` capped at 90 rows (10 without `dayKey`), and the repository has no day predicate. Beyond 90 workouts, can a day's imported workout silently disappear from the card?
8. `useWorkoutDay(selectedDayKey, plannerVisible, _weekOffset, pastDays)` ignores `_weekOffset` while `WorkoutsScreen` computes `weekOffset` from the selected day and passes it. Dead plumbing from a removed week-window query, or a half-finished pagination plan (alongside the `pastDays` + `extendPast` mechanism)?
9. `getPreviousLogsForExercises` issues ~2 sequential queries per exercise (latest day, then that day's sets) plus 1 per exercise for notes. Noticeable on large routines — is the N+1 acceptable, or should it be one `IN` query per table?
10. Calendar uniqueness `(userId, dayKey)` is a local get-then-insert with no unique index and no server constraint; two devices assigning different routines to the same day concurrently would create duplicate rows, and `getAssignmentForDay().get()` would then pick one arbitrarily. Is last-writer-wins defined anywhere for this case?
11. `via_routines` pull synthesizes `userId` onto exercise rows the server never stores, and `applyChanges` strips `userId` on exercise push. Any reader filtering exercises by `userId` (rather than `routineId`) would behave differently per device — does such a reader exist?
12. Steps-goal editing lives in fitness (`useWorkoutDay.handleSaveStepsGoal` writes health `trackerRepository`), while goal math lives in `useActivityDay` with its own legacy-config normalization (`goalDaily` / `monthlyGoalDailySteps` / `defaultDailyGoalSteps` + `monthlyGoals` overrides). If health later changes the tracker config shape, fitness breaks silently — should the write path move behind a health-domain function?
13. Naming split: the documented "fitness" name exists only in `lib/` + `convex/` + sync table names; routes say `workouts`, UI folders are `domains/workouts` + `domains/routines` + `domains/activity`, and the single route serves a two-tab screen. Is `activity` a third fitness sub-area or the start of a separate home-activity concept that happens to host fitness tabs?
14. Ingestion silently drops `Interior Caminar` workouts and unparseable-date rows by hardcoded name check, with counts returned to the caller but no on-device surfacing found. Is silent server-side filtering the intended UX, and where do those skipped counts go?
15. `convex/migrations.ts` backfills `updatedAt` for 5 fitness tables but not `fitness_workouts` (ingestion writes set `updatedAt` at insert; user-meta edits force it via push). Do pre-migration workout rows without `updatedAt` fall outside the `by_user_updatedAt` pull window forever?
