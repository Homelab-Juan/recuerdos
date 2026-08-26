# Task: p1-05 — Extract applyChanges mutation from sync/index.ts

## Status
pending

## Scope
Extract the `applyChanges` mutation function and its helpers (`cleanPayload`, `cleanLoanPayload`, `recordDeletion`, per-table dispatch logic) from `convex/sync/index.ts` into `convex/sync/applyChanges.ts`. This is the largest extraction — the mutation is ~300+ lines.

## Preconditions
- p1-04 must be `done`

## Steps
1. Read `convex/sync/index.ts` and identify the `applyChanges` mutation and all its direct helpers.
2. Create `convex/sync/applyChanges.ts` with the mutation and helpers.
3. Update `convex/sync/index.ts` to re-export `applyChanges` from `./applyChanges`.
4. Run `npx convex codegen` + full test suite.

## Verification
- `convex/sync/applyChanges.ts` exists with `applyChanges` mutation
- `convex/sync/index.ts` re-exports applyChanges from `./applyChanges`
- `npx convex codegen` succeeds
- All tests pass

## Done when
- `applyChanges` mutation lives in `convex/sync/applyChanges.ts`
- Tests pass (same baseline)
