# Copilot Instructions

## Project Overview

Multi-tenant app built with **Expo / React Native** on the client and **Convex** on the backend, using **@convex-dev/auth** for authentication. The product started as a workout tracker and is now evolving into a modular personal life tracker platform. The main product UI is in Spanish, but some auth/profile copy is still in English and has not been fully localized yet.

This app is currently centered on two mounted tabs:

- **Entreno**: calendar-driven daily workout logging.
- **Rutinas**: template management for routines and exercises.

The app uses Expo Router for entry/layout, but the real shell and tab switching logic lives in `app/index.tsx`.

## Product Shift: Modular Life Tracker

The long-term direction is a configurable tracker platform, not a workout-only product.

Planned tracker families include:

- workouts
- weight
- medications
- body measurements
- pantry inventory
- fridge inventory
- groceries
- habits
- supplements
- pets
- household items
- future custom trackers

Design target:

- New tracker types should be added mostly via config and metadata.
- Core tables should be generic and reusable (`userTrackers`, `trackerEvents`, `trackerItems`, `trackerGoals`, `dashboardLayouts`, `dashboardModules`).
- Tracker-specific fields should live in typed JSON payloads (`config` and `data`) to avoid repeated schema rewrites.

Reference architecture for this shift is documented in:

- `docs/modular-life-tracker-architecture.md`

## Core Domain Model

```
routines             — reusable workout templates (not tied to a date)
exercises            — flat ordered list of exercises inside a routine
calendarAssignments  — maps (userId, "YYYY-MM-DD") → routineId
workoutLogs          — one doc per (userId × exerciseId × dayKey × setNumber × optional side)
exerciseNotes        — one doc per (userId × exerciseId × dayKey) with free-text session notes
```

Important current fields:

- `exercises.trackSides?: boolean` enables left/right logging per set.
- `exercises.notes?: string` stores template-level exercise notes.
- `workoutLogs.side?: 'left' | 'right'` is present only when side tracking is enabled.

**`routineDays` is intentionally gone. Do not recreate it.** Routines are templates only; date binding belongs exclusively in `calendarAssignments`.

## Transition Guidance

- The current workout domain remains production-critical and should remain stable while modular tracker foundations are introduced.
- Prefer additive migrations: introduce generic tracker modules in parallel rather than rewriting workout flows in one step.
- Keep day-key conventions (`YYYY-MM-DD`) and user-scoped indexes as first-class constraints in both current and new modules.

## Current App Architecture

- **Root providers** live in `app/_layout.tsx`: `GestureHandlerRootView`, `KeyboardProvider`, `ConvexAuthProvider`, and the custom `KeyboardToolbarProvider`.
- **Auth providers** are GitHub and Google via Convex Auth in `convex/auth.ts`, with routes mounted from `convex/http.ts`.
- **Main shell** is `app/index.tsx`, which handles auth states and conditionally mounts only the active tab (`Workouts` or `Routines`) to avoid background live subscriptions.
- **Keyboard accessory** is global. `app/components/KeyboardToolbar.tsx` provides prev/next controls plus a context-driven action label, and screens override it with `useKeyboardAction(...)`.
- **Workout day selection** is calendar-driven. `app/Workouts.tsx` derives visible week days from `weekOffset` and stores the selected day as a `dayKey` string.
- **Day planning** is handled by `app/components/DayPlannerModal.tsx`, which assigns, switches, or removes a routine for a specific day.
- **Routine management** is handled in `app/Routines.tsx` with a horizontal routine rail, inline rename flow, and draggable exercise ordering.

## Query and Subscription Strategy

- **Use `calendar.getTodayContext` for the active day header**. It returns assignment + routine in one query and avoids a client waterfall.
- **Use `'skip'` for scoped subscriptions** whenever a query should not run. This is used for `routines.getExercises` when no routine is selected or assigned, and for previous-session queries when there are no exercise IDs.
- **Never open one subscription per exercise card** for current-day logs or notes. Batch-fetch and distribute client-side.
- **DayPlannerModal must only subscribe while visible** via `visible ? {} : 'skip'` on `api.routines.listAll`.
- **Workouts currently depends on these live data sources**:
	- `calendar.getTodayContext({ dayKey })`
	- `routines.getExercises({ routineId })` when assigned
	- `workoutLogs.getSessionData({ dayKey })`
	- `workoutLogs.getPreviousLogsForExercises({ exerciseIds, beforeDayKey })` when exercises exist
	- `workoutLogs.getPreviousNotesForExercises({ exerciseIds, beforeDayKey })` when exercises exist
- **Workouts also keeps a local in-memory day cache** keyed by `dayKey` via `app/hooks/useWorkoutDay.ts` so previously visited days do not flash blank while subscriptions swap.

## Modular Tracker Rules (New Features)

- Prefer implementing non-workout domains on top of generic tracker primitives rather than adding one-off domain tables.
- Use batch reads for dashboard modules and tracker detail screens; never open one subscription per list item/card.
- Keep ownership enforcement centralized and defensive (`requireAuth` + parent ownership check).
- Keep tracker payloads flexible but validated at API boundaries (field schema metadata + runtime guards).
- Avoid heavy join-like query waterfalls. Use denormalized read helpers where needed (`trackerType`, precomputed day keys, etc.).

## Index Strategy

