# Task 21 — Migrate finance hooks: loans, recurring, budgets, goals

## Goal
Migrate `useLoanForm`, `useFinanceLoansSummary`, `useRecurringForm`, all budget hooks, `useFinanceGoals`, and `useGoalForm` to use repositories instead of Convex mutations and queries.

## Context
- These are the more complex finance hooks with significant form state (loans, recurring) and multi-hook orchestration (budgets, goals)
- Each form hook manages complex form state + validation + submission. The validation logic stays — only the persistence layer changes.
- Use `useCurrentUserId` from `@/lib/auth/useCurrentUserId` for the user ID
- Replace Convex `Id<'...'>` types with branded domain types

## Steps

**Step 1:** Rewrite `useLoanForm.ts`:
- Replace `createLoanMutation`, `updateLoanMutation`, `deleteLoanMutation` with `loanRepository.create()`, `.update()`, `.softDelete()`
- Replace `Id<'finance_loans'>` with `LoanId`, `Id<'finance_accounts'>` with `AccountId`, `Id<'finance_categories'>` with `CategoryId`
- All validation (principal > 0, term > 0, rate ≥ 0, import-mode checks) remains unchanged
- The `viewer` → `useCurrentUserId()` mapping: replace `useViewer()` with `useCurrentUserId()`

**Step 2:** Rewrite `useFinanceLoansSummary.ts`:
- Replace `api.finance.loans.getYearlyLoansProjection` with `loanRepository.list(userId)` + in-memory projection computation using the extracted `loanMath` functions
- Return shape must stay identical

**Step 3:** Rewrite `useRecurringForm.ts`:
- Replace `createRecurringMutation`, `updateRecurringMutation`, `deleteRecurringMutation` with `recurringRepository.*`
- Replace `Id<'finance_recurring'>` with `RecurringId`, etc.
- All frequency-specific validation (dayOfMonth, dayOfWeek, interval checks) remains unchanged

**Step 4:** Rewrite budget hooks in `useBudgets.ts`:
- `useBudgets` → `budgetRepository.list(userId)`
- `useActiveBudgetRow` → `budgetRepository.getActive(userId)` + enrich from list
- `useCreateBudget` → wrap `budgetRepository.create(data)`
- `useUpdateBudget` → wrap `budgetRepository.update(id, patch)`
- `useArchiveBudget` → wrap `budgetRepository.softDelete(id)`
- `useSetActiveBudget` → wrap `budgetRepository.setActive(userId, budgetId)`
- `useDuplicateBudget` → `budgetRepository.getById(id)` then `budgetRepository.create(copy)` + copy rules via `budgetRuleRepository.listByBudget(id)` then `budgetRuleRepository.create(copy)` for each

**Step 5:** Rewrite `useFinanceGoals.ts`:
- Replace `useCachedQuery(api.finance.goals.listGoals)` → `goalRepository.list(userId)`
- Keep progress calculation logic (`buildGoalProgress`, daysRemaining, percentComplete)
- Return shape must stay identical

**Step 6:** Rewrite `useGoalForm.ts`:
- Replace `useConvexMutation(api['finance/financeGoals'].createGoal)` → `goalRepository.create(data)`
- All validation remains unchanged

## Files to modify
- `domains/finance/hooks/useLoanForm.ts`
- `domains/finance/hooks/useFinanceLoansSummary.ts`
- `domains/finance/hooks/useRecurringForm.ts`
- `domains/finance/hooks/useBudgets.ts`
- `domains/finance/hooks/useFinanceGoals.ts`
- `domains/finance/hooks/useGoalForm.ts`

## Acceptance criteria
- Loan create/edit form submits to SQLite + sync_queue
- Recurring form creates/edits recurring entries locally
- Budgets CRUD works from local SQLite
- Goals list and creation work from local SQLite
- `npx tsc --noEmit` passes
- No Convex mutations/queries remain in migrated hooks
