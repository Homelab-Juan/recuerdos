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

- **Public API only across domains.** Import another domain through its barrel
  (`@/domains/workouts`), never a deep path (`@/domains/workouts/components/...`).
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
- `npx convex dev` runs continuously, auto-syncing every `convex/` save to the cloud dev deployment. **It is always running — do not stop it.**
- `npx convex run` (bare, no flags) targets **dev** by default
- `npx convex run --prod` targets prod — use with caution
- `npx convex deploy` targets **prod** (intended for CI via `CONVEX_DEPLOY_KEY`). It has **no `--deployment` flag** — use `--env-file` to select a target via env file.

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

## Shared UI Patterns

Always follow these patterns when creating or modifying screens/components.

### Screen Layout

Every scrollable screen uses these props unless there's a specific reason to deviate:

```tsx
<Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
```

- `keyboardAware` is always paired with `scrollable`
- `bottomOffset` is always `79` when present
- Only disable Screen's scroll (`scrollable={false}`, `padded={false}`) when using SectionList/FlatList that manages its own scroll (e.g. TransactionsScreen)

### Section Headers

Use a `<Micro>` title + `<Button>` pattern for CRUD list headers:

```tsx
<View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, marginBottom: 10 }}>
  <Micro color="subtext" style={{ letterSpacing: 1 }}>TITLE</Micro>
  <Button label={`+ ${t('...')}`} variant="secondary" fullWidth={false} onPress={...} />
</View>
```

### IconButton

Icon buttons for actions (edit, share, delete) inside DataCard. Always use the `actions` prop on DataCard rather than rendering `IconButton` directly — the card handles layout and press states internally:

```tsx
<DataCard
  title={item.name}
  actions={[
    { icon: <Pencil size={16} />, tone: 'edit', onPress: onEdit, accessibilityLabel: t('...') },
    { icon: <Share2 size={16} />, tone: 'neutral', onPress: onShare, accessibilityLabel: t('...') },
  ]}
  actionsDirection="row"
/>
```

Tones: `'edit'` (pencil, edit), `'danger'` (trash, delete), `'neutral'` (info), `'primary'` (share).

- When only one action exists, keep the default `actionsDirection="column"`.
- When two or more actions exist (e.g. edit + share, edit + delete), set `actionsDirection="row"`.
- When the whole card opens edit on tap (`onPress`), still add an explicit edit `IconButton` for discoverability (matching the transaction row pattern).

### List Items with DataCard

For **list-item cards** (transactions, accounts, categories, stores, history, workouts, exercises) always use `density="compact"`. This is the standard — don't default to `'normal'` for list items:

```tsx
<DataCard
  title={item.name}
  density="compact"
  onPress={onEdit}
  accessibilityLabel={item.name}
  actions={[
    { icon: <Share2 size={16} />, tone: 'neutral', onPress: onShare, accessibilityLabel: t('...') },
  ]}
  ...
/>
```

**When to use each DataCard prop:**
- `title` — primary name/label (always required)
- `density="compact"` — all list items. `'normal'` only for standalone detail cards (e.g. LoanDetailScreen)
- `meta` — secondary key-value pairs rendered as a grid (account type, date, etc.)
- `headerValue` — primary value shown top-right next to title (balance, amount). Use over `amount` for value-at-a-glance lists.
- `amount` — "label + value" summary at the bottom of the card. Use for cards where the label context matters.
- `trailing` — custom content in the header area (right side). Used when you need more than bold text (e.g. account name + amount + pending tag in transaction rows).
- `shared={true}` — shows Users icon next to the title. Don't add a separate Share action if the item is shared.
- `actions` — array of `{ icon, tone, onPress, accessibilityLabel }`. Renders as `IconButton` internally. Tones: `'edit'` (pencil), `'danger'` (trash), `'neutral'` (info), `'primary'` (share).
- `children` — additional custom content below the built-in sections (e.g. credit details inside account cards, day-status buttons in injection cycle cards).
- `onPress` — always present when the card is tappable (opens edit modal/navigation).
- `badge` — pills with tone (`'success'`, `'danger'`, `'primary'`, `'neutral'`). Use sparingly (loans, status indicators).
- `progress` — progress bar with optional ratio, colors, and percent label. Use for progress tracking (loans, goals).
- `divider` — separator between top content and bottom content. Use when you have meta + amount/children and need visual separation.
- `hint` — a single line of secondary text at the bottom. Use for extra context (e.g. "Original: 10,000 €").
- `metaColumns={1}` — force single-column meta layout. Use when meta values are long enough that 2 columns would truncate.
- `actionsDirection="row"` — render actions horizontally instead of the default column. Use when there are multiple actions (edit + delete).

