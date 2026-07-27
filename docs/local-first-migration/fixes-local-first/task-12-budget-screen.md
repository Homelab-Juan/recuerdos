# Task 12 — Migrate `BudgetScreen` Convex reads/mutations to local

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/screens/BudgetScreen.tsx`  
**Files created:** none  
**Done when:** `BudgetScreen` no longer calls `useCachedQuery` or `useConvexMutation` for finance data.

## Problem

`domains/finance/screens/BudgetScreen.tsx` uses:

```ts
const allRules = useCachedQuery(api["finance/budgetRules"].listBudgetRules, ...)
const categories = useCachedQuery(api["finance/categories"].listCategories, ...)
const archiveFromMonth = useConvexMutation(api["finance/budgets"].syncBudgetWithRecurrings)
```

## Invariants

- Reads move to local repositories (`budgetRuleRepository`, `categoryRepository`).
- `syncBudgetWithRecurrings` moves to a local hook or repository method.
- Screen remains a thin shell.

## Steps

### Step 1 — Move reads to a hook

Create or extend a hook (e.g., `useBudgetScreenData`) that returns:

```ts
{ rules, categories, isLoading }
```

Use `budgetRuleRepository.list(userId)` and `categoryRepository.list(userId)`.

### Step 2 — Move mutation to repository

The `syncBudgetWithRecurrings` mutation likely recalculates budget allocations from recurring transactions. Implement this logic locally in `budgetRepository.syncWithRecurrings(userId, monthKey)` or similar, and enqueue sync pushes for affected budget rules.

### Step 3 — Update the screen

Replace `useCachedQuery` and `useConvexMutation` with the new hook.

## Acceptance criteria

1. `BudgetScreen.tsx` no longer imports `useCachedQuery` or `useConvexMutation` for finance.
2. `npx tsc --noEmit` passes.
3. Budget screen still displays rules/categories and syncs correctly.

## Notes for agent

- `syncBudgetWithRecurrings` may be complex. If it requires server-side state, consider keeping a minimal Convex mutation but driving it from a local hook.
- Preserve the existing scope filtering if applicable.
