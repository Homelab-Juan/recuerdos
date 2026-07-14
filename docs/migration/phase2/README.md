# Phase 2 — Local-First Migration Checklist

## Block A — Fitness (tasks 01–05)

- [x] Task 01 — Fitness domain types + Drizzle schema + migration
- [x] Task 02 — Fitness repositories (all 6 tables)
- [x] Task 03 — Expand Convex sync endpoints for fitness tables
- [x] Task 04 — Migrate `useRoutines` hook (routines domain)
- [x] Task 05 — Migrate `useWorkoutDay` + `useActivityDay` hooks (workouts domain)

## Block B — Health (tasks 06–10)

- [x] Task 06 — Health domain types + Drizzle schema + migration
- [x] Task 07 — Health repositories (trackers + events + dashboard query)
- [x] Task 08 — Expand Convex sync endpoints for health tables
- [x] Task 09 — Migrate `useHealthDashboard` + `useHealthSettings`
- [x] Task 10 — Migrate `useHealthTimeline` + `useInjectionCycle`

## Block C — Finance remaining (tasks 11–21)

- [x] Task 11 — Complete `lib/types/finance.ts` with missing types
- [x] Task 12 — Add missing Drizzle finance tables + migration
- [x] Task 13 — Create category + store repositories
- [x] Task 14 — Create loan repository (incl. rate periods + amortization events)
- [x] Task 15 — Create recurring repository
- [x] Task 16 — Create budget + budget rules repositories
- [x] Task 17 — Create goal + saving repositories
- [x] Task 18 — Complete `triggers.ts` parity (JSON fields in monthly summaries)
- [x] Task 19 — Expand Convex sync endpoints for remaining finance tables
- [x] Task 20 — Migrate finance hooks: stores, categories, forms
- [x] Task 21 — Migrate finance hooks: loans, recurring, budgets, goals
- [x] Task 21b — Add `useSwipeableTab` to local-repo hooks inside SwipeableTabs
      (`useTransactions`, `useStores`, `useBudgets`, `useActiveBudgetRow`)

### Block C.2 — Migrate remaining Convex reads to local repos

- [x] Task 22 — Dashboard aggregates: migrate `useFinanceDashboard`,
      `useFinanceDashboardAsOf`, `useMonthlySummary` to local
      `dashboardRepository` with SQL aggregations
- [x] Task 23 — Budget engine: migrate `usePillarBubbleView`,
      `useBudgetTree`, `useBudgetYearGrid` to local budget repository
      with tree traversal + rollup calculations
- [x] Task 24 — Recurring projections: migrate `useRecurringYearGrid`
      to local recurring repository
- [x] Task 25 — Loans detail + projections: migrate `useLoanDetail`,
      `useYearlyLoansProjection`, `useLoanNotifications` to local
      loan repository (amortization schedule math locally)
- [x] Task 26 — Paginated transactions: migrate `usePaginatedTransactions`
      to local cursor-based pagination on `transactionRepository`
- [x] Task 27 — Splits: migrate `useSplitItems`, `useSplitTransaction`
      to local `splitRepository` + sync
- [x] Task 28 — Transfer allocation: migrate `useTransferAllocation`
      to read from local goal + budget rule repos
- [ ] Task 29 — Open billing cycles: migrate `useOpenBillingCycles`
      to local `billingCycleRepository` + sync
- [ ] Task 30 — Setup status: migrate `useFinanceSetupStatus` to local
      repo check (simple existence query)

### Block C.3 — Migrate form writes from Convex mutations to local repos + sync

- [ ] Task 31 — Account form: `useAccountForm` → local `accountRepository`
      + sync push
- [ ] Task 32 — Transaction form: `useTransactionForm` → local
      `transactionRepository` + sync push
- [ ] Task 33 — Budget rule forms: `useBudgetRuleForm`,
      `useEditBudgetRuleForm` → local `budgetRuleRepository` + sync push
- [ ] Task 34 — Loan forms: `useAmortizationForm`, `useRateReviewForm`
      → local `loanRepository` + sync push

### Block C.4 — Migrate sharing/visibility to local

- [ ] Task 35 — Visibility + grants hooks (`useVisibleAccounts`,
      `useSharedAccounts`, `useGrantsForAccount`, `useMyIssuedGrants`,
      `useEntityVisibility`) → local `grantRepository` + sync push
- [ ] Task 36 — Share modals (`useShareBudgetModal`,
      `useShareAccountModal`) → local repo + sync push

## Block D — Sync infrastructure improvements (tasks 37–40)

- [ ] Task 37 — Fix pull path: upsert pulled records directly into domain tables
- [ ] Task 38 — Pull pagination for initial sync + progress indicator
- [ ] Task 39 — `useSyncStatus` hook + offline queue UI in settings
- [ ] Task 40 — Final verification: typecheck, lint, tests, end-to-end validation
