# Current State

This document records the implementation status of the recuerdos social and sharing architecture.

## Current Implemented Phases

- Phase 0 foundations are implemented: shared social types, contracts, helpers, and test scaffolding now exist.
- Phase 1 friendship schema is now implemented in Convex: `social_friends`, `social_friend_requests`, and `social_friend_profiles` are defined with canonical pair storage and the architecture-specified indexes.
- Friendship duplicate-prevention support now includes the dedicated `social_friend_request_locks` table for pending pair coordination.
- Phase 3 groups schema and membership backend are now implemented in Convex: `social_groups` and `social_group_members` exist, and the group lifecycle mutations and queries now run through membership rows as the source of truth.
- Phase 2 grant schema is now implemented in Convex: `social_share_grants`, `social_group_grants`, and `social_share_revocations` now exist with architecture-parity fields and indexes.
- Concrete social grant lookup helpers now exist in `convex/social/grantLookups.ts` for bilateral grant lookup, group grant lookup, and accepted group membership checks; production resolver/query wiring is still pending.
- Shared access resolution core is now implemented in `convex/shared/social`: owner-first evaluation, bilateral grant lookup, group grant lookup, membership verification, contract-invoked `visibleEntities` projection, and auditable allow/deny outcomes now exist as a pure shared helper.
- Phase 4 invite hardening and revocation infrastructure is now implemented in Convex: `social_group_invites` now exists with signed 72h tokens, single-use redemption, expiry cleanup, and deep-link redemption handling; `revokeGrant` now writes revocation rows and schedules cleanup completion.
- Phase 4 contract hardening is now implemented in shared contracts: `DomainShareContract` now exposes explicit bounds metadata (`maxDepth`, `maxFanout`, `maxVisibleEntities`) and finance/workout contracts publish concrete bounds used by tests and consumers.
- `SOCIAL_INVITE_TOKEN_SECRET` is now required at runtime for invite signing; the test harness injects a test-only secret in `test-setup.ts`.
- Finance DomainShareContract is now implemented in `convex/finance`: reachable-only traversal from shared accounts, bounded depth/fanout guards, cycle-safe deduplication, and a partitioned finance read projection adapter now exist.
- Finance traversal now explicitly filters shared tracker rows to the finance tracker type before projection.
- Workout DomainShareContract is now implemented in `convex/workout`: capability-gated group sharing, scope-bounded lookup inputs, timezone-normalized day bucketing, duplicate upload suppression, overlapping session conflict resolution, and a stateless weekly grouped read projection now exist.
- Phase 1 friendship frontend is now implemented: social hub route and domain UI exist for add-friend, pending request management, and friends list rendering.
- Outgoing friend-request reads now use the dedicated `by_fromUser_status` index instead of filtering pending rows in memory.
- Shared social friend lookups are centralized under `convex/shared/social/friendshipLookups.ts`.
- The social hub hook now consumes generated Convex API return types and validates target user IDs through a Convex-backed normalizer before submitting friend requests.
- The codebase still reflects the pre-social tracker architecture for finance, health, routines, and workouts.

## Existing APIs

