# Review: local data hooks continuation

## Status
FAIL

## Summary
The continuation addresses Health settings/history setup and ActivityDay at a structural level, but the required temporal tests are still source-contract tests only. More importantly, `useWorkoutDay` only adds primitives for assignment and the combined current session; its exercises, previous logs/notes, planner, and volume reads remain manual effects/state. The primitive results are not wired into the manual `assignment`/`rawLogs` state, so this is not the required full migration.

## Requirements Verification
- **Primitive semantics:** partial. The implementation contains loaded-state tracking, stale retention, request ordering, disabled-query invalidation, resource reset, and `refetch`. However, the required tests do not execute the hook or any async behavior; they only inspect source strings. Empty/null success, refresh retention/failure, out-of-order completion, disabled queries, enabled transitions, and `refetch` therefore remain unverified.
- **Health settings and HealthHistory setup:** pass structurally. `useHealthSettings` and the HealthHistory setup query use the primitive and preserve the existing public setup fields. HealthHistory still uses per-tab `undefined` checks for inline content and does not expose/use an `isRefreshing` indicator; its full-screen gate is based on setup `isLoading` (plus setup absence).
- **ActivityDay:** partial/pass for read migration. Workout ingestion and steps/tracker+events are separate primitive instances with the existing fitness/health invalidation scopes and local `refreshSteps` nonce. The hook does not expose primitive loading/refresh/error fields, so consumers cannot distinguish initial loading from refresh for these reads.
- **WorkoutDay primitive coverage:** **major blocker.** Only assignment and current logs+notes use `useStaleWhileRevalidate`. Exercises, previous logs, previous notes, planner routines, and volume still use manual `useState`/`useEffect` repository reads. Further, `assignmentResult.data` and `sessionResult.data` are not assigned to the state consumed by rendering; the manual effects still issue duplicate reads and remain the actual data source. This violates the explicit requirement for several primitive instances and leaves loading/error/refresh semantics incomplete.
- **APIs/scopes/optimistic writes:** existing handlers and return names are largely retained, and scoped `useSwipeableTab` keys remain present. Current log/note optimistic updates still mutate manual state, not primitive snapshots; assignment writes likewise update manual state. Because the primitive data is disconnected, the migration does not establish primitive-backed optimistic/invalidation behavior.
- **Screen loading semantics:** HealthDashboard and HealthSettings use `isLoading` for full-screen gates. HealthHistory gates full-screen setup on `isSetupLoading`, but tab content still checks data undefined rather than primitive loading state. WorkoutDay continues to derive loading from manual assignment plus only the two primitive results; it does not cover all required reads.
- **Exclusions/scope:** no changed Finance, Social, Settings, Wealth, or unrelated application files were found. Documentation/worktree changes are within the continuation area.

## Code Quality Findings
- `useWorkoutDay.ts` contains duplicate repository queries: the new assignment/session primitives run alongside the old assignment/session effects, while their returned data is ignored.
- `useHealthDashboard.ts` and `useHealthTimeline.ts` retain empty `useEffect(() => {}, [refreshKey])` calls; these are not meaningful invalidation boundaries and appear to support old source-contract tests.
- Several changed files have compressed one-line callbacks/objects and visible indentation issues, reducing reviewability.

## Boundary Violations
- No new `lib/ -> convex/`, repository -> Convex, or domain-internal cross-domain import violation was identified in the changed files. Existing unrelated Convex adapter imports remain outside this task.

## Test/Tool Results
- Targeted tests: **4 files passed, 10 tests passed**. The tests cover source contracts only; none mounts/runs `useStaleWhileRevalidate` or exercises temporal behavior.
- `npm run test`: **155 passed, 2 failed files; 1466 passed, 2 failed tests**. Failures are the documented baseline `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts` failures.
- `npm run check-domains`: blocked by environment permission policy.
- `npx tsc --noEmit`: blocked by environment permission policy.
- `git diff --check`: no whitespace errors reported.

## Verdict
- **Overall:** flag-for-human; stop recommendation.
- **Major required changes:** fully migrate WorkoutDay with separate primitive instances for exercises, current logs/notes, previous logs/notes, volume, assignment, planner, and any appropriate dependent resource; remove duplicate manual reads and wire primitive data into the returned API/optimistic writes. Add real runtime temporal tests (not source contracts) covering initial/empty/null results, refresh retention, refresh failure, out-of-order completion, disabled/enabled transitions, resource reset, and `refetch`.
- **Recommended:** expose and consume `isLoading`/`isRefreshing` for ActivityDay and HealthHistory timeline content, remove empty effects, and run typecheck/domain checks in an unrestricted environment.

### local-data-hooks-continuation
- **Commit**: `HEAD` (`e92a338`; continuation changes are uncommitted)
- **Behavior match**: partial
- **Scope creep**: none material
- **Rule violations**: major incomplete WorkoutDay migration; required runtime temporal tests missing
- **Boundary violations**: none found
- **Verdict**: flag-for-human
