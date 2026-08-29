<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its sync/backend. **SQLite on
device is the source of truth.** Convex is a sync transport + cloud replica.

After completing the canonical startup/read order below, when working on
Convex code, read `convex/_generated/ai/guidelines.md` before editing for
important guidelines on how to correctly use Convex APIs and patterns.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

## Multi-Agent Workflow

This project uses a 5-role AI development pipeline. See `AI_DEVELOPMENT.md` for full details.

```
REQUEST → ORCHESTRATOR → PLANNER → BUILDER → REVIEWER → DONE
                                                ↓
                                           INCOMPLETE → back to PLANNER
```

| Role | Responsibility | Permissions |
|------|----------------|-------------|
| **Orchestrator** | Coordinates work, manages Git, updates docs state | Read-only inspection/coordination checks, docs edits, Git commits, delegation |
| **Planner** | Analyzes code, produces implementation plans | Read-only |
| **Designer** | Creates designs, records ADRs | Read-only inspection plus edits under `docs/designs/` and `docs/decisions/` |
| **Builder** | Executes code changes | File edits, read-only inspection, approved tooling |
| **Reviewer** | Independent quality gate | Read-only inspection, Git diff, test execution, and docs/reviews edits |

### Platform Agent Configurations

| Platform | Location | Usage |
|----------|----------|-------|
| OpenCode | `.opencode/agents/` | `@planner`, `@builder`, `@reviewer`, `@designer` |
| VS Code | `.github/agents/` | Select from agents dropdown or use handoffs |
| Pi | `agents/pi/` | `createPipeline(model)` factory |
| Codex | `AGENTS.md` + `.opencode/agents/` | Project instructions are loaded automatically; role files are prompt references, not independently registered Codex agents |

Codex does not currently load OpenCode agent front matter or register
`.opencode/agents/*.md` as callable agents. Do not symlink these files into a
`.codex/agents/` directory: the Codex CLI's `agents` command browses agent
sessions, not repository agent definitions. In Codex, preserve the role
contracts in this file and the role prompts in `.opencode/agents/`; use the
available Codex delegation/session features when present, or apply the
appropriate role prompt explicitly in the current task.

### Agent Entry Points

- `AGENTS.md` — this file (project overview + agent roles)
- `AI_DEVELOPMENT.md` — full lifecycle and methodology
- `docs/CONTROL.md` — token-efficient request router and status vocabulary
- `docs/README.md` — documentation map and read-order index
- `docs/project-status.md` — concise current architecture, open paths, and next work
- `docs/refactor-state.md` — current refactor state (orchestrator memory)
- `docs/tasks/` — task definitions
- `docs/reviews/` — review outcomes

### Mandatory startup/read order

At the start of every task, read `AGENTS.md`, `AI_DEVELOPMENT.md`,
`docs/CONTROL.md`, `docs/README.md`, `docs/project-status.md`, and
`docs/refactor-state.md` in that order. Treat `docs/CONTROL.md` as the request
classifier and status router; treat `docs/project-status.md` as the concise current map; treat
`docs/refactor-state.md` as the historical/task ledger and durable record of
commits, blockers, deviations, and backlog. Then inspect `git status` and
identify unrelated dirty-worktree changes before editing or staging anything.
Preserve those changes and stage only files owned by the current task.

For multi-file architectural work, create or update a task contract under
`docs/tasks/` before implementation, and update the durable state and task
record with progress, review evidence, and the resulting commit. Do not let
architectural work live only in conversation history.

Documentation is AI-first and token-efficient: the Orchestrator keeps
`docs/CONTROL.md` and `docs/tasks/INDEX.md` as the compact source for routing,
status, dependencies, and next work. Use stable IDs and links, avoid copying
plans between files, keep current facts above historical detail, and mark
stale/superseded notes. Update the index whenever status changes.

GitHub Issues are an execution mirror for stable task IDs. The Orchestrator
uses `gh` to create/update one issue per task and mirror status labels, but
`docs/` always remains canonical. Update local docs first; if GitHub auth or
network is unavailable, record the blocker and continue with the local workflow.

### Current improvement areas

