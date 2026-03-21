# Modular Life Tracker Architecture

## 1) Objective

Evolve from workout-only toward a modular life tracker platform where new domains can be added with minimal schema churn.

This document now reflects two truths at the same time:

- what is already implemented in the current app,
- what remains as planned architecture.

## 2) Current State Snapshot (March 2026)

### 2.1 Frontend Surface

Mounted routes:

- `/workouts` (Entreno)
- `/routines` (Rutinas)
- `/health` (Salud dashboard)
- `/health/history` (Salud history)
- `/settings/user`

Architecture:

- `app/index.tsx` is redirect-only entry.
- `app/_layout.tsx` mounts providers and the bottom navigation shell.
- Feature logic lives in `features/workouts`, `features/routines`, and `features/health`.
- Route files under `app/*` are thin wrappers around feature screens.

### 2.2 Backend Surface (Convex)

Workout domain remains specialized and production-critical:

- `routines`
- `exercises`
- `calendarAssignments`
- `workoutLogs`
- `exerciseNotes`

Modular tracker foundations are live:

- `userTrackers`
- `trackerEvents`
- `trackerItems`
- `trackerGoals`

Not yet implemented in schema:

- `trackerCatalog`
- `dashboardLayouts`
- `dashboardModules`

### 2.3 Health Module Reality

Health is implemented on top of generic primitives with three tracker types:

- `weight`
- `medication`
- `measurement`

Current event modeling in `trackerEvents.data`:

- Weight: `{ entryType: "weight", weight, note? }`
- Body measurements: `{ entryType: "measurements", ...fields, note? }`
- Constants (blood pressure / glucose): `{ entryType: "health", subType: "measurement", payload }`
- Injection: `{ entryType: "health", subType: "injection", payload }`
- Injection day effects (child events): `{ entryType: "health", subType: "injection_day_effects", payload }` plus `parentEventId` and `cycleDay`

This gives a concrete parent/child cycle model for medication effects without adding dedicated tables.

## 3) Architecture Principles (Unchanged)

1. Configuration over table forks.
2. Shared primitives for events/items/goals.
3. Index-first, user-scoped reads.
4. Defensive ownership validation on every write path.
5. Progressive migration that keeps workout UX stable.

## 4) Canonical Data Model (Current)

### 4.1 Workout-Specific Tables

```text
routines             reusable workout templates
exercises            ordered exercise templates inside routines
calendarAssignments  maps (userId, YYYY-MM-DD) -> routineId
workoutLogs          one row per set (optional side)
exerciseNotes        one note per exercise/day
```

Notes:

- `routineDays` is intentionally removed.
- `exercises.deletedAt` is soft-delete (historical logs remain valid).

### 4.2 Generic Tracker Tables

```text
userTrackers         enabled tracker instances per user
trackerEvents        time-based records with flexible JSON payload
trackerItems         persistent entities (present but not yet mounted in UI)
trackerGoals         goal definitions per tracker
```

Current important fields:

- `userTrackers.type` is the tracker discriminator (`weight`, `medication`, `measurement`, etc.).
- `trackerEvents.trackerType` is denormalized for query efficiency.
- `trackerEvents.parentEventId`, `cycleDay`, `cycleLength` support injection cycles.
- `deletedAt` is the default soft-delete pattern for tracker events/items.

## 5) Index Strategy (Current)

Workout indexes:

- `routines.by_user`
- `exercises.by_routine`
- `exercises.by_routine_order`
- `calendarAssignments.by_user_day`
- `calendarAssignments.by_user_routine`
- `workoutLogs.by_user_day`
- `workoutLogs.by_exercise_day`
- `workoutLogs.by_exercise_day_set`
- `exerciseNotes.by_user_day`
- `exerciseNotes.by_exercise`
- `exerciseNotes.by_exercise_day`

Generic tracker indexes:

