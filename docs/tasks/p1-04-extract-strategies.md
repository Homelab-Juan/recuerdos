# Task: p1-04 — Extract TABLE_SYNC_STRATEGY from sync/index.ts

## Status
pending

## Scope
Extract the `TABLE_SYNC_STRATEGY` map and `TABLE_MAP` from `convex/sync/index.ts` into `convex/sync/strategies.ts`. These are data definitions (30 strategy entries) with no logic.

## Preconditions
- p1-03 must be `done`

## Steps
1. Read `convex/sync/index.ts` and locate `TABLE_SYNC_STRATEGY` and `TABLE_MAP` definitions.
2. Create `convex/sync/strategies.ts` exporting these constants.
3. Update `convex/sync/index.ts` to import from `./strategies` and re-export.
4. Run `npx convex codegen` + `npm run test -- convex/tests/`.

## Verification
- `convex/sync/strategies.ts` exists with `TABLE_SYNC_STRATEGY` and `TABLE_MAP`
- `convex/sync/index.ts` has zero strategy/map definitions (only imports/re-exports)
- Tests pass

## Done when
- Strategy definitions live in `convex/sync/strategies.ts`
- Tests pass (same baseline)
