# Phase 4.7 Grant Lookup Foundation

## Phase

Phase 4.7 social grant lookup foundation.

## Scope

Backend social lookup helpers and invite-token runtime hardening:

- `convex/social/grantLookups.ts`
- `convex/shared/social/inviteTokens.ts`
- `convex/tests/grantLookups.test.ts`
- `test-setup.ts`
- `docs/implementation/current-state.md`

No resolver wiring, no production access query surface, and no frontend changes.

## Completed

- Added concrete bilateral grant lookup helpers that resolve from the explicit owner, requester, and root tuple.
- Added concrete group grant lookup helpers that only consider accepted memberships and root-matching scopes.
- Added an explicit accepted-membership check helper for group access predicates.
- Hardened group invite signing so `SOCIAL_INVITE_TOKEN_SECRET` is required at runtime instead of falling back to a development secret.
- Added focused tests covering bilateral lookup filtering, accepted-vs-invited membership checks, and group-grant scope filtering.
- Updated the live implementation state document to reflect the new lookup helpers and runtime invite-secret requirement.

## Validated

- Reviewed the architecture, implementation protocol, invariant checklist, current-state document, and prior progress summaries before editing.
- Ran the focused social test slice covering the new grant lookup helpers and the existing group invite hardening suite.
- Confirmed the new invite-secret requirement is satisfied in tests via shared test bootstrap setup.

## Risks

- The new lookup helpers are still isolated utilities; they are not yet wired into a Convex query or mutation surface that invokes the shared access resolver.
- Group-grant lookup currently uses bounded membership and grant scans, so high-cardinality users may need pagination or cursor-based expansion later.
- Shared access resolution still depends on future production wiring before finance or workout sharing can be exercised end to end.

## Next

Wire these lookup helpers into an explicit Convex access query surface and continue closing the resolver production gap without collapsing owner-only query boundaries.
