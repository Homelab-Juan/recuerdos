import { and, eq, isNull } from 'drizzle-orm'
import {
  financeAccounts,
  financeCategories,
  financeTransactions,
  financeStores,
  financeLoans,
  financeRecurring,
  financeBudgets,
  financeBudgetRules,
  financeGoals,
  financeSavings,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeLoanBalanceAdjustments,
  financeSplitItems,
  financeNotifications,
  financeWealthAllocations,
  financeInvestmentGroups,
  financeInvestmentAssets,
  financeEmergencyFunds,
  financeEmergencyFundAllocations,
  fitnessExercises,
  fitnessRoutines,
  fitnessCalendarAssignments,
  fitnessWorkoutLogs,
  fitnessExerciseNotes,
  fitnessWorkouts,
  healthEvents,
  healthTrackers,
  healthTrackerItems,
} from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

const userTables: Array<{ table: any; archivedAt?: any }> = [
  { table: financeAccounts },
  { table: financeCategories },
  { table: financeTransactions },
  { table: financeStores },
  { table: financeLoans },
  { table: financeRecurring },
  { table: financeBudgets },
  { table: financeBudgetRules },
  { table: financeGoals },
  { table: financeSavings },
  { table: financeLoanRatePeriods },
  { table: financeLoanAmortizationEvents },
  { table: financeLoanBalanceAdjustments },
  { table: financeSplitItems },
  { table: financeNotifications },
  { table: financeWealthAllocations },
  { table: financeInvestmentGroups },
  { table: financeInvestmentAssets },
  { table: financeEmergencyFunds },
  { table: financeEmergencyFundAllocations },
  { table: fitnessExercises },
  { table: fitnessRoutines },
  { table: fitnessCalendarAssignments },
  { table: fitnessWorkoutLogs },
  { table: fitnessExerciseNotes },
  { table: fitnessWorkouts },
  { table: healthEvents },
  { table: healthTrackers, archivedAt: healthTrackers.archivedAt },
  { table: healthTrackerItems, archivedAt: healthTrackerItems.archivedAt },
]

/**
 * Counts usable rows owned by the current user across all locally restorable
 * finance, fitness, and health tables. Shared-visible rows do not count:
 * grants are intentionally never joined. Archived rows are excluded where
 * the schema provides an `archivedAt` column; the other tables have no
 * archive/soft-delete column.
 */
export async function hasLocalData(userId: string): Promise<boolean> {
  const db = await getDb()

  for (const { table, archivedAt } of userTables) {
    // The schema tables share these columns, but Drizzle's heterogeneous
    // union cannot express that common shape without widening the table.
    const userTable = table as any
    const ownerOnly = eq(userTable.userId, userId)
    const row = await (db as any)
      .select({ id: userTable.id })
      .from(userTable)
      .where(archivedAt ? and(ownerOnly, isNull(archivedAt)) : ownerOnly)
      .limit(1)
      .get()
    if (row) return true
  }

  return false
}
