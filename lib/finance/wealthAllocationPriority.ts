import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'

export type WealthAllocationPriority = 'fixed' | 'goal' | 'free'

export const DEFAULT_WEALTH_ALLOCATION_PRIORITY: WealthAllocationPriority[] = ['fixed', 'goal', 'free']

export type AutofillGoal = {
  id: string
  suggestedMonthly: number
  remaining: number
}

export function buildPriorityWealthAllocation(
  amount: number,
  pillar: WealthPillar,
  priority: readonly WealthAllocationPriority[],
  fixedRemaining: number,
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
    if (destination === 'fixed') {
      add({ pillar, purpose: 'fixed', amount: Math.min(remaining, Math.max(0, fixedRemaining)), order: 0 })
    } else if (destination === 'goal') {
      for (const goal of goals) {
        if (remaining <= 0) break
        add({ pillar, purpose: 'goal', goalId: goal.id, amount: Math.min(remaining, Math.max(0, goal.suggestedMonthly), Math.max(0, goal.remaining)), order: 0 })
      }
    } else if (destination === 'free') {
      add({ pillar, purpose: 'free', amount: remaining, order: 0 })
    }
  }

  if (!lines.some((line) => line.purpose === 'free')) {
    lines.push({ pillar, purpose: 'free', amount: remaining, order: lines.length })
  }
  return lines
}
