import { useAuthActions } from '@convex-dev/auth/react';
import { clearAll, clearConvexCache } from '@/lib/mmkv';
import { clearEncryptionKey } from '@/lib/sync/keyStore';

export interface SignOutHandle {
  signOut(): Promise<void>;
}

/**
 * Thin wrapper. After invalidating the Convex session it clears:
 *   - The Convex cache (Convex's local MMKV cache)
 *   - The app's MMKV store (all client key-value pairs)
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
      clearConvexCache();
      clearAll();
      await clearEncryptionKey();
    }
  };

  return { signOut };
}
