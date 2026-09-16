import { useEffect, useState } from 'react';
import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { budgetRepository } from '@/lib/repositories/finance/budgetRepository';

/**
 * Finding #7 (`docs/architecture/FULL_UI_AUDIT_FINDINGS.md` §4.7): the
 * budget engine derives a live implicit plan from active recurrings even
 * when no Budget row exists, leaving Configuración in a fake empty state.
 *
 * Runs `budgetRepository.ensureDefaultBudget` once per user: accounts with
 * active recurring-derived planning data but no Budget row get a default
 * budget created, activated and synced; genuinely new accounts resolve
 * with `created: false` and no writes. Every write inside `ensure`
 * enqueues to `sync_queue`, so `useBudgets` / `useActiveBudgetRow` /
 * `useBudgetTree` refresh on their own via the write-count runtime —
 * this hook only reports when the check settled so callers can keep the
 * empty-state CTA hidden until then.
 */
export function useEnsureDefaultBudget(): { ensured: boolean; created: boolean } {
  const userId = useCurrentUserId();
  const [state, setState] = useState({ ensured: false, created: false });

  useEffect(() => {
    if (!userId) {
      setState({ ensured: true, created: false });
      return;
    }
    let cancelled = false;
    setState({ ensured: false, created: false });
    budgetRepository
      .ensureDefaultBudget(userId, t('finance.budget_default_name'))
      .then((result) => {
        if (!cancelled) setState({ ensured: true, created: result.created });
      })
      .catch((e) => {
        console.error('[useEnsureDefaultBudget] ensure failed', e);
        if (!cancelled) setState({ ensured: true, created: false });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return state;
}
