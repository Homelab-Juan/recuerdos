import type { EmergencyFundAccountBalance, EmergencyFundAllocation } from '@/lib/types/finance'

export type AllocationByAccount = {
  accountId: string
  name: string
  amount: number
}

export function aggregateEmergencyFundAllocations(
  allocations: EmergencyFundAllocation[],
  savingsAccounts: EmergencyFundAccountBalance[],
): AllocationByAccount[] {
  const names = new Map(savingsAccounts.map((account) => [String(account.accountId), account.name]))
  const totals = new Map<string, AllocationByAccount>()
  for (const allocation of allocations) {
    const accountId = String(allocation.accountId)
    const current = totals.get(accountId)
    if (current) current.amount += allocation.amount
    else totals.set(accountId, { accountId, name: names.get(accountId) ?? accountId, amount: allocation.amount })
  }
  return [...totals.values()]
}