### List rendering

- **Simple lists** (accounts, categories, stores): `Array.map()` inside `<Screen scrollable>`. The Screen provides the ScrollView.
- **Grouped/paginated data**: `SectionList` with `scrollable={false}`, `padded={false}` on Screen. The list manages its own scroll.
- **Small nested lists in cards**: `FlatList` with `scrollEnabled={false}`.

### Grid layout for list items

- **Categories, Stores**: `flexDirection: 'row', flexWrap: 'wrap'` (wrapping row, ~half-width cards)
- **Accounts**: `flexDirection: 'column'` (full-width cards — account cards have too much info for half-width)
- Both use `paddingHorizontal: 12, gap: 8`

### Empty states

Wrap `EmptyState` in a View with padding for CRUD lists:

```tsx
{items.length === 0 && (
  <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
    <EmptyState title={t('...')} actionLabel={t('...')} onAction={...} />
  </View>
)}
```

The component already has its own inner padding (`px-5 py-6`), so the wrapper provides breathing room within the list area.

### Typography hierarchy

| Component | Size | Use for |
|-----------|------|---------|
| `TitleM` | 20px | Card titles, section titles |
| `Body` | 16px | Primary content, form labels, card values |
| `Caption` | 13px | Secondary info, metadata labels, timestamps |
| `Micro` | 11px | Section header labels (uppercase), tertiary info |

## Local-First / Sync Pitfalls

Gotchas discovered during Phase 2 migration (Convex → local SQLite + async sync).

### Hook migration pattern (Convex → repository)

When replacing `useCachedQuery` with local repository reads:

```ts
// DON'T — creates new array on every render → infinite loop
const exerciseIds = exercises.map((e) => e.id)

// DO — memoize to stabilize reference
const exerciseIds = useMemo(() => exercises.map((e) => e.id), [exercises])
```

Use a `useRef` to guard state-clearing effects from firing repeatedly:

```ts
const prevRoutineRef = useRef<RoutineId | undefined>(undefined)
useEffect(() => {
  if (!routineId) {
    if (prevRoutineRef.current !== undefined) {
      setExercises([])           // only fires on actual transition
      prevRoutineRef.current = undefined
    }
    return
  }
  prevRoutineRef.current = routineId
  // ... fetch data
}, [userId, routineId])
```

Always add a `cancelled` flag in effects to avoid stale updates:

```ts
let cancelled = false
someRepo.getData(userId).then((data) => {
  if (cancelled) return
  setState(data)
})
return () => { cancelled = true }
```

### Pull path must upsert into domain tables

`SyncEngine.applyPulledRecords` originally wrote pulled Convex data only to
`sync_queue` — it must write to the actual domain tables too.

**Key rules when upserting pulled records:**
- Strip Convex meta fields `_id` and `_creationTime` from the payload
- Use `_creationTime` as fallback for `createdAt` when the doc lacks it
- **Text-ID tables** (fitness): set `id = convexId` so the Convex ID becomes the local PK
- **Integer-ID tables** (finance): omit `id` (auto-increment), only set `convexId`
- Check existence by `convexId`, not by `id`

```ts
const { _id, _creationTime: convexCreatedAt, ...data } = payload
const existing = await db.select().from(table)
  .where(eq(table.convexId, convexId)).get()

if (existing) {
  const { id: _drop, convexId: _drop2, ...rest } = data
  await db.update(table).set({ ...rest, updatedAt: now })
    .where(eq(table.convexId, convexId))
} else {
  await db.insert(table).values({
    ...data, convexId,
    createdAt: (data.createdAt as number) ?? (convexCreatedAt as number) ?? now,
    updatedAt: now, syncedAt: now,
    ...(isTextIdTable ? { id: convexId } : {}),
  })
}
```

### Convex schema ≠ Drizzle schema

Tables can have fields in one but not the other. Common gaps:

