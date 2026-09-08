# perf-11 route-warming review

Verdict: PASS_WITH_COMMENTS

## Scope

Re-reviewed the current uncommitted changes in
`domains/finance/FinanceShell.tsx` and `domains/finance/FinanceShell.test.ts`
against the prior route-warming review, the perf-11 task contract, and
ADR-02. No application code was edited and no commit was created.

## Verified behavior

- Hidden adjacent screens are no longer mounted. The shell has no adjacent
  route calculation and no eager persistent-route preload set. A route is
  rendered only when it is the selected pathname or has already been recorded
  in `mountedPaths`.
- The selected route is admitted directly by the render guard, so it does not
  wait for `InteractionManager.runAfterInteractions` or any preload callback.
- Previously recorded routes use stable `key={path}` values and URL-driven
  `display` switching. They are not removed from `mountedPaths`, so normal
  navigation after the idle callback retains screen identity.
- Every persistent route remains wrapped in `RouteErrorBoundary` with its
  existing context label.
- Secondary finance routes still use `isFinanceSecondaryPath(pathname) ?
  <Slot /> : null`; the persistent container is not used for them.
- The explicit data-only warming limitation is accurate. FinanceShell does not
  have access to the hooks' loader/key contracts, so mounting a hidden screen
  would be UI-driven warming and could start several independent SQLite reads.
  The current code therefore avoids competing hidden work rather than claiming
  that route data is prewarmed.

## Review comment

The implementation is bounded and avoids the emulator regression caused by
hidden adjacent-screen mounting, but retention is intentionally scheduled
after interactions. If a user enters a new route and leaves it before the
`InteractionManager` callback runs, that route was visible but is not yet in
`mountedPaths`; it can be unmounted and later remounted. This is a narrow
rapid-navigation edge case, not a hidden-screen preload regression. A runtime
navigation/device harness should cover it, or the route should be recorded at
the point of visible selection once that can be done without render-time state
updates.

The source-contract tests do not execute React lifecycle behavior or prove
callback cancellation/component retention. They verify the structural
invariants only. Data-only warming remains a follow-up requiring a shared
route-warm registry backed by the same runtime keys/loaders used by screens.

## Evidence

- `npm run test -- --run domains/finance/FinanceShell.test.ts` — 3 tests
  passed.
- `npx eslint domains/finance/FinanceShell.tsx
  domains/finance/FinanceShell.test.ts` — 0 errors, 2 existing
  `expo-router` duplicate-import warnings.
- `npm run check-domains` — passed.
- `npm run check-sync` — passed.
- `git diff --check -- domains/finance/FinanceShell.tsx
  domains/finance/FinanceShell.test.ts` — passed.
- No Convex, network, secondary-route, or error-boundary changes were found in
  this slice.
