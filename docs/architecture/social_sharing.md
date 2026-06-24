# recuerdos — Social & Sharing Architecture

## Overview

This document defines the social and sharing infrastructure for recuerdos. It is the source of truth for implementation. Make sure that everything that you implement follows up the shared components and all components are supported by the themes.

The system supports two sharing patterns:

- **Bilateral sharing** — one user shares something directly with another user (finance)
- **Group sharing** — a user shares something with a group, with per-domain granularity (workouts, future domains)

Finance sharing is intentionally all-or-nothing per account. Splitwise-style group finance is explicitly out of scope.

Social is not a feed or notification system. Feed-shaped features are explicitly out of scope for this architecture.

---

## Core Concepts

| Concept | Description |
|---|---|
| Friend | A trusted bilateral relationship between two users |
| Group | A named set of users as a shared trust boundary |
| Bilateral grant | A direct share from one user to another (finance) |
| Group grant | A share from one user to a group, scoped by domain and optional entity root |
| Domain contract | Per-domain definition of what can be shared and how visibility expands |
| Access resolution | Deny-by-default evaluation of whether a user can see or act on something |
| Owner | The user who created and owns an entity — always explicit, never inferred from grant authorship |

---

## Architecture Layers

Six layers, kept strictly separate.

```
Social Graph       — who trusts whom
Grant Policy       — what is explicitly shared, and with whom
Domain Contracts   — per-domain sharing semantics and dependency rules
Access Resolution  — deny-by-default evaluation
Access Projection  — visible entity set before UI shaping
Read Projection    — product-facing read models
```

No layer reaches into a lower layer's responsibilities. Domain contracts do not know about friendship. Social graph does not know about capabilities.

---

## Data Model

### Friends

Friendship is symmetric. Always stored canonically as `(min(userA, userB), max(userA, userB))`.

```ts
social_friends: defineTable({
  userLow: v.id("users"),
  userHigh: v.id("users"),
  friendSince: v.number(),
})
.index("by_userLow", ["userLow"])
.index("by_userHigh", ["userHigh"])
.index("by_pair", ["userLow", "userHigh"]);
```

```ts
social_friend_requests: defineTable({
  fromUserId: v.id("users"),
  toUserId: v.id("users"),
  status: v.union(
    v.literal("pending"),
    v.literal("accepted"),
    v.literal("rejected"),
    v.literal("expired")
  ),
  inviteToken: v.optional(v.string()),
  createdAt: v.number(),
  expiresAt: v.number(),
  respondedAt: v.optional(v.number()),
})
.index("by_toUser_status", ["toUserId", "status"])
.index("by_fromUser", ["fromUserId"])
.index("by_inviteToken", ["inviteToken"]);
```

User-local metadata (nicknames, mute, archive) lives in a separate table and does not affect relationship state.

```ts
social_friend_profiles: defineTable({
  ownerUserId: v.id("users"),
  friendUserId: v.id("users"),
  nickname: v.optional(v.string()),
  muted: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
})
.index("by_owner_friend", ["ownerUserId", "friendUserId"]);
```

---

### Groups

Group membership carries explicit invitation state. Membership is not active until accepted.

```ts
social_groups: defineTable({
  name: v.string(),
  createdBy: v.id("users"),
  createdAt: v.number(),
})
.index("by_creator", ["createdBy"]);

social_group_members: defineTable({
  groupId: v.id("social_groups"),
  userId: v.id("users"),
  role: v.union(v.literal("owner"), v.literal("member")),
  status: v.union(
    v.literal("invited"),
    v.literal("accepted"),
    v.literal("removed")
  ),
  invitedAt: v.number(),
  joinedAt: v.optional(v.number()),
})
.index("by_group", ["groupId"])
.index("by_user", ["userId"])
.index("by_group_user", ["groupId", "userId"])
.index("by_group_status", ["groupId", "status"]);
```

Only members with `status: "accepted"` are considered active for access resolution.