Use `docs/project-status.md` as the source of truth for sequencing these open
paths: offline-first reconciliation and the conflict protocol; startup and
sync performance; UI preload with runtime evidence; the category visibility
correctness blocker; safe web persistence; and navigation/error-boundary test
gaps.

## Agent Orientation (read this first)

This app is **feature-first**. Almost everything lives in a `domains/<feature>/`
folder (frontend) with matching `lib/repositories/<domain>/` for data access.
Start there, not in `app/` or `convex/`.

### Architecture at a glance

```
UI (screens)
  → Domain hooks (useTransactions, useHealthDashboard...)
    → lib/repositories/<domain>/ (storage-agnostic, pure async)
      → lib/db/driver.ts (platform dispatch: expo-sqlite / wa-sqlite)
        → SQLite on device (source of truth)
          ↕ lib/sync/SyncEngine (background push/pull)
            → convex/sync/ (applyChanges + getChangesSince)
              → Convex (cloud replica + auth)
```

**Chain:** Screen → Hook → Repository → SQLite. Sync runs in the background.
Hooks talk to repositories, never directly to Convex.

### Top-level map

| Folder | What lives here |
| --- | --- |
| `app/` | Expo Router routes only. **A route file's path IS its URL.** Routes are thin shells that render a domain screen. No logic. |
| `domains/<feature>/` | All feature code: `screens/`, `components/`, `hooks/`, `constants/`, `context/`, `types/`, `utils/`, and a public `index.ts` barrel. |
| `shared/ui/` | Design system: `components/`, `layout/`, `theme/`, `victorian/`, `modern/`. Domain-agnostic, no Convex. |
| `shared/hooks/`, `shared/utils/` | Generic reusable hooks/utils (e.g. `useCachedQuery`, `useResponsiveLayout`, `dateUtils`, `resolveErrorMessage`). |
| `lib/db/` | Drizzle ORM schema (`schema/`), platform drivers (`drivers/`), migrations. Source of truth. |
| `lib/repositories/` | Storage-agnostic data access layer. One file per entity (`transactionRepository.ts`). **Never imports from `convex/`.** |
| `lib/sync/` | SyncEngine, SyncProvider, queue, idGenerator, crypto, tableMap. Background push/pull to Convex. |
| `lib/types/` | Branded domain types (`AccountId`, `TransactionId`, etc.) — decoupled from Convex `Id<"table">`. |
| `lib/auth/` | Auth bridge (`useCurrentUserId`, `useAuthState`). Currently backed by Convex auth. |
| `lib/convex/` | Convex client (`client.ts`, `api.ts`, `mutations.ts`). Thin infra only. |
| `convex/` | Convex backend functions. **Sync endpoints** (`sync/index.ts`: `applyChanges`, `getChangesSince`). Plus domain functions used before migration. Auth, schema, crons, users. |
| `i18n/` | `es.ts` (source of truth) + `en.ts`. All user-facing text lives here. |
| `components/` | App shell only: `layout/AppShell.tsx`, `layout/Header.tsx`, `ui/Sidebar.tsx`. |

### "Vague request → where to look"

Resolve a fuzzy ask (e.g. *"add X to transactions"*) using this table. Hooks
own orchestration; repositories own persistence + denormalization triggers.

