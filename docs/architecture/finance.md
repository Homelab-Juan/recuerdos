---
domain: finance
status: draft
last_reviewed: 2026-09-08
owner: juan
related: [./sync.md]
---

# Finance

## 1. What it does (3-5 line summary)

Finance is the app's money tracker: accounts (checking, savings, investment, credit), income/expense/transfer transactions, hierarchical categories, stores, recurring charges, loans with amortization, budgets with pillars and goals, savings/wealth allocations, and monthly summaries. It supports sharing individual accounts, categories, stores, and budgets with other users, with a personal/all/shared scope switcher. Everything renders from local SQLite first; Convex is transport plus server-side derived-data parity.

## 2. Module map

List of key files/folders for this domain with one line on what each does. Don't paste the full repo tree, only what matters to understand this domain.

| Path | Responsibility |
|---|---|
| `app/finance/_layout.tsx` | Finance shell route: `FinanceScopeProvider`, section chips, tab routing, per-route query prewarm jobs. |
| `app/finance/index.tsx`, `budget.tsx`, `accounts.tsx`, `categories.tsx`, `stores.tsx`, `recurrentes.tsx`, `wealth.tsx`, `configuration.tsx`, `loans/` | Thin route entries delegating to domain screens. |
| `domains/finance/screens/` | Screen components: `OverviewScreen`, `BudgetScreen`, `TransactionsScreen`, `AccountsScreen`, `CategoriesScreen`, `StoresScreen`, `RecurrentesScreen`, `ResumenMovimientosScreen`, `WealthScreen`, `LoanDetailScreen`, `ConfigurationScreen`. |
| `domains/finance/hooks/` | ~50 data/form hooks (`useTransactions`, `useAccounts`, `useFinanceDashboard`, `useBudgetTree`, `useWealthManagement`, `useLoanDetail`, `useFinanceSharing`, `useReceiptExtraction`, …); all reads go through repositories + `useWriteCount`/`queryRuntime`, all writes through repositories. |
| `domains/finance/context/FinanceScopeProvider.tsx` | Mine/All scope state persisted in kvStore (`finance.scope`); group sharing retired (stubs remain). |
| `domains/finance/utils/` | Pure client helpers: `budgetCalculations`, `categoryTree`, `currencyFormatting`, `recurrenceTiming`, `monthlyPlanning`, `wealthBudgetRows`, `partialDrawdown`, `receiptResolver`. |
| `domains/finance/types/finance.types.ts` | `FinanceScope` (`personal`/`group`/`all`/`shared`) and scope state types. |
| `lib/db/schema/finance.ts` | 23 finance tables: accounts, transactions, categories, stores, loans (+ rate periods, amortization events, balance adjustments), recurring, budgets, budget rules, goals, savings, wealth allocations, investment groups/assets, emergency funds (+ allocations), split items, notifications, monthly summaries, account balances, plus shared `user_preferences`/`share_grants`. |
| `lib/repositories/finance/transactionRepository.ts` | Transaction CRUD: SQLite insert/update/delete + `applyTransactionTriggers` + `enqueueWrite` (Strategy 16-A FK resolution via `sync_id_map`); reads join shared-account visibility via `grantRepository`. |
| `lib/repositories/finance/triggers.ts` | Local derived-data maintenance: `applyTransactionTriggers` (account balances + monthly summaries + credit-cycle accumulation), `rebuildFinanceAccountBalances`, `rebuildFinanceMonthlySummaries`, pure `computeBalanceDeltas`/`computeCycleAccumulationOps`. |
| `lib/repositories/finance/accountRepository.ts` | Account CRUD + balance reads (`initialBalance + movement`); every write enqueues sync. |
| `lib/repositories/finance/budgetRepository.ts`, `budgetRuleRepository.ts`, `budgetEngineRepository.ts`, `budgetEngine.ts`, `budgetRuleLinking.ts` | Budget/rule CRUD + linking + pure pillar-planned/realized/pending computation engine (claimed port of Convex budget engine). |
| `lib/repositories/finance/recurringRepository.ts` | Recurring-charge CRUD + cycle fields; enqueues sync per write. |
| `lib/repositories/finance/loanRepository.ts`, `loanCrud.ts`, `loanAmortization.ts`, `loanMath.ts`, `loanRateReview.ts`, `loanBalanceAdjustmentRepository.ts`, `loanNotificationRepository.ts` | Loan lifecycle split across files: CRUD, amortization schedule math, rate reviews, bank-balance adjustments, notifications. |
| `lib/repositories/finance/categoryRepository.ts`, `storeRepository.ts` | Category/store CRUD + sync enqueue. |
| `lib/repositories/finance/wealthRepository.ts` | Investment groups/assets + wealth allocations; `getGoalReservedByAccount` joins transactions to goal allocations. |
| `lib/repositories/finance/goalRepository.ts`, `goalProgress.ts`, `savingRepository.ts`, `emergencyFundRepository.ts` | Goals/savings/emergency-fund CRUD + progress computation; transaction delete cascades wealth allocations. |
| `lib/repositories/finance/splitRepository.ts` | Split-transaction items CRUD. |
| `lib/repositories/finance/billingCycleRepository.ts` | Credit-card billing-cycle writes; each local table write is its own `enqueueWrite`. |
| `lib/repositories/finance/dashboardRepository.ts` | Aggregated dashboard reads (month summaries, category rows, effective income/expense) over transactions + shared accounts. |
| `lib/repositories/finance/grantRepository.ts` | Local `share_grants` CRUD + `getVisibleAccountIds` used by repository reads. |
| `lib/repositories/finance/userPreferencesRepository.ts` | `user_preferences` reads/writes (e.g. active budget id). |
| `convex/finance/transactions.ts`, `createTransaction.ts`, `updateTransaction.ts` | Direct-mutation transaction writes (non-sync path) with ownership checks. |
| `convex/finance/functions.ts` | Custom mutation wrapper (`triggers.wrapDB`) maintaining `finance_account_balances` + `finance_monthly_summaries` on every direct mutation. |
| `convex/finance/summaryTrigger.ts`, `transactionHelpers.ts` | Server balance/summary math (`movementForAccount`, `applyTransactionToSummaries`). |
| `convex/finance/cycleOpen.ts`, `cycleClose.ts`, `cycleAccumulation.ts`, `cycleRepair.ts`, `billingCycles.ts`, `autoRecurring.ts` | Credit-cycle lifecycle: open/close, transaction-to-cycle attribution, repair, auto-generated payment transactions. |
| `convex/finance/budgetMath.ts`, `budgetTree.ts`, `goalMath.ts`, `budgetRules.ts`, `proration.ts`, `monthKeys.ts` | Server budget math: monthly amounts, expected occurrences, planned/realized per rule, goal pacing, month-key utilities. |
| `convex/finance/loans.ts`, `loanMath.ts`, `creditCardPaymentCategory.ts`, `cyclePlaceholderCategory.ts` | Server loan writes + payment-category helpers. |
| `convex/finance/access.ts` | Read-authorization source of truth: `resolveFinanceAccess` (owned ids + grants, `mine`/`all` modes, 500-row owned caps). |
| `convex/finance/grants.ts` | `bumpWatermarksForResource`: fan-out watermark bumps to grantees after shared-resource mutations. |
| `convex/finance/sharedAccess.ts`, `sharedSnapshotRoot.ts`, `visibilityLoader.ts` | Grant-scoped shared reads: per-type grant loading, shared snapshot root (category descendants, stores). |
| `convex/finance/scope.ts` | `FinanceScope`/`ScopeArgs` passthrough (`normalizeScopeArgs` is identity). |
| `convex/finance/splits.ts`, `splitExpansion.ts`, `savings.ts`, `recurring.ts`, `categories.ts`, `accounts.ts`, `sharedSnapshotRoot.ts`, `validators.ts` | Remaining server writes/reads/validators for splits, savings, recurring, categories, accounts. |
| `convex/sync/transactionMaintenance.ts` | Server trigger parity for sync-applied `finance_transactions` writes (balances, summaries, cycle diffs). |
| `convex/sync/strategies.ts` | Sync scoping per finance table: `via_grants` (transactions, accounts, categories, stores, recurring, loans, budgets, rules, goals, splits), `via_loans` (loan children), `user` (savings, summaries, wealth, investments, emergency funds, notifications). |
| `domains/finance/hooks/useReceiptExtraction.ts` + `lib/ai/` | Receipt photo → structured extraction via local-model driver (needs-model/abort/schema-error states). |

