# Task 04 — Migrate auth consumers to the new `lib/auth/` surface

## Goal
Zero non-`lib/auth/` files import from `convex/react` (for auth) or
`@convex-dev/auth/react`. The route guards, screens, AppShell, and
`useUserSettings` switch to the new wrappers.

## Context
The audit in Task 01 found four files importing `convex/react` or
`@convex-dev/auth/react` for auth purposes:

- `lib/auth/authClient.ts` — `useAuthActions` (will keep — it now re-exports
  the new wrappers and `ProtectedRoute`/`PublicOnlyRoute`)
- `lib/auth/authRoutes.tsx` — `<AuthLoading>` / `<Authenticated>` /
  `<Unauthenticated>` from `convex/react`
- `components/layout/AppShell.tsx` — `<Authenticated>` from `convex/react`
- (and indirectly) `lib/auth/components/{SignInScreen,SignOutScreen}.tsx` and
  every `app/**/_layout.tsx` using `ProtectedRoute` / `PublicOnlyRoute`.

After this task, the only file that may import `convex/react` symbols
(`Authenticated`, `Unauthenticated`, `AuthLoading`) for **auth** purposes is
`lib/auth/authClient.ts` (which exports `ProtectedRoute`/`PublicOnlyRoute`).
And the only files that may import `@convex-dev/auth/react` are
`lib/auth/useSignIn.ts` and `lib/auth/useSignOut.ts`.

## Invariants
- The public surface from `@/lib/auth` is backward compatible: a consumer
  that imports `useAuthClient`, `ProtectedRoute`, `PublicOnlyRoute`,
  `useSignIn`, `useSignOut`, `useCurrentUserId`, `useAuthState` continues
  to compile.
- `SignInScreen.tsx` and `SignOutScreen.tsx` swap to the new hooks with no
  behavioural change.
- AppShell renders the bottom nav only when authenticated, exactly as today.
- Auth-loading screens render the same `t('app.loading')` placeholder.
- AppShell's render logic uses `useAuthState()` (or `useAuthState().isAuthenticated`)
  as the only auth predicate. No `<Authenticated>` or `<Unauthenticated>`
  JSX wrappers remain in AppShell at the end of this task.

## Steps

**Step 1:** Rewrite `lib/auth/authRoutes.tsx` to use `useAuthState` and
re-implement the AuthLoading / Authenticated / Unauthenticated components as
a custom renderer that does not import from `convex/react`:

```typescript
import { t } from '@/i18n';
import { Redirect } from 'expo-router';
import { Text, View, ActivityIndicator } from 'react-native';
import { useAuthState } from './useAuthState';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isLoaded, isAuthenticated } = useAuthState();

  if (!isLoaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
        <Text>{t('app.loading')}</Text>
      </View>
    );
  }

  if (!isAuthenticated) {
    return <Redirect href="/auth/signin" />;
  }

  return <>{children}</>;
}

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isLoaded, isAuthenticated } = useAuthState();

  if (!isLoaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
        <Text>{t('app.loading')}</Text>
      </View>
    );
  }

  if (isAuthenticated) {
    return <Redirect href="/" />;
  }

  return <>{children}</>;
}
```

**Step 2:** Rewrite `lib/auth/authClient.ts` to a thin re-export shim that
removes the `useAuthClient` body but keeps the named exports so that
existing call sites continue to compile:

```typescript
import { useSignIn } from './useSignIn';
import { useSignOut } from './useSignOut';

/**
 * @deprecated Use `useSignIn` + `useSignOut` directly.
 */
export function useAuthClient() {
  const { signInWithProvider } = useSignIn();
  const { signOut } = useSignOut();
  return { signInWithProvider, signOut };
}

export { ProtectedRoute, PublicOnlyRoute } from './authRoutes';
```

