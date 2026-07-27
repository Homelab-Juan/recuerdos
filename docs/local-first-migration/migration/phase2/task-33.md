# Task 33 — Budget rule forms: `useBudgetRuleForm`, `useEditBudgetRuleForm`

## Hooks

- `useBudgetRuleForm` (`domains/finance/hooks/useBudgetRuleForm.ts` — 155
  lines)
- `useEditBudgetRuleForm` (`domains/finance/hooks/useEditBudgetRuleForm.ts`
  — 256 lines)

## Current Convex dependencies

- `api["finance/budgetRules"].createBudgetRule` (mutation)
- `api["finance/budgetRules"].updateBudgetRule` (mutation)
- `api["finance/budgetRules"].archiveBudgetRule` (mutation)
- `api["finance/budgetRules"].getRuleById` (query, used by
  `useEditBudgetRuleForm`)

## Drizzle tables available

- `finance_budget_rules` — exists

## Plan

1. **Replace mutations** with local `budgetRuleRepository` calls
   (create/update/softDelete) + sync enqueue
2. **Replace the `getRuleById` query** in `useEditBudgetRuleForm` with a
   local repo read via `useState` + `useEffect`
3. **Add `useSwipeableTab`** to `useEditBudgetRuleForm` for the rule-by-id
   read (used inside BudgetScreen tab 1)

## Complexity

Low. Budget rule CRUD is straightforward. Form state management is the bulk
of the code.

## Dependencies

- None (budgetRuleRepository already exists)
