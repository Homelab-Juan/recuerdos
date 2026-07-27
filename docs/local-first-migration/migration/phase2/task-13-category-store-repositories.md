# Task 13 — Create category + store repositories

## Goal
Create `lib/repositories/finance/categoryRepository.ts` and `storeRepository.ts`.

## Context
- `financeCategories` Drizzle table already exists (uses integer auto-increment PK)
- `financeStores` Drizzle table already exists (uses integer auto-increment PK)
- Study `accountRepository.ts` for the exact CRUD pattern, especially how it maps `convexId` for lookups
- Both entities use soft-delete (isDeleted boolean)

## Steps

**Step 1:** Create `lib/repositories/finance/categoryRepository.ts`:

Methods:
- `list(userId)` — returns non-deleted categories (isDeleted !== true)
- `getById(id: CategoryId)` — returns Category or null, looked up by convexId
- `create(data)` — generate UUID via `generateId()`, insert with convexId, enqueue
- `update(id: CategoryId, patch)` — patch by convexId, enqueue
- `softDelete(id: CategoryId)` — set isDeleted=true + updatedAt, enqueue

**Step 2:** Create `lib/repositories/finance/storeRepository.ts`:

Methods (mirroring categoryRepository):
- `list(userId)` — non-deleted stores
- `getById(id: StoreId)` — store or null
- `create(data)` — insert + enqueue
- `update(id, patch)` — patch + enqueue
- `softDelete(id)` — set isDeleted + enqueue

**Step 3:** Update `lib/repositories/index.ts`:
```typescript
export { categoryRepository } from './finance/categoryRepository'
export { storeRepository } from './finance/storeRepository'
```

## Files to create
- `lib/repositories/finance/categoryRepository.ts`
- `lib/repositories/finance/storeRepository.ts`

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- All mutations call `enqueueWrite`
- No Convex imports in repository files
