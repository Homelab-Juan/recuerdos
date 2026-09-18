# Finance slice 2 of 3 — accounts + recurrings + budget + categories/stores

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.2 (rows: Accounts,
Budget, Categories, Stores, Recurrings, `spending-by-hour-store`), §7 Q3.
Index + binding conditions (1–4): `finance/00-index.md`. Module map:
`docs/architecture/finance.md`.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Scope rule: same below-the-line as slice 01 — the 24 finance tables,
`lib/repositories/finance/`, sync engine, `lib/finance/*` pure modules
(`budgetMath.ts`, `cycleValidation.ts`, `installmentGroups.ts`,
`annualProvisioning.ts` are reference implementations this slice adapts). No
Convex / sync changes. Depends on slice 01 (shared scope plumbing +
`useMonthlyPlanning` prewarm).

## Current hooks in this slice (25 files, 00-index.md §slice-02)

`useAccounts`, `useFinanceAccountsData` (in `useFinanceScreenData` file —
moves out here), `useAccountForm`, `useBillingCycleRepair`,
`useOpenBillingCycles` (consumer moves from `OverviewScreen` to accounts),
`usePersistedOrder`, `useRecurringStatus`, `useRecurringForm`,
`useRecurringYearGrid`, `useSyncBudgetWithRecurrings`,
`useSavingsGoalRecurrings`, `useFinanceLoansSummary`, `useBudgetScreenData`,
`useBudgetTree`, `useBudgetPillarViewData`, `useBudgetYearGrid`,
`useBudgetActiveTab`, `useBudgetViewMode`, `useBudgets`, `useBudgetRuleForm`,
`useEditBudgetRuleForm`, `useEnsureDefaultBudget`, `useSetBudgetForMonth`,
`useFundingSourcePreferences`, `useLeafROverrides`, `useCycleBoundaries`,
`usePillarBubbleView`, `useYearGridCreate`, `useFinanceCategories`,
`useCategoryForm`, `useStores`, `useStoreForm`, `useSpendingByHourStore`.

Consumers today: `AccountsScreen`, `RecurrentesScreen`, `BudgetScreen`,
`CategoriesScreen`, `StoresScreen`, `MonthlySummaryView`-adjacent budget
components (`YearGrid`, `SummaryBlock`, `FundingSourcePreferencesModal`,
`MonthlyFundingView`), `SpendingByHourStoreView` (`/finance/spending-by-hour-store`).

## Hook verdicts (binding, plan §2.2) + resolution

- **Accounts** `useAccounts` + `useFinanceAccountsData` + `useOpenBillingCycles`
  → **REWRITE** into `useAccountsView()` (balances, hierarchy via
  `parentAccountId`, credit terms); `useAccountForm` → **KEEP pattern, new
  impl**; `useBillingCycleRepair` + `usePersistedOrder` stay focused.
- **Recurrings** `useRecurringStatus` + `useRecurringYearGrid` +
  `useSavingsGoalRecurrings` + `useFinanceLoansSummary` → **REWRITE** into
  `useRecurringsView()` + form hook `useRecurringForm` (KEEP pattern);
  `useSyncBudgetWithRecurrings` becomes a view mutation. Installment-split
  chains (`parentRecurringId`, loan-linked) adapt `installmentGroups.ts`
  (pure, untouched).
- **Budget** `useBudgetScreenData` + `useBudgetTree` + `useBudgetPillarViewData`
  + `useBudgetYearGrid` + `useBudgets` + `useEnsureDefaultBudget` +
  `useMonthlyPlanning` + `useSetBudgetForMonth` + `useFundingSourcePreferences`
  + `useCycleBoundaries` + `usePillarBubbleView` + `useYearGridCreate` +
  `useLeafROverrides` → **REWRITE** into `useBudgetView(budgetId, monthKey)` +
  ONE rule form hook (`useBudgetRuleForm`/`useEditBudgetRuleForm` merge).
  Actuals from `finance_transactions` (excludeFromBudget=0) via
  `budgetMath.ts` (pure, untouched).