The group creator is always inserted as an explicit `accepted` owner membership row at group creation time. `social_groups.createdBy` is metadata only. Membership queries are the single source of truth for who is in a group.

#### Group Invites

Group invites are tracked separately from membership rows so token lifecycle and membership state remain distinct.

```ts
social_group_invites: defineTable({
  groupId: v.id("social_groups"),
  membershipId: v.id("social_group_members"),
  userId: v.id("users"),
  inviterId: v.id("users"),
  tokenId: v.string(),
  issuedAt: v.number(),
  expiresAt: v.number(),
  redeemedAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
  status: v.union(
    v.literal("pending"),
    v.literal("redeemed"),
    v.literal("expired"),
    v.literal("revoked"),
  ),
})
.index("by_tokenId", ["tokenId"])
.index("by_membership", ["membershipId"])
.index("by_group_user", ["groupId", "userId"]);
```

- `tokenId` is a signed-token identifier, not a trust signal by itself.
- The signed invite payload is user-bound, single-use, and valid for 72 hours.
- `status: "pending"` becomes `redeemed`, `expired`, or `revoked` exactly once.
- Redemption is explicit and cannot silently create membership.
- Expiry and redemption both invalidate the token path so replay does not re-open access.

---

### Grants

Two grant tables. Both flow through the same access resolution layer.

Ownership is always explicit. `ownerId` is the user who owns the underlying entity. `granterId` is the user who created the grant. In v1 these are always the same, but they must never be conflated — access resolution must never infer ownership from grant authorship.

**Entity root ref** — shared shape used in both grant tables to identify the root entity being shared.

```ts
const entityRoot = v.object({
  domainId: v.string(),
  entityType: v.string(),
  entityId: v.string(), // raw Convex document ID string, no transformation
});
```

**Bilateral grants** — used for finance account sharing.

```ts
social_share_grants: defineTable({
  ownerId: v.id("users"),      // owner of the entity being shared
  granterId: v.id("users"),    // user who created the grant (= ownerId in v1)
  granteeId: v.id("users"),
  root: entityRoot,
  isActive: v.boolean(),
  grantedAt: v.number(),
  revokedAt: v.optional(v.number()),
})
.index("by_granter_grantee_domain", ["granterId", "granteeId", "root.domainId"])
.index("by_grantee_domain", ["granteeId", "root.domainId"]);
```

**Group grants** — used for workout and future domain sharing.

Scope can be domain-wide or rooted at a specific entity. Domain-wide is the default for workout sharing. Entity-rooted scope allows sharing a specific program, tracker, or routine with a group without exposing everything in the domain.

```ts
social_group_grants: defineTable({
  ownerId: v.id("users"),      // owner of the content being shared
  granterId: v.id("users"),    // user who created the grant (= ownerId in v1)
  groupId: v.id("social_groups"),
  scope: v.union(
    v.object({ type: v.literal("domain"), domainId: v.string() }),
    v.object({ type: v.literal("entity"), root: entityRoot }),
  ),
  capabilities: v.array(v.string()),
  isActive: v.boolean(),
  grantedAt: v.number(),
  revokedAt: v.optional(v.number()),
})
.index("by_granter_group", ["granterId", "groupId"])
.index("by_group", ["groupId"]);
```

---

### Revocation Log

```ts
social_share_revocations: defineTable({
  grantId: v.string(),
  grantTable: v.union(
    v.literal("social_share_grants"),
    v.literal("social_group_grants")
  ),
  revokedAt: v.number(),
  revokedBy: v.id("users"),
  cleanupStatus: v.union(v.literal("pending"), v.literal("complete")),
})
.index("by_grant", ["grantId"]);
```

---

## Domain Contracts

Each domain defines:

- what can be shared (shareable units / capabilities)
- how visibility expands from a granted root (dependency traversal)
- read projection rules

### Contract Interface

