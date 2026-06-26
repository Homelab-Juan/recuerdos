import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useMemo } from 'react';

export function useInjectionCycle(
  editingCycle: { injectionEventId: Id<'health_events'>; cycleDay: number } | null,
) {
  const selectedCycle = useCachedQuery(
     api["health/medication"].getInjectionCycle,
    editingCycle ? { injectionEventId: editingCycle.injectionEventId } : 'skip',
  );

  const selectedCycleDay = useMemo(() => {
    if (!editingCycle || !selectedCycle) {
      return null;
    }

    return selectedCycle.days.find((day) => day.cycleDay === editingCycle.cycleDay) ?? null;
  }, [editingCycle, selectedCycle]);

  return {
    selectedCycle,
    selectedCycleDay,
  };
}
