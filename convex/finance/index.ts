// Re-export all public finance APIs
export { createAccount, listAccounts, updateAccount } from "./accounts";
export { createCategory, deleteCategory, listCategories, updateCategory } from "./categories";
export { getAccountBalances, getCategoryBreakdown, getFinanceDashboard, getMonthlySummary } from "./dashboard";
export { createGoal, deleteGoal, getGoal, getGoalProgress, hardDeleteGoal, listActiveGoals, listGoals, updateGoal } from "./goals";
export { addMember, createGroup, listUserGroups, removeMember } from "./groups";
export { createLoan, getLoanStatus, updateLoan, deleteLoan } from "./loans";
export { createRecurring, listRecurring, updateRecurring, deleteRecurring } from "./recurring";
export { createSavingGoal, listSavingsStatus } from "./savings";
export { createTransaction, listTransactions, softDeleteTransaction, updateTransaction } from "./transactions";
export { listVisibleAccounts, listVisibleDashboardData, listVisibleTransactions } from "./visibility";

// Goal-oriented engine (PR 1-3): pillar bubble view, goal math helpers.
export { getPillarBubbleView } from "./presupuestoEngine";
export type { PillarBubbleView, PillarRow } from "./presupuestoEngine";
export {
  planMonthlyContribution,
  realizedForRule,
  validateGoalAllocations,
  monthsBetween,
  addMonths,
} from "./goalMath";
export {
  financePillarValidator,
  goalAllocationsValidator,
  recurringFrequencyValidator,
} from "./validators";
export type { FinancePillar, RecurringFrequency } from "./validators";

