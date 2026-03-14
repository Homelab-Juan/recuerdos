import { api, useConvexQuery } from '@/lib/convex/queries';

export function useViewer() {
  return useConvexQuery(api.users.viewer);
}
