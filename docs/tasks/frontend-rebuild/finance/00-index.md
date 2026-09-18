# Finance batch — index (slice plan per §6.4)

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.2, §5, §5.1, §6.4, §7.
Module map + data flow: `docs/architecture/finance.md`.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Finance core is the biggest batch: 69 hook files (~73 exports) over 11 routes.
Per §6.4 (build order: dashboard → ledger → month-detail → accounts →
recurrings → budget → categories/stores → loans → wealth → configuration) it
splits into THREE independently shippable slices:

| Slice file | Scope | Why here |
|---|---|---|
| `01-finance-core.md` | Dashboard (`index`) + transaction ledger (promoted first-class) + month-detail (`summary`) — the day-to-day money view | the three read-heavy surfaces share `finance_monthly_summaries` + `finance_transactions`; 4 of the 6 baseline-failing finance tests pin these hooks' contracts |
| `02-finance-entities.md` | Accounts + recurrings + budget + categories/stores — structural entity CRUD + matrices | form hooks are the reference implementations (per-entity write-counter scopes); `spending-by-hour-store` folds into store detail + route dropped (Q3) |
| `03-finance-loans-wealth-config.md` | Loans (new list + detail) + wealth + configuration | loan detail is the deepest entity (6 related tables); configuration consolidates the 4 share-modal hooks |

Each slice is independently shippable and gate-gated; the slice files carry
the per-slice hook tables, verdicts, sub-batches. A new failure vs the finance
baseline stops the line.

## Binding conditions (carry into EVERY finance task file)

1. **Pure domain modules are reference implementations** — `lib/finance/`:
   `annualProvisioning.ts`, `budgetMath.ts`, `cycleValidation.ts`,
   `goalPace.ts`, `installmentGroups.ts`, `reserveLedger.ts`,
   `wealthAccounting.ts`, `wealthAllocationPriority.ts` (+ their tests). Hook
   rewrites are adapters around the calls; never rewrite the math.
2. **Per-entity write-counter invalidation preserved** — a collapse of N hooks
   into 1 keeps narrow `useWriteCount`/`useSwipeableTab` scopes per entity; a
   full-screen refetch on a single-entity write fails review (reviewer
   hand-verifies each finance batch).
3. **NO new derived tables / triggers / columns / migrations (Q6), no Convex
   changes.**
4. **Known-baseline failing finance files must not gain NEW failures**:
   `postWriteReloads.test.ts`, `transactionInvalidationScopes.test.ts`,
   `useFinanceScreenData.test.ts`, `useTransactions.test.ts`,
   `LoanDetailScreen.test.ts`, `convex/tests/transactionTime.test.ts`
   (verified against `fitness/baseline.txt`). If a rewrite legitimately
   changes a contract a source-grep test pins, update that test and record it
   under Deviations.

## Baseline + gate

Batch start, once: `node scripts/rebuild-gate.mjs finance --capture` —
baseline MUST equal the current 15 failed / 10 files (identical to the
foundation + fitness baselines).
After EACH slice (and each sub-batch within it):
`node scripts/rebuild-gate.mjs finance --axe`: tsc 0; lint 0 errors (2
pre-existing warnings OK); vitest — no new failure vs `finance/baseline.txt`;
axe 7 routes × modern/modern-dark = 14 runs, 0 violations.

## Current finance hooks (69 files / ~73 exports) — grouped by slice

Slice 01 (core: dashboard / ledger / month-detail):

| Hook file | Export(s) | Role |
|---|---|---|
| `useFinanceDashboard` | `useFinanceDashboard`, `toMonthKey` | month dashboard read (summaries + balances + upcoming + notifications) |
| `useDashboardData` | `useDashboardData` | legacy internal read — consumed only by the `useFinanceDashboardAsOf`/`useFinanceDashboard` chain |
| `useFinanceDashboardAsOf` | `useFinanceDashboardAsOf` | as-of dashboard read feeding `useFinanceDashboard` |
| `useFinanceOverview` | `useFinanceOverview` | overview read on `OverviewScreen` |
| `useFinanceScreenData` | `useFinanceOverviewData`, `useFinanceAccountsData`, `useFinancePlanningData` + `createPlanningPrewarmJobs` | multi-purpose screen-data file (dashboard/accounts/planning prewarm) |
| `useFinanceScreen` | `useFinanceScreen` | barrel-only — no screen consumer found |
| `useMonthlySummary` | `useMonthlySummary` | single-month summary read (`OverviewScreen`) |
| `useMonthlySummaries` | `useMonthlySummaries` | summaries list (`MonthlySummaryView`, `/finance/summary`) |
| `useMonthlyPlanning` | `useMonthlyPlanning` | planning reads (categories/loans/recurring lists) — shared with slice 02 |
| `useOpenBillingCycles` | `useOpenBillingCycles` | open credit-cycle read (`OverviewScreen` today; accounts surface in slice 02) |
| `useTransactions` | `useTransactions` | day-grouped transaction read |
| `useTransactionsScreenData` | `useTransactionsScreenData` | transactions screen data file |
| `useFinanceTransactions` | `useFinanceTransactions` | scoped transactions read (`TransactionsScreen`) |
| `usePaginatedTransactions` | `usePaginatedTransactions` | pagination primitive (shared snapshot) |
| `useSplitTransaction` / `useSplitChildren` / `useSplitTransactionsFor` | same | split-transaction mutations/reads (editor) |
| `useTransactionForm` | `useTransactionForm` | transaction create/edit form |
| `useTransferAllocation` | `useTransferAllocation` | transfer pillar/wealth allocation in the editor |
| `useReceiptExtraction` | `useReceiptExtraction` | receipt capture/OCR in the editor |
| `useGlobalCreate` | `useGlobalCreate` | `GlobalCreateFab` multi-entity create entry |

