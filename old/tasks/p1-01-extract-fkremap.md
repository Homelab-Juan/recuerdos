# Task: p1-01 — Extract FK remapping logic from sync/index.ts

## Status
pending

## Scope
Extract the FK remapping functions from `convex/sync/index.ts` into a new `convex/sync/fkRemap.ts` module. This is the first strangler-fig extraction. The original file keeps re-exporting from the new location.

The FK remap code handles remapping client-generated UUIDs to Convex `_id` values for foreign key fields across all 30 tables. Look for functions/blocks related to `remapFk`, `resolveFk`, or FK field mappings.

## Preconditions
- p3-01 and p3-02 must be `done`
- `npx convex codegen` must be clean

## Steps
1. Read `convex/sync/index.ts` and identify all FK remapping logic (functions, field maps, helper blocks).
2. Create `convex/sync/fkRemap.ts` with the extracted code. Export all public functions/types.
3. In `convex/sync/index.ts`, replace the extracted code with imports from `./fkRemap` and re-export them so existing consumers don't break.
4. Run `npx convex codegen`.
5. Run `npm run test -- convex/tests/` to verify all 40 sync/finance integration tests pass.

## Verification
- `convex/sync/fkRemap.ts` exists and exports the FK remap functions
- `convex/sync/index.ts` imports from `./fkRemap` and re-exports
- `grep -c "remapFk\|resolveFk" convex/sync/index.ts` returns 0 (logic moved out)
- `grep -c "remapFk\|resolveFk" convex/sync/fkRemap.ts` returns > 0
- All `convex/tests/` pass (same baseline failures only)

## Done when
- `convex/sync/fkRemap.ts` contains all FK remapping logic
- `convex/sync/index.ts` has zero FK remap function definitions (only imports/re-exports)
- `npx convex codegen` succeeds
- All integration tests pass
