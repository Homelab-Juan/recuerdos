# Finance monthly planning review

**Verdict: FAIL**

Reviewed commits `4eb5a3dc` and `15976ca7` against their parents, the current
worktree, the two task contracts, the shared design, and ADR-03. The worktree
was clean before this review. No application code was changed.

## Blockers

- `domains/finance/hooks/useMonthlyPlanning.ts:29-35` +
  `domains/finance/utils/monthlyPlanning.ts:57-62`: an active recurring with
  no occurrence in the selected month is emitted as an undated item because an
  empty `dayKeys` array is converted to `[undefined]`. A yearly January bill
  therefore appears as an undated August bill and is included in monthly
  funding every month. Only undated budget rules should be surfaced. Skip a
  recurring source when it has no occurrence in the selected month.

- `domains/finance/hooks/useMonthlyPlanning.ts:25-40`: loan deduplication only
  tracks `recurring.loanId`, then compares `loan.recurringId` against that set
  of loan IDs. A legacy/link-shaped pair where the loan points to the recurring
  via `recurringId` but the recurring has no `loanId` is counted twice. Track
  both recurring IDs and loan IDs (or normalize the relationship once) before
  applying the approved canonical-recurring rule. There is no focused test for
  either linked-loan shape.

- `domains/finance/components/dashboard/FinanceDatePicker.tsx:7-75`,
  `domains/finance/hooks/useFinanceOverview.ts:8-65`, and
  `domains/finance/screens/OverviewScreen.tsx:68-74,144-146,179-182`: the
  feature commit replaces the existing day-level dashboard date picker and
  removes the selected-day/today expense card, while adding year navigation.
  The requested change only requires opening the calendar from `Mes`; the task
  contract says to reuse the existing dashboard month context. This is scope
  creep and changes existing user-visible behavior. Restore the existing date
  picker/overview behavior and add the modal trigger without deleting the
  selected-day functionality.

- `shared/ui/components/SortableList.tsx:117-124`: commit `4eb5a3dc` includes a
  general sortable-list animation change unrelated to either finance task.
  It contaminates the task commit and must be reverted or split out before
  acceptance.

## Significant gaps

- `domains/finance/utils/monthlyPlanning.test.ts:1-31` covers only three pure
  cases. It does not cover month-end/leap-year/clamping, recurring schedules
  with no occurrence, inactive/completed sources, linked-loan deduplication,
  orphan-loan fallback, accounts with no costs, or the required source and
  rounding cases. The current tests cannot catch the blockers above.

- `domains/finance/components/budget/BudgetCalendarView.tsx:18-22,26-37`
  renders no source-kind or day/item accessibility labels. The task/design
  require source identification and accessibility labels; `accessibilityRole="summary"`
  on the root does not make individual days and planned items accessible.

- `domains/finance/components/budget/MonthlyFundingView.tsx:15-16` has no
  accessibility labels for account rows or their three monetary values, and
  `domains/finance/screens/BudgetScreen.tsx:303-305` renders the same empty
  state for a loading failure because `monthlyPlanning.error` is ignored.
  Add an error state and accessible row/value descriptions.

- `domains/finance/hooks/useMonthlyPlanning.ts:12-13,56` has the required
  invalidation scopes, but its runtime key is only user + month, not active
  budget. The loader chooses the active budget at execution time. This relies
  on invalidation timing rather than making the cache identity match the
  design's `(userId, monthKey, activeBudgetId)` projection and can expose a
  stale budget projection during switching. Include the active budget identity
  in the key or move active-budget resolution into the hook's keyed input.

- No UI contract tests or hook tests were added for the modal trigger, funding
  mode, local-first reads, runtime scopes, responsive rendering, or error
  behavior. The only focused feature test run was the three-case pure utility
  test, which passed (`3/3`).

## Checks run

- Focused monthly-planning test: PASS, 3 tests.
- `npm run lint`: PASS; Expo lint and domain-boundary check passed.
- `npm run check-domains`: PASS.
- `npm run check-sync`: PASS; no `_creationTime` tables found.
- `npx tsc --noEmit`: FAIL, with existing errors in finance and unrelated
  modules; no reported error was in the newly added planning components or
  utility. The failure means repository-wide typecheck acceptance is not met.
- Existing `useFinanceOverview` contract test: PASS, 3 tests. This does not
  validate preservation of the removed day-level behavior.

## Exact changed files in the reviewed task range

Application/task files:

- `domains/finance/components/budget/BudgetCalendarView.tsx`
- `domains/finance/components/budget/MonthlyFundingView.tsx`
- `domains/finance/components/dashboard/FinanceDatePicker.tsx`
- `domains/finance/components/index.ts`
- `domains/finance/hooks/index.ts`
- `domains/finance/hooks/useBudgetViewMode.ts`
- `domains/finance/hooks/useFinanceOverview.ts`
- `domains/finance/hooks/useMonthlyPlanning.ts`
- `domains/finance/screens/BudgetScreen.tsx`
- `domains/finance/screens/OverviewScreen.tsx`
- `domains/finance/utils/monthlyPlanning.test.ts`
- `domains/finance/utils/monthlyPlanning.ts`
- `i18n/en.ts`
- `i18n/es.ts`
- `lib/repositories/finance/recurringRepository.ts`

Unrelated contamination:

- `shared/ui/components/SortableList.tsx`

Coordination/documentation files also changed in the commit range:

- `docs/refactor-state.md`
- `docs/tasks/INDEX.md`
- `docs/tasks/finance-account-monthly-funding.md`
- `docs/tasks/finance-budget-month-calendar.md`

The current worktree has no additional uncommitted changes, so the previously
mentioned `FinanceDatePicker.tsx` and `useFinanceOverview.ts` changes are now
committed task-range changes rather than separate dirty-worktree changes.

