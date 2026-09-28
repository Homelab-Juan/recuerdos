/**
 * The diary timeline: which days exist, and how to make more of them.
 *
 * `useDiary` is a thin adapter over `store.ts` and `journal.ts`, and holds no
 * domain behaviour of its own — it resolves the scope, keeps the transient
 * render after a user switch empty, and exposes the two actions the screen
 * needs. The same shape as `domains/home/hooks/useHomeData.ts`.
 *
 * Backfill is **bounded**. One day costs three guarded queries, so a naive
 * "synthesise the whole window on mount" would fire ninety of them on a cold
 * start. `refresh` therefore tops up at most `MAX_BACKFILL_DAYS` days per call,
 * oldest first, and the screen's refresh affordance can be pressed again to
 * continue. Nothing is silently skipped: a day that was not synthesised simply
 * has no entry yet, which the timeline shows as an explicit gap.
 */
import { useAuthState } from '@/lib/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { synthesiseEntry, type DiaryEntry } from '../journal';
import { MAX_DIARY_ENTRIES, readDiaryEntries, upsertDiaryEntries } from '../store';

/** Days a single `refresh` may synthesise. Three queries each, so: 21 at most. */
export const MAX_BACKFILL_DAYS = 7;

export type UseDiaryOptions = {
  /** How many days of history to expose. Clamped to the store's window. */
  days?: number;
  /** Re-synthesise days that already have an entry. Off by default. */
  includeExisting?: boolean;
};

export type UseDiaryResult = {
  entries: DiaryEntry[];
  todayKey: string;
  isLoading: boolean;
  isRefreshing: boolean;
  /** False while a logout or identity switch is being reconciled. */
  scopeIsCurrent: boolean;
  /**
   * Identity the current reads belong to, or `null` when there is no scope. A
   * caller that caches per user (the screen's first-visit backfill) keys on this
   * so a new account gets its own first visit rather than the previous one.
   */
  scopeKey: string | null;
  /** True when the window has days with no entry yet. */
  hasGaps: boolean;
  refresh: () => Promise<void>;
};

/** `YYYY-MM-DD`, `n` days from `dayKey` (negative goes back). */
export function shiftDays(dayKey: string, days: number): string {
  const millis = Date.parse(`${dayKey}T00:00:00.000Z`);
  if (!Number.isFinite(millis)) return dayKey;
  return new Date(millis + days * 86_400_000).toISOString().slice(0, 10);
}

export function useDiary(options: UseDiaryOptions = {}): UseDiaryResult {
  const { userId } = useAuthState();
  const days = Math.max(1, Math.min(options.days ?? MAX_DIARY_ENTRIES, MAX_DIARY_ENTRIES));
  const includeExisting = options.includeExisting === true;

  // Protected routes stay mounted across an auth change, so the first render
  // under a new scope can still see the previous scope's reads. The flag below
  // pre-masks it for the render(s) in between, exactly as `useHomeData` does.
  const [activeScope, setActiveScope] = useState(userId);
  useEffect(() => {
    setActiveScope(userId);
  }, [userId]);

  const scopeIsCurrent = userId !== null && activeScope === userId;
  const scopedId = scopeIsCurrent ? userId : null;

  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const inFlight = useRef<AbortController | null>(null);

  const todayKey = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    let live = true;
    if (!scopedId) {
      // A read that has not answered yet must never render as "no diary".
      setEntries([]);
      setIsLoading(false);
      return () => {
        live = false;
      };
    }
    setEntries(readDiaryEntries(scopedId).slice(0, days));
    setIsLoading(false);
    return () => {
      live = false;
    };
  }, [scopedId, days]);

  const refresh = useCallback(async () => {
    if (!scopedId) return;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setIsRefreshing(true);

    try {
      const existing = readDiaryEntries(scopedId);
      const wanted = backfillTargets(
        todayKey,
        days,
        existing.map((entry) => entry.dayKey),
        includeExisting,
      );
      // A full refresh with nothing missing still re-synthesises today, so new
      // records recorded since the last visit show up without a second button.
      const targets = wanted.length === 0 && includeExisting ? [todayKey] : wanted;

      const now = new Date();
      const synthesised: DiaryEntry[] = [];
      for (const dayKey of targets) {
        if (controller.signal.aborted) break;
        const entry = await synthesiseEntry(dayKey, scopedId, now);
        synthesised.push(entry);
      }
      if (controller.signal.aborted) return;

      setEntries(upsertDiaryEntries(synthesised, scopedId).slice(0, days));
    } catch {
      // A failed backfill leaves the stored timeline exactly as it was.
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      setIsRefreshing(false);
    }
  }, [days, includeExisting, scopedId, todayKey]);

  useEffect(() => () => inFlight.current?.abort(), []);

  const known = useMemo(() => new Set(entries.map((entry) => entry.dayKey)), [entries]);
  const hasGaps = useMemo(() => {
    if (!scopeIsCurrent) return false;
    for (let offset = 0; offset < days; offset += 1) {
      if (!known.has(shiftDays(todayKey, -offset))) return true;
    }
    return false;
  }, [days, known, scopeIsCurrent, todayKey]);

  return {
    entries: scopeIsCurrent ? entries : [],
    todayKey,
    isLoading: !scopeIsCurrent || isLoading,
    isRefreshing,
    scopeIsCurrent,
    scopeKey: scopedId ? String(scopedId) : null,
    hasGaps,
    refresh,
  };
}

/** Resolve the day keys a backfill would touch, without performing it. */
export function backfillTargets(todayKey: string, days: number, known: string[], includeExisting = false): string[] {
  const set = new Set(known);
  const wanted: string[] = [];
  for (let offset = 0; offset < days && wanted.length < MAX_BACKFILL_DAYS; offset += 1) {
    const dayKey = shiftDays(todayKey, -offset);
    if (set.has(dayKey) && !includeExisting) continue;
    wanted.push(dayKey);
  }
  return wanted;
}