| Missing in Convex | Table | Drizzle requires |
|---|---|---|
| `userId` | `fitness_exercises` | `notNull` — inject via routine lookup in `getChangesSince` |
| `createdAt`/`updatedAt` | Most fitness tables | `notNull` — fall back to `_creationTime` / `now` |
| `isDeleted` | All fitness tables | `default(false)` — omit from payload; SQLite applies default |
| `exercises` (JSON cache) | `fitness_routines` | optional — not in Convex; local-only |

The `getChangesSince` Convex endpoint may need to inject fields that exist in
the Drizzle schema but not in the Convex schema (e.g., `userId` for
`fitness_exercises` via `routine.userId`).

### Sync push: strip Drizzle-only fields before patching

When pushing updates from local SQLite to Convex via `applyChanges`, the
payload includes Drizzle-specific fields (`id`, `convexId`, `createdAt`,
`updatedAt`, `syncedAt`, `_id`, `_creationTime`) that are NOT in the Convex
schema. Convex rejects `ctx.db.patch()` with "Object contains extra field".

**Fix in `convex/sync/index.ts`:** strip Drizzle fields before patching:

```ts
const {
  id: _dropId, convexId: _dropCid,
  createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced,
  _id: _dropConvexId, _creationTime: _dropCreationTime,
  ...patchData
} = payload as Record<string, unknown>;
await ctx.db.patch(tableName, recordId, patchData);
```

Apply this to ALL health table cases (`health_trackers`, `health_events`,
`health_tracker_items`) in `applyChanges`. Fitness tables don't have this
issue because they don't include `createdAt`/`updatedAt`/`syncedAt` in their
Drizzle schemas.

### Sync push rejects all changes — check `pushed: 0, conflicts: N`

If `SyncEngine` logs `push result: {"conflicts": N, "pushed": 0}`, the
`applyChanges` mutation is rejecting all changes. Common causes:

1. **Drizzle fields in payload** — Convex schema rejects unknown fields (see above)
2. **Wrong recordId** — `recordId` must match the Convex `_id`, not the local PK
3. **Missing doc** — `ctx.db.get()` returns null; check the doc exists in Convex
4. **UserId mismatch** — auth context userId ≠ payload.userId

### Drizzle migrations

- Migration SQL is in `lib/db/migrations/0000_*.sql` and `0001_*.sql`
- `lib/db/migrations/index.ts` bundles all SQL for runtime — **regenerate after
  `drizzle-kit generate`**:
  ```bash
  node -e "
    const fs = require('fs'), path = require('path'), d = './lib/db/migrations';
    const j = JSON.parse(fs.readFileSync(path.join(d, 'meta/_journal.json'), 'utf-8'));
    const m = {};
    for (const e of j.entries) m['m'+String(e.idx).padStart(4,'0')] = fs.readFileSync(path.join(d, e.tag+'.sql'), 'utf-8');
    fs.writeFileSync(path.join(d, 'index.ts'),
      'const journal = '+JSON.stringify(j)+';\nconst migrations = '+JSON.stringify(m)+';\nconst migrationConfig = {journal,migrations};\nexport default migrationConfig;\n');
  "
  ```
- Runner is in `lib/db/drivers/expo-sqlite.ts` (`runMigrations`) — uses
  `sqlite.execSync()` with try-catch for "already exists" rows (development
  safety). Tables that already exist are skipped with a warning.

### Common runtime errors & fixes

| Error | Cause | Fix |
|---|---|---|
| `Maximum update depth exceeded` | Un-memoized `exerciseIds` calling setState in effect | `useMemo` + `useRef` guard |
| `no such table` | Migrations never ran | `runMigrations()` in driver init |
| `table already exists` | Migration re-runs on restart | `catch (e) { if (e.includes('already exists')) warn else throw }` |
| `datatype mismatch` | Inserting string ID into integer PK column | Split text-ID vs integer-ID table handling |
| `NOT NULL constraint failed: fitness_exercises.user_id` | Convex schema lacks `userId` | Inject via routine lookup in `getChangesSince` |
| Sync push `conflicts: N, pushed: 0` | Drizzle fields (`createdAt`, `updatedAt`, `convexId`, etc.) in payload rejected by Convex | Strip Drizzle-only fields before `ctx.db.patch()` in `applyChanges` |
| Sync returns 0 changes after first pull | `lastPulledAt` set to `Date.now()` even when 0 changes returned, jumping timestamp to future | Only update `lastPulledAt` when `changes.length > 0` |
| Health dashboard shows "--" for goal fields | `goalWeight` never persisted to tracker config; `estimatedGoalDayKey` hardcoded undefined | Save `goalWeight`/`desiredLossRate` in tracker config; calculate `estimatedGoalDayKey` from loss rate |
| Stale `api.*` types after adding/renaming Convex function | `convex/_generated/` not regenerated | Run `npx convex codegen` |

