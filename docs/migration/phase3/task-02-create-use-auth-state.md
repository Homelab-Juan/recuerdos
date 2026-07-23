# Task 02 — Create `lib/auth/useAuthState.ts`

## Goal
Introduce a single auth-state hook that exposes
`{ userId, isLoaded, isAuthenticated }` to all consumers. The hook internally
reads from `useQuery(api.users.viewer)` but the **return shape** uses only
branded primitives — no `Id<"users">` ever crosses the boundary.

## Context
- Today, consumers import `useCurrentUserId` and either gate JSX on
  `null` checks or use `<Authenticated>` / `<Unauthenticated>` from
  `convex/react` directly.
- The `<Authenticated>` / `<Unauthenticated>` components from `convex/react`
  are convenient but they bind consumer code to the Convex SDK.
- A neutral hook gives consumer code a stable contract that future auth
  providers can satisfy without changing components.

From the Phase 1 audit (`task-01-audit-auth-imports.md`):

- `useCurrentUserId` currently returns `UserId | null`
- Components need "is the auth state known yet?" (`isLoaded`)
- Components need "and is the user signed in?" (`isAuthenticated`)
- Route guards (`authRoutes.tsx`) need all three

## Invariants
- The function signature returns a plain object with branded-primitive fields.
- No file outside `lib/auth/` should import from `convex/react` after the
  subsequent tasks. This task creates the surface but does not migrate
  consumers yet (that is Task 04).
- `UserId` is the branded type from `@/lib/types/branded`. Do not import or
  re-export `Id<"users">`.

## Steps

**Step 1:** Create `lib/auth/useAuthState.ts`:

```typescript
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
```

**Step 2:** Add it to the public auth surface in `lib/auth/index.ts`:

```typescript
export { useCurrentUserId } from './useCurrentUserId';
export { useAuthState } from './useAuthState';
export type { AuthState } from './useAuthState';
```

**Step 3:** Update `lib/auth/useCurrentUserId.ts` to delegate (single source of
truth — `useCurrentUserId` is now a thin re-implementation over `useAuthState`).
This keeps all current callers compiling while centralising the
`useQuery(api.users.viewer)` call in `useAuthState`:

```typescript
import type { UserId } from '@/lib/types/branded';
import { useAuthState } from './useAuthState';

/**
 * @deprecated Prefer `useAuthState` which exposes `userId`, `isLoaded`,
 * and `isAuthenticated`. Retained for existing call sites.
 */
export function useCurrentUserId(): UserId | null {
  return useAuthState().userId;
}
```

**Step 4:** Verify TypeScript:

```bash
npx tsc --noEmit
```

Expected: zero errors. `useCurrentUserId` is still callable from all 50+
existing call sites because its signature is unchanged.

**Step 5:** Commit:

```bash
git add lib/auth/useAuthState.ts lib/auth/useCurrentUserId.ts lib/auth/index.ts
git commit -m "phase 3: task-02 — create useAuthState, refactor useCurrentUserId"
```

## Files to create
- `lib/auth/useAuthState.ts`

## Files to modify
- `lib/auth/index.ts` — re-export `useAuthState` + `AuthState`
- `lib/auth/useCurrentUserId.ts` — delegate to `useAuthState`

## Acceptance criteria
- `lib/auth/useAuthState.ts` exports `useAuthState` and `AuthState`
- `useCurrentUserId` still works for all existing call sites
- `npx tsc --noEmit` passes with zero errors
- Only one `useQuery(api.users.viewer)` call exists in `lib/auth/`

## Notes for agent
- Do **not** migrate consumer files in this task. Task 04 handles that.
  This keeps the diff small and the typecheck green at each step.
- If `viewer?._id` is missing some newer field (e.g. `email`), do not add it
  here — this hook is for auth state, not user profile data.
