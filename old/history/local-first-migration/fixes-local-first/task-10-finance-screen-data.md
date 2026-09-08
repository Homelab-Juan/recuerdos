# Task 10 — Migrate `useFinanceScreenData` hooks to local repositories

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/hooks/useFinanceScreenData.ts`  
**Files created:** none  
**Done when:** `useFinanceScreenData` no longer calls `useCachedQuery` for finance data.

## Problem

`domains/finance/hooks/useFinanceScreenData.ts` still uses `useCachedQuery` for:

- `api["finance/categories"].listCategories`
- `api["finance/dashboard"].getFinanceDashboard`
- `api["finance/loans"].getLoanStatus`
- `api["finance/recurring"].listRecurring`

These should be replaced with local repository calls.

## Invariants

- The hook's public return shape must not change.
- All reads must come from local SQLite.
- Loading states must be preserved.

## Steps

### Step 1 — Identify local repository equivalents

| Convex query | Local repository |
|--------------|------------------|
| `listCategories` | `categoryRepository.list(userId)` |
| `getFinanceDashboard` | `dashboardRepository.getDashboard(userId, ...)` or compute locally |
| `getLoanStatus` | `loanRepository.getStatusList(userId)` |
| `listRecurring` | `recurringRepository.list(userId)` |

### Step 2 — Replace queries with useEffect + repository

For each `useCachedQuery` call, replace with:

```ts
const [data, setData] = useState<...>(undefined)
useEffect(() => {
  if (!userId) return
  repository.method(userId, ...).then(setData)
}, [userId, ...])
```

### Step 3 — Preserve scope filtering

`useFinanceScreenData` likely uses `scopeQueryParams` for shared/personal scope. Local repositories currently return only the user's own records. If scope filtering is needed, extend the repository or filter in the hook.

## Acceptance criteria

1. `useFinanceScreenData.ts` no longer imports `useCachedQuery` for finance queries.
2. `npx tsc --noEmit` passes.
3. Finance screens using this hook still display data correctly.

## Notes for agent

- This file may be large. Consider splitting into smaller hooks if the refactor becomes unwieldy.
- If a local equivalent does not exist yet (e.g., `dashboardRepository`), create it as part of this task or a prerequisite task.
