## Task 08 — Create repository types + write-path triggers

**Spec section:** 4.1, 4.2, 5
**Files created:** `lib/repositories/types.ts`, `lib/repositories/finance/triggers.ts`, `lib/repositories/index.ts`
**Files modified:** none
**Done when:** TypeScript passes. Trigger functions compile.
**Depends on:** Task 02, Task 04

### Prompt

Create the repository foundation.

**`lib/repositories/types.ts`**

```typescript
import type { UserId } from '@/lib/types/branded'

export interface ListOptions {
  userId: UserId
  limit?: number
  offset?: number
  since?: number    // updatedAt filter for incremental reads
}

export interface WriteResult<T> {
  data: T
  queued: boolean
}
```

**`lib/repositories/finance/triggers.ts`**

As specified in spec section 5. Import `Transaction` and `TransactionKind` from `@/lib/types/finance`. Import `financeAccountBalances` from `@/lib/db/schema`. Implement:

- `applyTransactionTriggers(db, operation, transaction, previousTransaction?)` — calls `updateAccountBalance` + `updateMonthlySummary`
- `updateAccountBalance` — reverses previous contribution on update/delete, applies new contribution on insert/update. Uses `computeBalanceDelta` which maps `kind` to signed delta (income=positive, expense=negative, etc.)
- `applyBalanceDelta` — upsert pattern on `financeAccountBalances`
- `updateMonthlySummary` — simplified version updating just `income`, `expense`, `creditExpense`, `netBalance` from `dayKey.substring(0, 7)` month. Leave JSON fields (`categoryTotals`, etc.) as `null` for Phase 2.

Type `DrizzleDb` should be inferred from the drizzle instance:

```typescript
import type { getDb } from '@/lib/db/driver'
type DrizzleDb = Awaited<ReturnType<typeof getDb>>
```

**`lib/repositories/index.ts`**

Barrel export:

```typescript
export * from './types'
// Repositories will be added as they're created
```
