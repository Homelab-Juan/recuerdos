# Recuerdos

Recuerdos is a multi-tenant workout tracker built with Expo / React Native on the client and Convex on the backend. The current product is centered on planning a workout routine per calendar day and logging completed sets from the Entreno tab, while creating and maintaining reusable routine templates from the Rutinas tab.

The app UI is primarily in Spanish. Authentication is powered by `@convex-dev/auth` with GitHub and Google providers.

## Current Product Scope

The mounted app shell currently exposes two main tabs:

- **Entreno**: calendar-driven workout execution for a selected day.
- **Rutinas**: routine and exercise template management.

The main shell lives in `app/index.tsx`. Expo Router is used for app entry and layout, but the actual tab switching logic is implemented manually so both main screens stay mounted and preserve state.

## Stack

- Expo 54
- React Native 0.81
- React 19
- Convex
- `@convex-dev/auth`
- `react-native-reanimated`
- `react-native-gesture-handler`
- `react-native-keyboard-controller`
- `react-native-worklets`

## Domain Model

The app currently uses these core records:

```text
routines             reusable workout templates
exercises            ordered exercises inside a routine
calendarAssignments  mapping of (userId, YYYY-MM-DD) -> routineId
workoutLogs          per-set logged performance for a day
exerciseNotes        per-exercise, per-day free-text notes
```

Important details:

- `routines` are templates only and are not tied to weekdays or dates.
- `calendarAssignments` is the only place where a routine is bound to a day.
- `exercises.trackSides` enables separate left/right logging for a set.
- `exercises.notes` stores template-level notes.
- `exerciseNotes.notes` stores session-level notes for a specific day.
- `workoutLogs.side` is optional and only used when side tracking is enabled.

`routineDays` was intentionally removed and should not be reintroduced.

## App Architecture

### Root Layout

`app/_layout.tsx` mounts the main providers:

- `GestureHandlerRootView`
- `KeyboardProvider`
- `ConvexAuthProvider`
- `KeyboardToolbarProvider`

It also mounts the global keyboard accessory from `app/components/KeyboardToolbar.tsx`.

### Main Shell

`app/index.tsx` handles:

- auth loading / signed-out / signed-in states
- top-level tab switching
- preserving both `Workouts` and `Routines` trees by hiding inactive tabs with `display: 'none'`

### Workout Flow

`app/Workouts.tsx` is calendar-driven and stores the selected day as a `YYYY-MM-DD` string.

It currently uses these live queries:

- `calendar.getTodayContext({ dayKey })`
- `routines.getExercises({ routineId })` when a routine is assigned
- `workoutLogs.getLogsForDay({ dayKey })`
- `workoutLogs.getNotesForDay({ dayKey })`
- `workoutLogs.getPreviousLogsForExercises({ exerciseIds, beforeDayKey })` when exercises exist
- `workoutLogs.getPreviousNotesForExercises({ exerciseIds, beforeDayKey })` when exercises exist

The screen also keeps a local in-memory cache keyed by `dayKey` so previously visited days do not flash blank while subscriptions swap.

### Routine Flow

`app/Routines.tsx` manages:

- routine creation
- routine rename and deletion
- exercise creation and editing
- optional side-tracking per exercise
- template notes per exercise
- drag-and-drop ordering through `app/components/SortableList.tsx`

### Day Planning

`app/components/DayPlannerModal.tsx` lets the user:

- assign a routine to a selected day
- switch an existing assignment
- mark the day as rest

It intentionally subscribes to `api.routines.listAll` only while visible.

## Convex Layout

- `convex/schema.ts`: tables and indexes
- `convex/calendar.ts`: day assignment queries and mutations
- `convex/routines.ts`: routine and exercise CRUD
- `convex/workoutLogs.ts`: set logging, exercise notes, previous-session lookups, and volume analytics
- `convex/auth.ts`: auth provider configuration
- `convex/http.ts`: auth HTTP route mounting
- `convex/users.ts`: current viewer lookup

## Local Development

### Prerequisites

- Node.js
- npm
- Expo tooling for your target platform
- A Convex project

### Environment

At minimum, the app expects:

- `EXPO_PUBLIC_CONVEX_URL`
- `AUTH_GITHUB_ID`
- `AUTH_GITHUB_SECRET`
- `AUTH_GOOGLE_ID`
- `AUTH_GOOGLE_SECRET`

The Expo app scheme is `recuerdos`.

### Install

```bash
npm install
```

### Run the app

```bash
npx expo start
```

### Run Convex dev

```bash
npx convex dev
```

### Lint

```bash
npx expo lint
```

### Type-check

```bash
npx tsc --noEmit 2>&1
```

### Regenerate Convex types only

```bash
npx convex codegen
```

Never edit anything under `convex/_generated/` manually.

## Data and Query Conventions

- Always use `YYYY-MM-DD` day keys.
- Prefer `calendar.getTodayContext` instead of separate assignment and routine lookups for the active day header.
- Use `'skip'` when a Convex subscription should not run.
- Batch-fetch day logs and notes, then distribute them client-side.
- Do not open one subscription per exercise card.
- Exercise ownership must be resolved through the parent routine because exercises do not carry `userId`.

## Current Leftovers

These files exist but are not part of the active product flow:

- `convex/tasks.ts` and the `tasks` table in `convex/schema.ts`
- `app/components/RoutinePickerModal.tsx`
- `app/UserConfig.tsx`

They should be treated as starter or legacy leftovers unless explicitly being cleaned up.
