# Frontend Rebuild — STATE

Branch discipline: the rebuild line is `frontend-rebuild-fitness`
(cumulative — Foundation + Fitness + subsequent batches all land there in
sequence); never merged, never pushed by an agent. One commit per concern.

Authorizations (binding, from kickoff): Q1 hogar shell-only; Q3 drop
`spending-by-hour-store` route; Q4 modern-only + single token contract
(`victorianTokens.ts` reference-only, never in active list, never axe-gated);
Q6 compute-in-hook, never new derived tables/triggers without explicit auth.
Two per-Finance-batch conditions: (1) pure domain modules (`goalPace.ts`,
`installmentGroups.ts`, `annualProvisioning.ts`, …) untouchable — rewrites
are adapters around the call; (2) per-entity write-counter invalidation
preserved — full-screen refetch on single-entity write fails review.

Build order: Foundation → Fitness → Health → Finance (sliced §6) →
Home/Activity → Social/Settings → Hogar shell + final nav/axe sweep.

## Live baselines (captured per batch, pre-change)

- Foundation (2026-09-18, branch `frontend-rebuild-foundation`, pre-change):
  `npx tsc --noEmit` exit 0; `npx vitest run` **15 failed / 1961 passed
  (1976), 10 files** — matches `docs/tasks/critical-bugfixes-status.md`
  updated note (16→15 after HomeScreen rewrite). Failing files:
  `convex/tests/transactionTime.test.ts` (1), `postWriteReloads.test.ts` (2),
  `transactionInvalidationScopes.test.ts` (2), `useFinanceScreenData.test.ts`
  (1), `useTransactions.test.ts` (2), `LoanDetailScreen.test.ts` (1),
  `DayStripDatePicker.test.ts` (1), `syncLogs.schema.test.ts` (2),
  `Skeleton.test.tsx` (2), +1 more file in the 10 (see gate-results).

## Batches

- [x] Foundation — task: `foundation/01-foundation.md` — done 2026-09-18 on
  `frontend-rebuild-foundation`:
  - `71a3b562` theme contract + modern-dark + modern-only provider + isModern
    flips
  - `1abaf0c5` tests + i18n + axe script + 2 a11y gate fixes
  - gate harness `scripts/rebuild-gate.mjs` + `foundation/baseline.txt` +
    these docs in the follow-up commit (see review gate below).
  Gates green: tsc 0, lint clean (2 pre-existing warnings), vitest 15 failed /
  1976 passed (1991) — same 10 files as pre-change baseline, axe 14/14 runs
  0 violations.
- [x] Fitness — done 2026-09-18 on `frontend-rebuild-fitness`:
  - `c926ef48` A — workout-day hook collapse + props-driven detail modal
  - `d2f803bc` B — `useRoutines` → `useRoutineLibrary` management hook
  - `401d993c` C — `useWorkoutTimeSeries` → `useExerciseProgress` on shared
    `useWorkoutList` snapshot; `usePlanVsActualHeatmap` kept
  - `9c8a77de` D — desktop two-column day+library, timeseries mobile selector,
    a11y labels (shared `Input` `label`→`accessibilityLabel`, `ExerciseForm`)
  Gates green at `9c8a77de`: tsc 0, lint clean (2 pre-existing warnings),
  vitest 15 failed / 1976 passed (1991) — same 10 files as baseline, axe
  14/14 runs 0 violations. Final hook surface: `useWorkoutDay`,
  `useRoutineLibrary`, `useExerciseProgress`, `usePlanVsActualHeatmap` + shared
  `useWorkoutList` + composable `useActivityDay`. Dropped: `useWorkoutDetail`,
  `useWorkoutTimeSeries`.