### Credit account details pattern

When showing inline account details for credit accounts, use `Caption` for labels and `Body`/`Caption` for values. Color-code: limit=subtext, spent=danger, available=success.

```tsx
<View style={{ gap: 2 }}>
  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
    <Caption color="subtext">{label}</Caption>
    <Caption style={{ fontWeight: '600' }}>{value}</Caption>
  </View>
</View>
```

### SwipeableTabs auto-refresh

`SwipeableTabs` keeps all tab screens mounted once shown. **Any hook reading from local SQLite will show stale data when switching tabs** — React effects don't re-run on tab switch.

Fix: call `useSwipeableTab()` from `@/shared/ui/components` and add `refreshKey` to your `useEffect` dependency array:

```tsx
import { useSwipeableTab } from '@/shared/ui/components';

export function useMyData() {
  const userId = useCurrentUserId();
  const { refreshKey } = useSwipeableTab();

  useEffect(() => {
    // fetch from local SQLite ...
  }, [userId, refreshKey]);
}
```

`refreshKey` increments every time the active tab changes. The effect re-runs, re-reading fresh data from SQLite.

**When to use:** Any hook inside a `SwipeableTabs.Screen` that reads from local repositories (`trackerRepository`, `routineRepository`, `workoutRepository`, etc.).

**When NOT to use:** Hooks that read from Convex (`useCachedQuery`, `useQuery`) — they reactively update on their own.

### Local-First Reactivity (mandatory)

The app uses local SQLite as its data source, read via `useEffect` + `useState` in domain hooks. After a repository write, **React has no inherent trigger to re-run the read effect** — the UI stays stale until the component remounts.

**The mechanism:** `lib/repositories/writeCounter.ts` implements a global write counter with `useSyncExternalStore` for pub/sub React reactivity. Every `enqueueWrite()` call in `lib/sync/queue.ts` bumps this counter. All domain hooks subscribe to it.

**Two ways to get `writeCount`:**

| Method | Import from | Use case |
|--------|-------------|----------|
| `useSwipeableTab()` | `@/shared/ui/components` | **Preferred** — returns both `refreshKey` (tab switch) and `writeCount` (data write) in one call |
| `useWriteCount()` | `@/lib/repositories/writeCounter` | Standalone hooks not inside a `SwipeableTab` |

**Rule: every hook that reads from a local repository must add `writeCount` to its `useEffect` dependency array.**

```tsx
// CORRECT — reactive to both writes AND tab switches
import { useSwipeableTab } from '@/shared/ui/components';

export function useMyData() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab();

  useEffect(() => {
    // fetch from local SQLite using repository
    eventRepository.listByTracker(userId, trackerId).then(setEvents);
  }, [userId, refreshKey, writeCount]);
}

// CORRECT — standalone hook (not in a tab)
import { useWriteCount } from '@/lib/repositories/writeCounter';

export function useStandaloneData() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount();

  useEffect(() => {
    // fetch data ...
  }, [userId, writeCount]);
}
```

**When writing a new hook:**
1. Does it read data from a local repository (anything in `lib/repositories/`)?
   - Yes → add `writeCount` to the effect deps
   - No (reads from Convex via `useCachedQuery`) → skip, Convex is reactive
2. Is the hook inside a `SwipeableTab.Screen`?
   - Yes → use `useSwipeableTab()` (gets both `refreshKey` + `writeCount`)
   - No → use `useWriteCount()` directly

**Important:** Always place `writeCount` as the **last** dependency in the array so it's visually obvious and easy to audit.

```tsx
// DEPENDENCY ORDER (convention):
[userId, dayKey, visible, ...otherSemanticDeps, writeCount]
```
