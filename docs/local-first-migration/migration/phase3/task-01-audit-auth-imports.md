# Task 01 — Audit `convex/react` + `@convex-dev/auth/react` auth imports

## Goal
Produce a definitive list of files that import from `convex/react` or
`@convex-dev/auth/react` for **auth purposes** (not for sync transport). This
list is the migration surface for Block A.

## Context
Phase 1 introduced `lib/auth/useCurrentUserId.ts` as a bridge that imports from
`convex/react`. Convex Auth (`@convex-dev/auth/react`) is also imported by
`lib/auth/authClient.ts` for `useAuthActions`. Several other files still reach
directly into these modules for auth concerns. Phase 3 requires zero non-auth
files importing from either module — all auth goes through `lib/auth/`.

These imports are allowed and do NOT need to change:
- `lib/sync/providers/ConvexSyncProvider.ts` (sync transport)
- `lib/sync/SyncEngine.ts` and the rest of `lib/sync/` (provider plumbing)
- `lib/convex/client.ts`, `lib/convex/queries.ts`, `lib/convex/mutations.ts`
  (which re-export the Convex client + hooks for the rest of the sync layer)

These imports are the migration surface. **They must be replaced** so that
the only file importing `@convex-dev/auth/react` or `convex/react`'s auth
helpers (`Authenticated`, `Unauthenticated`, `AuthLoading`) is `lib/auth/`.

## Invariants
- `lib/sync/` keeps its existing `convex/react` usage for sync transport —
  Block A does not touch the sync layer.
- `lib/convex/client.ts` and `lib/convex/mutations.ts` / `queries.ts` are not
  auth concerns; they stay.
- The audit must list every file with a path. No summary without paths.

## Steps

**Step 1:** Run the grep from the project root to enumerate auth imports:

```bash
rg -n "from ['\"]convex/react['\"]|from ['\"]@convex-dev/auth/react['\"]" --type ts --type tsx
```

Expected output (confirmed at Phase 2 close):
- `lib/auth/authClient.ts` — imports `useAuthActions` from
  `@convex-dev/auth/react`
- `lib/auth/useCurrentUserId.ts` — imports `useQuery` from `convex/react`
- `lib/auth/authRoutes.tsx` — imports `AuthLoading`, `Authenticated`,
  `Unauthenticated` from `convex/react`
- `components/layout/AppShell.tsx` — imports `Authenticated` from
  `convex/react`
- `shared/hooks/useCachedQuery.ts` — imports `useQuery` from `convex/react`
  (data read, not auth — exempt)
- `lib/convex/queries.ts` — re-exports `useQuery` as `useConvexQuery`
  (transport, exempt)
- `lib/convex/mutations.ts` — re-exports `useMutation` as `useConvexMutation`
  (transport, exempt)
- `lib/convex/client.ts` — instantiates `ConvexReactClient` (transport, exempt)
- `lib/sync/providers/ConvexSyncProvider.ts` — uses the client (transport,
  exempt)

**Step 2:** Record each auth-only import in
`docs/migration/phase3/audit-findings.md`:

```markdown
# Audit findings — auth imports outside `lib/sync/`

| File | Import | Used for |
|------|--------|----------|
| `lib/auth/authClient.ts` | `useAuthActions` from `@convex-dev/auth/react` | signIn / signOut |
| `lib/auth/useCurrentUserId.ts` | `useQuery` from `convex/react` | `api.users.viewer` |
| `lib/auth/authRoutes.tsx` | `AuthLoading`, `Authenticated`, `Unauthenticated` from `convex/react` | route guards |
| `components/layout/AppShell.tsx` | `Authenticated` from `convex/react` | render guard for bottom nav |
| `lib/auth/components/SignInScreen.tsx` | (via `authClient`) | consumer — no direct import |
| `lib/auth/components/SignOutScreen.tsx` | (via `authClient`) | consumer — no direct import |
| `app/index.tsx` etc. | (via `authClient`) | consumer of `ProtectedRoute` — no direct import |
```

The four entries with direct imports are the migration targets for Block A.
Consumer files (no direct imports — they go through `lib/auth/authClient.ts`)
do not need modification in this task; they will pick up the new surface when
Task 04 is implemented.

**Step 3:** Verify `lib/types/` and `lib/repositories/` remain clean:

```bash
rg -n "convex/" lib/types/ lib/repositories/
```

Expected: zero matches. If any match is found, report it as a Phase 2
regression.

**Step 4:** Commit:

```bash
git add docs/migration/phase3/audit-findings.md
git commit -m "phase 3: task-01 — audit auth imports outside lib/auth/"
```

## Files to create
- `docs/migration/phase3/audit-findings.md`

## Files to modify
None.

## Acceptance criteria
- `docs/migration/phase3/audit-findings.md` lists each direct
  `convex/react` / `@convex-dev/auth/react` import outside `lib/sync/`
- `rg "convex/" lib/types/ lib/repositories/` returns zero matches
- Existence of the doc is committed

## Notes for agent
- This task is read-only / doc-only. No application code changes.
- If the grep returns a file you did not expect, list it in the audit
  findings under a "regressions" header — do not modify the codebase.
