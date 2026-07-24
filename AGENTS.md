<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

## Agent Orientation (read this first)

This app is **feature-first**. Almost everything lives in a `domains/<feature>/`
folder (frontend) with a matching `convex/<feature>/` folder (backend). Start
there, not in `app/`.

### Top-level map

| Folder | What lives here |
| --- | --- |
| `app/` | Expo Router routes only. **A route file's path IS its URL.** Routes are thin shells that render a domain screen. No logic. |
| `domains/<feature>/` | All feature code: `screens/`, `components/`, `hooks/`, `constants/`, `context/`, `types/`, `utils/`, and a public `index.ts` barrel. |
| `shared/ui/` | Design system: `components/`, `layout/`, `theme/`, `victorian/`, `modern/`. Domain-agnostic, no Convex. |
| `shared/hooks/`, `shared/utils/` | Generic reusable hooks/utils (e.g. `useCachedQuery`, `useResponsiveLayout`, `dateUtils`, `resolveErrorMessage`). |
| `lib/` | Infrastructure only: `auth/`, `convex/` (client + `useConvexMutation` + `api`), `mmkv.ts`. No business logic. |
| `convex/` | Backend, split by domain: `finance/`, `health/`, `workout/`, `social/`, `shared/`. Plus root `auth.ts`, `users.ts`, `http.ts`, `crons.ts`, `schema.ts`. |
| `i18n/` | `es.ts` (source of truth) + `en.ts`. All user-facing text lives here. |
| `components/` | App shell only: `layout/AppShell.tsx`, `layout/Header.tsx`, `ui/Sidebar.tsx`. |

### "Vague request → where to look"

Resolve a fuzzy ask (e.g. *"add X to transactions"*) using this table. Frontend
hooks own orchestration; the convex file owns persistence + validation.

| Area | Frontend (`domains/...`) | Backend (`convex/...`) | Route / URL |
| --- | --- | --- | --- |
| **Transactions** | `finance/screens/TransactionsScreen.tsx`, `finance/components/transactions/`, `finance/hooks/useTransactionForm.ts`, `useTransactions.ts` | `finance/createTransaction.ts`, `updateTransaction.ts`, `transactionHelpers.ts`, `splits.ts` | `/finance/transactions` |
| **Budget / planning** | `finance/screens/BudgetScreen.tsx`, `finance/components/budget/`, `finance/hooks/useBudget*.ts` | `finance/budgets.ts`, `budgetRules.ts`, `budgetTree.ts`, `budgetEngine.ts` | `/finance/budget` |
| **Accounts** | `finance/screens/AccountsScreen.tsx`, `finance/hooks/useAccountForm.ts` | `finance/accounts.ts` | `/finance/accounts` |
| **Categories** | `finance/screens/CategoriesScreen.tsx`, `finance/hooks/useCategoryForm.ts` | `finance/categories.ts` | `/finance/categories` |
| **Stores** | `finance/screens/StoresScreen.tsx`, `finance/hooks/useStoreForm.ts` | `finance/stores.ts` | `/finance/stores` |
| **Loans** | `finance/screens/LoanDetailScreen.tsx`, `finance/components/loan/`, `finance/hooks/useLoanForm.ts` | `finance/loans.ts`, `loanMath.ts` | `/finance/loans/[id]` |
| **Goals** | `finance/hooks/useGoalForm.ts` | `finance/goals.ts`, `financeGoals.ts` | — |
| **Recurring** | `finance/hooks/useRecurringForm.ts` | `finance/recurring.ts` | — |
| **Finance config / sharing** | `finance/screens/ConfigurationScreen.tsx`, `finance/hooks/useShare*Modal.ts`, `finance/context/FinanceScopeProvider.tsx` | `finance/grants.ts`, `finance/access.ts`, `finance/visibilityLoader.ts`, `finance/scope.ts` | `/finance/configuration` |
| **Health** | `health/HealthDashboardScreen.tsx`, `HealthHistoryScreen.tsx`, `HealthSettingsScreen.tsx`, `health/hooks/`, `health/components/` | `health/*` (`measurements`, `medication`, `weight`, `steps`, `dashboard`, …) | `/health`, `/health/history`, `/health/settings` |
| **Workouts** | `workouts/WorkoutsScreen.tsx`, `workouts/components/`, `workouts/hooks/useWorkoutDay.ts` | `workout/workouts.ts`, `routines.ts`, `helpers.ts` | `/workouts` |
| **Routines** | `routines/RoutinesScreen.tsx`, `routines/components/` (reuses `ExerciseForm` from `@/domains/workouts`) | `workout/routines.ts` | `/routines` |
| **Social / friends** | `social/SocialHubScreen.tsx`, `social/hooks/useSocialHub.ts` | `social/*` + `convex/shared/social/` | `/social` |
| **Settings / profile / theme** | `settings/SettingsScreen.tsx`, `settings/components/` | `users.ts` | `/settings/user` |
| **Home dashboard** | `home/HomeScreen.tsx`, `home/hooks/useHomeData.ts`, and `domains/activity/` (cross-feature aggregator) | reads health + workout queries | `/` |

