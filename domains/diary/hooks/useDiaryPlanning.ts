/**
 * The plan, from the journal.
 *
 * Two steps, deliberately separated. The pattern half is a pure function of the
 * entries, so it is computed during render — cheap over a 30-day window, and it
 * picks up a locale change without a cache to invalidate. The profile half needs
 * SQL, so it is an effect that *widens* a claim the entries already support and
 * never creates one of its own.
 *
 * The entries-only plan is returned immediately, so the screen never shows a
 * spinner for content it already holds; `isLoading` is only true while the
 * entries are still too few to plan from at all.
 */
import { useAuthState } from '@/lib/auth';
import { buildUserProfile } from '@/lib/ai/v2/conversation/memory';
import { useEffect, useMemo, useState } from 'react';

import { diaryLocale } from '../format';
import type { DiaryEntry } from '../journal';
import { buildDiaryPlan, withProfileBaseline, type DiaryPlan } from '../planning';

export type UseDiaryPlanningResult = {
  plan: DiaryPlan | null;
  /**
   * The live profile read has not landed yet. `plan` is already usable without
   * it, so this is a hint, not a gate — there is deliberately no `isLoading`,
   * because the plan is computed synchronously from the entries and a spinner
   * for content the screen already holds would be a lie.
   */
  isEnriching: boolean;
};

export function useDiaryPlanning(entries: DiaryEntry[], options: { now?: Date } = {}): UseDiaryPlanningResult {
  const { userId } = useAuthState();
  const [enriched, setEnriched] = useState<DiaryPlan | null>(null);
  const [isEnriching, setIsEnriching] = useState(false);

  // Recomputed per render on purpose: `t()` follows the active locale and a
  // memo keyed on the entries would keep rendering the old language.
  const base = useMemo(
    () => (entries.length === 0 ? null : buildDiaryPlan(entries, null, options.now ?? new Date(), diaryLocale())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, options.now?.getTime()],
  );

  const scopeKey = `${userId ?? ''}:${base?.generatedAt ?? ''}:${base?.patterns.map((p) => p.id).join('|') ?? ''}`;

  useEffect(() => {
    if (!base || !userId || base.insufficient) {
      setEnriched(null);
      setIsEnriching(false);
      return;
    }
    let live = true;
    setIsEnriching(true);
    void buildUserProfile(userId, new Date(base.generatedAt))
      .then((profile) => {
        if (live) setEnriched(withProfileBaseline(base, profile, diaryLocale()));
      })
      .catch(() => {
        // A refused or timed-out profile read leaves the entries-only plan.
        if (live) setEnriched(null);
      })
      .finally(() => {
        if (live) setIsEnriching(false);
      });
    return () => {
      live = false;
    };
    // `scopeKey` collapses the inputs that can change the profile half.
  }, [base, scopeKey, userId]);

  return { plan: enriched ?? base, isEnriching };
}
