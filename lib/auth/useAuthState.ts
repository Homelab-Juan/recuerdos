import { useQuery } from 'convex/react';
import { useConvexAuth } from 'convex/react';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { api } from '@/lib/convex/queries';
import type { UserId } from '@/lib/types/branded';
import { localSessionStore } from './localSession';
import { markAuthReady } from '@/lib/startup/startupCoordinator';

export type AuthResolution = 'unknown' | 'authenticated' | 'signed_out' | 'offline'

export interface AuthState {
  /** Effective local scope for SQLite reads; may be cached and unverified. */
  userId: UserId | null;
  /** Convex-verified identity, or null before/without verification. */
  verifiedUserId: UserId | null;
  /** True only after Convex has verified the current authenticated session. */
  isAuthenticated: boolean;
  /** True once the remote auth provider has resolved. */
  isLoaded: boolean;
  resolution: AuthResolution;
  isLocalScopeVerified: boolean;
}

/**
 * Single source of truth for auth state. Backed by Convex Auth today via
 * `api.users.viewer`. Future self-hosted providers (e.g. Turso) can swap
 * the implementation without touching consumer code, as long as the
 * return shape is preserved.
 */
export function useAuthState(): AuthState {
  const { isLoading: authLoading, isAuthenticated: authAuthenticated } = useConvexAuth();
  const viewer = useQuery(api.users.viewer);
  // Browser static rendering cannot see localStorage. Read the cached scope
  // after hydration so server and first client render have identical output.
  const [cachedSession, setCachedSession] = useState(() => (
    Platform.OS === 'web' ? null : localSessionStore.readCachedSession()
  ));
  useEffect(() => {
    if (Platform.OS === 'web') setCachedSession(localSessionStore.readCachedSession());
  }, []);
  const verifiedUserId = (viewer?._id as UserId | undefined) ?? null;
  const isVerified = authAuthenticated && viewer !== undefined && verifiedUserId !== null;
  const isSignedOut = !authLoading && !authAuthenticated;
  const isLoaded = !authLoading;

  // A cache scope is useful for local reads but cannot authorize Convex.
  // During an identity mismatch, hide the old scope for this render before
  // promoting the newly verified identity.
  const identityMismatch = isVerified && cachedSession?.userId !== verifiedUserId;
  const userId = identityMismatch || isSignedOut ? null : isVerified ? verifiedUserId : cachedSession?.userId ?? null;

  useEffect(() => {
    if (isVerified && verifiedUserId) {
      localSessionStore.writeVerifiedSession(verifiedUserId);
      markAuthReady('ready');
      return;
    }
    if (isSignedOut) {
      localSessionStore.clearCachedSession();
      markAuthReady('signed_out');
    } else if (isLoaded && !authAuthenticated) {
      markAuthReady('offline');
    }
  }, [authAuthenticated, isLoaded, isSignedOut, isVerified, verifiedUserId]);

  return {
    userId,
    verifiedUserId: isVerified ? verifiedUserId : null,
    isLoaded,
    isAuthenticated: isVerified,
    resolution: isVerified ? 'authenticated' : isSignedOut ? 'signed_out' : isLoaded && !authAuthenticated ? 'offline' : 'unknown',
    isLocalScopeVerified: isVerified && !identityMismatch,
  };
}
