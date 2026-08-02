// Re-export all public finance APIs
export { listOpenBillingCycles } from "./billingCyclesQueries";
export type { OpenBillingCycleRow } from "./billingCyclesQueries";
export { getAccountBalances, getCategoryBreakdown, getFinanceDashboard, getMonthlySummary } from "./dashboard";
export { createLoan, deleteLoan, getLoanDetail, getLoanStatus, getYearlyLoansProjection, updateLoan } from "./loans";
export { getRecurringYearProjection } from "./recurring";
export { listStores } from "./stores";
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

// PR 5: budget-rule helpers. Only `archiveBudgetRuleFromMonth` remains
// (the year-grid detonation path); the rest moved to the local
// `budgetRuleRepository`.
export { archiveBudgetRuleFromMonth } from "./budgetRules";

// PR 9: budgets. Only `listBudgets` remains (needs-decision); the rest
// moved to the local `budgetRepository`.
export { listBudgets } from "./budgets";
