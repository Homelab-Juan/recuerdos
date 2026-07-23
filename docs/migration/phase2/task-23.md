# Task 23 — Budget engine: `usePillarBubbleView` et al.

## Hooks

- `usePillarBubbleView` (`domains/finance/hooks/usePillarBubbleView.ts`)
- `useBudgetTree` (`domains/finance/hooks/useBudgetTree.ts`)
- `useBudgetYearGrid` (`domains/finance/hooks/useBudgetYearGrid.ts`)

## Current Convex backend

- `convex/finance/budgetEngine.ts` — 907 lines
  - `getPillarBubbleView`: combines budget rules, goals, transactions,
    recurrings into unified pillar rows with planned/realized/pending.
    Handles fixed, goal, and one_month rules, shared rules dedup, synthetic
    parent rows, container rows for savings/investment.
- `convex/finance/budgetTree.ts` — 1177 lines
  - `getBudgetTree`: category-tree-centric view. Builds per-category
    planned/realized using descendant-set aggregation over the full category
    tree. Handles shared rules dedup, pending-recurring folding, one_month
    overrides, income/expense category id sets.
  - `getBudgetTreeForYear`: loads all data once then computes 12 trees.

## Drizzle tables available

- `finance_budget_rules`
- `finance_categories`
- `finance_transactions`
- `finance_accounts`
- `finance_recurring`
- `finance_goals`

## Plan

1. **Extract computation into shared module** at
   `lib/repositories/finance/budgetEngine.ts`:
   - Port the pillar-view logic (`buildPillarBubbleView`) from
     `convex/finance/budgetEngine.ts`
   - Port the tree-building logic (`buildBudgetTree`) from
     `convex/finance/budgetTree.ts`
   - These must accept plain JS objects (not Convex `Doc` types) so they
     work in both environments
   - Add `userId` parameter where Convex inferred it from auth context

2. **Add `budgetEngineRepository.ts`** in `lib/repositories/finance/`:
   - `getPillarBubbleView(userId, monthKey, scope?)`: read all required
     entities from local DB, pass to the shared computation module
   - `getBudgetTree(userId, monthKey, scope?)`: same
   - `getBudgetTreeForYear(userId, year, scope?)`: call `getBudgetTree`
     12 times

3. **Rewrite hooks** to call the repository via `useState` + `useEffect`.

4. **Add `useSwipeableTab`** to hooks used inside BudgetScreen (budget tree,
   pillar view sit in tab 1 of BudgetScreen).

## Complexity

Very high (~2000 lines of computation to port). Shared module extraction is
critical to avoid maintaining two copies. Consider keeping Convex version
working in parallel during transition.

## Dependencies

- None directly, but `getBudgetTreeForYear` depends on `getBudgetTree`
