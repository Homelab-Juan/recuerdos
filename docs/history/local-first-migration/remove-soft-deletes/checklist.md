# Purge Finance Soft-Deletes — Progress Checklist

## Commit 1 — Schema (Phases 1 + 2) ✅

- [x] `convex/schema.ts`: Remove `deletedAt` from `finance_transactions`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_accounts`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_categories`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_recurring`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_loans`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_savings`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_stores`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_goals`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_budgets`
- [x] `convex/schema.ts`: Remove `isDeleted` from `finance_budget_rules`
- [x] `convex/schema.ts`: `isActive` preserved as required `v.boolean()` (feature toggle, not soft-delete)
- [x] `convex/schema.ts`: Rename indexes: `by_userId_isDeleted`→`by_userId`, `by_accountId_isDeleted`→`by_accountId` (7 renames)
- [x] `lib/db/schema/finance.ts`: Remove `isDeleted` from 9 tables + `deletedAt` from `financeTransactions`
- [x] Run `npx drizzle-kit generate` — created `0006_parched_lucky_pierre.sql`
- [x] Update migrations `index.ts`
- [x] Run `npx convex codegen`

## Commit 2 — Convex Backend: Core Entities ✅

- [x] `convex/finance/accounts.ts`: Index rename, remove filters, hard delete
- [x] `convex/finance/categories.ts`: Index rename, remove filters, hard delete, remove restoreCategory
- [x] `convex/finance/stores.ts`: Index rename, remove filters, hard delete
- [x] `convex/finance/updateTransaction.ts`: Rename to deleteTransaction, hard delete, remove initial_balance guard
- [x] `convex/finance/splits.ts`: Remove initial_balance delete guard
- [x] `convex/finance/transactions.ts` (barrel): Update export name
- [x] `convex/finance/listTransactions.ts`: Remove deletedAt filter

## Commit 3 — Convex Backend: Loans, Recurring, Budgets, Sync ✅

- [x] `convex/finance/loans.ts`: Cascade hard delete (rate periods, amort events, notifications, recurring, loanId cleanup, loan)
- [x] `convex/finance/recurring.ts`: Hard delete (recurring + linked budget rule)
- [x] `convex/finance/savings.ts`: Already clean — no isDeleted refs
- [x] `convex/finance/goals.ts`: Already clean — no isDeleted refs
- [x] `convex/finance/financeGoals.ts`: Already clean — no isDeleted refs
- [x] `convex/finance/budgets.ts`: archiveBudget now does ctx.db.delete()
- [x] `convex/finance/budgetRules.ts`: archiveBudgetRule and archiveBudgetRuleFromMonth now do ctx.db.delete()
- [x] `convex/sync/index.ts`: applyChanges already uses ctx.db.delete() — no changes needed

## Commit 4 — Convex Backend: Triggers, Helpers, Misc ✅

- [x] `convex/finance/transactionHelpers.ts`: Already clean (0 refs)
- [x] `convex/finance/dashboard.ts`: Already clean (0 refs)
- [x] `convex/finance/summaryTrigger.ts`: Already clean (0 refs)
- [x] `convex/finance/functions.ts`: Already clean (0 refs)
- [x] `convex/finance/visibilityLoader.ts`: Already clean (0 refs)
- [x] `convex/finance/transactionEnhancements.ts`: Removed `if (tx.deletedAt) continue;` (1 ref)
- [x] `convex/finance/grants.ts`: Already clean (0 refs)
- [x] `convex/finance/access.ts`: Already clean (0 refs)
- [x] `convex/finance/sharedAccess.ts`: Already clean (0 refs)
- [x] `convex/finance/cycleAccumulation.ts`: Already clean (0 refs)
- [x] `convex/authHelpers.ts`: Skipped — `deletedAt` check is on `health_events`, not finance
- [x] `convex/shared/` helpers: Already clean (0 refs)

## Commit 5 — Local Repos + Sync Layer ✅

- [x] `lib/types/finance.ts`: Remove `deletedAt`/`isDeleted` fields
- [x] `lib/db/schema/finance.ts`: Remove `isDeleted` from `financeGoals` (missed in Commit 1)
- [x] `lib/repositories/finance/transactionRepository.ts`: Remove `deletedAt`, `softDelete`→`deleteTransaction`
- [x] `lib/repositories/finance/accountRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteAccount`
- [x] `lib/repositories/finance/categoryRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteCategory`
- [x] `lib/repositories/finance/storeRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteStore`
- [x] `lib/repositories/finance/loanRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteLoan`
- [x] `lib/repositories/finance/recurringRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteRecurring`
- [x] `lib/repositories/finance/savingRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteSaving`
- [x] `lib/repositories/finance/goalRepository.ts`: Remove `isDeleted`/`deletedAt`, `softDelete`→`deleteGoal`
- [x] `lib/repositories/finance/budgetRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteBudget`
- [x] `lib/repositories/finance/budgetRuleRepository.ts`: Remove `isDeleted`, `softDelete`→`deleteBudgetRule`
- [x] `lib/repositories/finance/triggers.ts`: Remove `tx.deletedAt` checks, `deletedAt` filter in `rebuildFinanceAccountBalances`
- [x] `lib/repositories/finance/dashboardRepository.ts`: Remove `isDeleted`/`deletedAt` filters
- [x] `lib/repositories/finance/budgetEngine.ts`: Remove `deletedAt` from `ExpandedLine`, `isBudgetedTransaction`, all `rule.isDeleted` checks
- [x] `lib/repositories/finance/budgetEngineRepository.ts`: Remove `isDeleted`/`deletedAt` filters
- [x] `lib/repositories/finance/billingCycleRepository.ts`: Remove `isDeleted` filters
- [x] `lib/repositories/finance/grantRepository.ts`: Remove `deletedAt` from sync payload
- [x] `lib/sync/SyncEngine.ts`: Already clean — no changes needed