| Area | Frontend (`domains/...`) | Repository (`lib/repositories/...`) | Route / URL |
| --- | --- | --- | --- |
| **Transactions** | `finance/screens/TransactionsScreen.tsx`, `finance/components/transactions/`, `finance/hooks/useTransactionsScreenData.ts` | `finance/transactionRepository.ts`, `splitRepository.ts` | `/finance/transactions` |
| **Budget / planning** | `finance/screens/BudgetScreen.tsx`, `finance/components/budget/`, `finance/hooks/useBudget*.ts` | `finance/budgetEngineRepository.ts`, `budgetRepository.ts`, `budgetRuleRepository.ts` | `/finance/budget` |
| **Accounts** | `finance/screens/AccountsScreen.tsx` | `finance/accountRepository.ts`, `triggers.ts` | `/finance/accounts` |
| **Categories** | `finance/screens/CategoriesScreen.tsx` | `finance/categoryRepository.ts` | `/finance/categories` |
| **Stores** | `finance/screens/StoresScreen.tsx` | `finance/storeRepository.ts` | `/finance/stores` |
| **Loans** | `finance/screens/LoanDetailScreen.tsx`, `finance/components/loan/` | `finance/loanRepository.ts`, `loanMath.ts` | `/finance/loans/[id]` |
| **Goals** | `finance/hooks/useFinanceGoals.ts` | `finance/goalRepository.ts` | — |
| **Recurring** | `finance/hooks/useRecurring*.ts` | `finance/recurringRepository.ts` | — |
| **Finance config / sharing** | `finance/screens/ConfigurationScreen.tsx`, `finance/hooks/useShare*Modal.ts` | `finance/grantRepository.ts` | `/finance/configuration` |
| **Health** | `health/*` | `health/trackerRepository.ts`, `eventRepository.ts` | `/health`, `/health/history`, `/health/settings` |
| **Workouts** | `workouts/*` | `fitness/workoutRepository.ts` | `/workouts` |
| **Routines** | `routines/*` (reuses ExerciseForm) | `fitness/routineRepository.ts` | `/routines` |
| **Social / friends** | `social/*` | (read-only from Convex, uses `useCachedQuery`) | `/social` |
| **Settings / profile / theme** | `settings/*` | `finance/userPreferencesRepository.ts`, Convex `users.ts` | `/settings/user` |
| **Home dashboard** | `home/HomeScreen.tsx`, `domains/activity/` (cross-feature aggregator) | reads via domain hooks | `/` |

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
calls a repository. Keep that chain intact.

## Conventions & Good Practices

- **Public API only across domains** — see [Domain Isolation (Hard)](#domain-isolation-hard).
  Enforced by `eslint-rules/no-cross-domain.js` + `scripts/check-domain-boundaries.js`.
- **Data reads → repository methods** (e.g. `transactionRepository.list(...)`). Hooks use
  `useState` + `useCallback` + `useEffect` to load data. No more `useCachedQuery` for
  migrated domains (only social/share modals still use it).
- **Writes → repository methods** (e.g. `transactionRepository.create(...)`). Each write
  enqueues to `sync_queue` automatically. No more `useConvexMutation`.
  See `lib/repositories/*/transactionRepository.ts` for the canonical pattern.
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
  `generic`) where possible.
- **Naming:** screens `PascalCaseScreen.tsx`; descriptive filenames
  (`budgetCalculations.ts`, not `utils.ts`/`helpers.ts`); **all file names and
  code identifiers in English** (user-facing copy may be Spanish).

## Local-First Architecture

**SQLite on device is the source of truth.** Convex is a cloud replica + sync
transport + auth provider.

### Key principles

| Principle | Detail |
|-----------|--------|
| **Repositories never import from `convex/`** | ESLint enforced |
| **Domain types use branded IDs** (`AccountId`, not `Id<"finance_accounts">`) | See `lib/types/branded.ts` |
| **Every write enqueues to `sync_queue`** | Automatic in repository methods via `enqueueWrite()` |
| **IDs generated client-side** (UUID v4) | `lib/sync/idGenerator.ts` — no server round-trip for inserts |
| **Screens import hooks only** | Screens never import repositories directly |
| **Web uses wa-sqlite** | `lib/db/drivers/wa-sqlite.ts` for WASM-based SQLite in browser |

### Drizzle schema (`lib/db/schema/`)

SQLite tables mirror the Convex schema with additions for sync:

```
lib/db/schema/
  finance.ts    — finance_accounts, finance_transactions, finance_categories, etc.
  fitness.ts    — fitness_routines, fitness_exercises, fitness_workouts, etc.
  health.ts     — health_trackers, health_events, health_tracker_items
  sync.ts       — sync_queue, sync_meta (sync infrastructure)
  index.ts      — barrel export
```

Every domain table includes `syncedAt` (last confirmed server sync) and
`convexId` (Convex `_id` for mapping). Text-ID tables (fitness, health) use
the Convex `_id` as the local PK. Integer-ID tables (finance) use auto-increment
with a separate `convexId` column.

