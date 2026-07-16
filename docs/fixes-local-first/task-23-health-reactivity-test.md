# Task 23 — Add regression test for health tab reactivity

**Spec section:** Local-First Architecture Spec §8, recent health fix  
**Files modified:** none  
**Files created:** `domains/health/hooks/useHealthDashboard.test.ts` or `domains/health/hooks/useHealthTimeline.test.ts`  
**Done when:** A test verifies that local-repository health hooks re-read when `refreshKey` changes.

## Problem

The recent reactive issue in health was fixed by adding `useSwipeableTab`'s `refreshKey` to the `useEffect` dependency arrays in `useHealthDashboard` and `useHealthTimeline`. We need a regression test to prevent this from being removed.

## Invariants

- Test does not require a running Convex backend.
- Test verifies the hook re-fetches when `refreshKey` changes.

## Steps

### Step 1 — Mock dependencies

Mock:

- `useSwipeableTab` from `@/shared/ui/components` to return a controllable `refreshKey`.
- `trackerRepository` and `eventRepository` to return predictable data.
- `useCurrentUserId` from `@/lib/auth` to return a test user ID.

### Step 2 — Write the test

Render `useHealthDashboard` (or `useHealthTimeline`) with the mocked context. Change `refreshKey` and assert that the repository methods are called again.

Example:

```ts
it('re-reads from local SQLite when refreshKey changes', async () => {
  const { rerender } = renderHook(() => useHealthDashboard(), { wrapper })
  expect(trackerRepository.list).toHaveBeenCalledTimes(1)
  refreshKey++
  rerender()
  await waitFor(() => expect(trackerRepository.list).toHaveBeenCalledTimes(2))
})
```

### Step 3 — Run the test

```bash
npm run test -- --run domains/health/hooks/useHealthDashboard.test.ts
```

## Acceptance criteria

1. Test passes.
2. Test fails if `refreshKey` is removed from the hook's `useEffect` dependencies.
3. `npx tsc --noEmit` passes.

## Notes for agent

- Hook tests in this codebase use `vi.mock()` and `await import()`. Follow the existing pattern.
- If `@testing-library/react-native` is not installed, this project may not have component-rendering tests. In that case, write a source-contract or pure-function test instead.