- [x] Health — task: `health/01-health.md` — done 2026-09-18 on
  `frontend-rebuild-fitness` (cumulative rebuild line; batches no longer branch
  off Foundation separately):
  - `ab9da09e` A — home collapse `useHealthHome()` (dashboard + quick-actions
    folded; `HealthQuickActionsFab` + `HealthDashboardScreen` thin consumers)
  - `94ec5034` B — `useHealthTimeline(trackerId, range, editingCycle)` collapse
    (history setup/mutations + `useInjectionCycle` folded; `HealthHistoryScreen`
    + cross-domain `useActivityOverview` retargeted)
  - `491a37e9` C — `useHealthSettings` per-tracker form mutations
    (weight/steps/calories/medication/measurement config + quick-save)
  - `dd802ca0` D — renditions: home desktop tracker sidebar / mobile chips +
    timeline; trends desktop 3-card row / mobile chip-selector one-at-a-time;
    goal history one stacked layout; `HealthDashboardSection` deleted
  Gates green at `dd802ca0`: tsc 0, lint clean (2 pre-existing warnings),
  vitest 15 failed / 1970 passed (1985) — same 10 files as baseline (suite
  total 1991→1985 from the deleted section test), axe 14/14 runs 0 violations.
  Final hook surface: `useHealthHome`, `useHealthTimeline`, `useHealthTrends`,
  `useStepsGoalHistory`, `useHealthSettings`. Dropped: `useHealthDashboard`,
  `useHealthQuickActions`, `useHealthHistorySetup`, `useHealthHistoryMutations`,
  `useInjectionCycle`. Deviations recorded in the task file.
- [ ] Finance (sliced per plan §6) — `finance/00-index.md` + `01`–`03` task
  docs in d72e62aa. Slice 01 finance-core DONE on `frontend-rebuild-fitness`:
  - `8d3272a5` A — dashboard `useFinanceDashboard(monthKey)` (4 reads → one
    month-keyed query-hook; `OverviewScreen` thin consumer; deleted
    `useDashboardData` / `useFinanceDashboardAsOf` / `useFinanceOverview` /
    `useFinanceScreen`)
  - `804fe583` B — ledger `useTransactionLedger(filters)` + editor mutations
    (deleted `useFinanceTransactions` / `useTransactionsScreenData`;
    `TransactionsScreen` thin consumer)
  - `45c4c779` C — month-detail `useMonthDetail(monthKey)` + `/finance/summary`
    (deleted `useMonthlySummary` / `useMonthlySummaries`)
  Gate green at each sub-batch: tsc 0, lint clean (2 pre-existing warnings),
  vitest 12 failed / 1972 passed (1984) — 8 failing files = baseline, 0 new
  (slice-01 removed 2 baseline-failing files: `useFinanceScreenData` +
  `useTransactions` now pass), axe 14/14 runs 0 violations. Final hook surface:
  `useFinanceDashboard`, `useFinanceAccountsData`, `useFinancePlanningData`,
  `useTransactionLedger`, `useMonthDetail` + kept `useTransactions` /
   `usePaginatedTransactions` / `useMonthlyPlanning` / `useTransactionForm`.
   Deviations recorded in `finance/01-finance-core.md` §Deviations.
   Slice 02 finance-entities DONE on `frontend-rebuild-fitness`:
   - `37ef91aa` A — accounts `useAccountsView()` (composes
     `useFinanceDashboard` + `useOpenBillingCycles` + `useBillingCycleRepair`;
     `AccountsScreen` thin consumer; `OverviewScreen` credit stat →
     `summary.creditExpense`)
   - `c1e1a469` B — recurrings `useRecurringsView(year?)` (composes
     `useRecurringStatus` + `useSyncBudgetWithRecurrings` + year-grid /
     goal-recurring / loan-projection reads; deleted `useRecurringYearGrid` /
     `useSavingsGoalRecurrings` / `useFinanceLoansSummary`)
    - `f8e2c95a` C — budget `useBudgetView(budgetId, monthKey, year?)` (composes
      tree + year-grid + rules/categories + planning + ensure-default side
      effect; `BudgetScreen` thin consumer) + merged rule form (one
      `useBudgetRuleForm(pillar, options?)` for create + edit; deleted
      `useEditBudgetRuleForm`; `usePillarBubbleView` retired from the barrel —
      dead read, file kept for shared types + test pin)
    - `3db0b851` D — categories `useCategoriesView()` (composes
      `useFinancePlanningData` + `useBudgetScreenData` + `useMonthDetail` →
      tree w/ budget-vs-actual; `CategoriesScreen` thin consumer + mobile
      search) + stores `useStoresView()` (list w/ spend per store +
      store-detail hour-analysis section `StoreDetailSection`; the Q3
      `spending-by-hour-store` route + view + `useSpendingByHourStore` dropped;
      pure `spendingByHourStore.ts` builder kept + reused; `spendingByHourStore.test.ts`
      kept — deviation)
    Gate green at each sub-batch: tsc 0, lint clean (2 pre-existing warnings),
    vitest 12 failed / 1972 passed (1984) — 8 failing files = baseline, 0 new,
    axe 14/14 runs 0 violations. Final finance sweep after D: full gate green
    (same numbers; dropped route absent from gate set, no gate route 404s);
    per-entity invalidation hand-verified for all 8 collapsed hooks — table in
    `finance/02-finance-entities.md` §Final finance sweep. Deviations recorded
    in `finance/02-finance-entities.md` §Deviations.
