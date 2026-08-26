# Task: p1-03 — Extract grant/access logic from sync/index.ts

## Status
pending

## Scope
Extract grant-based access control logic from `convex/sync/index.ts` into `convex/sync/grants.ts`. This includes `hasBudgetGrant`, `hasResourceGrant`, `hasAnyAccountGrantFromOwner`, and related shared-access checks used during `applyChanges`.

## Preconditions
- p1-02 must be `done`

## Steps
1. Read `convex/sync/index.ts` and identify grant/access control functions.
2. Create `convex/sync/grants.ts` with extracted functions.
3. Update `convex/sync/index.ts` to import from `./grants` and re-export.
4. Run `npx convex codegen` + `npm run test -- convex/tests/`.

## Verification
- `convex/sync/grants.ts` exists
- `convex/sync/index.ts` imports grants from `./grants`
- All integration tests pass

## Done when
- Grant/access logic lives in `convex/sync/grants.ts`
- Tests pass (same baseline)
