import { useQuery } from 'convex/react';
import { api } from '@/lib/convex/queries';
import type { UserId } from '@/lib/types/branded';

export interface AuthState {
  /** Branded user id, or null when signed out. */
  userId: UserId | null;
  /**
   * True once the auth provider has resolved sign-in vs. sign-out.
   * False during the initial load (network / cookie fetch in progress).
   */
  isLoaded: boolean;
  /**
   * Always equal to `userId !== null`. Provided as a convenience for JSX
   * conditions and naming clarity.
   */
  isAuthenticated: boolean;
}

/**
 * Single source of truth for auth state. Backed by Convex Auth today via
 * `api.users.viewer`. Future self-hosted providers (e.g. Turso) can swap
 * the implementation without touching consumer code, as long as the
 * return shape is preserved.
 */
export function useAuthState(): AuthState {
  const viewer = useQuery(api.users.viewer);
  // `viewer === undefined` during the initial fetch (Convex pushes that
  // sentinel for not-yet-known queries).
  const isLoaded = viewer !== undefined;
  const userId = (viewer?._id as UserId | undefined) ?? null;
  return {
    userId,
    isLoaded,
    isAuthenticated: userId !== null,
  };
}
