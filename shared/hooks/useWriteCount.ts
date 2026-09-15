import { useWriteCount as useRepositoryWriteCount, type WriteScope } from '@/lib/repositories/writeCounter';

export type { WriteScope };

/**
 * Shared-UI-safe alias for the repository write-version counter (proposal
 * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, gray site B1a/B1c).
 *
 * `shared/ui/` components must not reach into `lib/repositories/`
 * directly; they read the counter through this hook instead. The
 * subscription itself still lives in `lib/repositories/writeCounter`
 * (a module-level reactivity primitive, not persistence logic).
 */
export function useWriteCount(scope: WriteScope): number {
  return useRepositoryWriteCount(scope);
}
