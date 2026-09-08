# Finance monthly planning — final review

**Verdict: FAIL**

Reviewed the current uncommitted diff against:

- [`finance-budget-month-calendar`](../tasks/finance-budget-month-calendar.md)
- [`finance-account-monthly-funding`](../tasks/finance-account-monthly-funding.md)
- [`finance-month-planning-views`](../designs/finance-month-planning-views.md)
- [ADR-03](../decisions/ADR-03-finance-monthly-planning-projection.md)
- [`finance-month-planning-review`](finance-month-planning-review.md)

No application code was modified and no commit was created during this review.

## Blockers

- `domains/finance/hooks/useMonthlyPlanning.ts:59-64`: budget rules are
  included with their raw `rule.amount` for every selected month except the
  narrow `one_month`/`fixed.monthKey` cases. This bypasses the existing
  `computePlannedForRule()` semantics: yearly rules should only contribute in
  their configured month, interval/frequency rules need monthly projection,
  and goal rules need goal contribution calculation. The funding total and
  calendar therefore can overstate or misstate planned costs. Use the
  canonical budget-engine projection or add equivalent pure coverage before
  accepting the feature.

- `shared/ui/components/SortableList.tsx:117-120`: the diff still contains an
  unrelated animation change (`withSpring` for all inactive rows). It is not
  part of either finance task and must be reverted or split out before this
  work can be accepted.

- `domains/finance/components/budget/BudgetCalendarView.tsx:45`: the new
  `detailRow` style hardcodes `borderBottomColor: '#0002'`, violating the
  project theme rule. Use a theme token/derived color instead.

## Significant gaps

- `domains/finance/components/dashboard/FinanceDatePicker.tsx:39-45` and
  `domains/finance/screens/OverviewScreen.tsx:190`: new or changed
  user-facing accessibility/display strings (`Mes anterior`, `Día anterior`,
  `Día siguiente`, `Mes siguiente`, `Elegir fecha`, and `GASTOS DEL DÍA`) are
  hardcoded instead of using both locale files. This fails the i18n contract
  and makes the restored dashboard behavior incomplete in English.

- `domains/finance/components/budget/BudgetCalendarView.tsx:30-40` has
  compact day totals, payment counts, source markers, selected-day details,
  and the separate undated section. The visual direction is substantially
  improved and avoids cramming full payment names into cells. However, source
  markers are only opaque `R`/`P`/`B` symbols and the day accessibility label
  does not identify the source kinds; add localized source meaning to the
  accessible description.

- `domains/finance/components/budget/MonthlyFundingView.tsx:15-16` has an
  accessible account-row summary and shows current balance, monthly required,
  transfer needed, zero-cost accounts, and unallocated costs. The arithmetic
  in `monthlyPlanning.ts:88-90` correctly implements
  `max(0, monthlyRequired - currentBalance)`, including negative balances.
  This part matches ADR-03, subject to correcting the budget-rule inputs above.

- The active budget identity is present in the runtime key at
  `domains/finance/hooks/useMonthlyPlanning.ts:15-16`, and the hook uses local
  repositories plus the required source scopes. The loader still resolves the
  active budget independently at `:20-25`; add a keyed-input consistency test
  or pass the keyed budget identity into the loader so budget switching cannot
  race into a mismatched snapshot.

- The focused tests cover strict empty-month recurring filtering and both
  tested loan-link directions, but the suite still lacks executable coverage
  for canonical budget-rule frequency/goal projection, month-end/leap-year
  recurring expansion through the hook, orphan-loan fallback, source-aware
  accessibility, and error rendering in the new views. The current contract
  tests pass but mostly assert source strings.

## Preserved dashboard behavior

`OverviewScreen` still renders the day-level values (`todayExpenses` and
`selectedDayExpenses`) and the date picker supports day navigation/date
selection. The `Mes` header opens a modal using the existing month context;
the modal includes loading, localized error rendering, and empty states. This
correctly addresses the prior review’s dashboard-regression blocker.

## Checks

- Focused monthly-planning/UI tests: **PASS**, 10 tests.
- `npm run lint`: **PASS**.
- `npm run check-domains`: **PASS**.
- `npm run check-sync`: **PASS**.
- `git diff --check`: **PASS**.
- Full suite: **FAIL**, 1,530 passed and 13 failed. Failures are in unrelated
  existing/dirty-worktree areas, including transaction/runtime contracts,
  workout date-picker contracts, database migration contracts, and skeleton
  contracts.
- `npx tsc --noEmit`: **FAIL**, with existing errors across unrelated finance,
  repository, fitness, sync, and AI files; no reported diagnostic was in the
  monthly-planning files.

## Required follow-up

1. Revert/split the `SortableList.tsx` change.
2. Project budget rules through the canonical budget-engine semantics and add
   tests for yearly, interval, and goal rules.
3. Replace hardcoded dashboard labels with locale keys and replace the
   hardcoded calendar border color with a theme-derived token.
4. Add executable tests for source-aware accessibility and active-budget
   switching consistency, then rerun the focused and repository checks.