- Friendship request backend mutations now exist: `sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `expireFriendRequest`, and `removeFriend`.
- Friendship read/query APIs now exist: `listFriends`, `listPendingIncomingRequests`, `listPendingOutgoingRequests`, and `getFriendshipStatus`.
- Group membership backend APIs now exist: `createGroup`, `inviteToGroup`, `acceptGroupInvite`, `removeGroupMember`, `listGroups`, and `listGroupMembers`.
- Group invite hardening APIs now exist: `redeemGroupInviteToken` and the internal `expireGroupInviteToken` cleanup mutation.
- Grant revocation APIs now exist: `revokeGrant` and the internal `completeGrantRevocationCleanup` cleanup mutation.
- Friendship frontend surfaces now exist and consume only the friendship APIs above: social hub screen, add-friend input flow, pending incoming/outgoing lists, and accept/reject actions.
- Friend-request duplicate prevention now uses the dedicated `social_friend_request_locks` table instead of overloading `inviteToken` as a pair lock.
- No social grant issuance/query APIs exist yet; only revocation infrastructure is present.
- No Convex-backed access resolver queries or mutations exist yet; the shared resolver core currently lives only under `convex/shared/social`.
- No Convex-backed workout visibility query or mutation surface exists yet; the workout contract currently lives as a shared domain module.
- No domain-specific social `listVisible` APIs exist yet.
- Finance traversal and read projection now exist as a shared contract implementation, but there is still no Convex-backed production query that consumes the finance contract.

## Existing Schema

- `convex/schema.ts` now contains the friendship graph layer, the group membership layer, and the grant schema: `social_friends`, `social_friend_requests`, `social_friend_profiles`, `social_groups`, `social_group_members`, `social_share_grants`, `social_group_grants`, and `social_share_revocations`.
- `convex/schema.ts` also contains `social_group_invites` for signed invite token lifecycle tracking.
- Canonical pair storage is represented by `social_friends.userLow` and `social_friends.userHigh` with the shared helper available in `convex/shared/social/helpers.ts`.
- User-local metadata is isolated in `social_friend_profiles`; relationship state remains in `social_friends` and `social_friend_requests`.
- `social_groups.createdBy` remains metadata only; `social_group_members` is the source of truth for membership state and active access.
- Shared entity-root validation is centralized in `convex/shared/social/validators.ts` through `entityRootValidator`, with `entityId` stored as a raw Convex ID string.
- Shared access resolution results now carry bounded `visibleEntities` arrays, which product queries can use instead of calling domain contracts directly.
- Grant rows keep `ownerId` and `granterId` as distinct explicit fields in both bilateral and group grant tables.
- Invite tokens are signed in `convex/shared/social/inviteTokens.ts` and deep-link redemption is handled from the social route.
- Friend-request locking is handled through `social_friend_request_locks`; request tokens are no longer used as pair locks.
- Finance traversal utilities now live in `convex/finance/shareTraversal.ts` and are bounded to the finance account -> transaction -> category -> plan -> loan visibility path.

## Phase 0 Foundations

- Shared social types and interfaces live under `convex/shared/social`.
- Canonical friend pair ordering is centralized in one shared helper.
- Grant and membership validation helpers exist as reusable type guards.
- Contract compliance harness scaffolding and resolver test helpers exist for future domain work.

## Active Invariants

- Access must remain deny-by-default until an explicit grant is resolved.
- Ownership must stay explicit and separate from grant authorship.
- Domain contracts must publish explicit bounds metadata so ownership-safe traversal ceilings are auditable and testable.
- Friend pairs must be canonicalized through one shared helper once friendship support exists.
- Friendship relationship rows must remain symmetric and canonically ordered in storage.
- Friendship request state must stay separate from relationship state and from user-local friend metadata.
- Friendship frontend remains friendship-graph-only and does not expose groups, grants, access resolver, or feed-like behavior.
- Group creators must receive an explicit accepted owner membership row at creation time.
- Group membership rows are the sole source of truth for active membership; `social_groups.createdBy` is metadata only.
- Group invites require explicit acceptance before the invitee becomes visible as an active group member.
- Group owner membership rows cannot be removed through the membership backend.
- Revoked grants must remain immutable historical records once they are deactivated.
- Group membership must be the single source of truth for active membership once groups exist.
- Revoked grants must remain distinguishable from merely inactive grants in resolver audit results.
- Group invite tokens are signed, user-bound, single-use, and expire after 72 hours.
- Invite redemption must invalidate the token on accept or expiry and must not create duplicate memberships.
- Revocation cleanup remains asynchronous and must end in `cleanupStatus: "complete"` once the scheduled cleanup runs.
- Domain traversal must stay bounded, cycle-safe, and reachable-only once contracts are implemented.
- Finance shared read models must stay partitioned by owner and must not silently merge separate owners into one projection.
- Workout sharing must stay group-scoped and capability-gated by `workout.steps` and `workout.sessions`.
- Workout read shaping must preserve owner attribution and normalize timestamps before day/week bucketing.
- Workout duplicate uploads must be collapsed before projection, and overlapping sessions must resolve deterministically instead of fanning out into multiple visible rows.

## Unresolved Architectural Risks

- Friendship request lifecycle and friendship read surfaces now exist, but later phases must keep the shared contracts aligned with the backend implementation.
- Pending-request duplicate prevention now uses the dedicated `social_friend_request_locks` row; future invite-link work must not reintroduce `inviteToken`-based locking.
- Pending outgoing request reads are bounded through the owner-scoped `by_fromUser` index and filtered in application code because the schema does not yet define a narrower outgoing-status index.
- Grant immutability (no reactivation of revoked rows) is represented as a schema+invariant contract today; mutation APIs must enforce append-only re-share behavior when implemented.
- Resolver capability checks are now enforced before any contract-level visibility shaping, but future shared consumers must continue to pass explicit requested capabilities through the resolver path.
- The shared access resolver core remains domain-agnostic and now invokes the selected domain contract exactly once per allowed grant path; future shared consumers must continue to consume resolver outputs rather than calling contracts directly.
- Group grants now reference `groupId: Id<"social_groups">`; the future group-grant APIs must respect the membership-row source of truth now that the group schema exists.
- Group invite redemption is concurrency-safe because acceptance is idempotent on a single membership row, but first-time invite creation still uses a lookup-then-insert path and could be stressed by overlapping invites until a dedicated lock path exists.
- The friendship frontend currently uses raw user IDs for add-friend input because there is no user discovery/invite-link UI in Phase 1; this is functional but not yet user-friendly.
- Friendship list and request UI can only display user IDs today because profile projection does not yet include richer user identity fields for display.
- Current finance, workout, and health data models are still independent of the social-sharing contract layer, so introducing sharing will require a clear compatibility boundary.
- The workout contract now carries normalized projection payloads on visible entity refs, so `resolveVisibleEntities` and `adaptReadModel` are stateless with respect to contract instance state.
- Workout overlap handling is implemented deterministically in the contract, but the ingestion surface still needs to stay aligned with that policy if it starts materializing shared workout data directly.
- The invite token signing helper currently falls back to a development secret when `SOCIAL_INVITE_TOKEN_SECRET` is unset; production deployment should set an explicit secret.
- Revocation cleanup currently marks the revocation row complete, but there is no derived projection or cache removal surface yet because no shared visibility write path exists.
- There is no shared governance layer yet to keep future session summaries, invariant notes, and phase status synchronized.
- The repo now has social-specific foundation tests, but it still lacks end-to-end resolver or traversal coverage.
- The latest audit note referenced by the implementation protocol is currently absent from `docs/implementation/audits/`.
- Finance contract coverage is now present, but broader end-to-end product wiring for shared finance visibility is still pending.
- Workout contract coverage is now present, but broader end-to-end product wiring for shared workout visibility is still pending.

## Next Recommended Step

- Wire the finance contract into a Convex-backed shared visibility query or adapter surface, then continue with the remaining grant API work without moving traversal into the shared resolver.
- Wire the workout contract into a Convex-backed shared visibility query or adapter surface when the workout sharing surface is introduced, while keeping capability gating and projection rules centralized in the contract.
