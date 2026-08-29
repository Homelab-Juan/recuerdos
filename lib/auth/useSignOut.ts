import { useAuthActions } from '@convex-dev/auth/react';
import { clearAll, clearConvexCache } from '@/lib/kvStore';
import { queryRuntime } from '@/lib/queryRuntime';
import { clearEncryptionKey } from '@/lib/sync/keyStore';
import { localSessionStore } from './localSession';

export interface SignOutHandle {
  signOut(): Promise<void>;
}

/**
 * Thin wrapper. After invalidating the Convex session it clears:
 *   - The app's KV cache (used by Convex query caching)
 *   - The app's KV store (`@/lib/kvStore`, all client key-value pairs)
 *
 * Convex Auth's `signOut()` is best-effort — even if the network call
 * fails, the local caches are cleared so the user can re-authenticate
 * from a known state.
 */
export function useSignOut(): SignOutHandle {
  const { signOut: rawSignOut } = useAuthActions();

  const signOut = async (): Promise<void> => {
    try {
      await rawSignOut();
    } finally {
      localSessionStore.clearCachedSession();
      clearConvexCache();
      clearAll();
      queryRuntime.clearAll();
      await clearEncryptionKey();
    }
  };

  return { signOut };
}