## Commit 6 — Frontend ✅

- [x] `FinanceTransactionEditorModal.tsx`: Remove initial_balance delete guard
- [x] `useTransactionForm.ts`: Remove initial_balance delete guard in error handler
- [x] `useAccountForm.ts`: Remove `isDeleted: false`, rename `softDelete`→`deleteAccount`
- [x] `useCategoryForm.ts`: Remove `isDeleted: false`, rename `softDelete`→`deleteCategory`
- [x] `useStoreForm.ts`: Remove `isDeleted: false`, rename `softDelete`→`deleteStore`
- [x] `useLoanForm.ts`: Rename `softDelete`→`deleteLoan`
- [x] `useRecurringForm.ts`: Remove `isDeleted: false`, rename `softDelete`→`deleteRecurring`
- [x] `useGoalForm.ts`: Remove `isDeleted: false`
- [x] `useBudgets.ts`: Remove `isDeleted` from type/`toBudgetRow`/create calls, rename `softDelete`→`deleteBudget`
- [x] `useBudgetRuleForm.ts`: Remove `isDeleted: false` from create calls
- [x] `useEditBudgetRuleForm.ts`: Rename `softDelete`→`deleteBudgetRule`
- [x] `useTransactions.ts`: Rename `softDeleteTransaction`→`deleteTransaction`
- [x] `useFinanceTransactions.ts`: Update ref to `deleteTransaction`
- [x] `useSplitTransaction.ts`: Rename `softDeleteSplitTransaction`→`deleteSplitTransaction`
- [x] `finance.types.ts`: Remove `isDeleted` from `FinanceAccount`
- [x] `RecurrentesScreen.tsx`: Remove `loan.isDeleted` filter + `isDeleted` from `LoanRow` type
- [x] `PlanningTabContent.tsx`: Remove `loan.isDeleted` filter + `isDeleted` from `LoanRow` type
- [x] `useFinanceLoansSummary.ts`: Remove `loan.isDeleted` filter
- [x] `useLoanDetail.ts`: Remove `isDeleted` from `LoanListRow` type

## Commit 7 — Tests + i18n ✅

- [x] `convex/tests/`: Update all test files that reference isDeleted/deletedAt
  - `finance.getUpcomingRecurring.test.ts`: Remove `isDeleted`/`deletedAt` from helpers, update soft-delete test to hard-delete
  - `finance.splits.test.ts`: Remove `deletedAt` from `makeExpense` opts
  - `finance.accountBalanceBackfill.test.ts`: Remove `deletedAt` from helpers + old-approach code, update test to hard-delete
  - `transactionTime.test.ts`: Rename `txApi.softDeleteTransaction` → `txApi.deleteTransaction`
  - `cycleAccumulation.test.ts`: Rename `txApi.softDeleteTransaction` → `txApi.deleteTransaction`, update test descriptions
  - `crossOwnership.test.ts`: Update comment (`softDeleteTransaction` → `deleteTransaction`)
  - `finance.loans.test.ts`: Update `isDeleted` comments
- [x] `i18n/es.ts`: Remove `validation_initial_balance_delete`
- [x] `i18n/en.ts`: Remove `validation_initial_balance_delete`
- [x] Remove any other soft-delete-related i18n keys (none found)

## Final Validation (for commit 8) ✅

- [x] `npx convex codegen`
- [x] `npx tsc --noEmit`
- [x] `npm run test` — all regressions fixed; remaining 13 failures are pre-existing (loanMath schedule contract, loan calc precision, financeUnifiedBudget contract)
- [x] `npm run lint`
- [x] `npm run check-domains`
- [x] Remove `_debugPurgeSoftDeletes.ts` and `_debugPurgeAllFinance.ts` (already don't exist)
- [x] Fix `finance.budgetRules.test.ts` (4 tests: update from `isActive: false` to `toBeNull()` for hard-deleted rules)
- [x] Fix `cycleClose.test.ts` (1 test: `ctx.db.patch(creditId,{})` → `ctx.db.delete("finance_accounts", creditId)`)
- [x] Fix `finance.loans.test.ts` (1 test: `ctx.db.patch(recurringId,{updatedAt:0})` → `ctx.db.delete("finance_recurring", recurringId)`)
- [x] Fix `finance.budgets.test.ts` (2 tests: remove soft-delete budget insert, use `archiveBudget` for active-budget-delete test)
