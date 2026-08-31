# Task 11 — Migrate `TransactionsScreen` Convex reads to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/screens/TransactionsScreen.tsx`  
**Files created:** none  
**Done when:** `TransactionsScreen` no longer calls `useCachedQuery` for finance data.

## Problem

`domains/finance/screens/TransactionsScreen.tsx` uses `useCachedQuery` for:

- `api["finance/dashboard"].hasAnyTransactions`
- `api["finance/recurring"].listRecurring` (upcoming recurring)

## Invariants

- The screen remains a thin shell (no business logic).
- Data fetching moves to a domain hook.
- Loading and empty states are preserved.

## Steps

### Step 1 — Move reads into a hook

If not already present, extend `domains/finance/hooks/useTransactions.ts` or create a new hook `useTransactionsScreenData` to expose:

```ts
{ hasTransactions, upcomingRecurring, isLoading }
```

### Step 2 — Implement local equivalents

- `hasTransactions`: `transactionRepository.list(userId, { limit: 1 }).then(t => t.length > 0)`.
- `upcomingRecurring`: `recurringRepository.list(userId)` and filter for upcoming dates in the hook.

### Step 3 — Update the screen

Replace `useCachedQuery` calls with the new hook. Remove `useCachedQuery` and `api` imports.

## Acceptance criteria

1. `TransactionsScreen.tsx` no longer imports `useCachedQuery` or `api` for finance.
2. `npx tsc --noEmit` passes.
3. Transactions screen still shows the empty-state prompt and upcoming recurring correctly.

## Notes for agent

- Keep the screen file thin; put logic in the hook.
- If `useTransactions` already exposes transactions, reuse it rather than creating a new query.
