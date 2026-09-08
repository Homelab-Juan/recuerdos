# Task 20 — Migrate finance hooks: stores, categories, forms

## Goal
Migrate `useStores`, `useStoreForm`, `useCategoryForm` hooks to use repositories instead of Convex mutations and queries.

## Context
- These are the simpler finance hooks — stores and categories are basic CRUD with no complex business logic
- `useStores` calls `api['finance/stores'].listStores` — replace with `storeRepository.list(userId)`
- `useStoreForm` calls `createStore`, `updateStore`, `deleteStore` mutations — replace with `storeRepository.*`
- `useCategoryForm` calls `createCategory`, `updateCategory`, `deleteCategory` mutations — replace with `categoryRepository.*`
- Both form hooks use `Id<'finance_stores'>` and `Id<'finance_categories'>` from Convex — replace with branded types
- Use `useCurrentUserId` from `@/lib/auth/useCurrentUserId` for getting the user ID

## Steps

**Step 1:** Rewrite `useStores.ts`:
- Replace `useCachedQuery(api['finance/stores'].listStores, ...)` → `useState` + `useEffect` calling `storeRepository.list(userId)`
- Replace `useFinanceScope()` with direct userId-based filtering (scope is a Convex sharing concept — for Phase 2, just pass userId)
- Return shape must stay: `{ stores, isLoading }`

**Step 2:** Rewrite `useStoreForm.ts`:
- Replace `useConvexMutation(api['finance/stores'].createStore)` → `storeRepository.create(data)` in handleSubmit
- Replace `updateStoreMutation` → `storeRepository.update(id, patch)`
- Replace `deleteStoreMutation` → `storeRepository.softDelete(id)`
- Replace `Id<'finance_stores'>` and `Id<'users'>` with `StoreId` and `UserId`

**Step 3:** Rewrite `useCategoryForm.ts`:
- Same pattern: replace 3 Convex mutations with `categoryRepository.*` calls
- Replace Convex ID types with branded types
- Preserve all form state management (name, parentIds, color, error handling, isEditing flag)

## Files to modify
- `domains/finance/hooks/useStores.ts`
- `domains/finance/hooks/useStoreForm.ts`
- `domains/finance/hooks/useCategoryForm.ts`

## Acceptance criteria
- Store list and CRUD works from local SQLite
- Category list and CRUD works from local SQLite
- Forms submit to SQLite + sync_queue
- `npx tsc --noEmit` passes
