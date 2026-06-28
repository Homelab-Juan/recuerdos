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
| **Finance config / sharing** | `finance/screens/ConfigurationScreen.tsx`, `finance/hooks/useShare*Modal.ts`, `finance/context/FinanceScopeProvider.tsx` | `social/grants.ts`, `finance/visibility.ts`, `finance/scope.ts` | `/finance/configuration` |
| **Health** | `health/HealthDashboardScreen.tsx`, `HealthHistoryScreen.tsx`, `HealthSettingsScreen.tsx`, `health/hooks/`, `health/components/` | `health/*` (`measurements`, `medication`, `weight`, `steps`, `dashboard`, …) | `/health`, `/health/history`, `/health/settings` |
| **Workouts** | `workouts/WorkoutsScreen.tsx`, `workouts/components/`, `workouts/hooks/useWorkoutDay.ts` | `workout/workouts.ts`, `routines.ts`, `helpers.ts` | `/workouts` |
| **Routines** | `routines/RoutinesScreen.tsx`, `routines/components/` (reuses `ExerciseForm` from `@/domains/workouts`) | `workout/routines.ts` | `/routines` |
| **Social / friends / groups** | `social/SocialHubScreen.tsx`, `social/hooks/useSocialHub.ts` | `social/*` + `convex/shared/social/` | `/social` |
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

Query the dev deployment directly from CLI (most reliable way to debug):

```bash
# Inline query (no auth needed — runs as admin):
npx convex run --deployment dev --inline-query '
  const txs = await ctx.db.query("finance_transactions").take(20);
  return txs.length;
'

# With userId filter (simulate auth):
npx convex run --deployment dev --inline-query '
  const userId = "k17ed979pchh074bpyya7rwpsh8199cb";
  const txs = await ctx.db.query("finance_transactions")
    .withIndex("by_user_time", (q) => q.eq("userId", userId))
    .order("desc").take(20);
  return txs.filter(t => !t.deletedAt).map(t => ({ name: t.name, dayKey: t.dayKey }));
'

# Call an exported query function (⚠️ getAuthUserId() returns null from CLI):
npx convex run --deployment dev 'finance/listTransactions:listTransactions' '{"scope":"personal"}'

# If function requires auth, write a temp debug query taking userId param:
# 1. Create convex/finance/debugQuery.ts with query that uses the param directly
# 2. Push + run: npx convex run --deployment dev --push '<module>:<fn>' '{"userId":"..."}'
# 3. Delete the file after debugging

# Push latest code to dev before running:
npx convex run --deployment dev --push '<module>:<fn>' '<args>'
```

Key facts:
- **Dev deployment**: `joyous-goldfinch-620` (set via `CONVEX_DEPLOYMENT=dev:joyous-goldfinch-620` in `.env.local`)
- **Prod deployment**: `mild-echidna-341` (via `.env.prod`). **Never deploy to prod by accident.**
- `npx convex dev` runs auto-sync (port 3210 not needed — syncs to cloud dev deployment)
- Default `npx convex run` (no `--deployment`) targets **prod** — always add `--deployment dev`
- `npx convex deploy` targets **prod** — use `npx convex deploy --deployment dev` for dev
- `npx convex codegen` regenerates `convex/_generated/` types (run after renaming/adding files)

## Validation & Gotchas

Run after any change (and before considering work done):

```bash
npx tsc --noEmit          # typecheck (authoritative)
npm run test              # vitest (see flaky note below)
npm run lint              # expo lint + domain-boundary check
npm run check-domains     # boundary check only
```

- **Test baseline:** all 1086 tests should pass. A rotating convex failure
  (typically a scheduling race in `finance.cycleClose`) is flaky — re-run once
  to confirm it returns to baseline. A *new, stable* failure is a real regression.
- **Renaming a route file changes its URL** (typed routes, `app.json`
  `typedRoutes: true`). Update every `router.push`/`href`, regenerate types with
  `npx expo export --platform web` (or start the dev server), and fix structure
  tests that assert `app/...` paths. `.expo/` is gitignored.
- **Renaming/adding a convex function file** changes its `api.<dir>.<file>` path
  → run `npx convex codegen` to regenerate `convex/_generated`.
- Convex error assertions in tests check the serialized payload
  (`{"code":"..."}`), so assert on the **code**, not message text.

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