# Task 15 — Migrate finance share modals to local repositories

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/finance/hooks/useShareAccountModal.ts`, `domains/finance/hooks/useShareBudgetModal.ts`, `domains/finance/hooks/useShareCategoryModal.ts`, `domains/finance/hooks/useShareStoreModal.ts`  
**Files created:** none  
**Done when:** Share modals no longer call `useCachedQuery` or `useConvexMutation` for finance/social data.

## Problem

Share modals use:

```ts
const createGrantMutation = useConvexMutation(api['finance/grants'].createShareGrant)
const revokeGrantMutation = useConvexMutation(api['finance/grants'].revokeShareGrant)
const grants = useCachedQuery(api['finance/grants'].listGrantsForResource, ...)
const rawFriends = useCachedQuery(api.social.friendships.listFriends, ...)
const friendProfiles = useCachedQuery(api.users.getUsersPublicProfiles, ...)
```

## Invariants

- Grants move to `grantRepository` (already exists in `lib/repositories/finance/grantRepository.ts`).
- Friends/profiles remain a social-domain concern. If social is out of scope, document this dependency.

## Steps

### Step 1 — Verify grantRepository

Check `lib/repositories/finance/grantRepository.ts` for `create`, `revoke`, and `listForResource` methods. Extend if needed.

### Step 2 — Replace grant mutations

Replace:

```ts
const createGrantMutation = useConvexMutation(api['finance/grants'].createShareGrant)
```

with:

```ts
const createGrant = useCallback(async (resourceId, granteeId, role) => {
  await grantRepository.create({ userId, resourceType, resourceId, granteeId, role })
}, [userId])
```

### Step 3 — Replace grant reads

Replace `useCachedQuery(api['finance/grants'].listGrantsForResource, ...)` with `grantRepository.listForResource(userId, resourceType, resourceId)`.

### Step 4 — Document social dependency

Friends and profiles still come from Convex. Add a note in the task file or README that social is a remaining dependency.

## Acceptance criteria

1. Share modal hooks no longer use `useConvexMutation` for grants.
2. Grant reads use `grantRepository`.
3. `npx tsc --noEmit` passes.
4. Share modals still work for personal-scope resources.

## Notes for agent

- If `grantRepository` does not exist, create it first.
- Social reads can be left as Convex until Task 16 is resolved.
