# Task 22 — Dashboard aggregates: `useFinanceDashboard` et al.

## Hooks

- `useFinanceDashboard` (`domains/finance/hooks/useFinanceDashboard.ts`)
- `useFinanceDashboardAsOf` (`domains/finance/hooks/useFinanceDashboardAsOf.ts`)
- `useMonthlySummary` (`domains/finance/hooks/useMonthlySummary.ts`)

## Current Convex backend

- `convex/finance/dashboard.ts` — 1128 lines
- `getFinanceDashboard`: reads monthly summary doc, account ledger movements,
  all entity docs. Computes summary section (income/expense/creditExpense/
  netBalance), effective income/expense/fijos/netBalance by layering recurring
  projections, and builds account/loans/savings payloads.
- `getFinanceDashboardAsOf`: same but scans full month to partition pre/post
  a given dayKey.
- `getMonthlySummary`: reads a single monthly summary row.

## Drizzle tables available

- `finance_monthly_summaries` — already exists, has JSON summary fields
- `finance_accounts`, `finance_account_balances`
- `finance_transactions`
- `finance_categories`
- `finance_loans`, `finance_savings`
- `finance_recurring`

## Plan

1. **Create `dashboardRepository.ts`** in `lib/repositories/finance/` with:
   - `getMonthlySummary(userId, monthKey)`: read single row from
     `finance_monthly_summaries`
   - `getFullDashboard(userId, monthKey, scope?)`: compute effective summary
     by:
     a. Reading `finance_monthly_summaries` for the month
     b. Reading active `finance_recurring` rows
     c. Computing effective income/expense by projecting recurrings over
        month summary
     d. Reading `finance_account_balances` for current balances
     e. Reading `finance_accounts`, `finance_loans`, `finance_savings`
     f. Assembling the same shape the Convex query returns
   - `getDashboardAsOf(userId, dayKey, scope?)`: same, but partition
     transactions into pre/post dayKey

2. **Rewrite `useFinanceDashboard`** to call `dashboardRepository` via
   `useState` + `useEffect`, return same shape.

3. **Rewrite `useFinanceDashboardAsOf`** same pattern.

4. **Rewrite `useMonthlySummary`** — simplest: replace `useCachedQuery` with
   a local repo read.

5. **Add `useSwipeableTab`** to the hooks that replace dashboard read
   (only needed if they sit inside SwipeableTabs, which `useFinanceOverview`
   does — in ResumenMovimientosScreen tab 1).

## Complexity

High. The effective-income computation layers recurring projections over the
month summary. Must replicate the exact algorithm from
`convex/finance/dashboard.ts` (~1100 lines). Consider extracting the
computation into a shared module usable by both Convex and local code.

## Dependencies

- None on other tasks
- Blocking for: nothing, but completing first makes derived views accurate
