# Copilot Instructions

## Project Overview

Recuerdos is a multi-tenant app built with Expo/React Native + Convex and authenticated with @convex-dev/auth.

The product started as a workout tracker and is evolving additively into a modular personal life tracker platform.

The UI is mostly Spanish. Some auth/profile and support strings can still appear in English if not localized yet.

## Current Product Surface

Authenticated routes mounted in the main shell:

- Entreno (`/workouts`): calendar-based workout execution with per-set logging and per-exercise notes.
- Rutinas (`/routines`): workout template and exercise management.
- Salud (`/health`): setup, dashboard, quick logs, and activity timeline.
- Historial Salud (`/health/history`): historical timeline, edit/delete flows, and injection cycle management.

User settings route:

- `/settings/user`: profile card, ingestion secret management, and sign-out.

Auth routes:

- `/auth/signin`
- `/auth/signout`

## App Architecture (Current)

- `app/index.tsx` is a redirect-only gate:
  - unauthenticated -> `/auth/signin`
  - authenticated -> `/workouts`
- `app/_layout.tsx` is the real app shell:
  - mounts providers (`GestureHandlerRootView`, `KeyboardProvider`, `ConvexAuthProvider`, `ThemeProvider`, `KeyboardToolbarProvider`)
  - passes MMKV-backed `secureStorage` into `ConvexAuthProvider`
  - defines stack screens for workouts/routines/health/history/settings
  - `AppShell` component (inside `ThemeProvider`) conditionally renders wallpaper and selects bottom navigation based on active theme
- Route files under `app/*` are thin wrappers around feature screens, typically behind `ProtectedRoute`.
- Health routes use `RouteErrorBoundary` to isolate feature-level failures.
- Feature code lives in `features/*`, shared UI in `ui/*`, and app-level helpers in `components/ui/*`.

## Canonical Backend Domains

### Workout domain (specialized and production-critical)

```text
routines             reusable templates (not date-bound)
exercises            ordered exercise rows inside a routine template
calendarAssignments  maps (userId, YYYY-MM-DD) -> routineId
workoutLogs          per-set logs (optional side)
exerciseNotes        per-exercise, per-day notes
```

Important behavior:

- `exercises.trackSides?: boolean` enables left/right set tracking.
- `exercises.notes?: string` stores template-level exercise notes.
- `exercises.deletedAt?: number` is soft-delete; active views must filter deleted exercises.
- `workoutLogs.side?: "left" | "right"` is present only for side-tracking exercises.
- `routineDays` is intentionally removed and should not be reintroduced.

### Modular tracker primitives (live)

```text
userTrackers         enabled tracker instances per user/type
trackerEvents        time-based entries with flexible JSON payloads
trackerItems         inventory-style entities (schema live, UI not mounted yet)
trackerGoals         goal definitions per tracker
```

### Ingestion and automation support (live)

```text
userIngestionSecrets per-user public ingestion secret
ingestionRequestLogs idempotency and request trace logs for ingestion
```

HTTP route:

- `POST /public/health-ingest` in `convex/http.ts` -> `convex/publicIngestion.ts`.

## Health Module Reality (Current)

Health is implemented on generic primitives, not dedicated health tables.

Active tracker types in use:

- `weight`
- `steps`
- `medication`
- `measurement`

Current event families in `trackerEvents.data`:

- Weight: `entryType: "weight"`
- Steps: `entryType: "steps"`
- Body measurements: `entryType: "measurements"`
- Constants (blood pressure/glucose): `entryType: "health", subType: "measurement"`
- Injection: `entryType: "health", subType: "injection"`
- Injection day effects (cycle child): `entryType: "health", subType: "injection_day_effects"` with `parentEventId` + `cycleDay`

Notes:

- Injection cycles are modeled through parent/child tracker events.
- Legacy migration mutations remain callable from UI in guarded effects.
- Quick actions currently mount weight, measurements, blood pressure, glucose, and medication/injection actions.
- Steps are currently surfaced in setup/dashboard metrics and ingestion, with dedicated backend APIs (`logSteps`, `setMonthlyStepsGoal`, `listStepsHistory`).

## Convex Query and Subscription Strategy

### Cross-feature cache layer

