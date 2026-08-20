import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'

export type WealthBudgetRow = {
  id: string
  name: string
  pillar: WealthPillar
  purpose: WealthAllocationLine['purpose']
  planned: number
  realized: number
  transactionIds: string[]
  targetId?: string
}

export function buildWealthBudgetRows(
  pillar: WealthPillar,
  allocations: Array<{ transactionId: string; monthKey: string; lines: WealthAllocationLine[] }>,
  labels: { goals: Record<string, string>; assets: Record<string, string>; fixed: string; free: string; goal: string; asset: string },
  plannedFixed = 0,
  plannedGoals: Record<string, number> = {},
): WealthBudgetRow[] {
  const rows = new Map<string, WealthBudgetRow>()
  const add = (purpose: WealthAllocationLine['purpose'], targetId: string | undefined, name: string, amount: number) => {
    const id = `${pillar}:${purpose}:${targetId ?? 'free'}`
    const row = rows.get(id) ?? { id, name, pillar, purpose, planned: purpose === 'fixed' ? plannedFixed : purpose === 'goal' ? plannedGoals[targetId ?? ''] ?? 0 : 0, realized: 0, transactionIds: [], ...(targetId ? { targetId } : {}) }
    row.realized += amount
    rows.set(id, row)
  }
  for (const entry of allocations) {
    for (const line of entry.lines) {
      if (line.pillar !== pillar) continue
      const targetId = line.purpose === 'goal' ? line.goalId : line.purpose === 'asset' ? line.assetId : undefined
      const name = line.purpose === 'goal' ? labels.goals[targetId ?? ''] ?? labels.goal : line.purpose === 'asset' ? labels.assets[targetId ?? ''] ?? labels.asset : line.purpose === 'fixed' ? labels.fixed : labels.free
      add(line.purpose, targetId, name, line.amount)
      const row = rows.get(`${pillar}:${line.purpose}:${targetId ?? 'free'}`)
      if (row && !row.transactionIds.includes(entry.transactionId)) row.transactionIds.push(entry.transactionId)
    }
  }
  if (plannedFixed > 0 && !rows.has(`${pillar}:fixed:free`)) add('fixed', undefined, labels.fixed, 0)
  for (const [goalId, planned] of Object.entries(plannedGoals)) {
    if (planned > 0 && !rows.has(`${pillar}:goal:${goalId}`)) {
      add('goal', goalId, labels.goals[goalId] ?? labels.goal, 0)
    }
  }
  return [...rows.values()]
}
