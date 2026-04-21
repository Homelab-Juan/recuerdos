# Modular Life Tracker Architecture

## 1) Objective

Evolve from workout-only toward a modular life tracker platform where new domains can be added with minimal schema churn.

This document reflects both:

- what is currently implemented in the app,
- what remains part of the planned architecture.

## 2) Current State Snapshot (April 2026)

### 2.1 Frontend Surface

Mounted routes:

- `/` (Inicio dashboard)
- `/workouts` (Entreno)
- `/routines` (Rutinas)
- `/health` (Salud dashboard)
- `/health/history` (Salud history)
- `/settings/user`

Auth routes:

- `/auth/signin`
- `/auth/signout`

Architecture:

- `app/index.tsx` is a protected home dashboard route.
- `app/_layout.tsx` mounts providers, stack screens, sidebar, and theme-aware bottom navigation.
- Feature logic lives in `domains/workouts`, `domains/routines`, and `domains/health`.
- Route files under `app/*` are thin wrappers around feature screens behind `ProtectedRoute`.
- Health routes are wrapped with `RouteErrorBoundary`.

### 2.1.1 Theming System

The app supports multiple visual themes via `ui/theme/ThemeProvider.tsx`:

- **Cupcake** (`cupcake`): Victorian aesthetic — ornate multi-borders, Georgia serif, gold/cream palette, wallpaper background.
- **Serene Pulse** (`modern`): Editorial health — single borders, Manrope+Inter fonts, orange/mint palette, clean surfaces.

Theme selection persists in MMKV and components should consume theme values through `useTheme()`.

Key rules:
- Base components in `ui/components/` must use `colors.*` and `fonts.*` from the context, never `V.*` or `VFont.*`.
- Victorian-specific decorations (triple borders, rosettes, inner overlays) must be gated behind `themeName !== 'modern'`.
- Card/frame wrappers should use `ThemedCard`/`ThemedFrame` from `ui/components/`, not `OrnateCard`/`OrnateFrame` from `ui/victorian/`.

Full documentation: `docs/theming-system.md`.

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

Ingestion/security foundations are live:

- `userIngestionSecrets`
- `ingestionRequestLogs`
- `POST /public/health-ingest` (`convex/http.ts` -> `convex/publicIngestion.ts`)
- `POST /public/workout-ingest` (`convex/http.ts` -> `convex/publicIngestion.ts`)

Workout ingestion storage is live:

- `workouts`

Not yet implemented in schema:

- `trackerCatalog`
- `dashboardLayouts`
- `dashboardModules`

Legacy leftover still present in schema (non-canonical):

- `tasks`

### 2.3 Health Module Reality

Health is implemented on top of generic primitives with tracker types:

- `weight`
- `steps`
- `medication`
- `measurement`

Current event modeling in `trackerEvents.data`:

- Weight: `{ entryType: "weight", weight, note? }`
- Steps: `{ entryType: "steps", steps, ... }`
- Body measurements: `{ entryType: "measurements", ...fields, note? }`
- Constants (blood pressure/glucose): `{ entryType: "health", subType: "measurement", payload }`
- Injection: `{ entryType: "health", subType: "injection", payload }`
- Injection day effects (child events): `{ entryType: "health", subType: "injection_day_effects", payload }` plus `parentEventId` and `cycleDay`

This gives a concrete parent/child cycle model for medication effects without adding dedicated tables.

### 2.4 Steps Status

Steps support is implemented backend-first and dashboard-visible:

- Setup captures daily steps goal.
- Dashboard renders steps KPI module and monthly pacing calculations.
- Backend APIs include `logSteps`, `setMonthlyStepsGoal`, and `listStepsHistory`.
- External ingestion writes steps events through public endpoint.

Quick-action manual logging for steps is not currently mounted in the dashboard quick-action grid.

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

- `userTrackers.type` is the tracker discriminator (`weight`, `steps`, `medication`, `measurement`, etc.).
- `trackerEvents.trackerType` is denormalized for query efficiency.
- `trackerEvents.parentEventId`, `cycleDay`, `cycleLength` support injection cycles.
- `deletedAt` is the default soft-delete pattern for tracker events/items.

### 4.3 Ingestion and Security Tables

```text
userIngestionSecrets per-user secret used by external ingestion clients
ingestionRequestLogs dedupe/idempotency and trace of ingestion requests
```

### 4.4 Ingested Workout Sessions

```text
workouts persisted workout sessions ingested from external sources (e.g. HealthKit pipeline)
```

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

Ingestion/security indexes:

- `userIngestionSecrets.by_user`
- `userIngestionSecrets.by_secret`
- `ingestionRequestLogs.by_user_hash`
- `ingestionRequestLogs.by_user_receivedAt`

Workout ingestion indexes:

- `workouts.by_user`
- `workouts.by_user_day`
- `workouts.by_user_externalId`

## 6) Query and Subscription Rules

### 6.0 Cross-Feature Cache Layer (Current)

- Frontend query reads use a shared stale-while-revalidate hook: `hooks/useCachedQuery.ts`.
- Cache backend is MMKV via `lib/mmkv.ts` (native) with compatible web and memory fallbacks.
- Cache writes must follow Convex loading semantics:
  - `undefined` means loading and must not be persisted.
  - `null` is valid data and can be cached.
