# finance-budget-month-calendar

Status: completed
Owner: Orchestrator → Planner → Builder → Reviewer
Dependencies: none

## Goal

Add a reusable month-calendar modal opened from the Finance Dashboard’s `Mes` section. For the selected month, show planned dated items: active monthly/recurring payments, loan installments, and budgeted planned amounts the user has intentionally configured.

## Scope

- Reuse the existing Finance Dashboard month context and local-first repository/hook chain.
- Define one normalized calendar-item model for recurring items, loans, and budget rules, including date, amount, label, account/category context, and source kind.
- Resolve collisions and month-end day handling consistently with existing recurring schedule logic.
- Add responsive calendar UI, empty/loading states, accessibility labels, and both Spanish and English translations.
- Add focused pure calculation/source-contract tests; preserve domain boundaries and theming rules.

## Decisions required from Planner/Designer

- Whether the modal opens from the whole `Mes` card or only the monthly summary content; default recommendation is the whole section/card with an explicit accessibility label.
- Exact inclusion semantics for budget rules that have no specific day; do not invent dates silently—surface them as undated/planned or define a documented fallback.
- How loan schedules and recurring records are deduplicated when a loan already creates a recurring entry.
- Whether selecting a day opens existing transaction/planning UI or is read-only in the first slice.

## Approved product decisions (2026-08-29)

- Budget rules without a payment day appear in a separate “undated planned items” section; they are never assigned an arbitrary date.
- Loan-linked recurring entries are canonical; direct loan projection is only the fallback for legacy loans without a recurring record.
- Calendar day selection is read-only in the first slice.
- Calendar and account funding must consume one shared normalized planned-item calculation.

## Planner findings (2026-08-29)

- Extend `useBudgetViewMode` with `calendar`; add the button/branch in `BudgetScreen` and a new `BudgetCalendarView` plus `useBudgetCalendar`.
- Reuse or extract recurring month-occurrence logic and loan payment-day logic; do not duplicate schedule semantics.
- Loan creation already creates a linked recurring, so deduplicate by `loanId`/linked IDs. Legacy orphan loans need an explicit fallback.
- Budget rules generally lack a day; represent them as undated unless a documented scheduling policy is approved.
- Keep all reads local-first and user/month/active-budget scoped with invalidation for budget rules, recurrings, loans/rate periods, accounts, categories, and grants.

## Blocker (2026-08-29)

Builder delegation hit the platform usage limit after creating only partial
shared planning files. No calendar modal, dashboard integration, tests, or
review exists. Resume with a fresh builder when delegation is available; first
audit `domains/finance/utils/monthlyPlanning.ts` and
`domains/finance/hooks/useMonthlyPlanning.ts` before extending them.

## Review failure (2026-08-29)

Review: [`finance-month-planning-review`](../reviews/finance-month-planning-review.md).
The implementation failed because non-occurring recurrings were counted as
undated, linked-loan deduplication was incomplete, existing dashboard day
behavior was removed, unrelated `SortableList` work was included, and required
UI/error/accessibility/test coverage was missing.

Final review also found that budget rules bypass canonical frequency/yearly/
goal projection, `SortableList` contamination remains, and new UI contains
hardcoded color/text plus incomplete accessibility and active-budget coverage.
Review: [`finance-month-planning-final-review`](../reviews/finance-month-planning-final-review.md).

## Acceptance criteria

- User can open the calendar from Dashboard `Mes` and navigate the selected month.
- Every included planned item appears on the correct day with source identification and amount.
- Loan/recurring duplicates are not double-counted.
- Calendar modal works on compact and wide layouts, follows `useTheme`, and has i18n in `i18n/es.ts` and `i18n/en.ts`.
- Focused tests cover month boundaries, last-day schedules, deduplication, and empty months.

## Completion evidence

- Commit: `baddb1c8`
- Final review: [`finance-month-planning-final-review-5`](../reviews/finance-month-planning-final-review-5.md) — PASS.

## Expected files

Planner must confirm exact paths. Likely areas: `domains/finance/screens/OverviewScreen.tsx`, `domains/finance/components/dashboard/`, a reusable planning/calendar component and hook, finance planning repositories/utils, locale files, and co-located tests.
