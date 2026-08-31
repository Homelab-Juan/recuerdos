# Task 18 — Migrate home dashboard finance read to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/home/hooks/useHomeData.ts`  
**Files created:** none  
**Done when:** `useHomeData` no longer calls `useCachedQuery` for finance data.

## Problem

`domains/home/hooks/useHomeData.ts` uses:

```ts
const financeDashboard = useCachedQuery(api["finance/dashboard"].getFinanceDashboard, ...)
```

## Invariants

- Home dashboard aggregates data from multiple domains.
- Finance data must come from local repositories.
- Health/workout data may still come from Convex until their migrations are complete.

## Steps

### Step 1 — Identify local equivalent

Use `dashboardRepository` or compute the needed summary locally from `transactionRepository` / `accountRepository`.

### Step 2 — Replace the query

Replace `useCachedQuery` with `useEffect` + repository call:

```ts
const [financeDashboard, setFinanceDashboard] = useState(...)
useEffect(() => {
  if (!userId) return
  dashboardRepository.getSummary(userId).then(setFinanceDashboard)
}, [userId])
```

### Step 3 — Update types

Ensure the returned shape matches what the home screen expects.

## Acceptance criteria

1. `useHomeData.ts` no longer imports `useCachedQuery` for finance.
2. `npx tsc --noEmit` passes.
3. Home dashboard still shows finance summary.

## Notes for agent

- If `dashboardRepository` does not have the needed method, extend it.
- This task may overlap with Task 10; coordinate to avoid duplicate work.
