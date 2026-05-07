# Phase 1 Friendship Queries

## Phase

Phase 1 friendship read/query APIs.

## Scope

Backend-only friendship read surfaces in `convex/social/friendships.ts`, generated Convex API bindings, targeted friendship query tests, and the live implementation state docs.

## Completed

- Added `listFriends`, `listPendingIncomingRequests`, `listPendingOutgoingRequests`, and `getFriendshipStatus`.
- Kept all read paths owner-scoped by deriving the authenticated user server-side.
- Reused the shared canonical pair helper for pair-specific friendship and request lookups.
- Kept request state separate from relationship state and kept user-local friend metadata isolated in `social_friend_profiles`.
- Returned a normalized friend profile view only from `listFriends`, with no raw schema rows exposed.
- Preserved the no-sharing boundary: no grants, no groups, no access resolver, no frontend changes.

## Validated

- Read the architecture document, current-state document, invariant checklist, and prior phase summaries before editing.
- Regenerated Convex bindings so the new query namespace is part of the public API surface.
- Verified TypeScript for the new query and test files with the workspace error check.
- Ran the friendship query slice and the full Vitest suite; all tests passed.
- Covered symmetric friendship lookup, pending request visibility, rejected/expired filtering, and profile metadata isolation in tests.

## Risks

- Pending outgoing request reads are still bounded through the owner-scoped `by_fromUser` index and filtered in application code because the schema does not yet define a narrower outgoing-status index.
- The resolver and grant layers still do not exist, so these read APIs remain intentionally isolated from shared visibility behavior.

## Next

Implement the Phase 2 grant and access-resolution layer, then add resolver-aware read projections on top of the friendship query surface.
