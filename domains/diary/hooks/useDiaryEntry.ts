/**
 * One day, on demand.
 *
 * `useDiary` is the timeline; this is the single day. It reads the stored entry
 * first and only synthesises when there is none, so opening `/diary` and tapping
 * a gap does not re-query a day that is already there. `resynthesise` forces a
 * fresh read, which is what the screen's refresh uses after new data lands.
 */
import { useAuthState } from '@/lib/auth';
import { t as tDiary } from '@/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';

import { isDayKey, synthesiseEntry, type DiaryEntry } from '../journal';
import { readDiaryEntry, upsertDiaryEntry } from '../store';

export type UseDiaryEntryResult = {
  entry: DiaryEntry | null;
  isLoading: boolean;
  error: string | null;
  resynthesise: () => Promise<DiaryEntry | null>;
};

export function useDiaryEntry(dayKey: string, options: { auto?: boolean } = {}): UseDiaryEntryResult {
  const { userId } = useAuthState();
  const auto = options.auto !== false;
  const [entry, setEntry] = useState<DiaryEntry | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const valid = isDayKey(dayKey);

  useEffect(() => {
    if (!valid || !userId) {
      setEntry(null);
      setError(null);
      return;
    }
    const stored = readDiaryEntry(dayKey, userId);
    if (stored || !auto) {
      setEntry(stored);
      setIsLoading(false);
      return;
    }
    // No stored entry and auto is on: synthesise it once.
    const controller = new AbortController();
    inFlight.current = controller;
    setIsLoading(true);
    void synthesiseEntry(dayKey, userId, new Date())
      .then((synthesised) => {
        if (controller.signal.aborted) return;
        setEntry(upsertDiaryEntry(synthesised, userId).find((row) => row.dayKey === dayKey) ?? synthesised);
        setError(null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(tDiary('diary.entry.entry_failed'));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        inFlight.current = null;
        setIsLoading(false);
      });
    return () => controller.abort();
  }, [auto, dayKey, userId, valid]);

  const resynthesise = useCallback(async () => {
    if (!valid || !userId) return null;
    const controller = new AbortController();
    inFlight.current?.abort();
    inFlight.current = controller;
    setIsLoading(true);
    try {
      const synthesised = await synthesiseEntry(dayKey, userId, new Date());
      if (controller.signal.aborted) return null;
      setEntry(upsertDiaryEntry(synthesised, userId).find((row) => row.dayKey === dayKey) ?? synthesised);
      setError(null);
      return synthesised;
    } catch {
      if (!controller.signal.aborted) setError(tDiary('diary.entry.entry_failed'));
      return null;
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, [dayKey, userId, valid]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { entry, isLoading, error, resynthesise };
}
