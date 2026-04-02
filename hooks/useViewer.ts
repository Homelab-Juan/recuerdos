import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';

export function useViewer() {
  return useCachedQuery(api.users.viewer);
}
