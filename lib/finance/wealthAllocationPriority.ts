import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import type { GoalPurpose } from '@/lib/types/finance'

export type WealthAllocationPriority = 'goal' | 'emergency_fund' | 'expense_saving' | 'free'

export const DEFAULT_WEALTH_ALLOCATION_PRIORITY: WealthAllocationPriority[] = ['emergency_fund', 'expense_saving', 'goal', 'free']

export type AutofillGoal = {
  id: string
  suggestedMonthly: number
  remaining: number
  purpose?: GoalPurpose
}

export function buildPriorityWealthAllocation(
  amount: number,
  pillar: WealthPillar,
  priority: readonly WealthAllocationPriority[],
  goals: readonly AutofillGoal[],
): WealthAllocationLine[] {
  let remaining = Math.max(0, amount)
  const lines: WealthAllocationLine[] = []
  const add = (line: WealthAllocationLine) => {
    if (line.amount <= 0) return
    lines.push({ ...line, order: lines.length })
    remaining -= line.amount
  }

  for (const destination of priority) {
    if (destination === 'free') {
      add({ pillar, purpose: 'free', amount: remaining, order: 0 })
    } else {
      for (const goal of goals) {
        if ((goal.purpose ?? 'goal') !== destination) continue
        if (remaining <= 0) break
        add({ pillar, purpose: destination, goalId: goal.id, amount: Math.min(remaining, Math.max(0, goal.suggestedMonthly), Math.max(0, goal.remaining)), order: 0 })
      }
    }
  }

  if (!lines.some((line) => line.purpose === 'free')) {
    lines.push({ pillar, purpose: 'free', amount: remaining, order: lines.length })
  }
  return lines
}
