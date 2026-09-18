# Finance slice 1 of 3 — dashboard + transaction-ledger + month-detail

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.2 (rows: Dashboard,
Transactions, Summary), §5, §7. Index + binding conditions (1–4):
`finance/00-index.md`. Module map: `docs/architecture/finance.md`.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Scope rule: everything above SQLite is open; `finance_accounts`,
`finance_transactions`, `finance_monthly_summaries` (+ engine-owned derived
tables), the repositories under `lib/repositories/finance/`, the sync engine,
and the `lib/finance/*` pure modules are BELOW the line — adapter-only. No
Convex / sync changes.

## Current hooks in this slice (19 files, 00-index.md §slice-01)

`useFinanceDashboard`, `useDashboardData`, `useFinanceDashboardAsOf`,
`useFinanceOverview`, `useFinanceScreenData` (3 exports + prewarm jobs),
`useFinanceScreen`, `useMonthlySummary`, `useMonthlySummaries`,
`useMonthlyPlanning`, `useOpenBillingCycles`, `useTransactions`,
`useTransactionsScreenData`, `useFinanceTransactions`,
`usePaginatedTransactions`, `useSplitTransaction` / `useSplitChildren` /
`useSplitTransactionsFor`, `useTransactionForm`, `useTransferAllocation`,
`useReceiptExtraction`, `useGlobalCreate`.

Consumers today: `OverviewScreen` (dashboard, `index`),
`TransactionsScreen` (ledger), `MonthlySummaryView` (`summary` route),
`FinanceShell` (scope + create fab), `WealthScreen`/`RecurrentesScreen`
(pull `useTransactions` + `useMonthlyPlanning` — keep them working through
the slice).

## Hook verdicts (binding, plan §2.2) + resolution

- **Dashboard** `useFinanceDashboard` + `useDashboardData` +
  `useFinanceOverview` + `useFinanceOverviewData` → **REWRITE** into one
  `useFinanceDashboard(monthKey)`: `finance_monthly_summaries` + account
  balances + active recurrings (next due) + unread loan notifications.
  `useFinanceDashboardAsOf`/`useDashboardData` (internal chain) fold in.
- **Month detail** `useMonthlySummary` + `useMonthlySummaries` +
  `useFinanceScreenData` (accounts/planning parts move to slices 02/03) →
  **REWRITE** into `useMonthDetail(monthKey)` — reads the summary row first,
  transactions only on drill-down (credit-vs-cash split, category totals,
  loan payments, saving contributions from the summary json blobs).
- **Ledger** `usePaginatedTransactions` + `useTransactions` +
  `useTransactionsScreenData` + `useFinanceTransactions` → **REWRITE** into
  one paginated `useTransactionLedger(filters)` (account, category, store,
  day range, splits; `finance_split_items` on expand). `usePaginatedTransactions`
  may survive as the shared snapshot primitive inside it (fitness
  `useWorkoutList` pattern).
- **Editor/mutations** `useTransactionForm`, `useSplitTransaction`,
  `useSplitChildren`, `useSplitTransactionsFor`, `useTransferAllocation`,
  `useReceiptExtraction`, `useGlobalCreate` → form/mutation hooks per entity —
  **KEEP pattern, new impl** (narrow write-counter scopes per entity).
- **`useFinanceScreen`** → **DROP** candidate (barrel-only, no screen consumer;
  re-verify at implementation time).
- **Shared, stays**: `FinanceScopeProvider` / `useFinanceScope` (scope
  contract — deep links survive, §3), `createPlanningPrewarmJobs` +
  `useMonthlyPlanning` (planning read primitive shared with slice 02 — keep
  the prewarm jobs as-is).

## Tests that gate this (must not become NEW failures)

Baseline-failing finance files (must not GAIN new failures; see 00-index.md
condition 4): `useFinanceScreenData.test.ts`, `useTransactions.test.ts`,
`postWriteReloads.test.ts`, `transactionInvalidationScopes.test.ts`,
`convex/tests/transactionTime.test.ts` (untouched by this slice).
If the rewrites legitimately change a contract a source-grep test pins,
update that test and record it under Deviations.