- `userTrackers.by_user`
- `userTrackers.by_user_enabled`
- `userTrackers.by_user_type`
- `userTrackers.by_user_lastEvent`
- `trackerEvents.by_user_day`
- `trackerEvents.by_user_tracker_day`
- `trackerEvents.by_user_tracker_time`
- `trackerEvents.by_user_parent`
- `trackerEvents.by_user_parent_cycleDay`
- `trackerItems.by_user_tracker`
- `trackerItems.by_user_name`
- `trackerItems.by_user_tracker_status`
- `trackerGoals.by_user`
- `trackerGoals.by_user_tracker`
- `trackerGoals.by_user_active`

## 6) Query and Subscription Rules

### 6.0 Cross-Feature Cache Layer (Current)

- Frontend query reads use a shared stale-while-revalidate hook: `src/hooks/useCachedQuery.ts`.
- Cache backend is MMKV via `src/lib/mmkv.ts` (native) with a compatible web fallback.
- Cache writes must follow Convex loading semantics:
	- `undefined` means loading and must not be persisted.
	- `null` is valid data and can be cached.
- Cache keys are deterministic using query function name + serialized args.
- Auth/token persistence for `ConvexAuthProvider` uses MMKV-backed `secureStorage`.
- Sign-out clears MMKV cache (`clearAll`) to avoid cross-account data leakage.

### 6.1 Workouts

- Use `calendar.getTodayContext` for assignment + routine in one read.
- Keep `routines.getExercises` scoped via `"skip"` when no routine is selected.
- Fetch logs/notes with `workoutLogs.getSessionData` instead of per-exercise subscriptions.
- Fetch previous-session hints in batched queries by exercise IDs.
- Use `useCachedQuery` across day-context/session/previous-session reads to prevent blank UI while subscriptions switch.

### 6.2 Health

- Use setup-gated reads (`"skip"` when setup is incomplete).
- Keep timeline reads batched (`listWeightHistory`, `listMeasurementHistory`, `listHealthMeasurements`, `listInjectionCycles`).
- Prefer MMKV-backed `useCachedQuery` for setup, dashboard, reference, timeline, and cycle reads.
- Keep lifecycle mutations soft-delete based (`deletedAt`) and maintain parent/child invariants for cycle events.
- Migration mutations remain available (`migrateLegacyHealthMeasurements`, `migrateLegacySideEffectsToCycleChildren`) and are safe to rerun with limits.

## 7) Ownership and Auth Pattern

Required pattern for mutations:

1. Resolve authenticated user (`requireAuth`).
2. Load parent record(s).
3. Enforce ownership (`record.userId === userId`).
4. Write.

For exercises, ownership is always through the parent routine (exercise rows do not store `userId`).

For cycle children (injection-day effects), enforce valid parent injection and valid `cycleDay` bounds.

## 8) Planned Next Layer (Not Implemented Yet)

The long-term modular architecture still targets:

- global tracker metadata/catalog (`trackerCatalog`),
- reusable dashboard layout/modules (`dashboardLayouts`, `dashboardModules`),
- dynamic form rendering metadata (`entrySchema`, `itemSchema`) for new tracker types,
- richer item-heavy domains (pantry, fridge, household, pet, etc.) on top of `trackerItems`.

These should be introduced additively without disrupting the current workout and health flows.

## 9) Migration Guidance

Phase A (current):

- Workout remains specialized.
- Health runs on generic primitives.
- Tracker foundations exist in schema.

Phase B:

- Add generic tracker CRUD modules (`trackers.ts`, `trackerEvents.ts`, `trackerItems.ts`, `trackerGoals.ts`) as reusable APIs.
- Move non-workout domains directly onto primitives.

Phase C:

- Add catalog + dashboard metadata tables when there is concrete product usage.
- Keep new read paths index-first and user-scoped.

## 10) Performance and Safety Checklist

- Every primary query should start from user-scoped indexes.
- Prefer batched reads over per-card subscriptions.
- Prefer MMKV-backed `useCachedQuery` for user-facing query reads to avoid loading flashes.
- Never cache Convex `undefined` loading states.
- Clear MMKV cache on sign-out before another user session begins.
- Keep day keys canonical: `YYYY-MM-DD`.
- Use soft-delete (`deletedAt`) by default for tracker events/items.
- Use defensive null/empty returns on unauthenticated queries where practical.
- Never edit `convex/_generated/*` manually.
