# finance-manual-recurring-goal

Status: in-progress

## Scope

Add a manual recurring expense cadence for irregular planned purchases. A
manual recurring item is never auto-created by the scheduler; it is surfaced
as dispatchable today in the pending-payments flow. Manual items are eligible
for an expense-saving goal whose deadline the user can set independently (for
example, November).

## Acceptance

- `manual` is accepted by local types, Convex validation, sync schema, and
  recurrence/budget helpers without creating automatic occurrences.
- The recurring form offers a localized Manual frequency and hides calendar
  fields that do not apply.
- Manual items can be dispatched from the existing pending-payments flow.
- Manual items can be selected when creating an expense-saving goal; the goal
  form remains responsible for choosing the deadline.
- Focused tests cover manual recurrence and the eligible-goal behavior.
