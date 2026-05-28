# Phase 3 Groups Backend

## Phase

Phase 3 group schema and membership backend.

## Scope

Convex social group schema and lifecycle APIs only:

- `convex/schema.ts`
- `convex/social/groups.ts`
- `convex/tests/groups.test.ts`
- implementation-state documentation updates

No workout sharing, no grants traversal, no access resolver redesign, and no frontend changes.

## Completed

- Added `social_groups` with creator metadata and `social_group_members` as the membership source of truth.
- Added `createGroup`, which creates the group and inserts the creator as an explicit accepted owner membership row in the same flow.
- Added `inviteToGroup`, which keeps membership rows as the lifecycle record and avoids creating duplicate rows for repeated invites.
- Added `acceptGroupInvite`, which requires explicit invitation acceptance and is idempotent when the same invite is redeemed concurrently.
- Added `removeGroupMember`, which transitions membership rows to `removed` while protecting the owner membership row from deletion.
- Added `listGroups` and `listGroupMembers`, both derived from membership rows rather than group metadata.
- Added focused tests covering creator membership guarantees, invitation flow, duplicate membership prevention, concurrent acceptance, and membership state transitions.

## Lifecycle Behavior

- Creation path: group insert plus accepted owner membership insert.
- Invitation path: owner-only membership change, with `invited` as the pending state.
- Acceptance path: invitee-only redemption, transitioning `invited` to `accepted`.
- Removal path: owner-only membership transition to `removed`.
- Visibility path: `listGroups` returns accepted memberships only, and `listGroupMembers` exposes membership state for accepted group members.

## Membership Guarantees

- Membership rows are the sole source of truth for active group access.
- The creator is always represented as an explicit accepted owner membership row.
- Accepted membership is required before a user appears in the active group list.
- Group owner membership rows cannot be removed through this backend.

## Validated

- Read the architecture document, implementation protocol, current-state document, invariant checklist, and relevant prior phase summaries before editing.
- Ran `npx convex codegen` after the schema and API changes.
- Ran the focused group test slice: all tests passed.
- Ran `npm run lint`; lint and domain-boundary checks passed.
- Ran TypeScript diagnostics on the touched backend files; no errors were reported.

## Risks

- Invite redemption is idempotent and concurrency-safe on a single membership row, but the initial invite insert still relies on lookup-then-insert and does not yet use a dedicated lock row.
- The group backend is intentionally isolated from grants, resolver wiring, workout sharing, and frontend surfaces; those integrations remain future work.

## Next

Implement the remaining grant mutation/query layer and keep group membership as the sole source of truth for group access.
