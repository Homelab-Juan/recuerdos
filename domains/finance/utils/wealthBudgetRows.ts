import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'

export type WealthBudgetRow = {
  id: string
  name: string
  pillar: WealthPillar
  purpose: WealthAllocationLine['purpose']
  planned: number
  realized: number
  targetId?: string
}

export function buildWealthBudgetRows(
  pillar: WealthPillar,
  allocations: Array<{ monthKey: string; lines: WealthAllocationLine[] }>,
  labels: { goals: Record<string, string>; assets: Record<string, string> },
  plannedFixed = 0,
): WealthBudgetRow[] {
  const rows = new Map<string, WealthBudgetRow>()
  const add = (purpose: WealthAllocationLine['purpose'], targetId: string | undefined, name: string, amount: number) => {
    const id = `${pillar}:${purpose}:${targetId ?? 'free'}`
    const row = rows.get(id) ?? { id, name, pillar, purpose, planned: purpose === 'fixed' ? plannedFixed : 0, realized: 0, ...(targetId ? { targetId } : {}) }
    row.realized += amount
    rows.set(id, row)
  }
  for (const entry of allocations) {
    for (const line of entry.lines) {
      if (line.pillar !== pillar) continue
      const targetId = line.purpose === 'goal' ? line.goalId : line.purpose === 'asset' ? line.assetId : undefined
      const name = line.purpose === 'goal' ? labels.goals[targetId ?? ''] ?? 'Goal' : line.purpose === 'asset' ? labels.assets[targetId ?? ''] ?? 'Asset' : line.purpose === 'fixed' ? 'Fixed' : 'Free'
      add(line.purpose, targetId, name, line.amount)
    }
  }
  if (plannedFixed > 0 && !rows.has(`${pillar}:fixed:free`)) add('fixed', undefined, 'Fixed', 0)
  return [...rows.values()]
}