- User-facing query reads should use `src/hooks/useCachedQuery.ts`.
- `useCachedQuery` is stale-while-revalidate backed by `src/lib/mmkv.ts`.
- Never persist Convex `undefined` loading values; `null` is valid cache data.
- Cache keys must be deterministic (query function name + stable serialized args).
- Avoid ad-hoc per-screen cache layers unless a measured gap remains.

### Workouts

- Prefer `calendar.getTodayContext` for day header context.
- Use `"skip"` whenever a subscription should not run.
- Use `workoutLogs.getSessionData({ dayKey })` as the primary day read (logs + notes batch).
- Do not subscribe per exercise card.
- Fetch previous-session hints in batch by exercise IDs.
- Keep orchestration in `features/workouts/hooks/useWorkoutDay.ts`.

### Routines

- `routines.getExercises` must read via `by_routine_order` and exclude soft-deleted exercises.
- Reordering should use batch updates (`reorderExercises`).
- `DayPlannerModal` should subscribe to `routines.listAll` only while visible.

### Health

- Setup-gated reads must use `"skip"` until setup is ready.
- Keep timeline/history reads batched via `useHealthTimeline`.
- Maintain parent/child invariants for injection cycles.
- Keep lifecycle delete/edit behavior soft-delete-oriented where defined.
- Migration mutations are intentionally rerunnable with limits.

## Index Strategy (Current)

Workout indexes:

- `routines.by_user`
- `exercises.by_routine`, `exercises.by_routine_order`
- `calendarAssignments.by_user_day`, `calendarAssignments.by_user_routine`
- `workoutLogs.by_user_day`, `workoutLogs.by_exercise_day`, `workoutLogs.by_exercise_day_set`
- `exerciseNotes.by_user_day`, `exerciseNotes.by_exercise`, `exerciseNotes.by_exercise_day`

Modular tracker indexes:

- `userTrackers.by_user`, `userTrackers.by_user_enabled`, `userTrackers.by_user_type`, `userTrackers.by_user_lastEvent`
- `trackerEvents.by_user_day`, `trackerEvents.by_user_tracker_day`, `trackerEvents.by_user_tracker_time`, `trackerEvents.by_user_parent`, `trackerEvents.by_user_parent_cycleDay`
- `trackerItems.by_user_tracker`, `trackerItems.by_user_name`, `trackerItems.by_user_tracker_status`
- `trackerGoals.by_user`, `trackerGoals.by_user_tracker`, `trackerGoals.by_user_active`

Ingestion/security indexes:

- `userIngestionSecrets.by_user`, `userIngestionSecrets.by_secret`
- `ingestionRequestLogs.by_user_hash`, `ingestionRequestLogs.by_user_receivedAt`

`calendarAssignments` uniqueness for `(userId, dayKey)` is enforced by upsert logic in `convex/calendar.ts`.

## Ownership and Authorization

- Mutations must enforce ownership.
- Queries should return defensive `[]`/`null` on auth failure when practical.
- Exercise ownership is resolved via parent routine ownership.
- Tracker event mutations must validate `event.userId === userId` and parent-child relationships when cycle events are involved.
- Primary ownership helpers live in `convex/authHelpers.ts`.

## UI and UX Patterns to Preserve

- Day keys must remain canonical `YYYY-MM-DD` strings.
- Keep `weekOffset` numeric for workout week navigation.
- Keep keyboard accessory behavior centralized in `components/ui/KeyboardToolbar.tsx` via `useKeyboardAction(...)`.
- Theme persistence uses MMKV string storage in `ui/theme/ThemeProvider.tsx`.
- Convex auth storage uses `secureStorage` from `src/lib/mmkv.ts`.
- Sign-out must clear MMKV cache (`clearAll`) to avoid cross-account data leakage.
- Keep user-facing strings localized through `t(...)`, adding keys in both `src/i18n/en.ts` and `src/i18n/es.ts`.

### Theming Rules

The app supports multiple themes (currently `cupcake` = Victorian, `modern` = Serene Pulse). Every component must be theme-aware:

