# Task 21b — Add `useSwipeableTab` to local-repo hooks inside SwipeableTabs

## Background

Hooks that read from local SQLite (`useState` + `useEffect` + repo) inside
`SwipeableTabs` screens show stale data when switching tabs, because React
effects don't re-run on tab switch. The `useSwipeableTab()` hook (from
`@/shared/ui/components`) provides a `refreshKey` that increments on every
real tab change.

## Affected hooks

| Hook | File | Used in (SwipeableTabs screen) |
|---|---|---|
| `useTransactions` | `domains/finance/hooks/useTransactions.ts` | TransactionsScreen (resumen tab 2) |
| `useStores` | `domains/finance/hooks/useStores.ts` | TransactionsScreen (resumen tab 2) |
| `useBudgets` | `domains/finance/hooks/useBudgets.ts` | BudgetTabContent (budget tab 2) |
| `useActiveBudgetRow` | `domains/finance/hooks/useBudgets.ts` | BudgetTabContent (budget tab 2) |

## Changes per hook

1. Add `import { useSwipeableTab } from '@/shared/ui/components'`
2. Destructure `const { refreshKey } = useSwipeableTab()`
3. Add `refreshKey` to the `useEffect` dependency array of the data-fetching
   effect

## Not affected

Hooks already on Convex (reactive) — `useFinanceDashboard`, `useBudgetTree`,
`usePillarBubbleView`, `usePaginatedTransactions`, etc. — update automatically
and don't need `refreshKey`.

Hooks in standalone screens (accounts, categories, stores, loans, settings)
don't sit inside SwipeableTabs and aren't affected.

## Verification

- Run `npx tsc --noEmit` — no type errors
- Launch app, switch between tabs in ResumenMovimientos and BudgetScreen,
  confirm data refreshes
