import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

export function useViewer() {
  return useCachedQuery(api.users.viewer);
}
