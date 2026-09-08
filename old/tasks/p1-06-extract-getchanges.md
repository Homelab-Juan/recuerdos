# Task: p1-06 — Extract getChangesSince from sync/index.ts

## Status
pending

## Scope
Extract `getChangesSince` (action) and `getChangesSinceImpl` (internal query) from `convex/sync/index.ts` into `convex/sync/getChangesSince.ts`. This is the pull-path logic with cursor-based pagination.

## Preconditions
- p1-05 must be `done`

## Steps
1. Read `convex/sync/index.ts` and identify `getChangesSince` and `getChangesSinceImpl`.
2. Create `convex/sync/getChangesSince.ts` with both functions.
3. Update `convex/sync/index.ts` to re-export from `./getChangesSince`.
4. Run `npx convex codegen` + full test suite.

## Verification
- `convex/sync/getChangesSince.ts` exists
- `convex/sync/index.ts` re-exports getChangesSince
- Tests pass

## Done when
- Pull-path logic lives in `convex/sync/getChangesSince.ts`
- Tests pass (same baseline)
