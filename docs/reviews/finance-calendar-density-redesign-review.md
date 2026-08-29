# Finance calendar density redesign review

Status: FAIL

## Blocking finding

- `domains/finance/components/budget/BudgetCalendarView.tsx:48,55`: the compact branch renders days in a vertical list but each day still uses `width: '14.2857%'` from `styles.cell`, so mobile cells remain roughly one-seventh of the available width and the supposedly readable summary can still be cramped. Add a compact cell style with full width (or a compact-specific layout) and cover it with a responsive contract assertion.

## Review coverage

- Calendar cells no longer render payment names or `numberOfLines` truncation; they show one expense total, localized payment count, and deduplicated `R`/`L`/`B` source markers.
- Selected-day and undated sections render full labels, localized source names, amounts, and accessibility descriptions without a fixed-width detail column.
- Wide layout retains a seven-column grid; compact layout has the blocking width issue above.
- Theme colors come from `useTheme()`/`colors`; user-facing labels and source names are localized in both `i18n/es.ts` and `i18n/en.ts`.
- Empty days are disabled and labeled; populated days are selectable and summarize total/count/sources.
- The current application diff is scoped to the calendar component, its contract tests, translations, and task documentation. Existing planning/dashboard implementation files are unchanged.

## Validation

- Focused tests: PASS — 11 tests in `BudgetCalendarView.test.tsx` and `monthlyPlanning.test.ts`.
- Lint: PASS.
- Domain boundaries: PASS.
- Sync strategy check: PASS.
- `git diff --check`: PASS.

## Test gap

The UI tests are source-contract tests; they cover empty/single/multiple-day intent but do not render the component or assert actual layout widths. Add a compact-width assertion (and, if available, a rendered test) with the compact-cell fix.
