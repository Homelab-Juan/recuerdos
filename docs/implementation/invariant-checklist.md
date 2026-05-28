# Invariant Checklist

Use this checklist before and after each social-sharing implementation step.

## Resolver Invariants

- Deny by default.
- Owner access is checked first.
- Active bilateral grants are resolved before group grants.
- Active group grants only apply to accepted members.
- Requested capabilities must be validated in the resolver before any contract-level visibility shaping.
- Resolver code never traverses domain entities directly.
- Every resolution produces an auditable allow or deny result with a reason.
- Allowed shared resolutions must carry the bounded `visibleEntities` projection returned by the selected domain contract.

## Friendship Invariants

- Friendship is symmetric.
- Friendship pairs are stored canonically as `(min(userA, userB), max(userA, userB))`.
- Canonical pair ordering must come from one shared helper.
- Friendship state and friend-request state remain separate.
- User-local friend metadata must not change the underlying relationship state.
- Duplicate-pending friend requests must be guarded by the dedicated request-lock row, not by `inviteToken`.

## Group Invariants

- The group creator receives an explicit accepted owner membership row at creation time.
- `social_groups.createdBy` is metadata only and must not be used as the source of truth for membership.
- Active membership is derived only from `social_group_members.status === "accepted"`.
- Group invites require explicit acceptance before the invitee is treated as a member.
- Group invite tokens must be signed, single-use, user-bound, and expire after 72 hours.
- Invite redemption must be atomic and must invalidate the token on accept or expiry.
- Group owner membership rows cannot be removed by the membership backend.

## Grant Invariants

- Ownership is explicit on every grant row.
- `ownerId` and `granterId` must not be conflated.
- Revoked grants stay immutable.
- A new share after revocation creates a new grant row.
- Bilateral grants remain all-or-nothing for the granted account root.
- Group grants may be domain-scoped or entity-root scoped.
- Resolver audit output must distinguish revoked grants from merely inactive grants.
- Grant revocation cleanup must be asynchronous and must finish by marking `cleanupStatus` complete.

## Query Invariants

- Owner-only queries remain owner-only.
- Shared visibility gets its own explicit query surface.
- Sharing must not be retrofitted via optional flags on existing owner-only queries.
- Bounded reads are required for shared collections.
- Queries must use the intended indexes rather than full scans when an index exists.
- Shared product queries must consume resolver outputs rather than invoking domain contracts directly.

## Traversal Invariants

- Dependency traversal must be bounded in depth.
- Dependency traversal must be bounded in fanout.
- Dependency traversal must be cycle-safe.
- Traversal must expand only from reachable roots.
- Traversal must not leak owner-wide entities that are not reachable from the shared root.

## Frontend Invariants

- Frontend surfaces must follow the shared read models produced by the backend contracts.
- Shared data must stay attributed to the original owner in the read projection.
- UI must not infer access rules independently of the resolver and contract layer.
- Social features must not create feed-shaped or notification-fanout behavior.
- Domain-specific sharing controls must stay in the owning domain, not in generic shared UI.

## Contract Projection Invariants

- Domain contract projection shaping must be deterministic and stateless with respect to contract instance state.
- Any data needed by `adaptReadModel` must be carried explicitly in the visible entity payloads or supplied through explicit arguments.
- Resolver-visible entity arrays must be bounded before read-model shaping.
- Every `DomainShareContract` must expose explicit bounds metadata (`maxDepth` when applicable, `maxFanout`, `maxVisibleEntities`) aligned with its traversal/projection ceilings.

## Workout Invariants

- Workout sharing is group-scoped only.
- Workout visibility is capability-gated by `workout.steps` and `workout.sessions`.
- Workout timestamp normalization must happen before day/week bucketing.
- Duplicate workout uploads must collapse before shaping the weekly projection.
- Overlapping workout sessions must resolve deterministically inside the contract.
- Workout read projection must preserve owner attribution for every visible day and session.
