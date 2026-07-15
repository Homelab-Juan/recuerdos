import { useSignIn } from './useSignIn';
import { useSignOut } from './useSignOut';

/**
 * @deprecated Use `useSignIn` + `useSignOut` directly. Retained as a
 * thin shim so any existing consumer that hasn't been migrated yet
 * keeps compiling during the Phase 3 migration window. Task 04 migrates
 * known callers (`SignInScreen`, `SignOutScreen`, `useUserSettings`)
 * to the new hooks; delete this shim in Task 05 if no callers remain.
 */
export function useAuthClient() {
  const { signInWithProvider } = useSignIn();
  const { signOut } = useSignOut();
  return { signInWithProvider, signOut };
}

export { ProtectedRoute, PublicOnlyRoute } from './authRoutes';
