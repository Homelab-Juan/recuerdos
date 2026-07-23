# Task 36 — Share modals → local repo + sync

## Hooks

- `useShareBudgetModal` (`domains/finance/hooks/useShareBudgetModal.ts`
  — 198 lines)
- `useShareAccountModal` (`domains/finance/hooks/useShareAccountModal.ts`
  — 204 lines)

## Current Convex dependencies

- `api["finance/grants"].createShareGrant` (mutation)
- `api["finance/grants"].revokeShareGrant` (mutation)
- `api["finance/grants"].listGrantsForEntity` (query)
- `api.social.friendships.listFriends` (query)
- `api.users.getUsersPublicProfiles` (query)
- `useEntityVisibility` (from useFinanceSharing)

## Dependencies

These modals also read from the social graph (`friendships`, `users`),
which have no Drizzle schema either. Full migration requires:

- `share_grants` Drizzle table (task 35)
- `social_friendships` Drizzle table
- `users` profiles Drizzle table or alternative

## Plan

1. **If social tables exist** (or are added):
   - Create `socialRepository` for friendships + user profiles
   - Replace all Convex reads with local repo calls

2. **Replace mutations** with local `grantRepository.create/revoke` +
   sync enqueue

3. **If social tables don't exist yet**:
   - Keep the Convex queries for friends list + user profiles
   - Only migrate the grant CRUD part (create/revoke) to local + sync
   - This is a partial migration but still removes Convex dependency for
     the most critical write path

## Complexity

Medium-high, due to external dependencies on social graph. A partial
migration (grants only, keep social reads on Convex) is lower risk.

## Dependencies

- Depends on Task 35 (share_grants Drizzle table + grantRepository)
- Depends on social tables existing (not in scope of Phase 2 currently)