- **Categories** `useFinanceCategories` + `useCategoryForm` → **REWRITE**.
- **Stores** `useStores` + `useStoreForm` → **REWRITE**;
  `useSpendingByHourStore` becomes a **section of store detail, not a route** —
  `/finance/spending-by-hour-store` route + `SpendingByHourStoreView` +
  `spendingByHourStore.ts` view module DROPPED (Q3 confirmed: drop, not
  redirect; table untouched).

## Tests that gate this (must not become NEW failures)

Baseline-failing finance files: `postWriteReloads.test.ts`,
`transactionInvalidationScopes.test.ts` (source-grep over finance hooks —
re-point reads if they name files this slice deletes; record under
Deviations); `useFinanceScreenData.test.ts` (the file is split across slices —
`useFinanceAccountsData` moves here; keep the remaining exports coherent with
slice 01); `useTransactions.test.ts`, `convex/tests/transactionTime.test.ts`
(untouched here).

- `useBudgetPillarViewData.test.ts`, `useBudgetTree.test.ts`,
  `useEnsureDefaultBudget.test.ts`, `useMonthlyPlanning.test.ts`,
  `useSetBudgetForMonth.test.ts`, `useSyncBudgetWithRecurrings.test.ts`,
  `useSavingsGoalRecurrings.test.ts`, `useCycleBoundaries.test.ts`,
  `useLeafROverrides.test.ts`, `useYearGridCreate.test.ts`,
  `useFinanceCategories.test.ts`, `useStores.test.ts`,
  `useRecurringStatus.test.ts`, `useLoanForm.test.ts` (re-point / keep green).
- `useAnnualProvisioning.test.ts`, `financeUnifiedBudget.test.ts`,
  `financeMonthLabel.test.ts`, `financeTransferAllocation.test.ts` —
  `financeUnifiedBudget`/`financeMonthLabel` adapt pure modules (KEEP green,
  untouched).
- `spendingByHourStore.test.ts` — deleted with the route (Q3); record under
  Deviations.
- Pure `lib/finance/*` tests untouched (condition 1).

## Sub-batches (each independently shippable, gate after each)

### A — accounts `useAccountsView()`
List w/ current balances, hierarchy, credit terms; detail sheet;
`useAccountForm` new impl; billing-cycle repair + persisted order stay.
Desktop: table incl. credit columns. Mobile: card list, detail sheet.

### B — recurrings `useRecurringsView()` + form
Active templates, next-due forecast, installment-split chains (loan-linked),
sync-budget mutation. Desktop: calendar/year-grid forecast. Mobile: upcoming
list.

### C — budget `useBudgetView(budgetId, monthKey)` + rule form
Pillar/kind/frequency matrix + actual-vs-planned per rule; year grid; funding
prefs; implicit-plan derivation. Desktop: matrix/year-grid (needs width).
Mobile: pillar list → rule detail.

### D — categories + stores (+ drop `spending-by-hour-store` route, Q3)
Categories tree w/ budget-vs-actual; stores list w/ spend per store + the
hour-analysis section in store detail. Delete the route + view +
`spendingByHourStore.test.ts` + `routeTitles.ts` entry; record under
Deviations. Desktop: tree table / list→detail. Mobile: flat list w/ search.

## Gates (after EACH sub-batch)
`node scripts/rebuild-gate.mjs finance --axe`: tsc 0; lint 0 errors (2
pre-existing warnings OK); vitest — no new failure vs `finance/baseline.txt`;
axe 7 routes × modern/modern-dark = 14 runs, 0 violations (note:
`/finance/budget` + `/finance/recurrentes` are gate routes — verify before AND
after this slice).

## Deviations from plan (recorded here as they arise)

- **`useOpenBillingCycles` consumer move**: today read by `OverviewScreen`;
  after slice 01 the open-billing-cycle read belongs to the accounts surface —
  consumer re-pointed to `AccountsScreen` (no behavior change).
- **`useMonthlyPlanning` shared across slices 01/02**: kept as the shared
  planning read primitive with its prewarm jobs (`createPlanningPrewarmJobs`)
  verbatim; NOT collapsed into any single view hook.
