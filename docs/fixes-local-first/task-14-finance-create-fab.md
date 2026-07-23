# Task 14 — Migrate finance create-FAB lookup reads to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/components/create/TransactionFab.tsx`, `domains/finance/components/create/GlobalCreateFab.tsx`  
**Files created:** none  
**Done when:** Create FAB components no longer call `useCachedQuery` for finance data.

## Problem

These components read accounts/categories/stores from Convex:

```ts
const accounts = useCachedQuery(api["finance/accounts"].listAccounts, ...)
const categories = useCachedQuery(api["finance/categories"].listCategories, ...)
const stores = useCachedQuery(api["finance/stores"].listStores, ...)
```

## Invariants

- Lookup data comes from local repositories.
- Components remain presentational.

## Steps

### Step 1 — Create or reuse a lookup hook

Create `domains/finance/hooks/useCreateFabData.ts` (or extend an existing hook) that returns:

```ts
{ accounts, categories, stores, isLoading }
```

Using:

```ts
accountRepository.list(userId)
categoryRepository.list(userId)
storeRepository.list(userId)
```

### Step 2 — Update components

Replace `useCachedQuery` calls with the new hook. Remove `useCachedQuery` and `api` imports.

## Acceptance criteria

1. `TransactionFab.tsx` and `GlobalCreateFab.tsx` no longer import `useCachedQuery` or `api` for finance.
2. `npx tsc --noEmit` passes.
3. Create FABs still populate their selectors correctly.

## Notes for agent

- If the same lookup is needed elsewhere, consider a shared `useFinanceLookup` hook.
