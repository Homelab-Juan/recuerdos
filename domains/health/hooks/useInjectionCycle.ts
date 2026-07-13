import { useCurrentUserId } from '@/lib/auth';
import { eventRepository } from '@/lib/repositories';
import { useEffect, useMemo, useRef, useState } from 'react';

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
  const [selectedCycleDay, setSelectedCycleDay] = useState<SelectedCycleDay | null>(null);
  const prevEditingCycleRef = useRef(editingCycle);

  useEffect(() => {
    if (editingCycle === prevEditingCycleRef.current) return;
    prevEditingCycleRef.current = editingCycle;

    if (!editingCycle || !userId) {
      setSelectedCycleDay(null);
      return;
    }

    let cancelled = false;

    eventRepository.listByParent(userId, editingCycle.injectionEventId).then((childEvents) => {
      if (cancelled) return;

      const matching = childEvents.find((e) => e.cycleDay === editingCycle.cycleDay);
      if (!matching) {
        setSelectedCycleDay({
          cycleDay: editingCycle.cycleDay,
          dayKey: '',
          effects: [],
          notes: '',
        });
        return;
      }

      const data = dataAsRecord(matching.data);
      const payload = (data.payload as Record<string, unknown>) ?? {};
      const sideEffects = (payload.sideEffects as SideEffectEntry[]) ?? [];
      const notes = typeof payload.notes === 'string' ? payload.notes : '';

      setSelectedCycleDay({
        cycleDay: editingCycle.cycleDay,
        dayKey: matching.dayKey,
        eventId: matching.id,
        effects: sideEffects,
        notes,
      });
    });

    return () => { cancelled = true; };
  }, [editingCycle, userId]);

  const selectedCycle = useMemo(() => {
    if (!editingCycle || !userId) return null;
    return {
      injection: {
        _id: editingCycle.injectionEventId,
      },
    };
  }, [editingCycle, userId]);

  return {
    selectedCycle,
    selectedCycleDay,
  };
}