- `useFinanceScreenData.test.ts`, `useTransactions.test.ts` (both
  baseline-failing — re-point at the new hook files; keep them failing-or
  passing exactly as the new contract warrants, never more).
- `useDashboardData.test.ts`, `useFinanceOverview.test.ts`,
  `usePaginatedTransactions.test.ts`, `useTransactionForm.test.ts`
  (re-point / keep green).
- `OverviewScreen.test.tsx`, `TransactionsScreen.test.tsx` (screen wiring).
- Pure `lib/finance/*` tests untouched (condition 1).

## Sub-batches (each independently shippable, gate after each)

### A — dashboard `useFinanceDashboard(monthKey)`
Collapse the four dashboard reads into one month-keyed query-hook over
`monthlySummaryRepository` / `dashboardRepository` / `accountRepository` /
`recurringRepository` / `loanRepository` (notifications); narrow
`useWriteCount`/`useSwipeableTab` scopes per entity kept. `OverviewScreen`
becomes a thin consumer; `FinanceShell` scope + `GlobalCreateFab` unchanged.
Desktop: full grid (stats + charts + lists). Mobile: balance hero + month
stats + shortcuts.

### B — ledger `useTransactionLedger(filters)` + editor mutations
Paginated ledger over `transactionRepository` with filters (account, category,
store, day range, splits); `finance_split_items` on expand; the editor keeps
`useTransactionForm` + split/transfer/receipt mutations with per-entity write
scopes. Desktop: dense table w/ inline filters. Mobile: list + bottom-sheet
filters, newest-first.

### C — month-detail `useMonthDetail(monthKey)` + wire `/finance/summary`
Summary row first, transactions only on drill-down. Wire `/finance/summary`
reachable from the dashboard (resolves orphan #1, NAVIGATION_IA_FINDINGS §2;
the final sweep re-audits). Desktop: full breakdown tables. Mobile: totals +
expandable sections. Delete the absorbed hook files; update
`finance/hooks/index.ts`.

## Gates (after EACH sub-batch)
`node scripts/rebuild-gate.mjs finance --axe`: tsc 0; lint 0 errors (2
pre-existing warnings OK); vitest — no new failure vs `finance/baseline.txt`
(captured once at batch start, 00-index.md); axe 7 routes × modern/modern-dark
= 14 runs, 0 violations.

## Deviations from plan (recorded here as they arise)

- `useFinanceScreen.ts` (shell orchestration hook, plan §2.2 verdict
  DELETE) was deleted in sub-batch A, not C: `FinanceShell` composes
  `useFinanceScope` directly and screens own their data hooks, so the
  shell-level hook had no remaining consumer.
- Pinned source-string test contracts for the deleted hooks were retargeted,
  not deleted, to the consolidated hooks that now carry the same
  invalidation guarantees (per test file):
  - `TransactionsScreen.test.ts` test 4: `useFinanceTransactions` →
    `useTransactionLedger(ledgerFilters)` (B).
  - `transactionInvalidationScopes.test.ts` test 2 (category write scope)
    retargeted `useFinanceScreenData.ts` → `useTransactionLedger.ts`; test 4
    retargeted the deleted `useTransactionsScreenData.ts` file →
    `useTransactionLedger.ts`, with the accounts/stores pin now asserting the
    scope arrays instead of the file-wide string (the ledger references the
    branded `Id<'finance_accounts'>` type in its filter type, while the
    accounts/stores reads stay owned by `useVisibleAccounts` / `useStores`) (B).
  - `postWriteReloads.test.ts` test 2 (transactions): `requestId` pin →
    `useQueryRuntime<TransactionRow[]>` in `useTransactions.ts` (A).
  - `useFinanceScreenData.test.ts` + `useTransactions.test.ts` (baseline
    failures) now pass; the file is green and out of the failing set.
- `useFinanceScreenData.ts` is now a 3-survivor file (planning prewarm jobs
  + accounts + planning data); `useFinanceAccountsData` reads its accounts
  payload from `useFinanceDashboard`, not a second full-dashboard call (A).

## Completion

- A — `8d3272a5` (gate PASS: 12 failed / 1972 passed, 8 failing files =
  baseline, 0 new; axe 14/14 PASS).
- B — `804fe583` (same gate, 0 new).
- C — `45c4c779` (same gate, 0 new).
