# Task 03 — Create `lib/auth/useSignIn.ts` and `lib/auth/useSignOut.ts`

## Goal
Two thin auth-action wrappers consumed by `SignInScreen`, `SignOutScreen`,
and `useUserSettings`. They hide `@convex-dev/auth/react` behind a neutral
signature so caller code never imports the Convex Auth React package.

## Context
- `lib/auth/authClient.ts` currently imports `useAuthActions` from
  `@convex-dev/auth/react` and exposes `signInWithProvider(provider)` and
  `signOut()` via the `useAuthClient()` hook.
- After Phase 3, no file outside `lib/auth/` should import
  `@convex-dev/auth/react`. We split the implementation out so that:
  - `useSignIn` owns the `signIn` action (with provider, redirect handling).
  - `useSignOut` owns the `signOut` action (clears Convex cache + MMKV).
  - `AuthProvider` is an enum defined in `lib/auth/`, not in
    `@convex-dev/auth/react`.

The two wrappers preserve the exact runtime semantics of the existing
`useAuthClient` so that Task 04 is a pure rename.

## Invariants
- The wrappers do not introduce any new state, store, or side effect —
  they are pure renames around `useAuthActions`.
- The `AuthProvider` union is `'github' | 'google'` (matches the current
  set of OAuth providers wired in `convex/auth.ts`).
- `t('auth.sign_in_failed')` and `t('auth.no_redirect_url')` /
  `t('auth.no_callback_code')` keys must continue to exist in both
  `i18n/es.ts` and `i18n/en.ts`. Do not change them.

## Steps

**Step 1:** Define the AuthProvider type in a new
`lib/auth/providers.ts` so that callers do not need to import from
`@convex-dev/auth/react`:

```typescript
/**
 * Identifies the OAuth provider to sign in with. New providers must be
 * added here AND registered in `convex/auth.ts`.
 */
export type AuthProvider = 'github' | 'google';
```

**Step 2:** Create `lib/auth/useSignIn.ts`:

```typescript
import { Alert, Platform } from 'react-native';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { useAuthActions } from '@convex-dev/auth/react';
import { t } from '@/i18n';
import type { AuthProvider } from './providers';

WebBrowser.maybeCompleteAuthSession();

function getRedirectTo(): string {
  if (Platform.OS === 'web') {
    return window.location.origin;
  }
  return makeRedirectUri({ scheme: 'recuerdos' });
}

export interface SignInHandle {
  signInWithProvider(provider: AuthProvider): Promise<void>;
}

/**
 * Thin wrapper over Convex Auth's `useAuthActions`. Exposed via
 * `lib/auth/` so that no consumer (UI, hooks, screens) needs to import
 * `@convex-dev/auth/react`.
 */
export function useSignIn(): SignInHandle {
  const { signIn } = useAuthActions();

  const signInWithProvider = async (provider: AuthProvider): Promise<void> => {
    try {
      const redirectTo = getRedirectTo();
      const { redirect } = await signIn(provider, { redirectTo });
      if (!redirect) {
        throw new Error(t('auth.no_redirect_url'));
      }

      if (Platform.OS === 'web') {
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(
        redirect.toString(),
        redirectTo,
      );
      if (result.type !== 'success') {
        return;
      }

      const code = new URL(result.url).searchParams.get('code');
      if (!code) {
        throw new Error(t('auth.no_callback_code'));
      }

      await signIn(provider, { code });
    } catch (error) {
      Alert.alert(t('auth.sign_in_failed'), String(error));
    }
  };

  return { signInWithProvider };
}
```

**Step 3:** Create `lib/auth/useSignOut.ts`:

```typescript
import { useAuthActions } from '@convex-dev/auth/react';
import { clearAll, clearConvexCache } from '@/lib/mmkv';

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
    }
  };

  return { signOut };
}
```

**Step 4:** Expose both hooks through `lib/auth/index.ts`:

```typescript
export { useSignIn } from './useSignIn';
export { useSignOut } from './useSignOut';
export { useCurrentUserId } from './useCurrentUserId';
export { useAuthState } from './useAuthState';
export type { AuthState } from './useAuthState';
export type { AuthProvider } from './providers';
export type { SignInHandle, SignOutHandle } from './useSignIn';
```

**Step 5:** Verify TypeScript:

```bash
npx tsc --noEmit
```

**Step 6:** Commit:

```bash
git add lib/auth/providers.ts lib/auth/useSignIn.ts lib/auth/useSignOut.ts lib/auth/index.ts
git commit -m "phase 3: task-03 — add useSignIn + useSignOut wrappers"
```

## Files to create
- `lib/auth/providers.ts`
- `lib/auth/useSignIn.ts`
- `lib/auth/useSignOut.ts`

## Files to modify
- `lib/auth/index.ts` — re-export both hooks + `AuthProvider`

## Acceptance criteria
- `rg "@convex-dev/auth/react" lib/auth/{signIn,signOut,providers,index,useCurrentUserId,useAuthState,authClient,authRoutes}.{ts,tsx}` returns only matches inside `useSignIn.ts`, `useSignOut.ts`, and `authClient.ts` (the latter still exists, used by route guards in Task 04).
- `useSignIn` and `useSignOut` produce identical runtime behaviour to the
  previous `useAuthClient().{signInWithProvider, signOut}`.
- `npx tsc --noEmit` passes

## Notes for agent
- Do not delete `authClient.ts` in this task. Task 04 migrates it down to
  a re-export-only module so that the existing public surface
  (`useAuthClient`, `ProtectedRoute`, `PublicOnlyRoute`) keeps compiling
  through the migration.
- Preserve the Alert.alert behaviour. The translation key must remain
  `auth.sign_in_failed`.
