import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

/**
 * Global auth-identity reader (Convex `users.viewer` with a cached-query
 * fallback). Lives in `lib/auth/` — it is auth identity, not a generic
 * shared hook (option B4a).
 */
export function useViewer() {
  return useCachedQuery(api.users.viewer);
}
