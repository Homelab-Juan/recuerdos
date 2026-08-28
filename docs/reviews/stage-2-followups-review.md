# Review: Stage 2 follow-ups — persistent finance tabs

## Status
PASS_WITH_COMMENTS

## Summary
The follow-up restores one error boundary per persistent tab and adds deterministic route/history utility coverage. The mounted tab structure remains stable, and secondary routes remain delegated to Slot. The history tests are useful as a pure model, but they do not exercise Expo Router runtime behavior or actual gesture/back handling.

## Requirements Verification
- Runtime-like route/deep-link/back/forward/gesture-history coverage: partial. Path normalization and back/forward/truncation are covered deterministically, including a secondary route, but tests only call an in-memory helper; no mounted shell, mocked `usePathname`, router navigation, browser history, native back, or gesture test is present.
- Per-tab `RouteErrorBoundary`: implemented. Each tab has a stable keyed wrapper and the screen is not conditionally remounted; hidden tabs remain mounted.
- Persistent screens and secondary Slot routes: preserved. Five tabs are rendered once and visibility follows the normalized pathname; non-tab `/finance/*` paths return `<Slot />`.
- WealthScreen changes: none found.
- Dependencies/scope: no new dependencies and only the four expected files changed.

## Code Quality Findings
- The `FinanceRouteHistory` helpers are not connected to Expo Router. They append every distinct URL, whereas `router.navigate` delegates to the router's route-aware navigation semantics; therefore the tests establish the helper's behavior, not behavior match with the actual router. This is a coverage limitation and a release risk for the requested runtime guarantee.
- `traverseFinanceHistory` clamps at the ends, but does not model a native/browser back event or update the actual URL/pathname. Consider adding a router-test harness or an explicit waiver if deterministic model coverage is the intended limit.
- Per-tab boundaries correctly preserve screen instances, but a tab that throws remains in the boundary's error state when revisited because the boundary has no reset-on-route/retry behavior. This matches standard error-boundary semantics but should be intentional.

## Boundary Violations
No new `lib/ -> convex/` or domain-internal cross-domain imports were introduced by the changed files. Existing finance imports outside this change were not attributed to this task.

## Test Results
- Targeted tests: PASS — 17/17 (`FinanceShell.test.ts`, `tabRoutes.test.ts`).
- `npm run test`: FAIL — 154 passed files / 2 failed files; 1463 passed tests / 2 failed tests. Failures were `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`, matching the documented pre-existing baseline; no changed-file test failed.
- `git diff --check`: PASS.
- `npm run check-domains`: blocked by the environment command policy.
- Sync strategy check: blocked by the environment command policy.

## Verdict
Accept with comments. No major implementation or scope violation was found. The follow-up meets the static requirements and restores per-tab error isolation, but the requested runtime/back/gesture behavior remains unverified and should be covered before treating navigation behavior as fully regression-protected.

### stage-2-followups
- **Commit**: worktree (no commit present)
- **Behavior match**: partial — persistent screens, Slot routing, and boundary isolation match intent; actual router history semantics are not exercised
- **Scope creep**: none
- **Rule violations**: none observed; worktree changes are uncommitted
- **Boundary violations**: none found in changed files
- **Verdict**: accept