### Repository layer (`lib/repositories/`)

Repository methods are pure async functions. They never import from `convex/`
or React hooks.

```ts
// Canonical pattern: lib/repositories/finance/transactionRepository.ts
export const transactionRepository = {
  async list(opts: ListOptions): Promise<Transaction[]> { /* Drizzle query */ },
  async getById(id: TransactionId): Promise<Transaction | null> { /* ... */ },
  async create(data: CreateTransaction): Promise<WriteResult<Transaction>> {
    // insert into SQLite + enqueueWrite + applyTransactionTriggers
  },
  async update(id: TransactionId, patch: Partial<Transaction>): Promise<WriteResult<Transaction>> { /* ... */ },
  async softDelete(id: TransactionId): Promise<WriteResult<void>> { /* ... */ },
}
```

**Write-path triggers** (`lib/repositories/finance/triggers.ts`) maintain
denormalized tables (`finance_account_balances`, `finance_monthly_summaries`)
on every write, replacing the old Convex server-side triggers.

### Sync Engine (`lib/sync/`)

```
SyncEngine (background loop, interval + watermark)
  → push(): sync_queue (pending) → ConvexSyncProvider.push() → convex/sync/applyChanges
  → pull(): sync_meta.lastPulledAt → ConvexSyncProvider.pull() → convex/sync/getChangesSince
```

- **Push:** selects pending rows from `sync_queue`, sends to `applyChanges` mutation.
  On success, marks as `synced`. On conflict, retries up to 3 times.
- **Pull:** calls `getChangesSince` (action wrapper around `getChangesSinceImpl`
  internal query) with cursor-based pagination across all 23+ tables.
  Upserts pulled records into local domain tables. Rebuilds finance triggers
  after pulling transactions.
- **Subscription:** Convex watermark mechanism fires a callback on remote changes.
  SyncEngine debounces (250ms) and triggers a full sync cycle.
- **Wired in app:** `useSyncEngine` hook in `lib/sync/useSyncEngine.ts` starts
  the engine on auth, stops on unmount. 300s interval + app-state listener.

Key files:
- `lib/sync/SyncEngine.ts` — orchestrates push/pull lifecycle
- `lib/sync/SyncProvider.ts` — interface (swappable)
- `lib/sync/providers/ConvexSyncProvider.ts` — Convex implementation
- `lib/sync/queue.ts` — `enqueueWrite()`
- `lib/sync/idGenerator.ts` — UUID v4
- `lib/sync/tableMap.ts` — `TABLE_MAP` (Drizzle table references by name)
- `lib/sync/keyStore.ts` / `crypto.ts` — local encryption key management
- `lib/sync/prune.ts` — cleanup old synced entries

### Convex backend roles

Convex now serves three purposes:

1. **Auth provider** — via `@convex-dev/auth`. The `useAuthState` bridge in
   `lib/auth/` wraps Convex auth.
2. **Sync endpoint** — `convex/sync/index.ts`:
   - `applyChanges` mutation: receives client changes, validates ownership,
     writes to Convex, returns `insertIdMap` (client UUID → Convex `_id`).
   - `getChangesSince` action + internal query: paginated, user-scoped pull
     across all tables using indexed pushdown (`.gte(updatedAt, since)`).
3. **Legacy domain functions** — old queries/mutations still exist in `convex/finance/`,
   `convex/health/`, etc. but are **not called from migrated hooks**. They remain
   for backward compatibility and Convex-side triggers.

### Hook migration pattern (Convex → repository)

Migrated hooks use `useState` + `useCallback` + `useEffect` instead of
`useCachedQuery` + `useConvexMutation`:

```ts
// MIGRATED — uses repository
export function useTransactions(accountId?: AccountId) {
  const userId = useCurrentUserId()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    const data = await transactionRepository.list({ userId, accountId })
    setTransactions(data)
    setIsLoading(false)
  }, [userId, accountId])

  useEffect(() => { load() }, [load])

  const create = useCallback(async (data) => {
    const result = await transactionRepository.create(data)
    await load()
    return result
  }, [load])

  return { transactions, create, isLoading }
}
```