- **C — shared budget read hooks stay; `useBudgetView` composes them**:
  `useBudgetTree`, `useBudgets`/`useActiveBudgetRow`, `useBudgetScreenData`,
  `useBudgetYearGrid`, `useMonthlyPlanning`, `useEnsureDefaultBudget`,
  `useSetBudgetForMonth`, `useFundingSourcePreferences`, `useCycleBoundaries`,
  `useLeafROverrides`, `useYearGridCreate`, `useBudgetPillarViewData` are all
  kept as shared primitives (each has consumers beyond `BudgetScreen` — e.g.
  `YearGrid`, `EditableBudgetCell`, `BubbleCanvas`, `PillarListView`,
  `BudgetSwitcher`, `FinanceShell`). `useBudgetView(budgetId, monthKey, year?)`
  composes the screen-level reads (tree + year grid + rules/categories +
  planning + ensure-default side effect) so `BudgetScreen` stays a thin
  consumer; it does NOT inline their logic.
- **C — `usePillarBubbleView` retired, not folded**: it is a dead read
  (superseded by `useBudgetPillarViewData`; its component consumers
  `PillarBubbleView`/`BudgetDetailModal` are rendered by no screen). Removed
  from the barrel's public API. The file is kept for its shared types
  (`PillarView`/`PillarViewRow`/`PillarTotals`, imported via direct path) and
  its `transactionInvalidationScopes` source-contract pin. Its engine query was
  NOT folded into `useBudgetView` (would add a redundant read per render).
- **C — rule form hooks merged**: `useBudgetRuleForm` + `useEditBudgetRuleForm`
  → one `useBudgetRuleForm(pillar, options?)` (create mode + edit mode with
  `handleArchive`; edit loads the rule and resolves the pillar from it).
  `useEditBudgetRuleForm.ts` deleted. `BudgetRuleFormModal` now takes the single
  `UseBudgetRuleFormReturn` (the `isEditForm` type guard + `form as …` casts are
  gone). Create-mode call sites pass `{ preselectedCategoryId }`.
- **C — test-contract retarget**: `useEnsureDefaultBudget.test.ts` — the
  "BudgetScreen runs the ensure" pin now reads `useBudgetView.ts` (the
  ensure-default-budget side effect moved into the view hook).
- **D — `spendingByHourStore.test.ts` kept, not deleted** (the spec listed it
  for deletion with the route): the test pins the pure
  `buildSpendingByHourStore` builder, which is KEPT — sub-batch D's
  store-detail hour-analysis section reuses it (adapter-only, condition 1),
  so deleting the test would leave the kept reference math untested
  (AGENTS rule 10: never weaken validation). The spec's drop list assumed the
  whole `spendingByHourStore.ts` module was dropped. Actually deleted: the
  route file, `views/spending-by-hour-store/` (view + local `ui/`),
  `useSpendingByHourStore.ts`, the `navItems` entry, the `routeTitles.ts`
  entry + its test assertion. The table is untouched.
- **D — `useFinanceCategories` kept as a shared primitive, not collapsed**:
  it has 9 consumers beyond `CategoriesScreen` (`CategoryTransactionsModal`,
  `TransactionsSheet`, `FiltersSheet`, `GlobalCreateFab`, …).
  `useCategoriesView()` composes the shared reads instead —
  `useFinancePlanningData` (the prewarmed categories read, the screen's
  existing data source) + `useBudgetScreenData` (per-category planned from
  active rules) + `useMonthDetail` (per-category actuals from the
  engine-derived monthly summary) — same composition pattern as C's
  `useBudgetView`. `CategoriesScreen` is a thin consumer.
- **D — store-list interaction**: row press now SELECTS the store (opens the
  hour-analysis detail section); edit moved to a row Pencil action (was:
  press = edit modal). Sub-batch D requires the store-detail surface; the
  share action is unchanged.
