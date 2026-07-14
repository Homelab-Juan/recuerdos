# Task 27 — Splits: `useSplitItems`, `useSplitTransaction`

## Hooks

- `useSplitItems`, `useSplitTransaction`
  (`domains/finance/hooks/useSplitTransaction.ts` — 183 lines)

## Current Convex backend

- `convex/finance/splits.ts` — 432 lines
  - CRUD for split items with ETag-based conflict detection
  - Tables: `finance_split_items` (Convex only)

## Missing Drizzle tables

- `finance_split_items` — **NOT IN DRIZZLE SCHEMA**

## Plan

1. **Add `finance_split_items` to Drizzle schema** + migration
   - Fields: `id` (text, maps to Convex _id), `convexId`, `transactionId`,
     `categoryId`, `amount`, `description`, `order`, `status` (active/deleted),
     `createdAt`, `updatedAt`, `syncedAt`

2. **Create `splitRepository.ts`** in `lib/repositories/finance/`:
   - `listByTransaction(transactionId)`
   - `create(data)`
   - `update(splitId, data)`
   - `softDelete(splitId)`
   - `unSplit(transactionId)`: mark all splits as deleted
   - Conflict detection: use `updatedAt` as optimistic lock (or port ETag
     logic from Convex)

3. **Rewrite `useSplitItems`** to call local repo, return same shape.

4. **Rewrite `useSplitTransaction`** — replace `useConvexMutation` with
   local repo calls + enqueue sync push.

## Complexity

Low-medium. Split CRUD is straightforward. ETag conflict detection from
Convex can be replaced with `updatedAt` timestamps.

## Dependencies

- Blocked by: Drizzle migration for `finance_split_items`
