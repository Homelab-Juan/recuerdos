# Task: p1-07 — Delete dead code from original sync/index.ts

## Status
pending

## Scope
After all 6 extractions (p1-01 through p1-06), `convex/sync/index.ts` should contain only re-exports and possibly a few small leftover helpers. Audit the file, remove any dead code (duplicate definitions that are now in extracted modules), and verify the file is a thin re-export barrel.

## Preconditions
- p1-01 through p1-06 must all be `done`

## Steps
1. Read `convex/sync/index.ts` and compare against all extracted modules.
2. Remove any function definitions that now exist in extracted modules (keep only re-exports).
3. Remove any unused imports.
4. Run `npx convex codegen` + full test suite.
5. Record final line count of `convex/sync/index.ts` (target: <200 lines).

## Verification
- `wc -l convex/sync/index.ts` returns < 200
- `grep -c "^export\|^import" convex/sync/index.ts` is high (re-export barrel)
- No function definitions remain in `convex/sync/index.ts` (only re-exports)
- Tests pass

## Done when
- `convex/sync/index.ts` is a thin re-export barrel (<200 lines)
- All extracted modules are self-contained
- Tests pass (same baseline)
