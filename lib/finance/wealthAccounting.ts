import type { AccountType } from '@/lib/types/finance'
import type { AccountBucketPair, ActiveGoalForAllocation, AllocationDefaults, WealthAllocationLine, WealthImpact, WealthPillar } from '@/lib/types/wealth'

const EMPTY_IMPACT: WealthImpact = { savings: 0, investment: 0 }

function impactForPillar(pillar: WealthPillar, amount: number): WealthImpact {
  return pillar === 'savings' ? { savings: amount, investment: 0 } : { savings: 0, investment: amount }
}

/** Calculates net wealth movement from both sides of a transfer. */
export function calculateTransferImpact(source: AccountType, destination: AccountType, amount: number): WealthImpact {
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Transfer amount must be a non-negative finite number')
  const sourcePillar = source === 'savings' || source === 'investment' ? source : undefined
  const destinationPillar = destination === 'savings' || destination === 'investment' ? destination : undefined
  if (sourcePillar === destinationPillar) return { ...EMPTY_IMPACT }
  const result = { ...EMPTY_IMPACT }
  if (sourcePillar) {
    const impact = impactForPillar(sourcePillar, -amount)
    result.savings += impact.savings
    result.investment += impact.investment
  }
  if (destinationPillar) {
    const impact = impactForPillar(destinationPillar, amount)
    result.savings += impact.savings
    result.investment += impact.investment
  }
  return result
}

export function transferCreatesWealthAllocation(source: AccountType, destination: AccountType, amount: number): boolean {
  const impact = calculateTransferImpact(source, destination, amount)
  return impact.savings !== 0 || impact.investment !== 0
}

function nearestGoal(goals: ActiveGoalForAllocation[]): ActiveGoalForAllocation | undefined {
  return [...goals].sort((a, b) => {
    if (a.targetDayKey && b.targetDayKey) return a.targetDayKey.localeCompare(b.targetDayKey)
    if (a.targetDayKey) return -1
    if (b.targetDayKey) return 1
    return a.id.localeCompare(b.id)
  })[0]
}

/** Builds an editable, category-free default allocation. */
export function buildDefaultWealthAllocation(amount: number, defaults: AllocationDefaults): WealthAllocationLine[] {
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Allocation amount must be non-negative')
  let remaining = amount
  const lines: WealthAllocationLine[] = []
  const fixed = Math.min(remaining, Math.max(0, defaults.fixedRemaining))
  if (fixed > 0) {
    lines.push({ pillar: defaults.pillar, purpose: 'fixed', amount: fixed, order: lines.length })
    remaining -= fixed
  }
  const goal = nearestGoal(defaults.goals)
  if (goal && remaining > 0) {
    const goalAmount = Math.min(remaining, Math.max(0, goal.targetAmount - goal.currentAmount))
    if (goalAmount > 0) {
      lines.push({ pillar: defaults.pillar, purpose: 'goal', amount: goalAmount, goalId: goal.id, order: lines.length })
      remaining -= goalAmount
    }
  }
  if (remaining > 0 || lines.length === 0) lines.push({ pillar: defaults.pillar, purpose: 'free', amount: remaining, order: lines.length })
  return lines
}

export function allocationTotal(lines: WealthAllocationLine[]): number {
  return lines.reduce((total, line) => total + line.amount, 0)
}

export function hasValidAllocation(lines: WealthAllocationLine[], amount: number): boolean {
  return lines.length > 0 && lines.every((line) => Number.isFinite(line.amount) && line.amount >= 0) && Math.abs(allocationTotal(lines) - amount) < 0.000001
}

/** Sum of the absolute values of all negative (withdrawal) lines. */
export function withdrawalTotal(lines: WealthAllocationLine[]): number {
  return Math.abs(lines.reduce((total, line) => total + Math.min(0, line.amount), 0))
}

export function hasValidWithdrawalAllocation(lines: WealthAllocationLine[], amount: number): boolean {
  return lines.length > 0 && lines.every((line) => Number.isFinite(line.amount) && line.amount <= 0) && Math.abs(withdrawalTotal(lines) - Math.abs(amount)) < 0.000001
}

export function accountBucketPair(source: AccountType, destination: AccountType): AccountBucketPair {
  return { source, destination }
}