Slice 02 (entities: accounts / recurrings / budget / categories / stores):

| Hook file | Export(s) | Role |
|---|---|---|
| `useAccounts` | `useAccounts` | accounts list read |
| `useAccountForm` | `useAccountForm` | account create/edit form |
| `useBillingCycleRepair` | `useBillingCycleRepair` | credit billing-cycle repair mutation (`AccountsScreen`) |
| `usePersistedOrder` | `usePersistedOrder` | saved list-order persistence (accounts/recurrings) |
| `useRecurringStatus` | `useRecurringStatus` | recurring status/next-due read |
| `useRecurringForm` | `useRecurringForm` | recurring create/edit form |
| `useRecurringYearGrid` | `useRecurringYearGrid` | recurring year-grid forecast |
| `useSyncBudgetWithRecurrings` | `useSyncBudgetWithRecurrings` | sync-budget-from-recurrings mutation |
| `useSavingsGoalRecurrings` | `useSavingsGoalRecurrings` | goal↔recurring link read |
| `useFinanceLoansSummary` | `useFinanceLoansSummary` | loan-status projection for the year-grid "Préstamos extra" |
| `useBudgetScreenData` | `useBudgetScreenData` | budget screen data file |
| `useBudgetTree` | `useBudgetTree` | budget rule tree read |
| `useBudgetPillarViewData` | `useBudgetPillarViewData` | pillar view data (actual-vs-planned) |
| `useBudgetYearGrid` | `useBudgetYearGrid` | budget year-grid |
| `useBudgetActiveTab` | `useBudgetActiveTab` | budget tab state |
| `useBudgetViewMode` | `useBudgetViewMode` | budget view-mode state |
| `useBudgets` | `useBudgets` | budget containers read |
| `useBudgetRuleForm` / `useEditBudgetRuleForm` | same | budget rule create / edit forms |
| `useEnsureDefaultBudget` | `useEnsureDefaultBudget` | implicit-plan/default-budget derivation |
| `useSetBudgetForMonth` | `useSetBudgetForMonth` | set-budget mutation (year-grid cell) |
| `useFundingSourcePreferences` | `useFundingSourcePreferences` | funding-source prefs (budget modals) |
| `useLeafROverrides` | `useLeafROverrides` | font-scale leaf-R overrides |
| `useCycleBoundaries` | `useCycleBoundaries` | billing-cycle boundary math (adapts `cycleValidation.ts`) |
| `usePillarBubbleView` | `usePillarBubbleView` | pillar bubble chart view |
| `useYearGridCreate` | `useYearGridCreate` | year-grid cell create (pillar/recurring/loan/goal) |
| `useFinanceCategories` | `useFinanceCategories` | category tree read |
| `useCategoryForm` | `useCategoryForm` | category create/edit form |
| `useStores` | `useStores` | stores list read |
| `useStoreForm` | `useStoreForm` | store create/edit form |
| `useSpendingByHourStore` | `useSpendingByHourStore` | spending-by-hour/store read (route → store-detail section; Q3) |

Slice 03 (loans / wealth / configuration):

| Hook file | Export(s) | Role |
|---|---|---|
| `useLoanDetail` | `useLoanDetail`, `useSetNextReviewDate` | loan detail read (6 related tables) + review-date mutation |
| `useLoanForm` | `useLoanForm` | loan create/edit form |
| `useLoanBalanceAdjustment` | `useLoanBalanceAdjustment` | bank-reconciliation adjustment mutation |
| `useRateReviewForm` | `useRateReviewForm` | rate-review form (variable-rate loans) |
| `useAmortizationForm` | `useAmortizationForm` | amortization-event form |
| `useLoanNotifications` | `useLoanNotifications` | loan notifications inbox |
| `useFinanceSharing` | `useFinanceSharing`, `useVisibleAccounts` | share-grants + visible-accounts scope |
| `useShareAccountModal` / `useShareBudgetModal` / `useShareCategoryModal` / `useShareStoreModal` | same | the 4 share-modal hooks (each consumes Convex `useFriends` + `useUserPublicProfiles`) |
| `useFinanceSetupStatus` | `useFinanceSetupStatus` | finance setup status read |
| `useWealthManagement` | `useWealthManagement` | wealth read (goals/funds/investments/savings) |
| `useFinanceGoals` | `useFinanceGoals` | goals read |
| `useGoalForm` | `useGoalForm` | goal create/edit form |
| `useWealthAllocationPriority` | `useWealthAllocationPriority` | wealth allocation priority (adapts `wealthAllocationPriority.ts`) |
| `useAnnualProvisioning` | `useAnnualProvisioning` | annual-provisioning reserve ledger (adapts `annualProvisioning.ts` + `reserveLedger.ts`) |
| `useEmergencyWithdrawal` | `useEmergencyWithdrawal` | emergency-fund withdrawal mutation |
| `useFundsSource` | `useFundsSource` | funds source read |

## Deviations from plan (recorded here as they arise)

- **Inventory count**: the plan says "~60 hooks"; the actual inventory is
  69 hook files / ~73 exports (3 files export 2–3 hooks: `useFinanceScreenData`,
  `useFinanceSharing`, `useLoanDetail`). The §5.1 target (~12 screen/entity
  hooks) stands; the DROP list is produced by the per-slice audits, not here.
- **`useFinanceScreen`**: exported by the barrel but no screen consumer found —
  flagged as DROP candidate for slice 01 (verify once more before deleting).
