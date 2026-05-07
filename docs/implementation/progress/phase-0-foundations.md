# Phase 0 Foundations

## Phase

Phase 0 social-sharing foundations.

## Scope

Shared social types, shared contracts, shared validation helpers, test scaffolding, and documentation state.

## Completed

- Added centralized shared types for `EntityRootRef`, `EntityRef`, `ResolvedGrant`, and `AccessResolutionResult`.
- Added shared interfaces for `DomainShareContract` and `AccessResolver`.
- Added shared helpers for canonical friend ordering, grant validation, and membership validation.
- Added resolver test fixtures, a contract compliance harness skeleton, and a focused test file for the shared foundations.
- Updated the implementation state document to reflect that Phase 0 foundations now exist.

## Validated

- Architecture and implementation protocol were read before editing.
- Invariant checklist was reviewed before and after the change.
- Canonical friend ordering has exhaustive table-driven coverage over the local sample set in tests.

## Risks

- No Convex schema exists for the social tables yet, so the shared foundations must continue to avoid depending on generated table IDs that do not exist.
- No domain traversal, grant API, or resolver implementation exists yet, so the current layer is purely structural.
- The contract compliance harness is only a skeleton at this phase and does not yet execute real domain contracts.

## Next

Implement Phase 1 friendship graph data and APIs, keeping all canonical ordering through the shared helper.
