# Finance monthly planning — final review 3

**Verdict: FAIL**

Reviewed the current working tree and the full monthly-planning feature state
against:

- [`finance-budget-month-calendar`](../tasks/finance-budget-month-calendar.md)
- [`finance-account-monthly-funding`](../tasks/finance-account-monthly-funding.md)
- [`finance-month-planning-views`](../designs/finance-month-planning-views.md)
- [ADR-03](../decisions/ADR-03-finance-monthly-planning-projection.md)
- [`finance-month-planning-review`](finance-month-planning-review.md)
- [`finance-month-planning-final-review`](finance-month-planning-final-review.md)
- [`finance-month-planning-final-review-2`](finance-month-planning-final-review-2.md)

No application code was modified and no commit was created during this review.

## Blockers

### 1. Weekend-adjusted recurring payments can disappear across month boundaries

`domains/finance/hooks/useMonthlyPlanning.ts:35-44` expands occurrences for
the selected month, applies `nextBusinessDay`/`previousBusinessDay`, and then
keeps only effective dates whose keys still start with the selected month.
This loses valid occurrences when the adjustment crosses a month boundary:

- a recurring scheduled for Saturday 31 August with `next` moves to 1
  September and is filtered out of August;
- September expansion does not include the August scheduled occurrence, so it
  is absent from September too.

The same problem occurs in the reverse direction with `previous`. This violates
the requirement that every planned item appear on its effective date and can
understate both the calendar and account-funding totals. The month occurrence
API/projection must define and preserve the cross-month effective occurrence,
then tests must cover both directions.

## Verified latest fixes

- `useMonthlyPlanning` derives `activeBudgetId` from the active budget, embeds
  it in the runtime key, and passes that same ID to
  `budgetRepository.getById(activeBudgetId)`. It no longer calls
  `budgetRepository.getActive(userId)` inside the loader.
- `i18n/es.ts` and `i18n/en.ts` use distinct source markers (`R`, `L`, `B`)
  for recurring, loan, and budgeted items.
- Calendar day accessibility labels include localized source names, and
  payment detail labels include the localized source kind.
- Non-occurring recurrings are skipped; linked loan/recurring relationships
  are checked in both directions; canonical budget-rule projection uses
  `computePlannedForRule`.
- Dashboard day navigation, date selection, and day-expense cards remain
  present; the `Mes` action opens the monthly calendar modal using the current
  month context.
- Calendar cells are themed, dashboard labels are localized, funding uses
  `max(0, monthlyRequired - currentBalance)`, and unallocated costs remain
  visible.
- No `SortableList.tsx` contamination is present in the current diff.

## Significant gaps

- `domains/finance/hooks/useMonthlyPlanning.test.ts` is a source-contract
  test, not an executable loader test. It does not prove that switching active
  budgets keeps the keyed identity and loaded rules paired. The required
  active-budget switching test remains absent.
- The focused feature tests do not exercise weekend month-boundary behavior,
  canonical budget-rule projection through the hook, orphan-loan fallback, or
  rendered source-aware accessibility output. The source checks verify strings
  but cannot catch projection regressions.
- The compact visual markers are now distinct but still opaque without a
  visible legend; full source names are available in selected-day details and
  accessibility labels.

## Validation

- Focused monthly-planning/UI tests: **PASS**, 10 tests.
- `npm run lint`: **PASS**.
- `npm run check-domains`: **PASS**.
- `npm run check-sync`: **PASS**.
- `git diff --check`: **PASS**.
- Full suite: **FAIL**, 1,530 passed and 13 unrelated pre-existing contract
  failures (transactions/runtime, loan detail, workout date picker, migration,
  and skeleton contracts).
- `npx tsc --noEmit`: **FAIL**, with existing errors in unrelated finance,
  repository, fitness, sync, AI, and route-contract files; no diagnostic was
  reported in the monthly-planning utility, views, or hook.

The implementation should not be accepted until the cross-month weekend
projection is corrected and covered by an executable test. The two blockers
from final review 2 are fixed.
