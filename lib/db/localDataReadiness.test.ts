import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('./localDataReadiness.ts', import.meta.url)), 'utf8')

describe('local data readiness contract', () => {
  it('covers owned finance, fitness, and health rows without shared grants', () => {
    expect(source).toContain('financeAccounts')
    for (const table of [
      'financeStores', 'financeLoans', 'financeRecurring', 'financeBudgets',
      'financeBudgetRules', 'financeGoals', 'financeSavings',
      'financeLoanRatePeriods', 'financeLoanAmortizationEvents',
      'financeLoanBalanceAdjustments', 'financeSplitItems', 'financeNotifications',
      'financeWealthAllocations', 'financeInvestmentGroups', 'financeInvestmentAssets',
      'financeEmergencyFunds', 'financeEmergencyFundAllocations',
      'fitnessRoutines', 'fitnessExercises', 'fitnessCalendarAssignments',
      'fitnessWorkoutLogs', 'fitnessExerciseNotes', 'fitnessWorkouts',
    ]) expect(source).toContain(table)
    expect(source).toContain('fitnessWorkouts')
    expect(source).toContain('healthTrackers')
    expect(source).toContain('eq(userTable.userId, userId)')
    expect(source).not.toContain('share_grants')
  })

  it('excludes archived health rows and documents empty semantics', () => {
    expect(source).toContain('isNull(archivedAt)')
    expect(source).toContain('Shared-visible rows do not')
    expect(source).toContain('archivedAt')
    expect(source).toContain('return false')
  })
})
