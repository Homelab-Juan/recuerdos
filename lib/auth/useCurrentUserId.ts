import type { UserId } from '@/lib/types/branded';
import { useAuthState } from './useAuthState';

/**
 * @deprecated Prefer `useAuthState` which exposes `userId`, `isLoaded`,
 * and `isAuthenticated`. Retained for existing call sites.
 */
export function useCurrentUserId(): UserId | null {
  return useAuthState().userId;
}
