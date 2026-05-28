# Phase 4 Invite Hardening

## Phase

Phase 4 invite hardening and revocation infrastructure.

## Scope

Convex social invite lifecycle and grant revocation infrastructure only:

- `convex/schema.ts`
- `convex/shared/social/inviteTokens.ts`
- `convex/social/groups.ts`
- `convex/social/revocations.ts`
- `domains/social/hooks/useSocialHub.ts`
- `domains/social/screen.tsx`
- `i18n/en.ts`
- `i18n/es.ts`
- `convex/tests/groupInviteHardening.test.ts`
- implementation-state documentation updates

No resolver redesign, no new sharing semantics, no finance traversal changes, and no frontend redesign.

## Completed

- Added `social_group_invites` to track signed invite token lifecycle per membership.
- Added signed invite token creation and verification helpers in `convex/shared/social/inviteTokens.ts`.
- Hardened `inviteToGroup` so every invite issues a signed token with a 72h TTL and rotates the token on reinvite.
- Added atomic token redemption through `redeemGroupInviteToken` with user binding, expiry checks, and single-use invalidation.
- Added internal invite-expiry cleanup through `expireGroupInviteToken`.
- Added a thin deep-link redemption handler on the social hub route that auto-redeems an invite token when present.
- Added generic grant revocation handling in `convex/social/revocations.ts` so revoking a grant immediately flips `isActive` off, records a revocation row, and schedules asynchronous cleanup completion.
- Added internal revocation cleanup completion through `completeGrantRevocationCleanup`.
- Added focused tests covering invite tampering, wrong-user redemption, replay, expiry, immediate revocation denial, and cleanup completion.

## Validated

- Read the architecture document and continuity docs before implementation.
- Ran `npx convex codegen` successfully after the module changes; the workspace still has a pre-existing unrelated `convex/tests/workout.contract.test.ts` type error outside this phase.
- Ran `npm test -- convex/tests/groupInviteHardening.test.ts convex/tests/groups.test.ts convex/tests/accessResolver.test.ts`; all targeted tests passed.
- Ran `npm run lint`; lint and domain-boundary checks passed.
- Ran workspace diagnostics on all touched files; no new errors were reported.

## Risks

- The invite token helper falls back to a development secret when `SOCIAL_INVITE_TOKEN_SECRET` is unset, so production deployments must set an explicit secret to preserve the intended security property.
- Grant revocation cleanup currently marks revocation rows complete, but there is still no derived projection or cache removal surface to clean up because shared visibility read models are not yet wired into product queries.
- Deep-link redemption is handled on the social route, but there is still no dedicated invite-management UI.

## Next

Wire the finance and workout shared contracts into production visibility surfaces when those product flows are introduced, and add any future revoke/share UX on top of the hardened backend without changing the token or cleanup invariants.
