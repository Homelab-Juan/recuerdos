# Copilot Instructions

## Project Overview

Recuerdos is a multi-tenant app built with **Expo / React Native** + **Convex** and authenticated with **@convex-dev/auth**.

The product started as workout tracking and is now in an additive transition to a modular personal life tracker platform.

The app UI is mostly Spanish. Some auth/profile strings can still appear in English if not yet localized.

## Current Product Surface

Current routes mounted in the authenticated shell:

- **Entreno** (`/workouts`): calendar-based daily workout logging.
- **Rutinas** (`/routines`): routine template and exercise management.
- **Salud** (`/health`): health dashboard and quick logging.
- **Historial Salud** (`/health/history`): timeline/history and editing flows.

User settings are under `/settings/user`.

## App Architecture (Current)

- `app/index.tsx` is now a redirect-only gate:
  - unauthenticated -> `/auth/signin`
  - authenticated -> `/workouts`
- `app/_layout.tsx` is the real shell:
  - mounts providers (`GestureHandlerRootView`, `KeyboardProvider`, `ConvexAuthProvider`, `ThemeProvider`, `KeyboardToolbarProvider`)
  - defines stack routes
  - renders custom bottom navigation with four nav items (`/workouts`, `/routines`, `/health`, `/health/history`)
- App route files under `app/*` are thin wrappers that mount feature screens behind `ProtectedRoute`.
- Feature code lives in `features/*` and shared UI in `ui/*` + `components/ui/*`.

## Workout Domain (Production-Critical)

Current core model:

```
routines             reusable templates (not date-bound)
exercises            ordered exercise rows inside a routine template
calendarAssignments  maps (userId, YYYY-MM-DD) -> routineId
workoutLogs          per-set logs (optional side)
exerciseNotes        per-exercise, per-day session notes
```

Important fields and behavior:

- `exercises.trackSides?: boolean` enables left/right logs per set.
- `exercises.notes?: string` is template-level notes.
- `workoutLogs.side?: "left" | "right"` is present only for side tracking.
- `exercises.deletedAt?: number` is soft-delete; active views exclude deleted exercises.
- `routineDays` is intentionally removed. Do not recreate it.

## Health Module (Implemented on Generic Tracker Primitives)

Health currently runs on:

- `userTrackers`
- `trackerEvents`
- `trackerGoals`

Used tracker types today: `weight`, `medication`, `measurement`.

Health event patterns in `trackerEvents.data`:

- weight events: `entryType: "weight"`
- body measurements: `entryType: "measurements"`
- health constants (blood pressure / glucose): `entryType: "health", subType: "measurement"`
- injections: `entryType: "health", subType: "injection"`
- injection-day side effects: child events with `parentEventId`, `cycleDay`, `subType: "injection_day_effects"`

`trackerItems` exists in schema for future inventory-style trackers but is not yet part of the mounted app UX.

## Convex Query/Subscription Strategy

Cross-feature caching:

- Query reads are offline-first via `src/hooks/useCachedQuery.ts`.
- `useCachedQuery` applies a stale-while-revalidate flow backed by `src/lib/mmkv.ts`.
- Guardrail: only persist Convex results when value is not `undefined` (`undefined` is loading; `null` is a valid cached value).
- Deterministic keys are generated from function name + serialized args.
- Do not reintroduce ad-hoc per-screen cache layers unless there is a measured gap not solved by MMKV cache.

Workout:

- Prefer `calendar.getTodayContext` for day header (assignment + routine in one read).
- Use `"skip"` whenever a subscription should not run.
- Do not subscribe per exercise card.
- Use batch session read: `workoutLogs.getSessionData({ dayKey })`.
- Previous-session hints are fetched in batch by exercise IDs.
- Prefer `useCachedQuery` in `features/workouts/hooks/useWorkoutDay.ts` and keep derived display logic simple (live value first, MMKV fallback handled by the hook).

Routines:

- `routines.getExercises` reads via `by_routine_order` and filters out soft-deleted exercises.
- `DayPlannerModal` subscribes to `routines.listAll` only while visible.

Health:

- Setup-gated queries use `"skip"` when not configured.
- History uses batched timeline queries via `useHealthTimeline` (weights, measurements, constants, injection cycles).
- Legacy migration mutations are intentionally callable and triggered from UI in guarded effects.

## Index Strategy (Current)

Workout tables:

