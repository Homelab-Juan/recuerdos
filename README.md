# Recuerdos

Recuerdos is a multi-tenant personal tracker app built with Expo / React Native on the client and Convex on the backend.

The product started as workout tracking and is now in an additive transition toward a modular life tracker platform.

The UI is mostly Spanish. Authentication is powered by `@convex-dev/auth` with GitHub and Google providers.

## Current Product Scope

Mounted app routes today:

- **Entreno** (`/workouts`): calendar-driven workout logging.
- **Rutinas** (`/routines`): routine template and exercise management.
- **Salud** (`/health`): dashboard + quick health logging.
- **Historial Salud** (`/health/history`): edit/delete history flows.
- **Ajustes de usuario** (`/settings/user`).

## App Architecture

### Routing and Shell

- `app/index.tsx` is redirect-only:
	- unauthenticated -> `/auth/signin`
	- authenticated -> `/workouts`
- `app/_layout.tsx` is the real shell:
	- mounts providers (`GestureHandlerRootView`, `KeyboardProvider`, `ConvexAuthProvider`, `ThemeProvider`, `KeyboardToolbarProvider`)
	- registers stack screens
	- renders bottom navigation for workouts, routines, health dashboard, and health history
- Route files in `app/*` are thin wrappers around feature screens behind `ProtectedRoute`.

### Feature Organization

- `features/workouts/*`: workout UI + hooks (`useWorkoutDay`).
- `features/routines/*`: routine and exercise CRUD UI.
- `features/health/*`: health dashboard, timeline, editors, and hooks.
- `components/ui/*`: cross-feature UI utilities (day planner modal, keyboard toolbar, sortable list, route boundary).
- `ui/*`: design system primitives, layout, and theming.

## Backend Data Model

### Workout Tables (Stable)

```text
routines             reusable templates
exercises            ordered exercises per routine
calendarAssignments  maps (userId, YYYY-MM-DD) -> routineId
workoutLogs          one record per set (+ optional side)
exerciseNotes        one per exercise/day
```

Important notes:

- `routineDays` is intentionally removed.
- `exercises.trackSides` enables left/right set logging.
- `exercises.notes` is template-level note text.
- `exerciseNotes.notes` is session/day note text.
- `exercises.deletedAt` is soft-delete; active views exclude deleted rows.

### Generic Tracker Foundations (Live)

```text
userTrackers
trackerEvents
trackerItems
trackerGoals
```

Health currently uses these tracker types:

- `weight`
- `medication`
- `measurement`

Health event patterns are stored in `trackerEvents.data` and include injection cycle child events (`parentEventId`, `cycleDay`) for side effects.

## Query and Subscription Conventions

Workout:

- Use `calendar.getTodayContext` for day header.
- Use `workoutLogs.getSessionData({ dayKey })` for logs + notes batch reads.
- Use `"skip"` when scoped subscriptions should not run.
- Do not subscribe per exercise card.
- Keep previous-session hints batched by exercise IDs.
- `useWorkoutDay` caches by `dayKey` to avoid blank flashes during query swaps.

Routines:

- `routines.getExercises` reads by `by_routine_order` and excludes soft-deleted exercises.
- Day planner routine list is subscribed only while the modal is visible.

Health:

- Setup-gated reads use `"skip"` when setup is incomplete.
- History combines batched timeline queries (weights, measurements, constants, injections).
- Soft-delete semantics are used for history entries.

## Convex Modules

- `convex/schema.ts`
- `convex/calendar.ts`
- `convex/routines.ts`
- `convex/workoutLogs.ts`
- `convex/health.ts`
- `convex/auth.ts`
- `convex/http.ts`
- `convex/authHelpers.ts`

Never edit files in `convex/_generated/` manually.

## Local Development

### Environment

Expected variables:

- `EXPO_PUBLIC_CONVEX_URL`
- `AUTH_GITHUB_ID`
- `AUTH_GITHUB_SECRET`
- `AUTH_GOOGLE_ID`
- `AUTH_GOOGLE_SECRET`

Expo scheme: `recuerdos`.

### Commands

```bash
pnpm install
npx expo start
npx convex dev
npx convex codegen
npx expo lint
npx tsc --noEmit 2>&1
```

## Legacy / Starter Leftovers

Non-canonical unless explicitly being cleaned up:

- `tasks` table in `convex/schema.ts`
- `convex/tasks.ts`
