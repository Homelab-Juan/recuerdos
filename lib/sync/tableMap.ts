import {
  financeAccounts,
  financeTransactions,
  financeCategories,
  financeStores,
  financeLoans,
  financeRecurring,
  financeMonthlySummaries,
  financeBudgets,
  financeBudgetRules,
  financeGoals,
  financeSavings,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeLoanBalanceAdjustments,
  financeSplitItems,
  financeNotifications,
  shareGrants,
  userPreferences,
  financeWealthAllocations,
  financeInvestmentGroups,
  financeInvestmentAssets,
  financeEmergencyFunds,
  financeEmergencyFundAllocations,
  financeSinkingFunds,
  financeSinkingFundFunding,
} from "@/lib/db/schema";
import {
  fitnessRoutines,
  fitnessExercises,
  fitnessCalendarAssignments,
  fitnessWorkoutLogs,
  fitnessExerciseNotes,
  fitnessWorkouts,
} from "@/lib/db/schema";
import {
  healthTrackers,
  healthEvents,
  healthTrackerItems,
} from "@/lib/db/schema";

export interface TableMapping {
  table: any; // The Drizzle table definition
  idColumn: string; // Column name to match on for upsert ('convexId' for most tables)
}

export const TABLE_MAP: Record<string, TableMapping> = {
  finance_accounts: { table: financeAccounts, idColumn: "convexId" },
  finance_transactions: { table: financeTransactions, idColumn: "convexId" },
  finance_categories: { table: financeCategories, idColumn: "convexId" },
  finance_stores: { table: financeStores, idColumn: "convexId" },
  finance_loans: { table: financeLoans, idColumn: "convexId" },
  finance_recurring: { table: financeRecurring, idColumn: "convexId" },
  finance_monthly_summaries: {
    table: financeMonthlySummaries,
    idColumn: "id",
  },
  finance_budgets: { table: financeBudgets, idColumn: "convexId" },
  finance_budget_rules: { table: financeBudgetRules, idColumn: "convexId" },
  finance_goals: { table: financeGoals, idColumn: "convexId" },
  finance_savings: { table: financeSavings, idColumn: "convexId" },
  finance_loan_rate_periods: {
    table: financeLoanRatePeriods,
    idColumn: "convexId",
  },
  finance_loan_amortization_events: {
    table: financeLoanAmortizationEvents,
    idColumn: "convexId",
  },
  finance_loan_balance_adjustments: {
    table: financeLoanBalanceAdjustments,
    idColumn: "convexId",
  },
  fitness_routines: { table: fitnessRoutines, idColumn: "convexId" },
  fitness_exercises: { table: fitnessExercises, idColumn: "convexId" },
  fitness_calendar_assignments: {
    table: fitnessCalendarAssignments,
    idColumn: "convexId",
  },
  fitness_workout_logs: { table: fitnessWorkoutLogs, idColumn: "convexId" },
  fitness_exercise_notes: { table: fitnessExerciseNotes, idColumn: "convexId" },
  fitness_workouts: { table: fitnessWorkouts, idColumn: "convexId" },
  health_trackers: { table: healthTrackers, idColumn: "convexId" },
  health_events: { table: healthEvents, idColumn: "convexId" },
  health_tracker_items: { table: healthTrackerItems, idColumn: "convexId" },
  user_preferences: { table: userPreferences, idColumn: "convexId" },
  finance_split_items: { table: financeSplitItems, idColumn: "convexId" },
  finance_notifications: { table: financeNotifications, idColumn: "convexId" },
  share_grants: { table: shareGrants, idColumn: "convexId" },
  finance_wealth_allocations: { table: financeWealthAllocations, idColumn: "convexId" },
  finance_investment_groups: { table: financeInvestmentGroups, idColumn: "convexId" },
  finance_investment_assets: { table: financeInvestmentAssets, idColumn: "convexId" },
  finance_emergency_funds: { table: financeEmergencyFunds, idColumn: "convexId" },
  finance_emergency_fund_allocations: { table: financeEmergencyFundAllocations, idColumn: "convexId" },
  finance_sinking_funds: { table: financeSinkingFunds, idColumn: "convexId" },
  finance_sinking_fund_funding: { table: financeSinkingFundFunding, idColumn: "convexId" },
};
