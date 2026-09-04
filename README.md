# Recuerdos

Recuerdos is a multi-tenant personal tracker app built with Expo / React Native.
It is **local-first**: SQLite on device is the source of truth, and
[Convex](https://convex.dev) acts as auth provider, sync transport, and cloud
replica.

The product started as workout tracking and has grown into a modular life
tracker platform covering fitness, health, and finance.

The UI is mostly Spanish (i18n source of truth in `i18n/es.ts`, with `en.ts`
mirror). Authentication is powered by `@convex-dev/auth` with GitHub and Google
providers.

## Current Product Scope

Mounted app routes today:

- **Home dashboard** (`/`): cross-feature overview (`domains/activity` is the
  single cross-domain aggregator).
- **Entrenos** (`/workouts`): calendar-driven workout logging.
- **Rutinas** template and exercise management (`domains/routines`).
- **Salud** (`/health`): dashboard, quick logging, history, and settings.
- **Finanzas** (`/finance`): dashboard, budget, wealth, recurring, accounts,
  categories, stores, loans (`/finance/loans/[id]`), and configuration/sharing.
- **Social** (`/social`): friends hub.
- **Ajustes de usuario** (`/settings/user`).

## Architecture

### Local-first chain

```
UI (screens)
  → Domain hooks (useTransactions, useHealthDashboard, ...)
    → lib/repositories/<domain>/ (storage-agnostic, pure async)
      → lib/db/driver.ts (platform dispatch: expo-sqlite / wa-sqlite)
        → SQLite on device (source of truth)
          ↕ lib/sync/SyncEngine (background push/pull)
            → convex/sync/ (applyChanges + getChangesSince)
              → Convex (cloud replica + auth)
```

Hooks talk to repositories, never directly to Convex. Repositories never import
from `convex/` (enforced by ESLint).

### Folder map

| Folder | What lives here |
| --- | --- |
| `app/` | Expo Router routes only. **A route file's path IS its URL.** Thin shells that render a domain screen. No business logic. |
| `domains/<feature>/` | All feature code: `screens/`, `components/`, `hooks/`, `constants/`, `context/`, `types/`, `utils/`, plus a public `index.ts` barrel. |
| `shared/ui/` | Design system: components, layout, theme, victorian/modern. Domain-agnostic, no Convex. |
| `shared/hooks/`, `shared/utils/` | Generic reusable hooks/utils (`useCachedQuery`, `dateUtils`, `resolveErrorMessage`). |
| `lib/db/` | Drizzle ORM schema (`schema/`), platform drivers, migrations. |
| `lib/repositories/` | Storage-agnostic data access. One file per entity. |
| `lib/sync/` | SyncEngine, SyncProvider, queue, idGenerator, crypto, tableMap. |
| `lib/types/` | Branded domain types (`AccountId`, `TransactionId`, ...). |
| `lib/auth/` | Auth bridge (`useCurrentUserId`, `useAuthState`). |
| `lib/convex/` | Convex client (`client.ts`, `api.ts`, `mutations.ts`). |
| `convex/` | Convex backend: `sync/` endpoints, auth, schema, crons, migrations, legacy domain functions. |
| `i18n/` | `es.ts` (source of truth) + `en.ts`. |
| `components/` | App shell only: `AppShell.tsx`, `Header.tsx`, `Sidebar.tsx`. |

The shell (`components/layout/AppShell.tsx`) mounts the stack navigator, bottom
nav, and sidebar; `app/_layout.tsx` wires providers, initializes the database,
and starts the sync engine.

## Data Model

### On-device SQLite (source of truth)

Drizzle schema in `lib/db/schema/` mirrors the Convex tables, with sync
additions:

```
lib/db/schema/
  finance.ts    — finance_accounts, finance_transactions, finance_categories,
                  finance_budget_rules, finance_account_balances,
                  finance_monthly_summaries, finance_loans, finance_goals, ...
  fitness.ts    — fitness_routines, fitness_exercises,
                  fitness_calendar_assignments, fitness_workout_logs,
                  fitness_exercise_notes, fitness_workouts
  health.ts     — health_trackers, health_events, health_tracker_items
  sync.ts       — sync_queue, sync_meta (sync infrastructure)
  index.ts      — barrel export
```

Every domain table carries `syncedAt` (last confirmed server sync) and, where
relevant, `convexId` (Convex `_id` for mapping). Text-ID tables (fitness,
health) use the Convex `_id` as the local PK; integer-ID tables (finance) use
auto-increment plus a separate `convexId` column.

Write-path **triggers** (`lib/repositories/finance/triggers.ts`) maintain
denormalized tables (`finance_account_balances`, `finance_monthly_summaries`)
on every write, replacing old Convex server-side triggers.

### Convex replica

Notable tables (see `convex/schema.ts`):

- **Workout:** `routines`, `exercises`, `calendarAssignments`, `workoutLogs`,
  `exerciseNotes`, `workouts`. `exercises.deletedAt` is soft-delete.
- **Health:** `health_trackers`, `health_events`, `health_tracker_items`.
  Tracker types: `weight`, `steps`, `calories`, `medication`, `measurement`.
  Event patterns live in `health_events.data` with injection cycle child events
  (`parentEventId`, `cycleDay`).
- **Finance:** accounts, categories, stores, transactions, splits, budget
  rules/tree, billing cycles, loans, goals, grants (`share_grants`), and
  ingestion secrets/logs.

## Sync

- **Push:** pending rows from `sync_queue` → `applyChanges` mutation
  (`convex/sync/index.ts`). Returns an `insertIdMap` (client UUID → Convex
  `_id`). Conflicts retry up to 3 times.
- **Pull:** `getChangesSince` action, cursor-based pagination across all
  synced tables, scoped to the user, indexed on `updatedAt`. Upserts into local
  tables and rebuilds finance triggers after transaction pulls.
- **Subscription:** the Convex watermark mechanism fires on remote changes;
  SyncEngine debounces and runs a full sync cycle.
- **Wired:** `useSyncEngine` (`lib/sync/useSyncEngine.ts`) starts on auth,
  stops on unmount. 300s interval + app-state listener.

IDs are UUID v4 generated client-side (`lib/sync/idGenerator.ts`); no server
round-trip on inserts.

**Before touching sync code, read [`docs/reference/sync-pitfalls.md`](docs/reference/sync-pitfalls.md).**
Also see [`docs/reference/ui-patterns.md`](docs/reference/ui-patterns.md) for
shared UI patterns. The web release/rollout runbook is summarized in
[`docs/architecture/convex-ops.md`](docs/architecture/convex-ops.md) (Dockerfile,
Helm chart, CI/CD workflows).

Agents: start at [`AGENTS.md`](AGENTS.md) → [`docs/INDEX.md`](docs/INDEX.md).

## Conventions

- **Public API only across domains** — `domains/*` → `@/domains/<other>` is
  allowed only through the public barrel. Internal imports are forbidden
  (enforced by `eslint-rules/no-cross-domain.js` + `scripts/check-domain-boundaries.js`).
- **Data reads → repository methods**; hooks use `useState` + `useCallback` +
  `useEffect`. Migrated domains no longer use `useCachedQuery` (only
  social/share modals still read Convex directly).
- **Writes → repository methods**; each write enqueues to `sync_queue`
  automatically.
- **Theming is mandatory.** Components call `useTheme()`; no hardcoded colors
  or fonts.
- **i18n for every user-facing string** in both `es.ts` and `en.ts`.
- **Localized error codes.** Backend throws `ConvexError({ code })`; UI shows
  `resolveErrorMessage(e)`, never `e.message`.

## Local Development

### Environment

Copy `.env.example` to `.env.local` (or use `npm run local:env:dev` /
`npm run local:env:prod`). Expected variables:

- `CONVEX_DEPLOYMENT` — `dev:<name>` for CLI commands
- `EXPO_PUBLIC_CONVEX_URL`
- `EXPO_PUBLIC_CONVEX_SITE_URL`
- `SITE_URL` — OAuth redirect base

OAuth secrets (`AUTH_GITHUB_*`, `AUTH_GOOGLE_*`) are set in the Convex
dashboard. Expo scheme: `recuerdos`.

For GitHub OAuth, the GitHub OAuth App callback URL must point to the Convex
site callback, not the app scheme:

```text
https://<deployment>.convex.site/api/auth/callback/github
```

The Convex callback then redirects to the native
`recuerdos:///oauth/callback` URI used by the Android development build. Do not
use this app URI as the GitHub callback URL. That bypasses Convex Auth, so the
app receives no Convex verification code and cannot complete sign-in.

### Commands

```bash
npm install
npx expo start             # start the Expo dev server
npx convex dev             # dev backend (auto-deploys convex/ changes)
npx convex codegen         # regenerate convex/_generated after any convex/ change
npm run lint               # expo lint + domain-boundary check
npm run test               # vitest (run once)
npx tsc --noEmit           # typecheck (authoritative)
npm run check-domains      # boundary check only
npm run check-sync         # sync-schema _creationTime validation
```

To capture the redacted native OAuth diagnostics while reproducing GitHub
sign-in, run:

```bash
adb logcat -c
adb logcat -s ReactNativeJS:V ReactNative:V
```

Look for log entries beginning with `[auth]`. They include URL origins, paths,
and query-key names only; OAuth codes and tokens are not logged.

## Testing

### Phase C dev fixture

The reusable fixture is `scripts/seed-phase-c-dev-data.ts`. Web SQLite is an
in-memory database owned by the Expo browser worker, so it must run in that
same app process rather than in a separate Node process. Start with `npm run
web`, sign in, then open the app URL with `?seed=phase-c` (for example
`http://localhost:8081/?seed=phase-c`). The dev-only bootstrap calls
`seedPhaseCData` after the initial restore pass and logs `[seed-phase-c] seeded`;
rerunning it replaces only the stable Phase C fixture rows. `npm run
seed:phase-c` prints this guidance.

Vitest with the `edge-runtime` environment.

- **Convex integration tests** (`convex/tests/`) use `convex-test` for an
  in-memory sandbox; assert on serialized error codes, not messages.
  `t.run(fn)` seeds, `t.withIdentity(...)` sets the caller.
- **Domain/frontend tests** (`domains/*/`) are source-contract tests (read the
  file, assert structure) or pure unit tests on utilities. No component
  rendering tests.
- **Test helpers** are named descriptively (`testBudgetHelpers.ts`).

Run a single file: `npm run test -- --run <path>`, or `npx vitest` for watch.

## Web & Deployment

- Static SPA (`app.json` `"web": { "output": "static" }`) served via nginx in a
  container (multi-stage, non-root, port 8080, `/healthz` probe).
- Helm chart `helm/recuerdos-web/` uses the Gateway API (`HTTPRoute`), no
  `Ingress`.
- Env profiles `.env.dev` / `.env.prod` drive the Convex URL baked into the
  image; `scripts/local-build.sh --env=dev|prod` and the GH `env` input select
  the profile.
- CI builds multi-arch images and pushes the chart to
  `oci://ghcr.io/<org>/<repo>` on `main`. CD (`web-deploy.yml`) is
  manual-only; image and chart version independently.
- Deployment scripts and commands: [`docs/architecture/convex-ops.md`](docs/architecture/convex-ops.md).

## Legacy / Starter Leftovers

Non-canonical unless explicitly being cleaned up:

- `tasks` table in `convex/schema.ts`
- `convex/tasks.ts`
