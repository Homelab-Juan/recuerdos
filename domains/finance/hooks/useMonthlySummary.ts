import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useState, useEffect, useCallback } from 'react';

import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';

export function useMonthlySummary(monthKey: string) {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_monthly_summaries', 'finance_transactions']);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof dashboardRepository.getMonthlySummary>> | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const result = await dashboardRepository.getMonthlySummary(userId, monthKey);
      setSummary(result);
    } catch (e) {
      console.error('[useMonthlySummary] load failed', e);
      setSummary(undefined);
    }
  }, [userId, monthKey]);

  useEffect(() => {
    load();
  }, [load, writeCount]);

  return summary;
}