- **Never** import `V`, `VFont`, or `VDepth` from `@/ui/theme/victorianTokens` in shared components under `ui/components/`. Those tokens are only for `ui/victorian/` and the theme definition itself.
- **Always** use `const { colors, fonts, tokens, themeName } = useTheme()` for all color and font values.
- **Gate** Victorian-specific decorations (triple borders, rosettes, inner border overlays) behind `if (themeName !== 'modern')`.
- **Use** `ThemedCard` / `ThemedFrame` from `@/ui/components` instead of `OrnateCard` / `OrnateFrame` from `@/ui/victorian` when wrapping content in feature screens.
- **Borders** should be 1px in modern, 2px in Victorian: `borderWidth: isModern ? 1 : 2`.
- **Fonts** come from the context: `fonts.display` for headlines, `fonts.body` for body, `fonts.label` for captions. Never spread `VFont.*`.
- Optional color fields (`colors.outlineVariant`, `colors.primaryContainer`, etc.) need fallbacks: `colors.outlineVariant ?? colors.border`.
- Full documentation: `docs/theming-system.md`.

Medication names should remain untranslated:

- `Mounjaro`, `Ozempic`, `Wegovy`, `Zepbound`, `Semaglutide`, `Tirzepatide`

## Active Files Worth Knowing

| File | Role |
|---|---|
| `app/_layout.tsx` | Root providers, stack config, AppShell with theme-aware wallpaper/nav |
| `app/index.tsx` | Auth redirect entry |
| `app/workouts/index.tsx` | Protected workouts route wrapper |
| `app/routines/index.tsx` | Protected routines route wrapper |
| `app/health/index.tsx` | Protected health dashboard wrapper + route boundary |
| `app/health/history.tsx` | Protected health history wrapper + route boundary |
| `app/settings/user.tsx` | Profile/settings, theme selector, ingestion secret tools, sign-out |
| `features/workouts/screen.tsx` | Workout UI |
| `features/workouts/hooks/useWorkoutDay.ts` | Workout orchestration + cached queries |
| `features/routines/screen.tsx` | Routines/exercises management UI |
| `features/health/dashboardScreen.tsx` | Health setup/dashboard/quick actions |
| `features/health/historyScreen.tsx` | Health history and edit/delete flows |
| `features/health/hooks/useHealthTimeline.ts` | Batched health timeline reads |
| `components/ui/DayPlannerModal.tsx` | Day-to-routine assignment modal |
| `components/ui/KeyboardToolbar.tsx` | Global keyboard accessory |
| `ui/theme/themes.ts` | Theme definitions, ThemeName/ThemeColors types |
| `ui/theme/modernTokens.ts` | Raw color tokens for Serene Pulse theme |
| `ui/theme/victorianTokens.ts` | Raw color/font/depth tokens for Victorian theme |
| `ui/theme/ThemeProvider.tsx` | Theme context, persistence, CSS var injection |
| `ui/theme/useTheme.ts` | Theme context consumer hook |
| `ui/components/Card.tsx` | Theme-aware card (Victorian triple-border vs modern single) |
| `ui/components/Button.tsx` | Theme-aware button with per-theme styling |
| `ui/components/ThemedFrame.tsx` | Theme-aware frame (replaces OrnateFrame in feature screens) |
| `ui/components/ThemedCard.tsx` | Theme-aware card (replaces OrnateCard in feature screens) |
| `ui/components/Typography.tsx` | Theme-aware text components (uses fonts from context) |
| `ui/components/Chip.tsx` | Theme-aware selection chip |
| `ui/victorian/` | Victorian-only components (OrnateCard, OrnateFrame, WallpaperBackground, etc.) |
| `ui/modern/ModernBottomNav.tsx` | Modern theme bottom navigation |
| `src/lib/mmkv.ts` | MMKV cache/auth storage adapter with web/memory fallback |
| `src/hooks/useCachedQuery.ts` | Typed SWR query hook backed by MMKV |
| `convex/schema.ts` | Tables and indexes |
| `convex/calendar.ts` | Assignment queries/mutations |
| `convex/routines.ts` | Routine/exercise CRUD |
| `convex/workoutLogs.ts` | Workout logs + notes + previous-session lookups |
| `convex/health.ts` | Health setup/dashboard/history/edit/migration APIs |
| `convex/publicIngestion.ts` | External health ingestion pipeline |
| `convex/users.ts` | Viewer + ingestion secret lifecycle APIs |
| `convex/http.ts` | Convex HTTP routes |

## Legacy or Non-Canonical Leftovers

Treat these as non-canonical unless explicitly cleaning them up:

- `tasks` table in `convex/schema.ts`
- `convex/tasks.ts`
- starter remnants not used by the mounted shell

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