- Cache keys are deterministic: query function name + stable serialized args.
- Auth/token persistence for `ConvexAuthProvider` uses MMKV-backed `secureStorage`.
- Sign-out clears MMKV cache (`clearAll`) to avoid cross-account data leakage.

### 6.1 Workouts

- Use `calendar.getTodayContext` for assignment + routine in one read.
- Keep `routines.getExercises` scoped via `"skip"` when no routine is selected.
- Fetch logs/notes with `workoutLogs.getSessionData` instead of per-exercise subscriptions.
- Fetch previous-session hints in batched queries by exercise IDs.
- Keep orchestration in `domains/workouts/hooks/useWorkoutDay.ts`.

### 6.2 Routines

- Keep list reads in `routines.listAll` and exercise reads in `routines.getExercises`.
- `routines.getExercises` must remain ordered via `by_routine_order` and exclude soft-deleted rows.
- Reorder through `routines.reorderExercises` (batch patch semantics).
- `DayPlannerModal` subscribes to `routines.listAll` only while visible.

### 6.3 Health

- Use setup-gated reads (`"skip"` until configured).
- Keep timeline reads batched via `useHealthTimeline`.
- Use parent/child invariants for injection cycle data.
- Keep lifecycle mutations soft-delete oriented where defined.
- Keep migration mutations rerunnable with limits from guarded effects.

### 6.4 Public Ingestion

- Endpoints accept base64 payload and normalize date + numeric fields.
- Request idempotency uses hashed request logs.
- Health ingestion upserts day-level weight/steps/calories events through tracker primitives.
- Workout ingestion upserts deduplicated workout sessions keyed by external IDs into `workouts`.
- Ingestion creates/enables required `userTrackers` rows on demand.

## 7) Ownership and Auth Pattern

Required pattern for mutations:

1. Resolve authenticated user (`requireAuth`).
2. Load parent record(s).
3. Enforce ownership (`record.userId === userId`).
4. Write.

For exercises, ownership is always through the parent routine (exercise rows do not store `userId`).

For cycle children (injection-day effects), enforce valid parent injection and valid `cycleDay` bounds.

## 8) Implemented API Surface (High-Level)

Workout APIs:

- Calendar assignment and range context.
- Routine CRUD + exercise CRUD/reorder.
- Set logging, notes upsert, session reads, previous-session hints, volume range.

Health APIs:

- Setup and dashboard (`getSetupState`, `getDashboard`, `saveSetup`).
- Entry logging (`logWeight`, `logSteps`, `logMeasurements`, `createHealthMeasurement`, `logInjection`, `logInjectionDayEffects`).
- History reads (`listWeightHistory`, `listStepsHistory`, `listMeasurementHistory`, `listHealthMeasurements`, `listInjectionCycles`, `listSideEffectsHistory`).
- Entry update/delete flows (`update*`, `delete*`, `deleteHistoryEntry`, `updateEntryDayKey`).
- Cycle utilities (`getActiveInjectionCycleDay`, `getInjectionCycle`).
- Reference/migration/feed (`getReferenceData`, migration mutations, `getActivityFeed`).
- Workout session history (`getWorkoutsForUser`, `getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout`).

User and ingestion APIs:

- `users.viewer`.
- ingestion secret lifecycle (`getExternalIngestionSecret`, `ensureExternalIngestionSecret`, `regenerateExternalIngestionSecret`).
- public ingestion internal + HTTP entrypoints for both health and workouts.

## 9) Planned Next Layer (Not Implemented Yet)

The long-term modular architecture still targets:

- global tracker metadata/catalog (`trackerCatalog`),
- reusable dashboard layout/modules (`dashboardLayouts`, `dashboardModules`),
- dynamic form rendering metadata (`entrySchema`, `itemSchema`) for new tracker types,
- richer item-heavy domains (pantry, fridge, household, pet, etc.) on top of `trackerItems`.

These should be introduced additively without disrupting the current workout and health flows.

## 10) Migration Guidance

Phase A (current):

- Workout remains specialized.
- Health runs on generic primitives.
- Tracker + ingestion foundations exist in schema and APIs.

Phase B:

- Extract broader generic tracker CRUD modules for non-health domains.
- Move new non-workout features directly onto primitives.

Phase C:

- Add catalog + dashboard metadata tables when there is concrete product usage.
- Keep new read paths index-first and user-scoped.

## 11) Performance and Safety Checklist

- Every primary query should start from user-scoped indexes.
- Prefer batched reads over per-card subscriptions.
- Prefer MMKV-backed `useCachedQuery` for user-facing query reads to avoid loading flashes.
- Never cache Convex `undefined` loading states.
- Clear MMKV cache on sign-out before another user session begins.
- Keep day keys canonical: `YYYY-MM-DD`.
- Use soft-delete (`deletedAt`) by default for tracker events/items where applicable.
- Use defensive null/empty returns on unauthenticated queries where practical.
- Never edit `convex/_generated/*` manually.
