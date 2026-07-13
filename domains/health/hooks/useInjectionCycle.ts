import { useCurrentUserId } from '@/lib/auth';
import { eventRepository } from '@/lib/repositories';
import { useMemo } from 'react';
import type { HealthEvent } from '@/lib/types/health';

function dataAsRecord(data: unknown): Record<string, unknown> {
  return (data ?? {}) as Record<string, unknown>;
}

interface SideEffectEntry {
  effect: string;
  severity?: number;
}

interface SelectedCycleDay {
  cycleDay: number;
  dayKey: string;
  eventId?: string;
  effects: SideEffectEntry[];
  notes?: string;
}

export function useInjectionCycle(
  editingCycle: { injectionEventId: string; cycleDay: number } | null,
) {
  const userId = useCurrentUserId();

  const selectedCycle = useMemo(() => {
    if (!editingCycle || !userId) return null;

    const injectionEventId = editingCycle.injectionEventId;

    // We return a minimal shape — the screen only accesses injection._id for isActiveCycle check.
    // Full cycle computation is deferred to when the cycle day editor is opened.
    return {
      injection: {
        _id: injectionEventId,
      },
    };
  }, [editingCycle, userId]);

  const selectedCycleDay = useMemo<SelectedCycleDay | null>(() => {
    if (!editingCycle || !userId) return null;

    const cycleDay = editingCycle.cycleDay;

    return {
      cycleDay,
      dayKey: '',
      effects: [],
      notes: '',
    };
  }, [editingCycle]);

  return {
    selectedCycle,
    selectedCycleDay,
  };
}