## 3. Data flow

```mermaid
flowchart LR
    Screen[Finance screen] --> Hook[Domain hook: useTransactions / useFinanceDashboard / ...]
    Hook -->|read via queryRuntime + useWriteCount| Repo[Finance repository]
    Hook -->|form submit| Repo
    Repo -->|insert/update/delete row| SQLite[(SQLite)]
    Repo -->|applyTransactionTriggers: balances + monthly summaries + credit cycles| SQLite
    Repo -->|enqueueWrite encrypted payload| Queue[sync_queue]
    Queue --> Engine[SyncEngine.drain]
    Engine -->|applyChanges + transactionMaintenance| Convex[(Convex)]
    Convex -->|getChangesSince, server-wins upsert| Engine
    Engine -->|upsert + bumpWriteCount| SQLite
    SQLite -->|useWriteCount re-render| Hook
    Grants[share_grants + access.ts] -->|scope visibility| Repo
    Grants -->|watermark fanout| Engine
```

Explain the diagram: writes always land in SQLite first via the repository (e.g. `transactionRepository.create` inserts the row, runs `applyTransactionTriggers` for `finance_account_balances` + `finance_monthly_summaries` + credit-cycle patching, then `enqueueWrite`), so the UI re-renders immediately via `useWriteCount`/`queryRuntime` without waiting for the network. `SyncEngine.drain()` pushes queued rows to `applyChanges`, where `transactionMaintenance.ts` reproduces the same balance/summary/cycle effects server-side (the direct-mutation trigger in `convex/finance/functions.ts` never fires for sync writes). Pull brings other devices' and grantees' rows back with server-wins upserts and tombstone deletes. Reads are scope-filtered locally by `grantRepository.getVisibleAccountIds` and server-side by `resolveFinanceAccess` (`mine` = owned only, `all` = owned + granted); shared-resource mutations bump grantee watermarks via `bumpWatermarksForResource`. Conflict behavior is inherited from sync: no field merge, server wins, rejected pushes park as `conflict` after retries.