- **D — i18n**: of the 19 `spending_by_hour_store_*` keys, 7 are kept
  (`caveat`, `section_hour`, `table_hour`, `column_hour`, `column_count`,
  `column_amount`, `no_hour_data`) — reused by the store-detail
  hour-analysis section; 11 dropped (title, tab label, subtitle,
  no_transactions, coverage_time/store, section_store, table_store,
  column_store, no_store_data, unknown_store). New keys (es + en):
  `category_search`, `category_search_no_results`, `store_detail_spend`.
- **D — test-contract retarget**: `CategoryList.test.ts` (LA3 pin) — the
  Ver-todo-toggle guard pin moved from
  `isSummary && rootCategories.length > 4` to
  `isSummary && !isSearching && rootCategories.length > 4` (the mobile
  search-mode guard was added; the LA3 contract is unchanged). Per binding
  condition 4.

## Final finance sweep — per-entity invalidation hand-verification

Verified by reading each collapsed hook's `useWriteCount`/`useSwipeableTab`
scopes + the repositories' `enqueueWrite` table names (the sync queue bumps
the per-table counter the scopes watch). One entity write refetches ONLY the
reads whose scope contains that table — never a full-screen refetch:

| Collapsed hook (slice) | Reads (write scopes) | A single-entity write refetches |
|---|---|---|
| `useFinanceDashboard` (01-A) | full composite `accounts+transactions+monthly_summaries+share_grants`; upcoming-recurring `recurring+share_grants`; loan-notifications `notifications+share_grants`; month-tx `transactions+split_items+share_grants` | tx write → composite + month-tx (NOT recurring/notifications); recurring write → upcoming only |
| `useTransactionLedger` (01-B) | pages `transactions+recurring+share_grants`; categories `categories+share_grants`; visible-accounts `accounts+share_grants`; stores `stores+share_grants`; has-tx/upcoming/manual pair `recurring+share_grants` | tx write → pages only; category/account/store/recurring writes → their enrichment read only |
| `useMonthDetail` (01-C) | summaries `monthly_summaries+categories+accounts+loans+recurring+savings+share_grants`; month-tx (lazy) `transactions+split_items+share_grants` | a summary-feeding entity write → summaries read; tx write → month-tx drill-down only |
| `useAccountsView` (02-A) | composes dashboard (above) + open-cycles `recurring` + repair `recurring`; writes via form → `finance_accounts` | account write → dashboard composite + accounts surface only |
| `useRecurringsView` (02-B) | year-grid `recurring+share_grants`; goal-recurrings `recurring+transactions+share_grants`; loans-projection `loans+loan_rate_periods+loan_amortization_events+share_grants`; status `recurring+transactions+share_grants` | recurring write → grid/goal/status; loan write → projection only |
| `useBudgetView` (02-C) | tree + year-grid `budgets+rules+goals+categories+accounts+recurring+transactions+split_items+share_grants`; screen-data `budgets+rules+categories+share_grants`; planning `budgets+rules+goals+recurring+loans+loan_rate_periods+accounts+account_balances+transactions+share_grants`; mutations → `finance_budget_rules`/`finance_budgets` | rule write → tree/year-grid/screen-data/planning; budget write → screen-data/planning only |
| `useCategoriesView` (02-D) | planning categories `categories+share_grants` (sibling prewarm counters: loans, recurring); screen-data `budgets+rules+categories+share_grants`; summaries (via `useMonthDetail`) | category write → categories read + rule reads; tx write → summaries read only |
| `useStoresView` (02-D) | store list `stores+share_grants` (refresh `stores`); spend projection `transactions+stores+share_grants` (hour detail derives from that one read, compute-in-hook) | store write → list + spend projection; tx write → spend projection only (list untouched) |

Share-grant writes refetch the reads that carry `share_grants` (visibility
changes) — expected, that scope is the grant surface, not an entity table.

Final full gate after D (commit `3db0b851`): `node scripts/rebuild-gate.mjs
finance --axe` → tsc 0; lint 0 errors (2 pre-existing warnings); vitest
12 failed / 1972 passed (1984) — the 8 failing files = `finance/baseline.txt`
set, 0 new; axe 14/14 runs (7 routes × modern/modern-dark) 0 violations, no
gate route 404s, `/finance/spending-by-hour-store` absent from the gate set
and from the app (route file deleted).
