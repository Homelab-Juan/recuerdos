# Task: p1-02 — Extract watermark logic from sync/index.ts

## Status
pending

## Scope
Extract watermark-related logic from `convex/sync/index.ts` into `convex/sync/watermarks.ts`. Watermarks track the last-pulled timestamp per user and are used in `getChangesSince` to filter records.

## Preconditions
- p1-01 must be `done`

## Steps
1. Read `convex/sync/index.ts` and identify watermark logic (reading/updating `sync_watermarks`, watermark fields in queries).
2. Create `convex/sync/watermarks.ts` with exported functions.
3. Update `convex/sync/index.ts` to import from `./watermarks` and re-export.
4. Run `npx convex codegen` + `npm run test -- convex/tests/`.

## Verification
- `convex/sync/watermarks.ts` exists with exported watermark functions
- `convex/sync/index.ts` imports watermarks from `./watermarks`
- All integration tests pass

## Done when
- Watermark logic lives in `convex/sync/watermarks.ts`
- `convex/sync/index.ts` has zero watermark function definitions
- Tests pass (same baseline)