| Table | Index | Used for |
|---|---|---|
| `routines` | `by_user [userId]` | List a user's routines |
| `exercises` | `by_routine [routineId]` | Fetch all exercises for a routine |
| `exercises` | `by_routine_order [routineId, order]` | Sorted fetch without extra client work |
| `calendarAssignments` | `by_user_day [userId, dayKey]` | O(1) day lookup and date-range scans |
| `calendarAssignments` | `by_user_routine [userId, routineId]` | Find all assigned days for a routine |
| `workoutLogs` | `by_user_day [userId, dayKey]` | Batch-fetch all logs for a day |
| `workoutLogs` | `by_exercise_day [exerciseId, dayKey]` | Upsert/find logs for an exercise-day |
| `exerciseNotes` | `by_user_day [userId, dayKey]` | Batch-fetch all notes for a day |
| `exerciseNotes` | `by_exercise [userId, exerciseId]` | Find previous notes for a specific exercise |

`calendarAssignments` uniqueness for `(userId, dayKey)` is still enforced by application-level upsert in `convex/calendar.ts`, not by schema constraints.

## Ownership and Authorization

- Mutations must enforce ownership.
- Queries should remain defensive and return `[]` or `null` on auth failure instead of throwing when practical.
- `exercises` do not store `userId`, so ownership must be resolved through the parent routine.

Use this pattern for exercise mutations:

```ts
const exercise = await ctx.db.get(exerciseId);
const routine = await ctx.db.get(exercise.routineId);
if (!routine || routine.userId !== userId) throw new Error("Not authorized");
```

When adding new write paths over arrays of exercise IDs or routine-linked data, preserve this ownership model instead of trusting client input.

## Feature-Specific Notes

- **Per-side logging**: if `trackSides` is enabled, each set renders and logs separate left/right rows.
- **Template notes vs session notes** are different concepts:
	- `exercise.notes` is part of the reusable routine template.
	- `exerciseNotes.notes` is a per-day note written during a workout.
- **Previous-session hints** are surfaced in the workout UI from `getPreviousLogsForExercises` and `getPreviousNotesForExercises`.
- **Routine reordering UI** is implemented with `react-native-gesture-handler`, `react-native-reanimated`, and `react-native-worklets` in `app/components/SortableList.tsx`.
- **Saved feedback** on set logging uses a brief `withTiming` opacity flash for the checkmark in `SetRow`.

## Patterns to Follow

- **Date keys**: always use `"YYYY-MM-DD"` strings.
- **Canonical helper**: `toDayKey(new Date())` in `app/Workouts.tsx` is the existing pattern.
- **Week navigation**: store `weekOffset` as an integer. Do not store arrays of dates in state.
- **Scoped queries**: prefer `'skip'` over conditional component trees when the subscription itself should disappear.
- **Batch reads first**: for workout-day data, fetch once per day and distribute client-side instead of querying per exercise.
- **Convex codegen**: never edit anything under `convex/_generated/` manually.
- **Keyboard UX**: if a screen contains multiple workout/routine text inputs, wire the toolbar label/action with `useKeyboardAction(...)` instead of inventing another accessory pattern.

## i18n Rules

- **Do not hardcode user-facing UI text in components.**
- Use the shared translator from `src/i18n/index.ts` via `t("domain.key")`.
- `src/i18n/en.ts` is the fallback source-of-truth dictionary.
- `src/i18n/es.ts` is the default active locale dictionary.
- Locale fallback order is: active locale → `en` → raw key path.
- Keep keys English and domain-based (for example `health.current_weight`, `routines.new_routine`).
- Medication brand names (`Mounjaro`, `Ozempic`, `Wegovy`, `Zepbound`, `Semaglutide`, `Tirzepatide`) must remain untranslated.
- When introducing new UI text, add keys in both dictionaries in the same change.

## Active Files Worth Knowing

| File | Role |
|---|---|
| `app/_layout.tsx` | Root providers, Convex client setup, keyboard toolbar mount |
| `app/index.tsx` | Auth gating, top-level shell, dual-mounted tabs |
| `app/Workouts.tsx` | Week navigation, assignment badge, set logging, day cache, previous-session hints |
| `app/Routines.tsx` | Routine rail, create/rename/delete routine, add/edit/delete/reorder exercises |
| `app/components/DayPlannerModal.tsx` | Assign/unassign a routine for a specific day |
| `app/components/KeyboardToolbar.tsx` | Global keyboard accessory context and UI |
| `app/components/SortableList.tsx` | Drag-and-drop ordering for exercise rows |
| `convex/schema.ts` | Source of truth for tables, fields, and indexes |
| `convex/calendar.ts` | Day assignment queries and mutations |
| `convex/routines.ts` | Routine and exercise CRUD |
| `convex/workoutLogs.ts` | Set logging, session notes, previous-session lookups, volume analytics |
| `convex/auth.ts` | GitHub and Google auth provider wiring |
| `convex/users.ts` | Current viewer lookup |

## Starter or Legacy Leftovers

These exist in the repo but are not part of the current product flow:

- `tasks` table in `convex/schema.ts` and `convex/tasks.ts` is starter scaffolding and is currently unused by the workout app.
- `app/components/RoutinePickerModal.tsx` exists but the active flow uses `DayPlannerModal` and the routine rail in `app/Routines.tsx`.
- `app/UserConfig.tsx` exists but is not part of the mounted app shell.
- `README.md` is still the default Expo starter README and does not describe the real app.

Do not treat those files as the canonical architecture unless you are explicitly cleaning up leftovers.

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

**Never edit `convex/_generated/` manually.** Run `npx convex codegen` after any schema or Convex function change.
