# finance-manual-recurring-goal

Status: completed

## Scope

Add a manual recurring expense cadence for irregular planned purchases. A
manual recurring item is never auto-created by the scheduler; it is surfaced
in the transactions view under a dedicated "Pagos manuales" collapsible section
without date stamps, allowing on-demand dispatch as a standard transaction.
Manual items are eligible for an expense-saving goal whose deadline the user
can set independently.

## Acceptance

- `manual` is accepted by local types, Convex validation, sync schema, and
  recurrence/budget helpers without creating automatic occurrences.
- The recurring form offers a localized Manual frequency and hides calendar
  fields that do not apply.
- Manual items appear in the transactions view under a dedicated "Pagos manuales"
  section without dates, and are excluded from the scheduled ("movimientos programados") section.
- Tapping a manual item opens the standard transaction form prefilled with the
  template values and today's date.
- Manual items can be selected when creating an expense-saving goal; the goal
  form remains responsible for choosing the deadline.
- Focused tests cover manual recurrence, listManual, and eligible-goal behavior.

