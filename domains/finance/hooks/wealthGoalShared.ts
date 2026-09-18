import type { FinanceGoal } from '@/lib/types/finance'
import type { GoalId } from '@/lib/types/branded'

export const GENERAL_SAVINGS_GOAL_ID = 'general-savings' as GoalId

export function isGeneralSavingsGoal(goal: FinanceGoal): boolean {
  return String(goal.id) === String(GENERAL_SAVINGS_GOAL_ID)
}

export type GoalProgress = {
  goal: FinanceGoal
  current: number
  remaining: number
  percent: number
  plannedMonthly: number
  monthsLeft: number
}