```ts
interface DomainShareContract {
  domainId: string;
  bounds: {
    maxDepth?: number;
    maxFanout: number;
    maxVisibleEntities: number;
  };

  // resolves visible entities from a grant
  resolveVisibleEntities(
    grant: ResolvedGrant,
    requesterId: Id<"users">
  ): Promise<EntityRef[]>;

  // shapes visible entities into a read model
  adaptReadModel(
    entities: EntityRef[],
    requesterId: Id<"users">
  ): Promise<unknown>;
}
```

Dependency traversal inside `resolveVisibleEntities` must always be:

- bounded depth
- bounded fanout
- cycle-safe with a visited set
- reachable-only (no owner-wide expansion)

Contract implementations must expose those limits through `bounds` so resolver consumers and tests can validate expected ceilings without inspecting domain internals.

---

### Finance Contract

Finance sharing is bilateral and all-or-nothing per account.

Sharing an account grants visibility of everything reachable from that account:

- transactions in the account
- categories referenced by those transactions
- plans referencing those categories
- loans tied to the account

Nothing else. Owner-wide categories, plans, and loans not reachable from the shared account are not visible.

**Capabilities:** none. Finance is a single gate — account shared or not.

**Read projection:** partitioned by default. Shared data is attributed to the owner. Never merged silently.

**Revocation rule:** revoking an account share revokes the entire reachable projection rooted at that account, regardless of how many dependent entities were previously materialized. There is no partial revocation of derived entities — the root grant is the unit of revocation.

**`finance_savings` is intentionally not part of the share projection.** The legacy `finance_savings` table (the pre-`finance_goals` savings target rows) is not reachable through a bilateral account grant. `getFinanceSavings` returns `[]` for `scope: "shared"`, and `loadSharedFinanceSnapshots` does not populate a `savings` field. The replacement table `finance_goals` IS shared (it has a `snapshot.goals` consumer; see `financeGoals.listGoals`). This split is by design — `finance_savings` is being migrated out by the `finance_goals` workstream and the share contract would need a dedicated `savings` branch if it ever needs to surface legacy savings rows. Until that branch exists, savings targets on a shared account are visible to the grantee only through the goal layer, not through the savings table.

---

### Workout Contract

Workout sharing is group-scoped with per-unit granularity.

**Shareable units (capabilities):**

| Capability | Description |
|---|---|
| `workout.steps` | Daily step count |
| `workout.sessions` | Individual workout sessions |

A user grants one or both to a group. Group members see only what the user has granted.

**Read projection:** weekly view, grouped by member. Each member's data is attributed to them.

**Contract responsibilities include:** timezone normalization, duplicate upload handling, and overlapping session conflict rules. These are defined in the workout contract implementation, not in this document.

---

## Access Resolution

Deny by default. Evaluation order:

1. Is the requester the owner? → allow
2. Is there an active bilateral grant covering this entity? → pass to domain contract
3. Is there an active group grant, and is the requester an accepted group member? → check capabilities, pass to domain contract
4. Deny

**Invariant:** access resolution never traverses domain entities directly. It always resolves through the domain contract. Domain-specific traversal logic must never leak into the resolver.

Every resolution produces an auditable result (allowed / denied + reason).

Query surfaces are explicit:

- `listMine` — owner-only
- `listVisible` — owner + all granted visibility

Never retrofit sharing into existing owner-only queries via optional flags.

---

## Revocation

Revocation is synchronous on access, asynchronous on cleanup.

- Grant `isActive` is set to false immediately (atomic)
- All future access checks deny immediately
- Derived projections and caches are cleaned up asynchronously via Convex scheduled functions
- Revocation is logged with `cleanupStatus` tracked to completion

---

## Invite Flow

- Signed UUID token, short TTL (72h), single use
- Sent via deep link
- Explicit accept required — no silent trust establishment
- Token is invalidated on accept or expiry
- Convex transaction isolation handles concurrent redemption attempts

---

## Implementation Rules

These are not architecture decisions — they are implementation constraints that must be enforced consistently across all phases and all AI coding sessions.

### 1. Canonical pair ordering via shared helper

Friendship is stored as `(min(userA, userB), max(userA, userB))`. This ordering must always be produced by one shared utility function. No caller may inline the sort.

