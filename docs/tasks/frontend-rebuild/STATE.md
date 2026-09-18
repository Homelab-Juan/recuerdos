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
- [ ] Home/Activity — not started
- [ ] Social/Settings — not started
- [ ] Hogar shell + final nav/axe sweep — not started

## In progress

Nothing in progress — Finance slice 01 (finance-core) is DONE (commits
`8d3272a5`, `804fe583`, `45c4c779`; gates green, 0 new failures).

Next: Finance slice 02 — `finance/02-finance-entities.md`, on branch
`frontend-rebuild-fitness` (cumulative rebuild line; never merged, never
pushed). Single next action for a cold session:
1. Read `finance/00-index.md` (binding conditions 1–3),
   `finance/02-finance-entities.md`, and this STATE file.
2. Baseline is already captured (`finance/baseline.txt`, 15 failed / 10 files
   pre-slice-01; after slice 01 the live failing set is 8 files — the gate
   diffs against baseline.txt, so no re-capture needed).
3. Implement slice-02 sub-batches per the task doc, each followed by
   `node scripts/rebuild-gate.mjs finance --axe` (tsc + lint + vitest-diff +
   7 gate routes × modern/modern-dark, 0 violations). Honor the two binding
   Finance conditions: pure domain modules are adapters-only; per-entity
   write-counter invalidation preserved.

Foundation review gate (before Fitness work starts): an independent review
note must be recorded here — review the Foundation diff on
`frontend-rebuild-foundation` against `foundation/01-foundation.md` (gates
all green; deviations recorded in the spec's "Deviations" section:
ThemeSelector picker-ink + OvalFrame interior, both driven by the
`/settings/user` axe gate).
