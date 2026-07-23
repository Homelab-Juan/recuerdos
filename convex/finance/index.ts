// Re-export all public finance APIs
export { createAccount, listAccounts, updateAccount } from "./accounts";
export { listOpenBillingCycles } from "./billingCyclesQueries";
export type { OpenBillingCycleRow } from "./billingCyclesQueries";
export { createCategory, deleteCategory, listCategories, updateCategory } from "./categories";
export { getAccountBalances, getCategoryBreakdown, getFinanceDashboard, getMonthlySummary } from "./dashboard";
// Legacy trackerGoals-based goals (kept for backward compat with the
// older health-tracker-based finance goal UI). The new canonical API
// lives in financeGoals and is re-exported below as createGoal etc.
export { deleteGoal, getGoalProgress, hardDeleteGoal, listActiveGoals } from "./goals";
export { createLoan, deleteLoan, getLoanDetail, getLoanStatus, getYearlyLoansProjection, updateLoan } from "./loans";
export { createRecurring, deleteRecurring, getRecurringYearProjection, listRecurring, updateRecurring } from "./recurring";
export { createSavingGoal, listSavingsStatus } from "./savings";
export { createStore, deleteStore, listStores, updateStore } from "./stores";
export { createTransaction, listTransactions, deleteTransaction, updateTransaction } from "./transactions";

// Goal-oriented engine (PR 1-3): pillar bubble view, goal math helpers.
export { getPillarBubbleView } from "./budgetEngine";
export type { PillarBubbleView, PillarRow } from "./budgetEngine";

// Bubble redesign: category-tree engine (sibling of budgetEngine;
// consumed only by the new `BubbleCanvas`). Pending-recurring
// occurrences are folded into `R` here (not into a separate `pending`
// field) per the bubble redesign spec.
export { expectedOccurrencesInMonth, getMonthlyAmount, isBudgetedTransaction } from "./budgetMath";
export { computePlannedForRule, getBudgetTree, getBudgetTreeForYear } from "./budgetTree";
export type { BudgetTree, BudgetTreeNode, BudgetYearGrid } from "./budgetTree";
export {
    addMonths, monthsBetween, planMonthlyContribution,
    realizedForRule,
    validateGoalAllocations
} from "./goalMath";
export {
    countMonths,
    enumerateMonths,
    enumerateYearlyMonths,
    monthKeyFromDate,
    monthsInYear,
    shiftMonth,
    validateMonthKeyShape
} from "./monthKeys";
export {
    financePillarValidator,
    goalAllocationsValidator,
    recurringFrequencyValidator
} from "./validators";
export type { FinancePillar, RecurringFrequency } from "./validators";

// PR 5: CRUD for budget rules and finance_goals.
export {
    archiveBudgetRule,
    archiveBudgetRuleFromMonth, createBudgetRule, getRuleById, listBudgetRules,
    listGoalRulesForUser, setBudgetForMonth, updateBudgetRule
} from "./budgetRules";
export {
    archiveGoal, createGoal, getGoal, listGoals,
    listGoalsWithProgress, updateGoal
} from "./financeGoals";

// PR 9: CRUD for first-class budgets.
export {
    archiveBudget, createBudget, devWipeAllFinanceData, getActiveBudget,
    getActiveBudgetId,
    getBudget, listBudgets, setActiveBudget, updateBudget
} from "./budgets";

// PR 6: goalAllocations write path on transactions.
export {
    createTransactionWithAllocations,
    updateTransactionWithAllocations
} from "./transactionEnhancements";

