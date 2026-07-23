# Task 23 — Add regression test for health tab reactivity

**Spec section:** Local-first / sync pitfalls  
**Files created:** `domains/health/hooks/useHealthTimeline.test.ts`, `domains/health/hooks/useHealthDashboard.test.ts`  
**Done when:** Regression tests prove `useHealthTimeline` and `useHealthDashboard` re-fetch local SQLite data when the active SwipeableTabs tab changes.

## Problem

Health history data is now read from local SQLite. `SwipeableTabs` keeps tab screens mounted once shown, so React effects do not re-run on tab switch unless the effect depends on `useSwipeableTab().refreshKey`. A previous commit fixed this by adding `refreshKey` to the dependency array in `useHealthTimeline`, but there was no test guarding the behavior.

## Invariants

- The hook must consume `refreshKey` from `useSwipeableTab`.
- The hook must include `refreshKey` in the effect that loads local data.
- The hook must not fall back to Convex `useCachedQuery` for history data.

## Steps

### Step 1 — Add source-contract regression test

Create `domains/health/hooks/useHealthTimeline.test.ts` and `domains/health/hooks/useHealthDashboard.test.ts` with assertions that:

1. `useSwipeableTab` is imported and `refreshKey` is read.
2. `refreshKey` appears in the data-loading effect dependency array.
3. No Convex `useCachedQuery` usage remains in the file.

### Step 2 — Run tests and validation

```bash
npm run test -- --run domains/health/hooks/useHealthTimeline.test.ts
npx tsc --noEmit
npm run lint
```

## Acceptance criteria

1. `useHealthTimeline.test.ts` passes.
2. `npx tsc --noEmit` passes.
3. `npm run lint` passes.

## Notes for agent

- This is a source-contract test (no React rendering) to match the project's existing test style.
