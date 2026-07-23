# Task 13 — Migrate `LoanDetailScreen` Convex reads to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/screens/LoanDetailScreen.tsx`  
**Files created:** none  
**Done when:** `LoanDetailScreen` no longer calls `useCachedQuery` for finance data.

## Problem

`domains/finance/screens/LoanDetailScreen.tsx` uses:

```ts
const rawCategories = useCachedQuery(api["finance/categories"].listCategories, ...)
```

## Invariants

- Reads move to local `categoryRepository`.
- Screen remains a thin shell.

## Steps

### Step 1 — Move read to a hook

If `useLoanDetail` hook exists, extend it to expose `categories` from `categoryRepository.list(userId)`. Otherwise, add a local `useEffect` in the screen or a small hook.

### Step 2 — Update the screen

Replace `useCachedQuery` with the local read. Remove `useCachedQuery` and `api` imports.

## Acceptance criteria

1. `LoanDetailScreen.tsx` no longer imports `useCachedQuery` or `api` for finance.
2. `npx tsc --noEmit` passes.
3. Loan detail screen still displays categories correctly.

## Notes for agent

- This is a small task; it can be combined with Task 10 or 11 if desired.
