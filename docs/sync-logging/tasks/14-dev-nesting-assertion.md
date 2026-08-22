# Task 14 — Dev-mode nesting assertion in `runSyncCycle`

- Status: DONE
- Note: DONE — dev-only console.warn on nested cycle in runSyncCycle + 3 extended tests; tsc/lint/test match baseline

## Goal

Add a dev-only warning when `runSyncCycle` is called while a cycle is already
active, so future breaks of the engine's single-flight invariant surface
immediately during development instead of silently reusing the outer cycle.

## Preconditions

- 01-10 (DONE)

## Context

- `runSyncCycle` in `lib/sync/logger.ts:157-191` silently reuses the active
  cycle when nested (`if (currentCycleId) return await fn()`,
  `lib/sync/logger.ts:161`).
- That reuse is **correct today**: the engine serializes cycles
  (single-flight via `isSyncingGetter`, `isPushing`, and the `pullAll()` wait
  loop), and legitimate nesting exists — `push()` called from inside `sync()`'s
  cycle, plus the recursive `needsRepush` push
  (`lib/sync/SyncEngine.ts:285-302`). So the assertion must **warn, never
  throw**, and must not alter control flow.
- The design plan mentions a dev-mode assertion guarding against unexpected
  nesting for exactly this reason: the ambient-context mechanism is only safe
  while no cycles overlap.
- Suggested shape (at the top of `runSyncCycle`, before the early return):

  ```ts
  if (currentCycleId) {
    if (__DEV__) {
      try {
        console.warn('[sync-log] nested sync cycle attempt — reusing cycle', currentCycleId)
      } catch {
        // Console mirror is best-effort; never throw.
      }
    }
    return await fn()
  }
  ```

- `__DEV__` is already used in this file (`mirrorToConsole`,
  `lib/sync/logger.ts:212`), so no new typing is needed. In the vitest
  environment `__DEV__` is a writable global defined as `true`
  (`test-setup.ts:5-8`) — tests can both observe the warn and flip it to
  `false` to assert prod-mode silence (restore it afterwards).

## Steps

1. In `lib/sync/logger.ts` `runSyncCycle`, add the dev-only `console.warn`
   before the nested early return, wrapped in try/catch (logger never throws).
   Do not change any other behavior.
2. Extend `lib/sync/logger.test.ts`:
   - spy on `console.warn`; call `runSyncCycle` inside `runSyncCycle`; assert
     the warn fired and the inner fn still reused the outer cycle id (the
     existing "does not nest" test at ~line 228 already proves reuse — extend
     it rather than duplicating).
   - set `(global as any).__DEV__ = false` (restore in `finally` / `afterEach`)
     and assert the warn is suppressed.
3. Run the full sync-logging test set to confirm no behavioral regressions.

## Acceptance criteria

- `npx tsc --noEmit` adds no new errors vs baseline; `npm run lint` passes.
- `npm run test -- --run lib/sync/logger.test.ts` passes.
- `npm run test` shows no new stable failures vs baseline.
- The warn fires only when `__DEV__` is true and a cycle is already active;
  it never throws and never changes cycle-reuse behavior.
- Existing nesting/error-propagation tests still pass unmodified (besides the
  extended assertions added in step 2).
