# Phase 4.6 Resolver Integration

## Phase

Phase 4.6 architectural remediation.

## Scope

Shared access resolution, finance traversal isolation, friend-request query coverage, shared social lookup helpers, frontend social hook alignment, schema/index updates, and continuity documentation.

## Completed

- Extended the shared access resolver so allowed resolutions now include the contract-provided `visibleEntities` projection alongside the existing auditable allow/deny reason.
- Kept resolver traversal out of the resolver itself by invoking the selected domain contract exactly once on allowed grant paths.
- Added a contract-domain mismatch guard so the resolver denies requests whose contract domain does not match the requested root.
- Added `social_friend_requests.by_fromUser_status` and refactored outgoing request reads to query the index directly instead of filtering pending rows in memory.
- Centralized friendship pair lookups in `convex/shared/social/friendshipLookups.ts` and removed duplicated pair-loading logic from the friendship modules.
- Added a Convex-backed `users.normalizeUserId` query and updated the social hub hook to validate target IDs before sending friend requests.
- Refactored the social hub hook to consume generated Convex API return types instead of duplicating local interface shapes.
- Added explicit finance tracker-type filtering inside shared finance traversal so shared event-table access stays scoped to finance rows.
- Updated the implementation continuity docs to reflect the new resolver projection flow, finance isolation guard, outgoing-request index coverage, and frontend ID validation path.

## Validated

- Ran `npx convex codegen` after the schema, query, and resolver changes.
- Ran the targeted resolver, finance, friendship, and group-invite test slices.
- Ran the full Vitest suite; all tests passed.
- Ran repository lint; lint and domain-boundary checks passed.
- Ran a full TypeScript compile check and confirmed the touched files are clean, while the workspace still has pre-existing unrelated TypeScript errors outside this phase.

## Risks

- The repository-wide TypeScript compile is still blocked by unrelated pre-existing finance, health, and domain hook errors outside this phase.
- There is still no Convex-backed production query surface that consumes the shared resolver outputs; current integration is shared-layer only.
- The latest audit note referenced by the implementation protocol is missing from `docs/implementation/audits/`, so future sessions should recreate or replace it to avoid a continuity gap.

## Next

Introduce a Convex-backed shared visibility query or adapter surface that consumes the resolver outputs end-to-end, then continue the remaining grant and projection wiring without reintroducing contract traversal into the resolver.
