import { useCallback } from 'react';
import { billingCycleRepository, type CycleBoundaryRow } from '@/lib/repositories/finance/billingCycleRepository';
import { useCurrentUserId } from '@/lib/auth';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useEffect, useState } from 'react';

type CycleBoundaryState = {
  boundaries: CycleBoundaryRow[];
  isLoading: boolean;
};

export function useCycleBoundaries(): CycleBoundaryState {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_recurring']);
  const [boundaries, setBoundaries] = useState<CycleBoundaryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setBoundaries([]);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    billingCycleRepository.listBoundaries(userId).then((rows) => {
      if (cancelled) return;
      setBoundaries(rows);
      setIsLoading(false);
    });
    return () => { cancelled = true; };
  }, [userId, writeCount]);

  return { boundaries, isLoading };
}

export function useShiftCycleBoundary() {
  const userId = useCurrentUserId();
  return useCallback(
    async (args: { cycleId: string; deltaDays: 1 | -1 }) => {
      if (!userId) throw new Error('Not authenticated');
      return billingCycleRepository.shiftCycleEndDay(userId, args.cycleId, args.deltaDays);
    },
    [userId],
  );
}
