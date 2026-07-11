## Task 10 — Create account repository

**Spec section:** 4.2, 10.8
**Files created:** `lib/repositories/finance/accountRepository.ts`
**Files modified:** `lib/repositories/index.ts`
**Done when:** TypeScript passes. Account CRUD compiles.
**Depends on:** Task 02, Task 04, Task 07

### Prompt

Create `lib/repositories/finance/accountRepository.ts`.

**List method** returns `AccountRow[]` (from `lib/types/finance.ts` — matches Convex's `listAccounts` return shape with `id`, `name`, `type`, `currency`, `initialBalance`, `currentBalance`, etc.). Filter by `userId`.

**Get by ID** returns `AccountRow | null`.

**Create method** — generates UUID, sets `createdAt`/`updatedAt`, inserts into `financeAccounts`, calls `enqueueWrite`. Sets `currentBalance = initialBalance`. Returns `WriteResult<Account>`.

**Update method** — patches with `updatedAt`, enqueues write.

**Soft delete method** — sets `isDeleted = true`, `updatedAt`, enqueues write.

On read, compute `currentBalance` as `initialBalance + movement` from the `financeAccountBalances` table. If no balance record exists, `currentBalance` equals `initialBalance`.

Use `getDb()` from `@/lib/db/driver`. Use Drizzle's `eq`, `and`, `desc` from `drizzle-orm`.

Update `lib/repositories/index.ts` to export the account repository:

```typescript
export { transactionRepository } from './finance/transactionRepository'
export { accountRepository } from './finance/accountRepository'
```