> `domains/activity/` is the **only** cross-feature aggregator: it composes
> health + workouts through their public barrels and is explicitly allowlisted
> in the boundary checker. Don't add other cross-domain composites.

### Anatomy of a domain

```
domains/<feature>/
  <Feature>Screen.tsx      # PascalCase screen(s); also screens/ for big domains (finance)
  components/index.ts      # barrel — re-exports components
  hooks/index.ts           # barrel — orchestration hooks (queries + mutations + derived state)
  constants/               # nav items, defaults (descriptive filenames, never constants.ts dump)
  context/                 # React context providers (e.g. FinanceScopeProvider)
  types/<feature>.types.ts
  utils/                   # feature-specific helpers (descriptive names, never utils.ts dump)
  index.ts                 # PUBLIC API: export * from './components' / './hooks', screens, types
```

A route renders the screen via the barrel; the screen calls a hook; the hook
talks to Convex. Keep that chain intact.

## Conventions & Good Practices

- **Public API only across domains** — see [Domain Isolation (Hard)](#domain-isolation-hard) under Architecture Rules.
  Enforced by `eslint-rules/no-cross-domain.js` + `scripts/check-domain-boundaries.js`.
- **Data reads → `useCachedQuery`** (stale-while-revalidate). Use `'skip'` for
  conditional queries; batch reads in a domain hook instead of per-item
  subscriptions. **Writes → `useConvexMutation`** (`@/lib/convex/mutations`),
  wrapped inside a domain hook.
- **Theming is mandatory.** Any component rendering UI calls `useTheme()`. No
  hardcoded colors/fonts — use `colors.*`, `fonts.*`, `tokens.*`. Gate Victorian
  visuals behind `themeName !== 'modern'`. Victorian tokens only inside
  `shared/ui/theme/*` and `shared/ui/victorian/*`.
- **i18n for every user-facing string.** Add keys to **both** `i18n/es.ts`
  (source of truth) and `i18n/en.ts`. Never hardcode display text in components,
  and never put domain-specific i18n keys inside `shared/ui/` (pass via prop).
- **Thrown errors are localized via codes.** Backend throws
  `throw new ConvexError({ code: "<code>" })` (import from `convex/values`).
  Add the code to the `errors.*` namespace in both locales. Frontend catch sites
  display `resolveErrorMessage(e)` (`@/shared/utils/resolveErrorMessage`) — never
  `e.message`. Reuse generic codes (`not_found`, `no_access`, `unauthenticated`,
  `generic`) where possible. User-facing product Spanish stays in `i18n`; it is
  not "untranslated code".
- **Backend rules** (see `convex/_generated/ai/guidelines.md` too): enforce auth
  + ownership in every mutation, return safe defaults for unauthenticated reads,
  use indexed + bounded queries, preserve canonical formats (`YYYY-MM-DD`).
- **Naming:** screens `PascalCaseScreen.tsx`; descriptive filenames
  (`budgetCalculations.ts`, not `utils.ts`/`helpers.ts`); **all file names and
  code identifiers in English** (user-facing copy may be Spanish).

## Convex Dev DB queries

> **`npx convex dev` is always running in the background.** It watches for
> changes to `convex/` files and automatically deploys them to the dev
> deployment. You do **not** need to run any deploy command manually during
> development — just save the file and `convex dev` picks it up.
>
> **After every change to a Convex file** (adding, renaming, or modifying a
> function or schema), run:
> ```bash
> npx convex codegen
> ```
> This regenerates `convex/_generated/` types so the frontend `api.*` references
> stay in sync. Do this before running TypeScript checks or tests.

Query the dev deployment directly from CLI (most reliable way to debug):

```bash
# Inline query (no auth needed — runs as admin):
npx convex run --inline-query '
  const txs = await ctx.db.query("finance_transactions").take(20);
  return txs.length;
'

# With userId filter (simulate auth):
npx convex run --inline-query '
  const userId = "k17ed979pchh074bpyya7rwpsh8199cb";
  const txs = await ctx.db.query("finance_transactions")
    .withIndex("by_user_time", (q) => q.eq("userId", userId))
    .order("desc").take(20);
  return txs.filter(t => !t.deletedAt).map(t => ({ name: t.name, dayKey: t.dayKey }));
'

# Call an exported query function (⚠️ getAuthUserId() returns null from CLI):
npx convex run 'finance/listTransactions:listTransactions' '{"scope":"personal"}'

# If function requires auth, write a temp debug query taking userId param:
# 1. Create convex/finance/debugQuery.ts with query that uses the param directly
# 2. Run: npx convex run '<module>:<fn>' '{"userId":"..."}'
#    (convex dev already deployed it — no --push needed)
# 3. Delete the file after debugging; run npx convex codegen to clean up types
```

Key facts:
- **Dev deployment**: `joyous-goldfinch-620` (set via `CONVEX_DEPLOYMENT=dev:joyous-goldfinch-620` in `.env.local`)
- **Prod deployment**: `mild-echidna-341` (via `.env.prod`). **Never deploy to prod by accident.**
- For which `npx convex run` / `npx convex deploy` commands target which deployment, see [Production Safety](#production-safety--convex-cli-ops).

## Production Safety — Convex CLI ops

Accidentally running a mutation on prod can corrupt real user data. Follow these
rules strictly when using `npx convex run` outside of normal dev work.

### Defaults

- `npx convex run` (bare) targets **dev** (your personal dev deployment)
- `npx convex run --prod` or `npx convex run --deployment prod` targets **prod**
- `npx convex deploy` targets **prod** and has **no `--deployment` flag**
  - In CI: driven by `CONVEX_DEPLOY_KEY`
  - Locally: use `--env-file .env.prod` to load the prod deployment config
- `npx convex dev` targets dev (always running, always syncing)

**To run against prod, you must pass `--prod` or `--deployment prod` explicitly.**
Never rely on env vars or `.convex/project.json` to save you.

### Rules for prod mutations

1. **Prefer using an existing mutation** with `--identity` flag instead of
   writing inline code. For example:
   ```bash
   npx convex run --prod --identity '{"subject":"<userId>","name":"user"}' \
     'finance/budgetRules:archiveBudgetRule' '{"ruleId":"<id>"}'
   ```
   Existing mutations enforce auth + ownership and prevent orphan writes.

2. **`npx convex deploy` has no `--deployment` flag.** Don't try to pass one.
   To deploy to a specific target locally, use `--env-file`:
   ```bash
   npx convex deploy --env-file .env.prod
   ```

3. **Inline queries are read-only** (`ctx.db` methods available depend on the
   function type — `--inline-query` runs as a query, not a mutation). You
   cannot delete/insert from an inline query.

4. **Temp debug file pattern** — when a mutation doesn't exist and you must
   write one:
   - Name it `convex/<domain>/_debug<Purpose>.ts`
   - Since `npx convex dev` is running, it will auto-deploy to dev immediately
   - Run via `npx convex run '<module>:<fn>' '<args>'` (targets dev by default)
   - For prod, run `npx convex run --prod '<module>:<fn>' '<args>'` (the function
     must already be deployed to prod separately)
   - **Delete the file immediately after** and run `npx convex codegen` to
     clean up the generated API types

5. **Prefer soft-delete** mutations (like `archiveBudgetRule`) over hard
   deletes. They preserve referential integrity and are easy to revert.

6. **Verify before running.** Read the current state first with an inline
   query, confirm you have the right id and deployment, then run the mutation.

### Determining which deployment a `npx convex run` hits

| Command | Targets |
|---------|---------|
| `npx convex run` (bare) | dev |
| `npx convex run --deployment dev` | dev |
| `npx convex run --deployment prod` | prod |
| `npx convex run --prod` | prod |
| `npx convex dev` (auto-sync) | dev (per `.env.local`) |
| `npx convex deploy` | prod (no `--deployment` flag exists) |
| `npx convex deploy --env-file .env.prod` | prod (via env file) |

When in doubt, run a harmless inline query first:
```bash
npx convex run --inline-query 'return "checking which deployment"'
```

## Convex Cost & Performance Rules (mandatory)

Convex bills on **database bandwidth (bytes read)** and **function calls**. A
slow query that reads the whole table costs money even with two users. Treat
these as hard rules — violating them is a regression, not a style nit.

### Reads (backend)
- **Bound every query.** Never read more than the active window. No 5-year
  full scans for a dashboard. Pull the smallest date range the screen shows.
- **One pass, not N passes.** Never re-scan the same array per entity
  (`accounts.map(a => allTx.reduce(...))` is O(accounts×txs) — build one
  `Map<accountId, total>` in a single loop instead).
- **Existence checks use `.take(1)`**, never `.collect()`/`length > 0`.
- **One screen → one aggregate query.** Don't ship `getX` + `getMonthlySummary`
  + `getAccountBalances` + `getCategoryBreakdown` for the same view; return one
  shaped payload. Don't expand splits or load relations you won't render.
- **Index everything bounded.** No `.take(MAX)` + JS filter when an index
  exists. Counts/sums on big tables → `@convex-dev/aggregate`, not a scan.
- Reads must still return safe defaults when unauthenticated.

### Subscriptions (frontend)
- **Reuse, don't fan out.** Identical `(query,args)` must share one live
  subscription (`useCachedQuery` dedupes). Never per-item subscriptions.
- **Lazy tabs.** Pass `'skip'` to inactive `SwipeableTabs` screens — don't keep
  3 dashboards live at once. Mount on first activation.
- **Window the args.** Summaries pull ~90 days, not 365/800-item history.
- **No duplicate hooks.** Share data via context; never call the same data hook
  in two ancestors of one screen.

### Before merging a backend query, check
- Does it scan the whole table? → bound or index it.
- Does it re-loop the same rows per entity? → single pass.
- Is this the only query the screen needs? → consolidate.
- Re-pull `usage/*.md` after big changes and confirm I/O dropped.

## Validation & Gotchas

Run after any change (and before considering work done):

```bash
npx convex codegen       # ALWAYS after any convex/ file change
npx tsc --noEmit         # typecheck (authoritative)
npm run test             # vitest (see flaky note below)
npm run lint             # expo lint + domain-boundary check
npm run check-domains    # boundary check only
npm run check-sync       # sync strategy _creationTime validation
npx convex run migrations:runBackfillUpdatedAtAll  # after adding updatedAt to tables with existing data
```

- **After every Convex change:** run `npx convex codegen` to regenerate
  `convex/_generated/`. Skipping this causes stale `api.*` types and broken
  TypeScript. `npx convex dev` deploys the code automatically, but codegen
  for the frontend types must be run manually.
- **Test baseline:** ~1165 tests pass (a few pre-existing failures in
  `finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`, and
  `financeUnifiedBudget` are unrelated to most work). A rotating convex
  failure (typically a scheduling race in `finance.cycleClose`) is flaky —
  re-run once to confirm it returns to baseline. A *new, stable* failure
  is a real regression.
- **Renaming a route file changes its URL** (typed routes, `app.json`
  `typedRoutes: true`). Update every `router.push`/`href`, regenerate types with
  `npx expo export --platform web` (or start the dev server), and fix structure
  tests that assert `app/...` paths. `.expo/` is gitignored.
- **Renaming/adding a convex function file** changes its `api.<dir>.<file>` path
  → run `npx convex codegen` to regenerate `convex/_generated`.
- Convex error assertions in tests check the serialized payload
  (`{"code":"..."}`), so assert on the **code**, not message text.

## Testing

This app uses **vitest** with `edge-runtime` environment. Tests live in
`convex/tests/` (integration), co-located with source files (unit), or
in `domains/*/` (frontend contract tests).

### Test scripts

```bash
npm run test              # run all tests once
npm run test -- --run <path>  # single file (e.g. convex/tests/crossOwnership.test.ts)
npx vitest                # watch mode
```

### Convex integration tests (`convex/tests/`)

Uses **`convex-test`** to create an in-memory Convex sandbox. Canonical pattern:

```ts
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob(["../**/*.ts", "!../**/*.test.ts", "!../tests/**/*.ts"]);

describe("feature", () => {
  it("does what it should", async () => {
    const t = convexTest({ schema, modules });

    // Seed data via direct DB writes (bypasses auth/validation)
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // ... more seeding

    // Authenticate and call a query/mutation
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetEngine.getPillarBubbleView, { monthKey: "2026-06", scope: "personal" });

    expect(result.rows).toEqual([]);
  });
});
```

Key helpers:
- `t.run(fn)` — raw DB access for seeding (`ctx.db.insert`, `ctx.db.get`, etc.)
- `t.withIdentity({ subject: userId })` — sets the caller identity for the next query/mutation
- `asUser(t, userId)` — convenience alias pattern
- `.query(api.<dir>.<file>.<fn>, args)` / `.mutation(api.<dir>.<file>.<fn>, args)`
- Tests errors with `expect(call()).resolves.not.toThrow()` / `rejects.toThrow()`.
- ConvexError assertions check the **code** string, not the message:
  `expect(e.data).toMatchObject({ code: "not_found" })`

### Frontend / domain tests (`domains/*/`)

Two patterns:

1. **Source-contract tests** (dominant) — read the source file with `fs` and assert
   structure with string/regex matchers. No rendering, no Convex sandbox.
2. **Pure unit tests** — import a utility function and test it directly. No mocking
   of Convex needed.
3. **Hook tests** — use `vi.mock()` to mock Convex dependencies, then `await import()`
   the module.

No component-rendering tests (`@testing-library/react-native`) exist in this codebase.

### Test file naming & location

- Convex integration: `convex/tests/<domain>.<feature>.test.ts`
- Convex unit: `convex/<domain>/<file>.test.ts` (co-located)
- Domain/frontend: `domains/<feature>/<path>/<file>.test.ts` (co-located)
- Shared/lib: `shared/<path>/<file>.test.ts` or `lib/<path>/<file>.test.ts`
- Test helpers: named descriptively (`testBudgetHelpers.ts`, `testHelpers.ts`)

### Fixture patterns

- **Inline `setup()` function** per test file — most common, self-contained.
- **Shared helper module** (`convex/tests/testBudgetHelpers.ts`) for reused seed code.
- **`createTestContext()`** — returns `{ t, userA, userB, ... }` for multi-user tests.
- **In-memory graph factories** — pure functions creating mock data structures for
  contract/share-traversal tests (no Convex sandbox needed).

## Architecture Rules

### Domain Isolation (Hard)

Domain modules in `domains/` MUST be self-contained. A domain may **reuse
another domain only through its public barrel** (`@/domains/<other>`). Reaching
into another domain's internal files is **FORBIDDEN**:

```bash
# NEVER allow these (deep internal imports):
domains/health   → @/domains/workouts/components/...
domains/routines → @/domains/workouts/hooks/...
domains/finance  → @/domains/<anything>/<internal-file>

# ALLOWED (public barrel reuse, sparingly):
domains/routines → @/domains/workouts          # e.g. ExerciseForm
```

Exception: `domains/activity` is the single allowlisted **aggregator** and may
compose other domains via their barrels. Don't introduce new composites.

### Allowed Import Directions

```bash
# YES - domains may import from:
domains/* → shared/hooks/
domains/* → shared/ui/
domains/* → lib/
domains/* → shared/utils/
domains/* → @/domains/<other>     # ONLY the public barrel, never internals

# NO:
domains/* → @/domains/<other>/<internal file or folder>
```

## Web & Deployment

- The web build is a static SPA (`app.json` has `"web": { "output": "static" }`) shipped via `nginx` in a container.
- Container: `Dockerfile` (multi-stage, non-root, port 8080, `/healthz` for probes).
- Helm chart: `helm/recuerdos-web/`. Uses **Gateway API** (`gateway.networking.k8s.io/v1` HTTPRoute). No deprecated `Ingress` resources.
- Env profiles: `.env.dev` / `.env.prod` (gitignored, live on the developer's machine) drive the Convex URL baked into the image. `scripts/local-build.sh --env=dev|prod` and the GH `env` input select the profile. The image gets a stable `:dev` or `:prod` tag alias. `.env.example` is the only committed env file.
- CI: `.github/workflows/web-build.yml` builds multi-arch images and pushes the chart to `oci://ghcr.io/<org>/<repo>` on push to `main`. Image and chart are versioned **independently**.
- CD: `.github/workflows/web-deploy.yml` is manual-only, takes an `env` input, and decouples `chart_version` from `image_tag` so each can be rolled back on its own.
- Full release & deploy runbook: [`docs/deployment/web.md`](docs/deployment/web.md).

Common scripts:

- `npm run web` — start the dev server for web.
- `npx expo export --platform web` — produce a local static build in `dist/`.
- `npm run local:build` — build the production image via `scripts/local-build.sh` (uses `.env.local`).
- `npm run local:build:dev` / `npm run local:build:prod` — same, but loads `.env.dev` / `.env.prod`.
- `npm run local:build:dev:push` / `npm run local:build:prod:push` — same, plus push to `ghcr.io`.
- `npm run local:env:dev` / `npm run local:env:prod` — bootstrap `.env.dev` / `.env.prod` from `.env.example`.

### Component Ownership

- UI primitives: `shared/ui/components/` - visual only, no business logic
- App-level: `components/ui/` - shared but domain-agnostic
- Domain: `domains/*/components/` - domain-specific

### Route Files

Routes in `app/` MUST be thin shells:

```tsx
// GOOD: app/workouts/index.tsx
import { WorkoutsScreen } from '@/domains/workouts';
export default () => <WorkoutsScreen />;

// BAD: contains business logic
export default () => {
  // fetch data, call mutations, manage state <- FORBIDDEN
};
```

### Hooks

Business logic MUST be in hooks:

```tsx
// GOOD: hooks encapsulate data + mutations
export function useWorkoutDay(selectedDayKey, ...) {
  // server subscriptions, mutations, derived state
  return { ... };
}

// BAD: screen manages business logic
function WorkoutsScreen() {
  const data = useCachedQuery(...); // violates separation
}
```

For shared UI patterns (DataCard, typography, layout, section headers, list rendering, grid, empty states, credit account details, SwipeableTabs auto-refresh, and Local-First Reactivity), see [docs/ui-patterns.md](docs/ui-patterns.md).

## Local-First / Sync Pitfalls

**Before touching sync code, read [docs/sync-pitfalls.md](docs/sync-pitfalls.md) for the full reference (hook migration patterns, pull upsert, Drizzle vs Convex schema gaps, sync push stripping, Drizzle migrations, common errors, and sync strategy validation).**

### Always-apply rules

Even for tasks not directly about sync, two rules prevent subtle breakage:

1. **Strip Drizzle-only fields before `ctx.db.patch()`.** Any mutation that patches
   a Convex doc with data from local SQLite must drop `id`, `convexId`, `createdAt`,
   `updatedAt`, `syncedAt`, `_id`, `_creationTime` from the payload. Convex rejects
   unknown fields with "Object contains extra field".

2. **`_creationTime` timeField + UPDATE/DELETE = cross-device sync bug.**
   A table using `timeField: "_creationTime"` in `TABLE_SYNC_STRATEGY` must NOT
   support UPDATE or DELETE in `applyChanges` — `_creationTime` never changes on
   patch/delete, so pulls after the first insert miss subsequent modifications.
    Run `bash scripts/check-sync-strategy-creationtime.sh` to validate.

3. **Include direct resource-type grants in `list(userId)` queries.**
   When `list(userId)` in a finance repository derives "visible shared" entities
   from `share_grants`, it must account for grants where the resource type
   matches the entity type directly (e.g. `resourceType: "category"` for
   categories, `resourceType: "store"` for stores), not only those inferred
   from account-level grants. Add a `getVisible<Type>Ids` helper to
   `grantRepository.ts` (mirroring `getVisibleAccountIds`) and union its
   result with any account-derived IDs. See `categoryRepository.list()` and
   `storeRepository.list()` for the canonical pattern.

4. **Backfill `updatedAt` for existing docs after schema change.**
   When adding `updatedAt` to a table that already has data, existing docs won't
   have it set, and the sync pull's `.gte("updatedAt", since)` won't find them.
   Run the migration backfill to set `updatedAt = _creationTime`:
   ```bash
   # Dev (convex dev auto-deploys):
   npx convex run migrations:runBackfillUpdatedAtAll

   # Prod:
   npx convex run --prod migrations:runBackfillUpdatedAtAll

   # Dry-run a single table first:
   npx convex run migrations:backfillUpdatedAt_fitness_routines '{"dryRun": true}'
   ```
   Migration defined in `convex/migrations.ts`.



