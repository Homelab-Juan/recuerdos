// Re-export all public finance APIs
export { createAccount, listAccounts, updateAccount } from "./accounts";
export { createCategory, deleteCategory, listCategories, updateCategory } from "./categories";
export { getAccountBalances, getCategoryBreakdown, getFinanceDashboard, getMonthlySummary } from "./dashboard";
export { listOpenBillingCycles } from "./billingCyclesQueries";
export type { OpenBillingCycleRow } from "./billingCyclesQueries";
// Legacy trackerGoals-based goals (kept for backward compat with the
// older health-tracker-based finance goal UI). The new canonical API
// lives in financeGoals and is re-exported below as createGoal etc.
export { deleteGoal, getGoalProgress, hardDeleteGoal, listActiveGoals } from "./goals";
export { addMember, createGroup, listUserGroups, removeMember } from "./groups";
export { createLoan, getLoanStatus, getLoanDetail, updateLoan, deleteLoan, getYearlyLoansProjection } from "./loans";
export { createRecurring, listRecurring, updateRecurring, deleteRecurring, getRecurringYearProjection } from "./recurring";
export { createSavingGoal, listSavingsStatus } from "./savings";
export { createStore, deleteStore, listStores, updateStore } from "./stores";
export { createTransaction, listTransactions, softDeleteTransaction, updateTransaction } from "./transactions";
export { listVisibleAccounts, listVisibleDashboardData, listVisibleTransactions } from "./visibility";

// Goal-oriented engine (PR 1-3): pillar bubble view, goal math helpers.
export { getPillarBubbleView } from "./presupuestoEngine";
export type { PillarBubbleView, PillarRow } from "./presupuestoEngine";

// Bubble redesign: category-tree engine (sibling of presupuestoEngine;
// consumed only by the new `BubbleCanvas`). Pending-recurring
// occurrences are folded into `R` here (not into a separate `pending`
// field) per the bubble redesign spec.
export { getBudgetTree, getBudgetTreeForYear, computePlannedForRule } from "./budgetTree";
export type { BudgetTree, BudgetTreeNode, BudgetYearGrid } from "./budgetTree";
export { expectedOccurrencesInMonth } from "./presupuestoEngine";
export {
  planMonthlyContribution,
  realizedForRule,
  validateGoalAllocations,
  monthsBetween,
  addMonths,
} from "./goalMath";
export {
  countMonths,
  enumerateMonths,
  enumerateYearlyMonths,
  monthKeyFromDate,
  monthsInYear,
  shiftMonth,
  validateMonthKeyShape,
} from "./monthKeys";
export {
  financePillarValidator,
  goalAllocationsValidator,
  recurringFrequencyValidator,
} from "./validators";
export type { FinancePillar, RecurringFrequency } from "./validators";

// PR 5: CRUD for budget rules and finance_goals.
export {
  createBudgetRule,
  updateBudgetRule,
  archiveBudgetRule,
  archiveBudgetRuleFromMonth,
  setBudgetForMonth,
  listBudgetRules,
  listGoalRulesForUser,
  getRuleById,
} from "./budgetRules";
export {
  createGoal,
  updateGoal,
  archiveGoal,
  listGoals,
  listGoalsWithProgress,
  getGoal,
} from "./financeGoals";

// PR 9: CRUD for first-class budgets.
export {
  listBudgets,
  getActiveBudget,
  getActiveBudgetId,
  getBudget,
  createBudget,
  updateBudget,
  archiveBudget,
  setActiveBudget,
  devWipeAllFinanceData,
} from "./budgets";

// PR 6: goalAllocations write path on transactions.
export {
  createTransactionWithAllocations,
  updateTransactionWithAllocations,
} from "./transactionEnhancements";

