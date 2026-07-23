# Task 24 — Recurring projections: `useRecurringYearGrid`

## Hook

- `useRecurringYearGrid` (`domains/finance/hooks/useRecurringYearGrid.ts`)

## Current Convex backend

- `convex/finance/recurring.ts` — 950 lines
  - `getRecurringYearProjection`: iterates active recurrings and for each
    month of the year calls `expectedOccurrencesInMonth` to compute
    projected amounts aggregated by category.

## Drizzle tables available

- `finance_recurring` — exists
- `finance_categories` — exists

## Plan

1. **Create `recurringRepository.ts`** (or extend existing
   `lib/repositories/finance/recurringRepository.ts`) with:
   - `getYearProjection(userId, year, scope?)`: port
     `expectedOccurrencesInMonth` logic from Convex, iterate recurrings,
     aggregate by category-month

2. **Rewrite `useRecurringYearGrid`** to call local repo via
   `useState` + `useEffect`.

3. **Add `useSwipeableTab`** if used inside SwipeableTabs (it's called in
   BudgetScreen tab 1 — yes, needs it).

## Complexity

Medium. The `expectedOccurrencesInMonth` function handles various recurrence
patterns (daily, weekly, monthly, yearly, biweekly, last-day, etc.). The core
logic is pure date math — easy to extract as a shared utility.

## Dependencies

- None
