import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { wealthRepository } from '@/lib/repositories/finance/wealthRepository'

export async function performEmergencyWithdrawal(params: {
  userId: string
  accountId: string
  amount: number
  reason: string
  reserveId: string
  now?: number
}) {
  const now = params.now ?? Date.now()
  const transaction = await transactionRepository.create({
    userId: params.userId as never,
    accountId: params.accountId as never,
    amount: params.amount,
    kind: 'expense',
    name: params.reason.trim(),
    pillar: 'savings',
    dayKey: new Date(now).toISOString().slice(0, 10),
    occurredAt: now,
  })
  await wealthRepository.replaceAllocations(params.userId, transaction.id, [{
    pillar: 'savings',
    purpose: 'reserve_withdrawal',
    amount: -params.amount,
    reserveId: params.reserveId,
    order: 0,
  }])
  return transaction
}