- [ ] Home/Activity — not started
- [ ] Social/Settings — not started
- [ ] Hogar shell + final nav/axe sweep — not started

## In progress

Finance slice 02 (finance-entities) DONE — all sub-batches A–D:
`37ef91aa`, `c1e1a469`, `f8e2c95a`, `3db0b851`. Slice 01 (finance-core) DONE
(`8d3272a5`, `804fe583`, `45c4c779`). Final finance sweep complete: full gate
green (tsc 0; lint clean, 2 pre-existing warnings; vitest 12 failed / 1972
passed (1984) = 8 baseline files, 0 new; axe 14/14 runs 0 violations) +
per-entity invalidation hand-verified for all collapsed hooks (summary table
in `finance/02-finance-entities.md` §Final finance sweep: each collapsed hook
keeps narrow per-table `useWriteCount`/`useSwipeableTab` scopes — e.g.
`useStoresView`: store list `finance_stores+share_grants`, spend projection
`finance_transactions+finance_stores+share_grants`; a single store write
refetches only the list + projection, a single tx write only the projection).

Next: Finance slice 03 (finance-loans-wealth-config) —
`finance/03-finance-loans-wealth-config.md`. Single next action for a cold
session:
1. Read `finance/00-index.md` (binding conditions 1–3),
   `finance/03-finance-loans-wealth-config.md` (sub-batches + hook verdicts +
   §Deviations), and this STATE file.
2. Baseline is already captured (`finance/baseline.txt`; live failing set is 8
   files — the gate diffs against it, no re-capture needed).
3. Implement the slice-03 sub-batches in the task doc's order (loans list +
   detail → wealth → configuration), running
   `node scripts/rebuild-gate.mjs finance --axe` after EACH sub-batch (tsc 0;
   lint 0 errors; vitest no new failure vs baseline; axe 7 routes ×
   modern/modern-dark = 14 runs, 0 violations). Honor the binding Finance
   conditions: pure domain modules (`wealthAccounting.ts`,
   `wealthAllocationPriority.ts`, `annualProvisioning.ts`, `reserveLedger.ts`,
   `installmentGroups.ts`, …) are adapters-only, never rewrite the math;
   per-entity write-counter invalidation preserved (narrow scopes; a
   full-screen refetch on a single-entity write fails review); NO new derived
   tables/triggers/columns/migrations, no Convex changes. Record deviations +
   sub-batch commit hashes in the slice file, then update this STATE file.

Foundation review gate (before Fitness work starts): an independent review
note must be recorded here — review the Foundation diff on
`frontend-rebuild-foundation` against `foundation/01-foundation.md` (gates
all green; deviations recorded in the spec's "Deviations" section:
ThemeSelector picker-ink + OvalFrame interior, both driven by the
`/settings/user` axe gate).