(`@convex-dev/auth/react` is no longer imported here — only the wrappers
that already encapsulate it. The `useAuthClient` shim exists so that
`useUserSettings.ts` keeps importing it during the migration; Task 04
also updates `useUserSettings` to import the new hooks directly. Once
no consumer imports it, this shim can be deleted safely.)

**Step 3:** Update `components/layout/AppShell.tsx` so **every**
`<Authenticated>` / `<Unauthenticated>` / `<AuthLoading>` instance is
replaced by a `useAuthState()` predicate. AppShell historically only
has one `<Authenticated>` site (`BottomNavigation`), but the agent
must audit the file:

**Sub-step 3a — Audit.** Find every occurrence in `AppShell.tsx`:

```bash
rg -n "Authenticated|Unauthenticated|AuthLoading" components/layout/AppShell.tsx
```

For each match, identify:
- whether it is a JSX component (`<Authenticated>...</Authenticated>`)
- whether it is an `import { … } from 'convex/react'` line

**Sub-step 3b — Replace each occurrence.** Two patterns to handle:

- **JSX wrapper** used as a render gate:

  Before:
  ```tsx
  <Authenticated>
    <SomeComponent />
  </Authenticated>
  ```

  After: at the enclosing function scope, pull `useAuthState` and gate
  with a conditional:
  ```tsx
  const { isAuthenticated } = useAuthState()
  // ...existing code...
  {isAuthenticated && <SomeComponent />}
  ```

  Or, if the wrapper sits at the function-body level (e.g. an early
  return):
  ```tsx
  if (!isAuthenticated) return null
  ```

- **Import line.** Locate every line of the form
  `import { Authenticated [, Unauthenticated, AuthLoading] } from 'convex/react'`
  and remove it. Only `useAuthState` is needed.

**Sub-step 3c — Add the new import.** Insert at the top of the file:

```typescript
import { useAuthState } from '@/lib/auth'
```

**Sub-step 3d — Verify no `convex/react` import remains in AppShell.tsx.**

```bash
rg "convex/react" components/layout/AppShell.tsx
```

Expected: **zero matches.** If any match remains, the file still
imports the auth component from `convex/react` — repeat Sub-step 3b
until the file is clean.

> **Don't assume AppShell has only one `<Authenticated>` site.** The
> original Step 3 rewrote only `BottomNavigation`, but if a future
> commit adds another `<Authenticated>` site, the import would creep
> back in without Sub-step 3a. The audit-first approach keeps the
> invariant: zero `convex/react` imports in AppShell after this task.

**Sub-step 3e — Behavioural parity check.** The previous rewrite of
`BottomNavigation` (Task 04 prior version) is the canonical
replacement for the sole known site. Re-apply that body to capture
the pattern in one place:

```tsx
function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { isAuthenticated } = useAuthState();

  if (pathname === '/' || pathname.startsWith('/auth') || pathname.startsWith('/settings') || pathname.startsWith('/social') || pathname.startsWith('/workouts') || pathname.startsWith('/health')) {
    return null;
  }

  const navItems = pathname.startsWith('/health')
    ? HEALTH_NAV_ITEMS
    : pathname.startsWith('/finance')
      ? FINANCE_NAV_ITEMS
      : WORKOUT_NAV_ITEMS;

  const handlePress = (href: string) => {
    router.navigate(href as any);
  };

  if (!isAuthenticated) return null;

  return (
    <BottomNav items={navItems} activePath={pathname} onPress={handlePress} />
  );
}
```

The rest of `AppShell.tsx` is unchanged.

**Step 4:** Update `lib/auth/components/SignInScreen.tsx` to use `useSignIn`
directly (not the deprecated shim):

```typescript
import { useSignIn } from '@/lib/auth';
// ...rest unchanged...

export function SignInScreen() {
  const { signInWithProvider } = useSignIn();
  // ...rest unchanged...
}
```

**Step 5:** Update `lib/auth/components/SignOutScreen.tsx`:

