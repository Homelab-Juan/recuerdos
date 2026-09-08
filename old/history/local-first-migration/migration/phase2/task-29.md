# Task 29 — Open billing cycles: `useOpenBillingCycles`

## Hook

- `useOpenBillingCycles` (`domains/finance/hooks/useOpenBillingCycles.ts`
  — 43 lines)

## Current Convex backend

- `convex/finance/billingCyclesQueries.ts` — 107 lines
  - `listOpenBillingCycles`: queries `finance_billing_cycles` by
    `by_creditAccountId_cycleStatus` index where `cycleStatus === 'open'`

## Missing Drizzle tables

- `finance_billing_cycles` — **NOT IN DRIZZLE SCHEMA**

## Plan

1. **Add `finance_billing_cycles` to Drizzle schema** + migration
   - Fields: `id` (text), `convexId`, `creditAccountId`, `monthKey`,
     `cycleStartDayKey`, `cycleEndDayKey`, `closingTime` (ISO string),
     `timezone`, `amount`, `currency`, `cycleStatus` (open/closed),
     `createdAt`, `updatedAt`, `syncedAt`

2. **Create `billingCycleRepository.ts`** in `lib/repositories/finance/`:
   - `listOpen(userId, scope?)`: query open cycles joined with accounts
     for accountName

3. **Rewrite `useOpenBillingCycles`** to call local repo via
   `useState` + `useEffect`.

## Complexity

Low. Simple query, small hook.

## Dependencies

- Blocked by: Drizzle migration for `finance_billing_cycles`
