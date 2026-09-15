import { useCallback } from 'react';

import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { wealthRepository } from '@/lib/repositories/finance/wealthRepository';

export type EmergencyWithdrawalInput = {
  userId: string;
  accountId: string;
  amount: number;
  reason: string;
  reserveId: string;
  now?: number;
};

/**
 * Hook-owned emergency-withdrawal write (proposal
 * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, option B1a).
 *
 * Moved out of `components/wealth/emergencyWithdrawal.ts` so UI
 * components hold no persistence logic. Writes the expense transaction
 * locally first, then attaches the negative reserve allocation to it;
 * the reserve plan rows themselves are never mutated.
 */
export function useEmergencyWithdrawal() {
  const withdraw = useCallback(async (params: EmergencyWithdrawalInput) => {
    const now = params.now ?? Date.now();
    const transaction = await transactionRepository.create({
      userId: params.userId as never,
      accountId: params.accountId as never,
      amount: params.amount,
      kind: 'expense',
      name: params.reason.trim(),
      pillar: 'savings',
      dayKey: new Date(now).toISOString().slice(0, 10),
      occurredAt: now,
    });
    await wealthRepository.replaceAllocations(params.userId, transaction.id, [{
      pillar: 'savings',
      purpose: 'reserve_withdrawal',
      amount: -params.amount,
      reserveId: params.reserveId,
      order: 0,
    }]);
    return transaction;
  }, []);

  return { withdraw };
}
