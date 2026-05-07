# Phase 1 Friendship Mutations

## Phase

Phase 1 friendship request lifecycle mutations.

## Scope

Convex backend only: `convex/social/friendRequests.ts`, generated API bindings, and the friendship mutation tests under `convex/tests/`.

## Completed

- Added `sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `expireFriendRequest`, and `removeFriend`.
- Used `canonicalFriendPair` for every friendship pair comparison and storage path.
- Prevented self-friend requests.
- Prevented duplicate active requests by locking active requests to the canonical pair token while they remain pending.
- Kept friendship creation transactional inside the accept flow.
- Kept accept idempotent so repeated or concurrent accept attempts do not create duplicate friendship rows.
- Canonical friendship rows are written in sorted `(userLow, userHigh)` order and removed through the same canonical lookup.
- Added exhaustive mutation tests for duplicate requests, concurrent acceptance, repeated acceptance, self-request prevention, canonical ordering, and friend removal.

## Validated

- Regenerated Convex codegen after adding the new module.
- Ran TypeScript validation through Convex codegen and `get_errors` on the new files.
- Ran the targeted friendship mutation suite.
- Ran the full Vitest suite; all tests passed.

## Risks

- The request lifecycle currently uses `inviteToken` as an internal canonical pair lock for pending requests. That keeps the mutation layer concurrency-safe, but the field is now carrying lifecycle semantics that future invite-link work must account for.
- No friendship list/query APIs exist yet, so the new mutations cannot yet be consumed through a read surface.
- No access resolver exists yet, so these mutations are still isolated from the deny-by-default sharing layer.

## Next

Implement the friendship read/list APIs and then connect them to the eventual access-resolution layer.
