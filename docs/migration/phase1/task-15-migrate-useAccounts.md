## Task 15 — Migrate useAccounts hook

**Spec section:** 8.1, 8.2, 10.16
**Files modified:** `domains/finance/hooks/useAccounts.ts`
**Files created:** `domains/finance/hooks/useAccounts.impl.ts` (or inline)
**Done when:** App boots. Accounts screen shows same data. No Convex imports in `useAccounts`.
**Depends on:** Task 03, Task 10, Task 13

### Prompt

Migrate `useAccounts` from Convex to the repository pattern.

**Current state:** `domains/finance/hooks/useAccounts.ts` re-exports `useVisibleAccounts` from `./useFinanceSharing`.

**`useFinanceSharing.ts`** currently queries:

```typescript
const accounts = useCachedQuery(api['finance/accounts'].listAccounts, scopeQueryParams)
```

**New approach:** Replace the re-export with a dedicated `useAccounts` hook:

1. Import from repo + auth: `accountRepository` from `@/lib/repositories/finance/accountRepository`, `useCurrentUserId` from `@/lib/auth`
2. Import `AccountRow` from `@/lib/types/finance`
3. Replace `useCachedQuery` with `useState + useEffect + accountRepository.list()`

```typescript
import { useState, useEffect, useCallback } from 'react'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import { useCurrentUserId } from '@/lib/auth'
import type { AccountRow } from '@/lib/types/finance'

export function useAccounts() {
  const userId = useCurrentUserId()
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await accountRepository.list({ userId })
      setAccounts(data)
    } catch {
      setAccounts([])
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  return { accounts, isLoading }
}
```

4. Update `domains/finance/hooks/useAccounts.ts` to define `useAccounts` directly (remove the re-export). The file should export the `useAccounts` function defined above.

5. Do NOT modify `useFinanceSharing.ts` yet — it still exports `useVisibleAccounts`, `useSharedAccounts` etc. which other screens may use. The `useAccounts` re-export is the only thing we change.

6. Keep the return shape (`{ accounts, isLoading }`) identical to the current `useVisibleAccounts` return.
