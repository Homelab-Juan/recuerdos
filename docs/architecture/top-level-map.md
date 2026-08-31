# Top-level map

This app is **feature-first**. Almost everything lives in a `domains/<feature>/`
folder (frontend) with matching `lib/repositories/<domain>/` for data access.
Start there, not in `app/` or `convex/`.

## Architecture at a glance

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

## Top-level map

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

## "Vague request → where to look"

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
| **Wealth** | `finance/screens/WealthScreen.tsx`, `finance/components/wealth/` | `finance/wealthRepository.ts` + allocation repositories | `/finance/wealth` |
| **Local AI (receipts)** | `finance/components/receipt/` | `lib/ai/` (drivers, resolver, registry) | — |

> `domains/activity/` is the **only** cross-feature aggregator: it composes
> health + workouts through their public barrels and is explicitly allowlisted
> in the boundary checker. Don't add other cross-domain composites.

## Anatomy of a domain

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