## 4. Dependencies

- **Depends on:** [sync](./sync.md) (every repository write calls `enqueueWrite`; `SyncEngine` push/pull, `sync_id_map` FK resolution, `finance_monthly_summaries` server-write-only handling, watermark fanout); app shell (`lib/db` driver + schema, `lib/auth` user id, `lib/kvStore` scope persistence, `lib/queryRuntime` + `writeCounter` reactivity, `lib/performance` measurement, `i18n` strings); local-AI stack (`lib/ai` model driver) for receipt extraction only.
- **Depended on by:** settings restore/status UI reads finance tables (`hasLocalData` probes finance rows; `useSyncStatus` counts finance queue rows); no other feature domain was found importing finance repositories among the files read (home/activity/routines aggregate at UI level, not via finance repos).
- **External dependencies:** Convex backend (finance mutations/queries, `applyChanges`/`getChangesSince`, watermark); on-device AI model runtime for receipt extraction; `expo-secure-store` + `react-native-quick-crypto` transitively via sync's encrypted queue.

## 5. Actual state

- **Done and stable:** local-first transaction/account/category/store/recurring/loan/budget/rule/goal/saving/wealth/split/billing-cycle CRUD through repositories with sync enqueue on every write; local trigger-maintained `finance_account_balances` + `finance_monthly_summaries` + credit-cycle accumulation with rebuild functions; server trigger parity on both direct-mutation and sync-apply paths; grant-based sharing for account/category/store/budget resources with symmetric owner/grantee reads and watermark fanout; scope-filtered reads locally and server-side; budget pillar computation engine and loan amortization math with extensive unit tests (`budgetEngine.test`, `loanLifecycle*`, `billingCycleRepository.test`, `useTransactions.test`, …).
- **Half-done / known tech debt:** scope model is mid-migration — group sharing retired in `FinanceScopeProvider` (hard-codes empty groups, maps `group` → `personal`) while `FinanceScope` types, `financeScopeUtils`, `convex/finance/scope.ts`, and `isGroup`/`isShared`/`hasGroups` stubs still carry `group`/`shared` variants; balance math exists in three copies (`movementForAccount` in `transactionRepository.ts`, `computeBalanceDelta` in `triggers.ts`, `movementForAccount` in `convex/finance/transactionHelpers.ts`); monthly summaries maintained on three overlapping paths (local triggers, post-pull rebuild, server trigger + sync-path maintenance); loan logic spread over seven files (`loanRepository`, `loanCrud`, `loanAmortization`, `loanMath`, `loanRateReview`, `loanBalanceAdjustmentRepository`, `loanNotificationRepository`); several overlapping dashboard hooks (`useFinanceDashboard`, `useFinanceOverview`, `useDashboardData`, `useFinanceScreenData`, `useBudgetScreenData`, `useTransactionsScreenData`).
- **Ghost code (exists but unused, or unclear if used):** `domains/finance/devLog.ts` (`devFinanceLog` imported by hooks; production effect unverified); `FinanceShell.test.ts` alongside `FinanceShell.tsx`; `ResumenMovimientosScreen` vs `OverviewScreen`/`TransactionsScreen` overlap (all three exist; which is canonical on each tab was not traced); `DATE`/`cycleLocale`/`parentRecurringId`-style columns present in schema with no write path confirmed among files read; `convex/finance/migrateToGoals.ts` + `migrations.ts` (one-shot migrations; whether they still run is unverified).

