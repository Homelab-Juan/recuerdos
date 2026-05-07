# Phase 2 Grant Schema

## Phase

Phase 2 grant and revocation schema foundations.

## Scope

Schema and shared validator only:

- `convex/schema.ts`
- `convex/shared/social/validators.ts`
- `convex/shared/social/index.ts`
- `docs/implementation/current-state.md`

No resolver, traversal, mutation/query APIs, or frontend changes.

## Completed

- Added shared `entityRootValidator` in `convex/shared/social/validators.ts` with exact architecture shape:
  - `domainId: string`
  - `entityType: string`
  - `entityId: string` (raw Convex document ID string storage only)
- Exported the validator through `convex/shared/social/index.ts` for shared reuse.
- Added `social_share_grants` in `convex/schema.ts` with architecture-parity fields and indexes:
  - explicit `ownerId`, `granterId`, `granteeId`
  - `root: entityRootValidator`
  - grant lifecycle fields `isActive`, `grantedAt`, `revokedAt`
  - indexes `by_granter_grantee_domain` and `by_grantee_domain`
- Added `social_group_grants` in `convex/schema.ts` with architecture-parity fields and indexes:
  - explicit `ownerId`, `granterId`, `groupId`
  - `scope` union (`domain` or `entity` rooted at `entityRootValidator`)
  - `capabilities`, `isActive`, `grantedAt`, `revokedAt`
  - indexes `by_granter_group` and `by_group`
- Added `social_share_revocations` in `convex/schema.ts` with architecture-parity fields and index:
  - `grantId`, `grantTable`, `revokedAt`, `revokedBy`, `cleanupStatus`
  - index `by_grant`

## Validated

- Read architecture and continuity docs before editing (architecture, protocol, current state, invariant checklist, and prior phase summaries).
- Ran Convex code generation: `npx convex codegen`.
- Ran TypeScript/editor diagnostics for touched schema/shared files.
- Re-validated critical invariants for this phase:
  - ownership remains explicit (`ownerId` distinct from `granterId`)
  - no entity ID transformation introduced (raw string storage in `entityRoot.entityId`)
  - schema introduces no reactivation semantics for revoked grants.

## Risks

- Revoked-grant immutability is an invariant contract at this phase; mutation APIs must enforce "no reactivation" by creating a new grant row on re-share.
- `social_group_grants.groupId` references `social_groups`, but group schema/membership tables are not implemented yet, so end-to-end group-grant flows are pending later phases.
- No grant APIs or resolver surfaces exist yet, so these tables are not consumable from product read/write paths.

## Future Migration Considerations

- Preserve grant row history as append-only once APIs land; do not mutate inactive grants back to active.
- If grant indexes need expansion for query ergonomics, add new indexes additively rather than repurposing existing ones.
- If entity root shape evolves for new domains, keep `entityId` as raw Convex ID string and migrate with widen-migrate-narrow to avoid mixed serialization formats.

## Next

Implement group schema/membership and grant mutation/query APIs, explicitly enforcing revoked-row immutability before introducing access-resolution behavior.
