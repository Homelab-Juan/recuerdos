import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useState, useEffect, useCallback } from 'react';

import { dashboardRepository, type MonthlySummaryRecord } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';

export function useMonthlySummaries() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount([
    'finance_monthly_summaries',
    'finance_categories',
    'finance_accounts',
    'finance_loans',
    'finance_recurring',
    'finance_savings',
  ]);
  const [summaries, setSummaries] = useState<MonthlySummaryRecord[] | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const result = await dashboardRepository.listMonthlySummaries(userId);
      setSummaries(result);
    } catch (e) {
      console.error('[useMonthlySummaries] load failed', e);
      setSummaries([]);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load, writeCount]);

  return summaries;
}
