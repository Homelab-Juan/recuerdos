# Phase 4.5 Architectural Remediation

## Phase

Phase 4.5 architectural remediation.

## Scope

Focused remediation across the shared access resolver, workout domain contract, friendship request/query paths, and architecture/state documentation:

- `convex/shared/social/resolver.ts`
- `convex/workout/shareContract.ts`
- `convex/social/friendRequests.ts`
- `convex/social/friendships.ts`
- `convex/schema.ts`
- `convex/tests/accessResolver.test.ts`
- `convex/tests/workout.contract.test.ts`
- `convex/tests/friendship.mutations.test.ts`
- `convex/tests/friendship.queries.test.ts`
- `docs/architecture/social_sharing.md`
- `docs/implementation/current-state.md`
- `docs/implementation/invariant-checklist.md`

No new product features, no sharing-semantic changes, and no frontend work beyond the existing read surfaces.

## Completed

- Eliminated the workout contract’s hidden instance cache and moved projection payloads onto the visible entity refs so `adaptReadModel()` is deterministic and stateless.
- Replaced the workout contract’s owner-wide lookup shape with scope-bounded lookup methods and bounded fanout limits.
- Moved requested-capability validation into the shared access resolver, with group-grant capability intersection applied before downstream contract invocation.
- Added a dedicated `social_friend_request_locks` table and removed `inviteToken` from pending-request duplicate prevention.
- Updated friendship status reads to resolve pending requests through the lock row instead of token-based pair matching.
- Synchronized the architecture document with the implemented `social_group_invites` table and its signed, user-bound, single-use, 72-hour token lifecycle.
- Added regression tests for bounded workout lookups, stateless workout projections, resolver capability enforcement, and concurrent friend-request creation.

## Validated

- Ran `npx convex codegen` after the schema and contract changes.
- Ran targeted validation for the touched areas:
  - `convex/tests/friendship.mutations.test.ts`
  - `convex/tests/friendship.queries.test.ts`
  - `convex/tests/accessResolver.test.ts`
  - `convex/tests/workout.contract.test.ts`
- Ran the full Vitest suite; all tests passed.
- Ran repository lint; lint and domain-boundary checks passed.
- Ran TypeScript compile; the workspace still reports pre-existing unrelated errors outside this phase, while the touched files themselves are clean.
- Re-ran focused audit checks on the touched areas to confirm the old workout cache path, old friend-request token lock path, and pre-remediation lookup patterns are gone.

## Risks

- The workspace still has unrelated TypeScript errors in finance and health areas outside this remediation.
- Grant issuance/query APIs are still absent, so the shared resolver and contracts remain isolated from production sharing surfaces.
- Group invite creation still uses lookup-then-insert behavior for the first invite row, so future invite-heavy flows should keep their existing concurrency protections under review.

## Next

Wire the shared resolver and domain contracts into the remaining production visibility surfaces only when the corresponding grant issuance/query layer is introduced, keeping traversal, capability policy, and read projection responsibilities separated.