**Still using `useCachedQuery`:** social/friends (unmigrated), share modals
(need friends list). These read directly from Convex.

## Local-First / Sync Pitfalls

**Before touching sync code, read [docs/sync-pitfalls.md](docs/sync-pitfalls.md) for the full reference (hook migration patterns, pull upsert, Drizzle vs Convex schema gaps, sync push stripping, Drizzle migrations, common errors, and sync strategy validation).**

### Always-apply rules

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
   categories, `resourceType: "store"` for stores). Add a `getVisible<Type>Ids`
   helper to `grantRepository.ts` and union its result with account-derived IDs.

4. **Backfill `updatedAt` for existing docs after schema change.**
   When adding `updatedAt` to a table that already has data, existing docs won't
   have it set, and the sync pull's `.gte("updatedAt", since)` won't find them.
   Run the migration backfill:
   ```bash
   npx convex run migrations:runBackfillUpdatedAtAll
   npx convex run --prod migrations:runBackfillUpdatedAtAll
   ```

5. **Repositories never import from `convex/`.** Ever. The ESLint rule enforces this.
   Domain types use branded IDs from `lib/types/branded.ts`, never `Id<"table">`.

6. **IDs are UUID v4, generated client-side.** `lib/sync/idGenerator.ts`. No server
   round-trip for inserts. The SyncEngine's push maps client UUID → Convex `_id`
   via `insertIdMap` returned by `applyChanges`.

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

    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.users.viewer, {});

    expect(result).toMatchObject({ _id: userId });
  });
});
```

Key helpers:
- `t.run(fn)` — raw DB access for seeding
- `t.withIdentity({ subject: userId })` — sets the caller identity
- `.query(api.<dir>.<file>.<fn>, args)` / `.mutation(...)`
- ConvexError assertions check the **code** string: `expect(e.data).toMatchObject({ code: "not_found" })`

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

## Convex Dev DB queries

> **`npx convex dev` is always running in the background.** It watches for
> changes to `convex/` files and automatically deploys them to the dev
> deployment. You do **not** need to run any deploy command manually during
> development.
>
> **After every change to a Convex file:** run `npx convex codegen` to regenerate
> `convex/_generated/` types so the frontend `api.*` references stay in sync.

Query the dev deployment from CLI (useful for debugging sync issues):

```bash
# Inline query (no auth needed — runs as admin):
npx convex run --inline-query '
  const txs = await ctx.db.query("finance_transactions").take(20);
  return txs.length;
'

# Check sync state for a user:
npx convex run --inline-query '
  const userId = "k17ed979pchh074bpyya7rwpsh8199cb";
  const watermark = await ctx.db.query("sync_watermarks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return watermark;
'

# Test getChangesSince pagination:
npx convex run --deployment dev 'sync/index:getChangesSince' '{"since": 0, "batchSize": 50}'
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
- `npx convex dev` targets dev (always running, always syncing)

**To run against prod, you must pass `--prod` or `--deployment prod` explicitly.**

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

Business logic MUST be in hooks. Hooks talk to repositories:

```tsx
// GOOD: hooks encapsulate data access via repository
export function useWorkoutDay(selectedDayKey, ...) {
  // calls workoutRepository, manages state
  return { ... };
}

// BAD: screen manages business logic
function WorkoutsScreen() {
  const data = useCachedQuery(...); // violates separation (unless social)
}
```

For shared UI patterns (DataCard, typography, layout, section headers, list rendering, grid, empty states, credit account details, SwipeableTabs auto-refresh, and Local-First Reactivity), see [docs/ui-patterns.md](docs/ui-patterns.md).

---

## Quick Reference for New Agents

```
Read AGENTS.md              ← you are here
Read AI_DEVELOPMENT.md      ← understand the lifecycle
Read docs/CONTROL.md        ← request router and status vocabulary
Read docs/README.md         ← documentation map
Read docs/project-status.md ← current architecture and open paths
Read docs/refactor-state.md ← durable historical task and commit ledger
Inspect Git status/history  ← preserve unrelated changes
Read docs/tasks/INDEX.md    ← current task statuses
Inspect source/             ← implementation
Continue from documented state
```
