# Finance monthly planning final review 4

**Verdict: FAIL**

Reviewed the current uncommitted monthly-planning worktree after the
weekend-boundary repair against:

- `docs/tasks/finance-budget-month-calendar.md`
- `docs/tasks/finance-account-monthly-funding.md`
- `docs/designs/finance-month-planning-views.md`
- `docs/decisions/ADR-03-finance-monthly-planning-projection.md`
- the prior reviews `finance-month-planning-review.md`,
  `finance-month-planning-final-review.md`,
  `finance-month-planning-final-review-2.md`, and
  `finance-month-planning-final-review-3.md`

No application code was modified and no commit was created during this
review. Only this review document was added.

## Blocking finding

- `domains/finance/hooks/useMonthlyPlanning.ts:56` calls `formatDayKey(...)`
  when emitting the orphan-loan fallback, but the hook neither imports nor
  defines that function. The function exists in
  `domains/finance/utils/monthlyPlanning.ts:111`, but is not referenced through
  the imported utility list. `npx tsc --noEmit` reports the new task-specific
  error:

  ```text
  domains/finance/hooks/useMonthlyPlanning.ts(56,200): error TS2304:
  Cannot find name 'formatDayKey'.
  ```

  This makes the legacy/orphan-loan path uncompilable and prevents acceptance.

## Verified behavior

- Canonical budget projection is used: `computePlannedForRule` is called from
  `useMonthlyPlanning.ts:64`, including fixed/yearly/interval and goal rule
  semantics. Rules without a date remain undated; no arbitrary day is added.
- Recurring effective dates use the exported repository
  `getDueDatesInMonth` and the boundary-aware
  `getEffectiveRecurringDayKeys`. The focused tests cover forward and
  backward weekend crossings and no-occurrence months.
- Loan-linked recurring rows are filtered in both relationship directions via
  `isLoanCoveredByRecurring`; orphan loans use the direct installment fallback.
- The dashboard `Mes` section opens the calendar `Sheet`, and the dashboard
  day-level picker/selected-day expense behavior remains present in the
  current `OverviewScreen`/`useFinanceOverview` changes.
- Calendar cells show a day total, payment count, source markers, and a
  readable selected-day detail list. Undated items are separate.
- Funding uses `max(0, monthlyRequired - currentBalance)` in
  `monthlyPlanning.ts:100`, includes zero-cost accounts, and exposes
  unallocated costs separately.
- The active budget ID is present in the runtime key and used to load the
  budget/rules in `useMonthlyPlanning.ts:15-26`.
- Local-first scopes include budgets, rules, goals, recurring, loans/rate
  periods, accounts/balances, transactions, and grants. Screens use hooks and
  error states call `resolveErrorMessage`.
- Theme hooks, localized labels, accessibility roles/labels, and responsive
  branches are present in the new views. No `SortableList` file is in the
  current changed-file list.

## Validation evidence

- Focused monthly-planning/UI tests: **12 passed** across 4 files.
- `npm run lint`: **passed**.
- `npm run check-domains`: **passed**.
- `npm run check-sync`: **passed**.
- `git diff --check`: **passed**.
- Full suite: **1532 passed, 13 failed** across 178 files. The failures are
  existing unrelated baseline failures in transaction-time, loan-detail,
  post-write/invalidation/transactions contracts, workouts day picker,
  sync-log migration, and skeleton tests. Monthly-planning tests passed.
- `npx tsc --noEmit`: **failed** with the new `useMonthlyPlanning.ts:56`
  error above plus the project's existing unrelated baseline errors.

## Required follow-up

Import `formatDayKey` from the monthly-planning utility (or call it through an
existing imported namespace), then rerun this review's focused tests, full
typecheck, and the standard validation commands. Do not accept or commit until
the task-specific TypeScript error is gone.