```ts
// one function, used everywhere
function canonicalFriendPair(a: Id<"users">, b: Id<"users">): [Id<"users">, Id<"users">] {
  return a < b ? [a, b] : [b, a];
}
```

Never duplicate this logic. Never inline it. If the helper does not exist yet, create it before writing any friendship query.

### 2. Entity ID serialization

`entityId` in all entity root refs stores the raw Convex document ID string exactly as returned by Convex. No prefixing, no encoding, no transformation of any kind. All domains must use the same format. If a domain is tempted to serialize an entity ref differently, that is a signal the data model needs revisiting, not the serialization.

### 3. Revoked grants are immutable

Once a grant row has `isActive: false`, it must never be mutated or reactivated. It is a permanent historical record. If a user re-shares something after revoking, a new grant row is created. This rule makes the audit log trivially correct and eliminates a class of state bugs.

### 4. Group creator membership is always an explicit row

When a group is created, the creator is immediately inserted as a `social_group_members` row with `role: "owner"` and `status: "accepted"`. The `social_groups.createdBy` field is historical metadata only and must never be used for access resolution. Membership queries are the single source of truth for group composition.

### 5. Contract compliance test harness

By the end of Phase 3, a shared contract compliance test harness must exist that any domain contract can be run against. It must cover at minimum:

- bounded traversal depth and fanout
- cycle prevention
- reachable-only expansion (no owner-wide leakage)
- correct capability enforcement
- correct read model attribution

New domain contracts in Phase 5+ must pass the shared harness before shipping.

---

## Phased Implementation

### Phase 1 — Friendship Graph
- Schema: `social_friends`, `social_friend_requests`, `social_friend_profiles`
- Backend: friend request, accept, reject, list friends APIs; canonical pair helper
- Frontend: social hub, add friend, pending requests
- Tests: friendship lifecycle

### Phase 2 — Bilateral Grants + Finance Contract
- Schema: `social_share_grants`, `social_share_revocations`
- Backend: grant API, finance contract, access resolver, `listVisible` for finance
- Frontend: share account UI, shared attribution in finance views
- Tests: grant lifecycle, finance traversal, access resolution, revocation

### Phase 3 — Groups + Workout Contract
- Schema: `social_groups`, `social_group_members`, `social_group_grants`
- Backend: group APIs, group grant API, workout contract, `listVisible` for workouts, contract compliance test harness
- Frontend: group management UI, invite flow, workout sharing controls, weekly group view
- Tests: group lifecycle, membership state transitions, workout capability enforcement, contract harness

### Phase 4 — Invite & Revocation Hardening
- Backend: signed invite token flow, revocation cleanup scheduled functions
- Frontend: deep link handling, revoke UX
- Tests: invite abuse, revocation guarantees, cleanup completion

### Phase 5 — Next Domain
- Extract contract abstraction formally if not already clean
- Onboard new domain following the same contract interface and passing the compliance harness
- No social schema changes expected

---

## Explicit Out of Scope

- Splitwise-style group finance (shared expenses, splitting) — separate feature, separate design
- Per-capability finance sharing (read-only transactions, append-only, etc.) — all-or-nothing per account is intentional
- Public profiles or discovery beyond friend invite links
- Feed, activity stream, or notification fanout — Social is not a feed system
- Delegated sharing or re-sharing — grants are created by owners only in v1

---

## Anti-Patterns to Avoid

- Retrofitting `_includeShared` flags into existing owner-only queries
- Owner-wide dependency expansion (only reachable entities from the granted root)
- Silent trust establishment (explicit accept always required)
- Domain logic inside the social graph layer
- Merging owner and shared data without attribution
- Inferring ownership from grant authorship — `ownerId` must always be explicit
- Domain traversal logic inside the access resolver — always delegate to the domain contract
- Inlining canonical pair ordering — always use the shared helper
- Custom entity ID encoding — raw Convex ID strings only
- Reactivating revoked grant rows — create a new grant instead
- Using `social_groups.createdBy` for access resolution — membership rows are the source of truth