```typescript
import { useSignOut } from '@/lib/auth';
// ...rest unchanged...

export function SignOutScreen() {
  const router = useRouter();
  const { signOut } = useSignOut();
  // ...rest unchanged...
}
```

**Step 6:** Update `domains/settings/hooks/useUserSettings.ts` to consume
the new hook directly:

```typescript
import { useSignOut } from '@/lib/auth';
// ...rest unchanged...

export function useUserSettings() {
  const { signOut } = useSignOut();
  // ...rest unchanged...
}
```

**Step 7:** Verify the post-migration grep:

```bash
rg -n "from ['\"]convex/react['\"]" components/ domains/ app/ shared/ \
  | rg -v "useCachedQuery|lib/convex"
```

Expected: **zero matches.**

```bash
rg -n "@convex-dev/auth" components/ domains/ app/ shared/
```

Expected: **zero matches.**

```bash
rg -n "from ['\"]convex/react['\"]" lib/auth/ lib/convex/ lib/sync/
```

Expected: **only** matches inside `lib/sync/providers/ConvexSyncProvider.ts`,
`lib/convex/{client,queries,mutations}.ts`, and the four allow-listed
auth-internal modules (`lib/auth/{useAuthState,useCurrentUserId,useSignIn,useSignOut}.ts`).

**Step 8:** Typecheck + tests:

```bash
npx tsc --noEmit
npm run lint
npm run check-domains
npm run test -- --run domains/ lib/sync/ lib/auth/
```

**Step 9:** Commit:

```bash
git add lib/auth/authRoutes.tsx lib/auth/authClient.ts \
        components/layout/AppShell.tsx \
        lib/auth/components/SignInScreen.tsx lib/auth/components/SignOutScreen.tsx \
        domains/settings/hooks/useUserSettings.ts
git commit -m "phase 3: task-04 — migrate auth consumers to useAuthState/useSignIn/useSignOut"
```

## Files to modify
- `lib/auth/authRoutes.tsx` — replace `convex/react` with `useAuthState`
- `lib/auth/authClient.ts` — strip `useAuthActions` import, keep
  `useAuthClient` shim with note
- `components/layout/AppShell.tsx` — strip `convex/react` import (Sub-step
  3b covers every occurrence in the file, not just BottomNavigation)
- `lib/auth/components/SignInScreen.tsx` — switch to `useSignIn`
- `lib/auth/components/SignOutScreen.tsx` — switch to `useSignOut`
- `domains/settings/hooks/useUserSettings.ts` — switch to `useSignOut`

## Acceptance criteria
- `rg "from ['\"]convex/react['\"]" components/ domains/ app/` returns zero
  auth-purpose matches (useCachedQuery is the only allowed data-read match,
  and that file remains untouched in this task)
- `rg "convex/react" components/layout/AppShell.tsx` returns zero matches
  (per Sub-step 3d's invariant)
- `rg "@convex-dev/auth" components/ domains/ app/ shared/` returns zero
  matches
- `npx tsc --noEmit` passes
- `npm run lint` + `npm run check-domains` pass
- `SignInScreen`, `SignOutScreen`, `useUserSettings` behave identically
  to before
- `AppShell` renders the **same** behaviour as before this task: bottom
  nav still gates on authentication

## Notes for agent
- After this task, only `lib/auth/{useSignIn,useSignOut}.ts` import
  `@convex-dev/auth/react`. `lib/auth/authRoutes.tsx` and
  `components/layout/AppShell.tsx` are now Convex-import-free for auth.
- The `useAuthClient` shim exists ONLY to keep an old import path
  compiling during the migration window. If the project has other
  callers that import it, migrate them in this task too. After Task 05
  (verification), it can be removed by deleting the export — but that
  is a follow-up, not a Task 04 deliverable.
- Don't assume AppShell has only one `<Authenticated>` site. Always
  run Sub-step 3a's `rg` before editing — the file may have grown
  since this task was authored.