## 6. Open questions / things that don't add up

1. Scope vocabulary has four variants in three places: UI scopes (`personal`/`all`/`shared` + retired `group`), server access modes (`mine`/`all` in `access.ts`), and `ScopeArgs` (`personal`/`group`/`all`/`shared` with identity normalization). How does a UI `shared`-scope query map to server `mine`/`all`? Is `shared` purely a local filter over the `all` result set?
2. `budgetEngine.ts` header says it ports `convex/finance/budgetEngine.ts` and `convex/finance/budgetTree.ts`, but `convex/finance/` contains `budgetTree.ts` and no `budgetEngine.ts`. Is the comment stale (file renamed to `budgetMath.ts`), or was a server engine deleted while the local port lives on?
3. `transactionRepository.ts` has its own `movementForAccount` (used in read-path balance assembly around lines 444–480) alongside `computeBalanceDelta` in `triggers.ts` and `movementForAccount` in `convex/finance/transactionHelpers.ts`. Do all three agree on `transfer`/`initial_balance`/credit-card-payment signs? The transfer branch reads differently (`-amount`/`+amount` by side vs single `-amount` + mirrored leg).
4. `finance_account_balances` is absent from `TABLE_MAP` (local-only derived) yet `triggers.ts` comments say the server `adjustCreditAccountBalance` equivalent "never syncs down" and the local rebuild derives the credit-side effect from the payment tx. Which side is authoritative for the credit leg of an auto-generated card payment after a cross-device sync?
5. `finance_monthly_summaries` is server-write-only on push, has dedicated pull branches keyed by `(userId, monthKey)`, and is also rebuilt locally from pulled transactions. Which of the three wins when a pull carries both fresh transactions and a fresh summary row in the same cycle? (Also noted from the [sync](./sync.md) side.)
6. `getById` looks up by `convexId` only and `toTransactionRow` falls back to `convexId ?? local id`, while older integer-PK tables (`finance_accounts`, `finance_transactions`, `finance_categories`, `finance_stores`, `finance_loans`, `finance_recurring`) still carry autoincrement `id` plus `convexId`. Are there read paths that still pass raw integer ids where a Convex `_id` is now expected (or vice versa) after FK resolution?
7. `loadCategoryIdMap` maps every local category id to `convexId ?? localId` on each transaction list read. After Strategy 16-A resolution, stored `categoryId` values may already be Convex `_id`s — is the map a migration bridge for pre-resolution rows, and what happens to rows whose category never round-tripped?
8. `billingCycleRepository` emits one `enqueueWrite` per local table write within a single user action (cycle close/open touches cycle + payment tx + balances). Is a partially-pushed cycle (cycle row accepted, payment tx still pending/conflict) handled anywhere, or does the UI assume atomicity the queue does not provide?
9. `deleteTransaction` cascades local `finance_wealth_allocations` before enqueueing the delete. Does the cascade itself enqueue allocation deletes (so the server removes them), or do orphaned server-side allocations survive until some other rebuild?
10. `MAX_OWNED_ROWS = 500` caps each owned-entity scan in `resolveFinanceAccess`. What does a user with >500 accounts/categories/stores/budgets see — silent truncation of their own data, and does the local device (uncapped SQLite) then disagree with the server view?
11. Receipt extraction depends on `lib/ai` local-model availability (`needs_model` state). Is receipt capture a supported path when no model is installed, or does the flow dead-end at `needs_model` with no fallback?
12. Doc-layout mismatch (not code, carried from sync audit): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (whose domain links point at `./finance.md` etc., paths that only resolve inside `docs/architecture/`). The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision.
