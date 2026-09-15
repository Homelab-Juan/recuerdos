import { useCallback, useState } from 'react';

import { loanBalanceAdjustmentRepository } from '@/lib/repositories';
import type { CreateLoanBalanceAdjustment } from '@/lib/repositories/finance/loanBalanceAdjustmentRepository';

/**
 * Hook-owned loan balance-adjustment write (proposal
 * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, option B1a).
 *
 * The modal keeps its validation and form state locally; the
 * `loanBalanceAdjustmentRepository.create` call lives here so UI
 * components hold no persistence logic.
 */
export function useLoanBalanceAdjustment() {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const createAdjustment = useCallback(async (input: CreateLoanBalanceAdjustment): Promise<void> => {
    setIsSubmitting(true);
    try {
      await loanBalanceAdjustmentRepository.create(input);
    } finally {
      setIsSubmitting(false);
    }
  }, []);

  return { createAdjustment, isSubmitting };
}
