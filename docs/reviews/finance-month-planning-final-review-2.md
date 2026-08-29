# Finance monthly planning — independent final review 2

**Verdict: FAIL**

Reviewed the current uncommitted diff against:

- [`finance-budget-month-calendar`](../tasks/finance-budget-month-calendar.md)
- [`finance-account-monthly-funding`](../tasks/finance-account-monthly-funding.md)
- [`finance-month-planning-views`](../designs/finance-month-planning-views.md)
- [ADR-03](../decisions/ADR-03-finance-monthly-planning-projection.md)
- [`finance-month-planning-review`](finance-month-planning-review.md)
- [`finance-month-planning-final-review`](finance-month-planning-final-review.md)

No application code was modified and no commit was created during this review.

## Blockers

### 1. Active-budget runtime identity is not the loader input

`domains/finance/hooks/useMonthlyPlanning.ts` includes `activeBudget?._id` in
the runtime key, but the query loader independently calls
`budgetRepository.getActive(userId)` and uses that result to load rules. The
budget identity represented by the key is therefore not passed into or
validated by the loader. During an active-budget change, the hook can cache a
projection under the previous key while the loader reads the newly active
budget (or vice versa), which violates the design requirement that the
projection identity and source inputs are `(userId, monthKey, activeBudgetId)`.

Fix by making the keyed budget ID the loader input and loading rules for that
specific budget, or by resolving and validating the active budget inside the
same keyed read. Add an executable test that switches active budgets and
asserts that the rules and runtime identity remain paired.

### 2. Calendar source identification is ambiguous and incomplete for accessibility

`domains/finance/components/budget/BudgetCalendarView.tsx` displays localized
marker strings, but `i18n/es.ts` maps both `monthly_source_marker_loan` and
`monthly_source_marker_budgetRule` to `P`. More importantly,
`monthly_day_summary` contains only the day, payment count, and total; it does
not identify which source kinds are present. A screen-reader user cannot get
the source identification required by the calendar contract, and the compact
visual markers do not distinguish loan from budgeted items in Spanish.

Use distinct localized marker/label values and include the localized source
names (or an equivalent source summary) in each day’s accessibility label.
Add an executable contract/unit assertion for a day containing recurring,
loan, and budget-rule items.

## Verified fixes

- Budget rules now call canonical `computePlannedForRule`, including the
  existing goal/yearly/frequency path.
- `SortableList.tsx` is absent from the current diff.
- Calendar borders and dashboard labels use theme/i18n values.
- Dashboard day selection, day navigation, and day-expense cards are present;
  the `Mes` action opens the calendar modal using the existing month context.
- The compact calendar has day totals, payment counts, source markers, and
  readable selected-day/undated details.
- Non-occurring recurring sources are skipped.
- Loan deduplication covers both linked-ID directions and has focused tests.
- The planning key includes user, month, and budget identity.
- Local-first source scopes include goals, recurrings, loans/rate periods,
  accounts/balances, transactions, budgets/rules, and grants.
- Funding uses current-balance arithmetic and exposes error states in both
  dashboard modal and Budget funding mode.

## Test and validation results

- Focused monthly-planning/UI tests: **PASS**, 10 tests.
- `npm run lint`: **PASS**.
- `npm run check-domains`: **PASS**.
- `npm run check-sync`: **PASS**.
- `git diff --check`: **PASS**.
- `npx tsc --noEmit`: **FAIL**, with existing errors in unrelated/current
  baseline files including tab-route contracts, finance screen data,
  repositories, fitness, sync, and AI drivers. No diagnostic was reported in
  the monthly-planning utility, views, or hook.

The focused tests are primarily source-contract tests and do not yet provide
executable coverage for the two blockers above, active-budget switching, or
source-aware accessibility output.

