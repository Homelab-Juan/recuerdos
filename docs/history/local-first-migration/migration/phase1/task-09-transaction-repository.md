## Task 09 — Create transaction repository

**Spec section:** 4.2, 10.7
**Files created:** `lib/repositories/finance/transactionRepository.ts`
**Files modified:** `lib/repositories/index.ts`
**Done when:** TypeScript passes. All CRUD methods compile.
**Depends on:** Task 02, Task 04, Task 07, Task 08

### Prompt

Create `lib/repositories/finance/transactionRepository.ts`.

This repository mirrors the current Convex `listTransactions` query shape for reads and follows the spec's pattern for writes.

**List method** returns `TransactionRow[]` (defined in `lib/types/finance.ts` — matches `TransactionListRow` from Convex). Filter by `userId`, optional `dayKey`, `accountId`. Sort by `occurredAt` descending. Limit to 100 by default.

**Get by ID** returns `TransactionRow | null`.

**Create method** — generates UUID, sets `createdAt`/`updatedAt`, inserts into `financeTransactions`, calls `applyTransactionTriggers` (from triggers.ts), calls `enqueueWrite` (from queue.ts). Returns `WriteResult<Transaction>`.

**Update method** — patches with `updatedAt`, calls triggers with previous value for reversal, enqueues write.

**Soft delete method** — sets `deletedAt` + `updatedAt`, calls triggers, enqueues write.

Use `getDb()` from `@/lib/db/driver`. Use Drizzle's `eq`, `and`, `desc`, `gte` from `drizzle-orm`.

For the `list()` return type, use `TransactionRow` from `@/lib/types/finance`. Cast the Drizzle result since SQLite returns rows with `transactionTime`, `goal_allocations`, etc. that need mapping.

The `create()` method writes the domain `Transaction` type (all fields from the Convex schema) to the database.

Update `lib/repositories/index.ts` to export the transaction repository:

```typescript
export { transactionRepository } from './finance/transactionRepository'
```
