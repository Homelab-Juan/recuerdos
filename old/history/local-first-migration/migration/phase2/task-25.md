# Task 25 — Loans detail + projections: `useLoanDetail` et al.

## Hooks

- `useLoanDetail` / `useLoanList` / `useYearlyLoansProjection`
  (`domains/finance/hooks/useLoanDetail.ts` — 255 lines)
- `useLoanNotifications` / `useDismissLoanNotification`
  (`domains/finance/hooks/useLoanNotifications.ts` — 55 lines)

## Current Convex backend

- `convex/finance/loans.ts` — 1981 lines (largest file)
  - `getLoanDetail`: merges loan doc, rate tranches, amortization events,
    interest breakdown (via loanMath), reconciliation warnings, notifications
  - `getLoanStatus`: list of loans with current status
  - `getYearlyLoansProjection`: projects loan payments across the year
  - `listLoanNotifications`: reads `finance_notifications` table
  - `dismissLoanNotification`: patches notification dismissedAt

## Drizzle tables available

- `finance_loans` — exists
- `finance_loan_rate_periods` — exists
- `finance_loan_amortization_events` — exists

## Missing Drizzle tables

- `finance_notifications` — **NOT IN DRIZZLE SCHEMA**

## Plan

1. **Add `finance_notifications` to Drizzle schema** + migration (needed for
   loan notifications)

2. **Create `loanNotificationRepository.ts`** in `lib/repositories/finance/`:
   - `listNotifications(userId, includeDismissed)`
   - `dismiss(notificationId)`

3. **Extend `loanRepository.ts`** (already exists) with:
   - `getDetail(loanId)`: read loan + rate periods + amortization events,
     compute interest breakdown via `loanMath.ts`
   - `getStatusList(userId, scope?)`: list loans with current balance
   - `getYearProjection(userId, year, scope?)`: project payments per month
     using loan params

4. **Rewrite `useLoanDetail`** to call local repo. The `useLoanList` and
   `useYearlyLoansProjection` get rewritten as separate hooks or kept in
   the same file.

5. **Rewrite `useLoanNotifications`** to use local repo. Replace
   `useConvexMutation(dismissLoanNotification)` with local repo call +
   sync queue enqueue.

6. **Add `useSwipeableTab`** if used inside SwipeableTabs (loans detail is
   a standalone screen, not in SwipeableTabs — may not need it).

## Complexity

Medium-high. Loan math is already extracted into `lib/repositories/finance/
loanMath.ts` (shared between Convex and local). The main work is reading
compound entities and computing derived state. Notifications table needs a
Drizzle schema addition.

## Dependencies

- Blocked by: Drizzle migration for `finance_notifications`
