## Task 14 — Migrate useTransactions hook

**Spec section:** 8.1, 8.2, 10.15
**Files modified:** `domains/finance/hooks/useTransactions.ts`
**Files created:** none
**Done when:** App boots. Transactions screen shows same data as before. `useTransactions` no longer imports from `convex/`.
**Depends on:** Task 03, Task 09, Task 13

### Prompt

Migrate `domains/finance/hooks/useTransactions.ts` from Convex to the repository pattern.

**Current behavior:** The hook uses `useCachedQuery(api["finance/transactions"].listTransactions, queryArgs)` to read data and `useConvexMutation(api["finance/transactions"].createTransaction)` for writes.

**New behavior:** The hook reads from `transactionRepository` and writes to it (which enqueues sync).

**Specific changes needed:**

1. Remove imports from `convex/` (`useCachedQuery`, `useConvexMutation`, `api`, `Id` from `@/lib/convex/queries`)
2. Import from repositories and auth: `transactionRepository` from `@/lib/repositories/finance/transactionRepository`, `useCurrentUserId` from `@/lib/auth`
3. Import domain types: `TransactionRow`, `TransactionId`, `AccountId`, `CategoryId`, `UserId` from `@/lib/types/finance`
4. Import `TransactionKind` from the domain types

5. Replace `useCachedQuery` + `useConvexMutation` with `useState` + `useEffect` + repository calls:

```typescript
import { useState, useEffect, useCallback } from 'react'
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { useCurrentUserId } from '@/lib/auth'
import type { TransactionRow, TransactionId, AccountId, UserId } from '@/lib/types/finance'
// ... keep other existing imports (useMemo, devFinanceLog, useFinanceScope)

export function useTransactions(args: UseTransactionsArgs) {
  const userId = useCurrentUserId()
  const [transactions, setTransactions] = useState<TransactionRow[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await transactionRepository.list({
        userId,
        monthKey: args.monthKey,
        accountId: args.accountId,
        // scope filtering is deferred to Phase 2
      })
      setTransactions(data)
    } catch (e) {
      console.error('[useTransactions] load failed', e)
      setTransactions([])
    } finally {
      setIsLoading(false)
    }
  }, [userId, args.monthKey, args.accountId])

  useEffect(() => { load() }, [load])

  const createTransaction = useCallback(async (payload: CreateTransactionArgs) => {
    const t0 = Date.now()
    devFinanceLog('tx_create_start', { dayKey: payload.dayKey, kind: payload.kind, ... })
    try {
      const result = await transactionRepository.create({ ...payload })
      await load()
      devFinanceLog('tx_create_ok', { ms: Date.now() - t0 })
      return result
    } catch (e) {
      devFinanceLog('tx_create_fail', { ms: Date.now() - t0, error: String(e) })
      throw e
    }
  }, [load])

  // Same pattern for updateTransaction, softDeleteTransaction

  return { transactions, isLoading, createTransaction, updateTransaction, softDeleteTransaction }
}
```

6. Keep the argument type `UseTransactionsArgs` but change the ID types from `Id<'finance_...'>` to the branded equivalents. Add a type comment noting that branded types are structurally compatible with Convex IDs at runtime.

7. Keep the dev logging (`devFinanceLog` calls) — they're useful for debugging.

8. Remove imports from `@/lib/convex/queries` and `@/shared/hooks/useCachedQuery`.

9. Remove `useFinanceScope` dependency — the repository handles scoping differently. For Phase 1, the repository always returns the user's own records (personal scope). Simplify: always read with the authenticated user's ID.
