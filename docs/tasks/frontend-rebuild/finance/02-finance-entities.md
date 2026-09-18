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