- `routines.by_user`
- `exercises.by_routine`, `exercises.by_routine_order`
- `calendarAssignments.by_user_day`, `calendarAssignments.by_user_routine`
- `workoutLogs.by_user_day`, `workoutLogs.by_exercise_day`, `workoutLogs.by_exercise_day_set`
- `exerciseNotes.by_user_day`, `exerciseNotes.by_exercise`, `exerciseNotes.by_exercise_day`

Modular tracker tables:

- `userTrackers.by_user`, `userTrackers.by_user_enabled`, `userTrackers.by_user_type`, `userTrackers.by_user_lastEvent`
- `trackerEvents.by_user_day`, `trackerEvents.by_user_tracker_day`, `trackerEvents.by_user_tracker_time`, `trackerEvents.by_user_parent`, `trackerEvents.by_user_parent_cycleDay`
- `trackerItems.by_user_tracker`, `trackerItems.by_user_name`, `trackerItems.by_user_tracker_status`
- `trackerGoals.by_user`, `trackerGoals.by_user_tracker`, `trackerGoals.by_user_active`

`calendarAssignments` uniqueness for `(userId, dayKey)` is still enforced by upsert logic in `convex/calendar.ts`.

## Ownership and Authorization

- Mutations must enforce ownership.
- Queries should prefer defensive `[]`/`null` on auth failure where practical.
- Exercise ownership is always resolved via parent routine.
- Tracker event mutations must validate `event.userId === userId` and parent-child relationships for cycle events.

Primary helper file: `convex/authHelpers.ts`.

## UI and UX Patterns to Preserve

- Date keys are canonical `YYYY-MM-DD` strings.
- Keep `weekOffset` numeric for workout calendar navigation.
- Keep keyboard accessory behavior centralized via `components/ui/KeyboardToolbar.tsx` and `useKeyboardAction(...)`.
- Theme selection is persisted through `src/lib/mmkv.ts` string helpers from `ui/theme/ThemeProvider.tsx`.
- Convex auth persistence storage comes from `secureStorage` in `src/lib/mmkv.ts`, passed to `ConvexAuthProvider` in `app/_layout.tsx`.
- On sign-out, clear MMKV cache via `clearAll()` to prevent cross-account data leaks.
- Keep workout/routines/health text localized through `t(...)` and add keys to both `src/i18n/en.ts` and `src/i18n/es.ts`.

Medication names (`Mounjaro`, `Ozempic`, `Wegovy`, `Zepbound`, `Semaglutide`, `Tirzepatide`) should remain untranslated.

## Active Files Worth Knowing

| File | Role |
|---|---|
| `app/_layout.tsx` | Root providers, stack config, bottom navigation |
| `app/index.tsx` | Auth redirect entry |
| `app/workouts/index.tsx` | Protected workouts route wrapper |
| `app/routines/index.tsx` | Protected routines route wrapper |
| `app/health/index.tsx` | Protected health dashboard route wrapper |
| `app/health/history.tsx` | Protected health history route wrapper |
| `features/workouts/screen.tsx` | Workout UI |
| `features/workouts/hooks/useWorkoutDay.ts` | Workout data orchestration with MMKV-backed cached queries |
| `features/routines/screen.tsx` | Routines/exercises UI |
| `features/health/dashboardScreen.tsx` | Health dashboard and quick actions |
| `features/health/historyScreen.tsx` | Health history, edit/delete flows |
| `components/ui/DayPlannerModal.tsx` | Day-to-routine assignment modal |
| `components/ui/SortableList.tsx` | Drag-and-drop ordering |
| `components/ui/KeyboardToolbar.tsx` | Global keyboard accessory |
| `src/lib/mmkv.ts` | Shared MMKV storage + auth storage adapter + safe fallbacks |
| `src/hooks/useCachedQuery.ts` | Typed Convex SWR cache hook (MMKV-backed) |
| `convex/schema.ts` | Tables + indexes |
| `convex/calendar.ts` | Assignment queries/mutations |
| `convex/routines.ts` | Routine/exercise CRUD |
| `convex/workoutLogs.ts` | Workout logs + notes + previous-session lookups |
| `convex/health.ts` | Health setup/dashboard/history APIs and migrations |

## Legacy or Starter Leftovers

Treat these as non-canonical unless explicitly cleaning up:

- `tasks` table in `convex/schema.ts` and `convex/tasks.ts`
- old starter patterns no longer used by the mounted shell

## Developer Workflows

```bash
# Start Expo dev server
npx expo start

# Push Convex functions/schema and regenerate types
npx convex dev

# Regenerate Convex types only
npx convex codegen

# Lint
npx expo lint

# TypeScript check
npx tsc --noEmit 2>&1
```

Never edit `convex/_generated/` manually.
