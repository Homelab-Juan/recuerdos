# Copilot Instructions

## Project Overview

Multi-tenant SaaS workout tracker. **Expo (React Native)** frontend + **Convex** backend-as-a-service + **@convex-dev/auth** authentication. Spanish UI language. Targeting 10k+ users with cost-per-user efficiency as a first-class concern.

## Core Domain Model

```
routines          — reusable workout templates ("Push A", "Leg Day"). NOT bound to any date.
exercises         — belong to a routine template. Flat list ordered by `order` field.
calendarAssignments — maps (userId, "YYYY-MM-DD") → routineId. One routine per user per day.
workoutLogs       — one doc per (userId × exerciseId × dayKey × setNumber). Logged sets.
```

**`routineDays` was removed.** Do not recreate it. Routines are templates; date binding lives
in `calendarAssignments`. This is intentional to support reusable routines and flexible scheduling.

## Architecture Decisions

- **calendarAssignments uniqueness** is enforced via an app-layer upsert (read by index → insert-or-patch), not a schema constraint. Convex has no declarative UNIQUE. See `convex/calendar.ts → assignRoutine`.
- **N+1 prevention**: never open one subscription per exercise card. Use `workoutLogs.getLogsForDay` to batch-fetch all day's logs once, then distribute client-side.
- **Scoped subscriptions**: pass `'skip'` as the args object when a query should not run (e.g. `useQuery(api.routines.getExercises, routineId ? { routineId } : 'skip')`).
- **getTodayContext** (`convex/calendar.ts`) bundles the day's assignment + routine name in one server-side query (2 reads, 1 round trip). Always use this for the Workouts screen instead of two separate queries.
- **DayPlannerModal subscription guard**: pass `visible ? {} : 'skip'` as args to `api.routines.listAll` inside the modal so the subscription only exists while the sheet is open.
- **Tab mounting**: both `<Workouts>` and `<Routines>` are always mounted in `app/index.tsx`, hidden via `display: 'none'` instead of conditional rendering, to preserve scroll/state on tab switch.

## Index Strategy

| Table | Index | Used for |
|---|---|---|
| `routines` | `by_user [userId]` | List user's templates |
| `exercises` | `by_routine [routineId]` | Get exercises for a template |
| `exercises` | `by_routine_order [routineId, order]` | Sorted fetch |
| `calendarAssignments` | `by_user_day [userId, dayKey]` | O(1) day lookup; week range scan |
| `calendarAssignments` | `by_user_routine [userId, routineId]` | Cascade delete on routine delete |
| `workoutLogs` | `by_user_day [userId, dayKey]` | Batch logs for a day |
| `workoutLogs` | `by_exercise_day [exerciseId, dayKey]` | Upsert a specific set |

## Ownership Checks

Always verify the caller owns the record before mutating. For `exercises` (which don't store `userId`), resolve ownership through the parent routine:

```ts
const exercise = await ctx.db.get(exerciseId);
const routine = await ctx.db.get(exercise.routineId);
if (!routine || routine.userId !== userId) throw new Error("Not authorized");
```

## Developer Workflows

```bash
# Start Expo dev server
npx expo start

# Push schema + functions to Convex + regenerate types
npx convex dev

# Regenerate types only (no schema push)
npx convex codegen

# TypeScript check (app-example/ has pre-existing errors — ignore them)
npx tsc --noEmit 2>&1 | grep -v "^app-example/"
```

**Never edit `convex/_generated/` manually.** Run `npx convex codegen` after any schema or function change.

## Key Files

| File | Role |
|---|---|
| `convex/schema.ts` | Source of truth for all tables and indexes |
| `convex/calendar.ts` | Day assignment CRUD + `getTodayContext` |
| `convex/routines.ts` | Template + exercise CRUD |
| `convex/workoutLogs.ts` | Set logging + analytics (`getVolumeForRange`) |
| `app/Workouts.tsx` | Calendar-driven workout screen (3 scoped subs) |
| `app/Routines.tsx` | Template library manager |
| `app/index.tsx` | Root shell: auth guards, tab bar, dual-mount pattern |
| `app/components/DayPlannerModal.tsx` | Assign/switch routine for a calendar day |
| `app/components/SortableList.tsx` | Drag-to-reorder using `react-native-gesture-handler` + `react-native-worklets` |

## Patterns to Follow

- **Date keys**: always `"YYYY-MM-DD"` strings. Use `toDayKey(new Date())` from `app/Workouts.tsx`.
- **Week navigation**: `weekOffset` integer (0 = current week, -1 = last week). Never store actual dates in state; derive week days from the offset.
- **Backend mutations vs queries**: mutations own all authorization checks; queries are "defense in depth" (return `[]`/`null` on auth failure rather than throwing).
- **Animations**: `react-native-reanimated` with `useSharedValue` / `useAnimatedStyle`. `withSpring` for interactions, `withTiming` for flash feedback (e.g. the ✓ saved indicator in `SetRow`).

## `app-example/` Directory

This is the original Expo scaffold — **do not modify it**. It has pre-existing TypeScript errors due to missing path aliases; these are expected and ignored in CI.

## Planned Future Expansions (no schema rewrites needed)

- **Paid tiers / routine limits**: add `subscriptions` table keyed by `userId` with `maxRoutines`. Check in `createRoutine` before inserting.
- **Coach / team mode**: add `ownerId` alongside `userId` on `routines`. Coaches own templates, athletes are assigned. The template/assignment separation already supports this.
- **Template marketplace**: add `isPublic: boolean` + `authorId` to `routines` + a `by_public` index. Copy via a `cloneRoutine` mutation that deep-copies exercises.
- **Historical analytics**: `getVolumeForRange` (`convex/workoutLogs.ts`) is already in place. Denormalize weekly summaries into a `weeklyVolumeSummary` table written on log mutations for O(1) chart reads at scale.
- **Push notifications**: remind users at a scheduled time if `calendarAssignments` shows a routine for today but `workoutLogs` has no entries for that day.
