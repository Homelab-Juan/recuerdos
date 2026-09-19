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
    Slice 03 finance-loans-wealth-config DONE on `frontend-rebuild-fitness`:
    - `155ed23f` A — loans list (`LoansScreen` + `/finance/loans` route +
      nav chip) + `LoanDetailScreen` redesign (status hero + 3 tabs mobile /
      side-by-side ledger desktop, computed `LoanScheduleList`) over one
      `useLoanDetail(loanId)` (schedule + `setNextReviewDate` folded in;
      deleted `useLoanNotifications`)
    - `2113b31f` B — wealth: `useWealthManagement` + `useFinanceGoals`
      deleted → per-entity reads `useWealthGoals` / `useWealthFunds` /
      `useWealthInvestments` / `useWealthSavings` (narrow scopes, own
      query-runtime keys) + `useWealthOverview` composition (general-savings
      goal, totals, all mutations, 4 prewarm jobs) + `wealthGoalShared`
    - `3b4f6bf9` C — configuration: 4 `useShare*Modal` hooks deleted →
      ONE `useShareEntityModal({resourceType, entityId, visible})`
      (`ShareEntitySheet` single unconditional call); `useFinanceSetupStatus`
      slimmed to query-runtime
    Gate green at each sub-batch + final sweep: tsc 0; lint clean (2
    pre-existing warnings); vitest 9 failed / 1976 passed (1985) = 6 baseline
    files, 0 new (baseline tightening available: `postWriteReloads`,
    `useFinanceScreenData`, `useTransactions`, `LoanDetailScreen` now pass);
    axe 14/14 runs 0 violations. Per-entity invalidation hand-verified for
    all slice-03 hooks — table in `finance/03-finance-loans-wealth-config.md`
    §Final slice-03 sweep. Deviations recorded in the slice file
    §Deviations. Finance domain COMPLETE (slices 01–03).
- [x] Home/Activity — task: `home-activity/01-home-activity.md` — done
  2026-09-19 on `frontend-rebuild-fitness`:
  - `a30619fb` A — `useHomeData` thin aggregator (composes
    `useActivityOverview` + `useFinanceDashboard` + `useHealthHome`; direct
    `dashboardRepository` call + 8-table `useWriteCount` deleted;
    scope-isolation masking + `formatAmount`/`DomainCard` contract kept)
  - `a6a8d151` B — `healthSignal` derivation in `useHomeData` + `HomeScreen`
    cross-domain renditions (`HealthSignalLine` → `/health`,
    `LoanNotificationsLine` → `/finance/loans`, month-net total in
    `MonthSection`) + `home.health` / `home.loan_notifications` strings in
    `i18n/es.ts` + `i18n/en.ts` (`home-activity/baseline.txt` captured in
    this commit)
  Gate green at `a6a8d151`: tsc 0, lint clean (2 pre-existing warnings),
  vitest 9 failed / 1982 passed (1991) — same 6 files as captured baseline,
  0 new, axe 14/14 runs 0 violations. Final hook surface: `useHomeData`
  (thin aggregator: `finance` incl. `netMonthly` + `unreadLoanNotifications`,
  `health`, `activityCards` scope-masked, `healthSignal`, `hasFinanceData`,
  `scopeIsCurrent`, `formatAmount`; `DomainCard` type verbatim) +
  `useActivityOverview` (unchanged — already aligned to `useWorkoutDay(dayKey,
  false)` + `useHealthTimeline(null, { days: 60 })`; exercise + health
  today-cards with `href`s). Derived-only verified: no repository/Convex/
  `enqueueWrite` reads in `domains/home` (only negative test assertions).
  Deviations recorded in the task file.
- [x] Social/Settings — done (`1854cf80` A, `04cbcc29` B; docs: next commit)
  - `1854cf80` A — social hub responsive renditions (`SocialHubScreen`
    desktop two-column friends | pending via `useWideLayout` +
    `useResponsiveLayout`, `FriendsListCard` mobile summary first-3 +
    Ver-todo toggle, `social.friends_view_all/_less` in `i18n/es.ts` +
    `i18n/en.ts`; `useSocialHub`/`useFriends` untouched)
  - `04cbcc29` B — settings general-tab desktop two-column
    (profile/theme/secret | export/sync-logs/sign-out) in
    `SettingsScreen`; all 5 settings hooks + `useSocialHub` untouched,
    sync internals untouched, tokens/i18n audit clean
  Gate green at `04cbcc29`: tsc 0, lint clean (2 pre-existing warnings),
  vitest 9 failed / 1982 passed (1991) — same 6 files as captured
  `social-settings/baseline.txt`, 0 new, axe 14/14 runs 0 violations
  (incl. `/settings/user` both themes). Server-authoritative integrity
  verified: no new SQLite tables/repositories/`enqueueWrite`/`TABLE_MAP`
  entries, zero diff in `domains/social/hooks/`,
  `domains/settings/hooks/`, `convex/`. Open: `/social` axe blocked by
  the dev-only LogBox overlay surfacing the known stale
  `social/friendships:listFriends` backend error (C5 does NOT clear on
  current dev deploy — backend/dev-deployment fix, out of scope; see
  task-file Deviations §2). Baseline deviation: captured 9 failed / 6
  files, not the 15 / 10 the task file anticipated (§1).
- [ ] Hogar shell + final nav/axe sweep — not started

## In progress

SOCIAL/SETTINGS COMPLETE — sub-batches A (`1854cf80`) + B (`04cbcc29`)
done and gated. Final state: full gate green (tsc 0; lint clean, 2
pre-existing warnings; vitest 9 failed / 1982 passed (1991) = captured
6-file baseline, 0 new; axe 14/14 runs 0 violations).
Server-authoritative integrity verified (no SQLite tables/repositories/
`enqueueWrite`/`TABLE_MAP` entries; hooks + `convex/` untouched). One open
item: `/social` axe is blocked by the dev-only LogBox overlay surfacing
the stale `social/friendships:listFriends` backend error (C5 does NOT
clear on the current dev deploy — backend/dev-deployment fix, out of
scope; task-file Deviations §2).

Next: Hogar shell + final nav/axe sweep — implement
`docs/tasks/frontend-rebuild/hogar-shell/01-hogar-shell.md`. Hogar SHELL
ONLY per Q1: standard screen shell, nav/header/empty-state, zero tables,
no product design, no schema; PLUS the final sweep: nav orphan audit from
`docs/architecture/NAVIGATION_IA_FINDINGS.md` + retire/confirm orphan
routes + final axe sweep across ALL routes; depends on all other batches
being done. Single next action for a cold session:
1. Read `hogar-shell/01-hogar-shell.md` (+ this STATE file) for the
   sub-batches.
2. Gate `node scripts/rebuild-gate.mjs hogar-shell --capture` first, then
   `--axe` after each sub-batch. Same binding rules as Social/Settings:
   visual rebuild only; record deviations + sub-batch commit hashes in
   the task file, then update this STATE file.

Foundation review gate (before Fitness work starts): an independent review
note must be recorded here — review the Foundation diff on
`frontend-rebuild-foundation` against `foundation/01-foundation.md` (gates
all green; deviations recorded in the spec's "Deviations" section:
ThemeSelector picker-ink + OvalFrame interior, both driven by the
`/settings/user` axe gate).
