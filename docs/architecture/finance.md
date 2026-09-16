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

[RESOLVED] 1. Scope vocabulary has four variants in three places: UI scopes (`personal`/`all`/`shared` + retired `group`), server access modes (`mine`/`all` in `access.ts`), and `ScopeArgs` (`personal`/`group`/`all`/`shared` with identity normalization). How does a UI `shared`-scope query map to server `mine`/`all`? Is `shared` purely a local filter over the `all` result set? — No: `shared` is not a local filter over `all`. The UI only offers personal/all (`domains/finance/components/dashboard/ScopeSelector.tsx:11`), stored group/shared values are normalized back to personal (`domains/finance/context/financeScopeUtils.ts:23-25`) and collapsed to personal before any server call (`financeScopeUtils.ts:40-46`, `FinanceScopeProvider.tsx:56`), while the server `shared` branch (`convex/finance/accounts.ts:67-70`) behind the identity `normalizeScopeArgs` (`convex/finance/scope.ts:7-9`) is currently unreachable. Local reads always return owned+shared; `shared` survives only as per-row badges and dead type variants.
[RESOLVED] 2. `budgetEngine.ts` header says it ports `convex/finance/budgetEngine.ts` and `convex/finance/budgetTree.ts`, but `convex/finance/` contains `budgetTree.ts` and no `budgetEngine.ts`. Is the comment stale (file renamed to `budgetMath.ts`), or was a server engine deleted while the local port lives on? — Stale comment, intentional survivor: `convex/finance/budgetEngine.ts` (843 lines) was deleted in commit `9586728c` and its pure math moved to `lib/finance/budgetMath.ts` in `74e8d14f`, leaving `convex/finance/budgetMath.ts` as a one-line re-export shim. The header at `lib/repositories/finance/budgetEngine.ts:1-5` still names the deleted path, but the local engine intentionally lives on as the canonical port (of `budgetMath` plus the trimmed `budgetTree`).
[RESOLVED] 3. `transactionRepository.ts` has its own `movementForAccount` (used in read-path balance assembly around lines 444–480) alongside `computeBalanceDelta` in `triggers.ts` and `movementForAccount` in `convex/finance/transactionHelpers.ts`. Do all three agree on `transfer`/`initial_balance`/credit-card-payment signs? The transfer branch reads differently (`-amount`/`+amount` by side vs single `-amount` + mirrored leg). — All three agree. The server `movementForAccount` (`convex/finance/transactionHelpers.ts:30-50`) is line-identical to the local read helper (`lib/repositories/finance/transactionRepository.ts:33-53`), including the transfer `-amount`/`+amount` legs and the credit `initial_balance` sign. `triggers.ts` only reads differently because `computeBalanceDelta` (`lib/repositories/finance/triggers.ts:15-29`) is single-sided (`-amount` for transfer) while `computeBalanceDeltas` adds the mirrored destination leg (`triggers.ts:80-99`); transfer insert/update/delete parity is covered in `triggers.test.ts`.
[RESOLVED] 4. `finance_account_balances` is absent from `TABLE_MAP` (local-only derived) yet `triggers.ts` comments say the server `adjustCreditAccountBalance` equivalent "never syncs down" and the local rebuild derives the credit-side effect from the payment tx. Which side is authoritative for the credit leg of an auto-generated card payment after a cross-device sync? — Neither side is authoritative by sync: `finance_account_balances` is in neither `TABLE_MAP` (`lib/sync/tableMap.ts:45-93`) nor the pull set, so it never crosses the wire. Both sides deterministically derive the credit leg from the same payment tx instead — locally via `computeRebuildBalanceDeltas` (`lib/repositories/finance/triggers.ts:71-76`) on every pull carrying transactions (`lib/sync/SyncEngine.ts:611-617`) — so cross-device views converge without a master copy.
[RESOLVED] 5. `finance_monthly_summaries` is server-write-only on push, has dedicated pull branches keyed by `(userId, monthKey)`, and is also rebuilt locally from pulled transactions. Which of the three wins when a pull carries both fresh transactions and a fresh summary row in the same cycle? (Also noted from the [sync](./sync.md) side.) — The local rebuild wins by ordering, safely. Summaries are server-write-only on push (`convex/sync/strategies.ts:93-96`, `convex/sync/applyChanges.ts:1741`) but do pull down through dedicated `(userId, monthKey)` branches (`lib/sync/SyncEngine.ts:652-753`), and any drain that pulled transactions ends by deleting and recomputing local summaries from the full local tx set (`SyncEngine.ts:611-617` via `triggers.ts:557-603`), overwriting the pulled row with parity-tested identical math (`convex/tests/sync.transactionTriggerParity.test.ts`).
[RESOLVED] 6. `getById` looks up by `convexId` only and `toTransactionRow` falls back to `convexId ?? local id`, while older integer-PK tables (`finance_accounts`, `finance_transactions`, `finance_categories`, `finance_stores`, `finance_loans`, `finance_recurring`) still carry autoincrement `id` plus `convexId`. Are there read paths that still pass raw integer ids where a Convex `_id` is now expected (or vice versa) after FK resolution? — No live path mixes them. Every local row gets a `convexId` at birth (`lib/repositories/finance/transactionRepository.ts:222-225`) and `getById`/update/delete all key on `convexId` (`transactionRepository.ts:166-178,247-251,280-284`); all callers pass `TransactionRow.id` values that are already `convexId`-first, the `toTransactionRow` fallback (line 56) serves only pre-`convexId` legacy rows, and the one consumer needing raw columns deliberately bypasses `getById` while still keying on `convexId` (`domains/finance/hooks/useSplitTransaction.ts:80-94`).
[RESOLVED] 7. `loadCategoryIdMap` maps every local category id to `convexId ?? localId` on each transaction list read. After Strategy 16-A resolution, stored `categoryId` values may already be Convex `_id`s — is the map a migration bridge for pre-resolution rows, and what happens to rows whose category never round-tripped? — Yes, it is a migration bridge with a safe fallback. The map covers only legacy integer-PK references (`lib/repositories/finance/transactionRepository.ts:14-23`, dating to 2026-07-23 per blame), `normalizeCategoryId` passes anything else through untouched (line 30) so post-16-A Convex `_id`s are unaffected, and new writes already store durable ids via `resolveFkField` at create time (lines 194-204). A never-round-tripped category simply keeps its client UUID consistently on both sides with no crash or loss.
[RESOLVED] 8. `billingCycleRepository` emits one `enqueueWrite` per local table write within a single user action (cycle close/open touches cycle + payment tx + balances). Is a partially-pushed cycle (cycle row accepted, payment tx still pending/conflict) handled anywhere, or does the UI assume atomicity the queue does not provide? — The premise is half-stale: the atomic multi-row op (cycle + payment tx + balances) lives server-side, where reset/close transitions run inside single atomic Convex mutations (`convex/finance/cycleClose.ts:1-60`), while the local repository only does `shiftCycleEndDay` (cycle rows + flag patches) as separate `enqueueWrite`s (`lib/repositories/finance/billingCycleRepository.ts:151-155,207,243,263`). A partially-pushed shift is possible since `applyChanges` accepts/rejects per record (`convex/sync/applyChanges.ts:1748-1752`), but each row is a durable queued write that converges on retry rather than assumed atomic.
[FLAG] 9. `deleteTransaction` cascades local `finance_wealth_allocations` before enqueueing the delete. Does the cascade itself enqueue allocation deletes (so the server removes them), or do orphaned server-side allocations survive until some other rebuild? — It enqueues, but with the wrong id: the cascade sends `recordId: allocationRow.id` (`lib/repositories/finance/transactionRepository.ts:295-305`), the local text PK that keeps the client UUID forever while push write-back patches only `convex_id` (`lib/sync/SyncEngine.ts:455-469`), whereas the server delete looks the record up directly as a Convex `_id` and rejects on miss (`convex/sync/applyChanges.ts:1471-1474`). So deleting a transaction whose allocations were created locally and synced leaves orphaned server-side allocations (the existing test only asserts an enqueue call exists, `transactionRepository.test.ts:46-54`), breaking the codebase-wide `convexId ?? id` pattern — `wealthRepository.replaceAllocations` (`lib/repositories/finance/wealthRepository.ts:132`) shares the same bare-id bug.
[STILL OPEN] 10. `MAX_OWNED_ROWS = 500` caps each owned-entity scan in `resolveFinanceAccess`. What does a user with >500 accounts/categories/stores/budgets see — silent truncation of their own data, and does the local device (uncapped SQLite) then disagree with the server view? — The unordered 500-row cap is confirmed (`convex/finance/access.ts:43,63-83`), but whether truncated server reads are ever user-visible remains unclear since the UI renders from uncapped SQLite and the `via_grants` pull path was not traced, with no overflow test found.
[RESOLVED] 11. Receipt extraction depends on `lib/ai` local-model availability (`needs_model` state). Is receipt capture a supported path when no model is installed, or does the flow dead-end at `needs_model` with no fallback? — Supported path with a routed fallback, not a dead end. `needs_model` renders an explanatory message plus a go-to-settings button opening model installation (`domains/finance/components/transactions/ReceiptSection.tsx:66-73`, surfaced in `FinanceTransactionEditorModal.tsx:268`), the hook maps both missing-key and missing-model errors into that state (`domains/finance/hooks/useReceiptExtraction.ts:93-100`), and manual entry remains fully available since extraction is only an optional pre-fill.
[RESOLVED] 12. Doc-layout mismatch (not code, carried from sync audit): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (whose domain links point at `./finance.md` etc., paths that only resolve inside `docs/architecture/`). The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision. — The described mismatch does not exist in the current tree. The kickoff file references `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (`docs/tasks/audit-architecture-kickoff.md:5,20,26`), both of which exist, and `docs/OVERVIEW.md` links `./architecture/finance.md` etc. (`docs/OVERVIEW.md:12-17`), which resolve correctly from `docs/`; there is simply no `docs/architecture/_TEMPLATE.md` or `docs/architecture/OVERVIEW.md` and nothing references them.

## 7. Features

### Core
- View financial overview with net worth, balances, month income/expense/credit, loans, and recurring totals — implemented by `OverviewScreen`.
- Navigate months and years in the overview header — implemented by `OverviewScreen` with `FinanceDatePicker`.
- Open the monthly planning calendar for the selected month — implemented by `OverviewScreen` sheet with `BudgetCalendarView`.
- Browse transactions grouped by day with pagination — implemented by `TransactionsScreen`.
- Filter transactions by income, expense, or transfer — implemented by `TransactionsScreen` filter chips.
- Apply advanced transaction filters by category, account, store, date, and amount — implemented by `TransactionsScreen` with `FiltersSheet`.
- Switch personal/all data scope — implemented by `TransactionsScreen` with `ScopeSelector` and `FinanceScopeProvider`.
- Create an income, expense, or transfer transaction — implemented by `TransactionsScreen` with `FinanceTransactionEditorModal`.
- Edit an existing transaction — implemented by `TransactionsScreen` with `FinanceTransactionEditorModal` via `ExpandableSplitRow`.
- Delete a transaction — implemented by `FinanceTransactionEditorModal` delete action.
- Set the initial account balance during first-time setup — implemented by `TransactionsScreen` with `FinanceTransactionEditorModal` (`allowInitialBalance`).
- Split a transaction into multiple category lines — implemented by `TransactionsScreen` with `SplitTransactionSheet`.
- Create a transaction from an upcoming recurring entry — implemented by `TransactionsScreen` with `TransactionsUpcomingSection`.
- Create a transaction from a manual recurring entry — implemented by `TransactionsScreen` with `TransactionsManualSection`.
- Scan a receipt to prefill the transaction form — implemented by `FinanceTransactionEditorModal` with `ReceiptCaptureButton` and `ReceiptSection`.
- Allocate a transfer across savings goals and investment assets — implemented by `FinanceTransactionEditorModal` with `TransferAllocator`.
- Choose savings-goal funds as the source for a transaction — implemented by `FinanceTransactionEditorModal` with `FundsSourceSelector`.
- Create, edit, delete, reorder, and sort accounts (checking, savings, investment, credit) — implemented by `AccountsScreen` with `AccountFormModal` and `SortableList`.
- Create, edit, and delete hierarchical categories — implemented by `CategoriesScreen` with `CategoryFormModal` and `CategoryList`.
- Create, edit, and delete stores — implemented by `StoresScreen` with `StoreFormModal` and `StoreList`.
- Create, edit, and delete recurring charges with flexible frequencies — implemented by `RecurrentesScreen` with `RecurringFormModal`.
- Create, edit, and delete loans — implemented by `RecurrentesScreen` and `LoanDetailScreen` with `LoanFormModal`.
- Record an extra loan amortization payment — implemented by `RecurrentesScreen` and `LoanDetailScreen` with `AmortizationFormModal`.
- Create, rename, duplicate, set-active, and archive budgets — implemented by `BudgetScreen` with `BudgetTabContent` and `CreateBudgetModal`.
- Create, edit, and delete budget rules per pillar — implemented by `BudgetScreen` with `GlobalCreateFab` and `BudgetRuleFormModal`.
- View the monthly budget as bubbles or a pillar list — implemented by `BudgetScreen` with `BubbleCanvas` and `PillarListView`.
- View the yearly budget table with planned/realized deviation — implemented by `BudgetScreen` with `YearGrid`.
- View the monthly funding plan for obligations — implemented by `BudgetScreen` with `MonthlyFundingView`.
- Archive or restore a budget rule for the viewed month only — implemented by `BudgetScreen` with `BubbleCanvas` archive/restore handlers.
- Create, edit, contribute to, and delete savings goals — implemented by `WealthScreen` with `GoalFormModal`, `GoalDetailSheet`, and `GoalContributionSheet`.
- Create, top up, withdraw from, update, and deactivate emergency and provisioning reserves — implemented by `WealthScreen` with `EmergencyFundTopUpSheet`, `EmergencyWithdrawalSheet`, and `EmergencyFundDetailSheet`.
- Create and archive investment groups and assets — implemented by `WealthScreen` asset/group cards and modals.

### Secondary/edge
- Read metric explanations for overview cards — implemented by `OverviewScreen` help `Sheet`.
- Jump to accounts, loans, or recurring screens from overview cards — implemented by `OverviewScreen` router actions.
- Resolve a split-transaction editing conflict — implemented by `TransactionsScreen` with `SplitTransactionConflictModal`.
- Shift a credit-card cycle boundary day — implemented by `TransactionsScreen` with `CycleBoundarySeparator`.
- Repair a broken credit billing cycle — implemented by `AccountsScreen` with `useBillingCycleRepair` action.
- Share an account with another user — implemented by `AccountsScreen` with `ShareAccountModal`.
- Share a category with another user — implemented by `CategoriesScreen` with `ShareCategoryModal`.
- Share a store with another user — implemented by `StoresScreen` with `ShareEntitySheet`.
- Share a budget with another user — implemented by `BudgetScreen` with `ShareEntitySheet` via `BudgetTabContent`.
- Sync the active budget from recurring charges — implemented by `BudgetTabContent` sync action.
- Auto-create, activate, and sync a default budget when active recurrings exist but no Budget row does (FULL_UI_AUDIT_FINDINGS #7) — implemented by `BudgetScreen` with `useEnsureDefaultBudget` via `budgetRepository.ensureDefaultBudget`.
- Switch the active budget — implemented by `BudgetScreen` with `BudgetSwitcher`.
- Set funding-source preferences for monthly funding — implemented by `MonthlyFundingView` with `FundingSourcePreferencesModal`.
- Create a savings goal from an existing recurring charge — implemented by `WealthScreen` recurring goal picker.
- Accept a reserve draw-down offer after paying a covered due — implemented by `WealthScreen` and `RecurrentesScreen` draw-down buttons via `drawDownFromReserve`.
- View the annual provisioning plan and one-tap top up or create its reserve — implemented by `AnnualProvisioningCard` in `WealthScreen` and `RecurrentesScreen`.
- View the recurring year grid by category and month — implemented by `RecurrentesScreen` with `RecurringYearGridView`.
- View loan rate periods, amortization events, and interest-by-year breakdown — implemented by `LoanDetailScreen` with `LoanRatePeriodsList`, `LoanAmortizationEventsList`, and `LoanInterestByYearChart`.
- Record a loan rate review for variable or mixed loans — implemented by `LoanDetailScreen` with `RateReviewSheet`.
- Record a loan bank-balance reconciliation adjustment — implemented by `LoanDetailScreen` with `LoanBalanceAdjustmentModal`.
- Dismiss or snooze a loan rate-review notification — implemented by `LoanDetailScreen` with `LoanReviewBanner`.
- Reorder savings-goal priority and selected allocation goals — implemented by `WealthScreen` configuration tab with `SortableList`.
- Drill into a category or bubble to list its transactions — implemented by `CategoryTransactionsModal` and `bubble/TransactionsSheet` via budget views.
