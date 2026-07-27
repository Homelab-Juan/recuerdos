# Task 35 — Visibility + grants hooks → local

## Hooks

All from `domains/finance/hooks/useFinanceSharing.ts` (119 lines):
- `useVisibleAccounts`
- `useSharedAccounts`
- `useGrantsForAccount`
- `useMyIssuedGrants`
- `useEntityVisibility`

## Current Convex dependencies

- `api["finance/accounts"].listAccounts(scope)` — used for scope filtering
- `api["finance/grants"].listGrantsForEntity({ resourceType, resourceId })`
- `api["finance/grants"].listMyGrants({})`

## Missing Drizzle tables

- `share_grants` — **NOT IN DRIZZLE SCHEMA**

## Plan

1. **Add `share_grants` to Drizzle schema** + migration
   - Fields: `id` (text), `convexId`, `grantorId`, `granteeId`,
     `resourceType` (account/budget), `resourceId`, `permissions`,
     `status` (active/revoked), `createdAt`, `revokedAt`, `updatedAt`,
     `syncedAt`

2. **Create `grantRepository.ts`** in `lib/repositories/finance/`:
   - `listGrantsForEntity(resourceType, resourceId)`
   - `listMyGrants(userId)`
   - `listByGrantee(userId)`: who has access to what
   - `create(grant)`: insert + sync enqueue (but inserts go through Convex
     for cross-user consistency? See note below)

3. **Rewrite each hook** to read from local grant repo.

4. **Scope filtering in account lists**: modify `accountRepository.list()`
   to accept an optional `scope` param that filters by grants.

## Complexity

Medium. Sharing is inherently multi-user, which complicates the local-first
model:
- **Reads**: fine — local grants table mirrors Convex grants
- **Writes**: creating a grant affects another user's visibility. The local
  write + sync push approach works, but the other user won't see the grant
  until their sync pull picks it up
- **Revocation**: similar delay

Consider keeping grant CRUD on Convex (server-authoritative) while reading
from a local cache. This would mean forms still go through
`useConvexMutation`, but visibility hooks read from local grants table.
That trades full offline support for correctness.

## Dependencies

- Blocked by: Drizzle migration for `share_grants`
