# Phase 1 Friendship Schema

## Phase

Phase 1 friendship graph schema.

## Scope

Convex schema only: `social_friends`, `social_friend_requests`, and `social_friend_profiles`.

## Completed

- Added `social_friends` with canonical pair storage using `userLow`, `userHigh`, and `friendSince`.
- Added `social_friend_requests` with typed request status, timestamps, optional invite token, and response timestamp.
- Added `social_friend_profiles` for user-local friend metadata with `nickname`, `muted`, and `archived` fields.
- Added the exact architecture indexes for each table.
- Kept relationship state separate from user-local metadata.
- Kept the canonical pair helper reusable at the shared social layer instead of duplicating ordering logic in schema code.

## Validated

- Reviewed the social-sharing architecture, implementation protocol, current-state document, and invariant checklist before editing.
- Confirmed the schema change stays within the requested layer boundary: no mutations, no queries, no frontend, no grants, and no sharing logic.

## Risks

- No friendship request lifecycle APIs exist yet, so the schema cannot be exercised end-to-end until Phase 1 backend work lands.
- The new tables are additive only; any later migration that changes pair ordering or request status semantics must preserve canonical history.

## Next

Implement the friendship request and list APIs on top of the new schema, then add lifecycle tests that exercise canonical pair handling and profile isolation.
