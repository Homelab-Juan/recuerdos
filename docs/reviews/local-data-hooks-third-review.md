# Review: local data hooks third attempt

## Status
FAIL

## Summary
The third attempt improves the primitive migration and the primitive has real React-runtime coverage, but the requested acceptance gate is not met. Required runtime coverage is still incomplete, timeline loading inference remains in the screen telemetry, and WorkoutDay does not aggregate the ActivityDay status or provide the required runtime coverage for dependent queries and optimistic writes.

## Requirements Verification

1. **Primitive runtime tests — FAIL.** `shared/hooks/useStaleWhileRevalidate.test.ts` uses `react-test-renderer` and mounts a real React harness; it does not mock React or directly invoke the hook. The six tests pass in the targeted run and cover pending/empty/null success, refresh retention/error/onError, stale-request ordering, disabled-to-enabled, identity reset/refetch/updateData, and unmount. However, the required cases are not separate tests for refetch and onError, and there is no runtime coverage for the required dependent enabled/identity behavior, aggregate semantics, or optimistic-write behavior. Therefore this blocker is not cleared.

2. **HealthHistory full-screen gate — PASS for the gate itself.** The full-screen loading branch is driven by the primitive's `isSetupLoading` (`useStaleWhileRevalidate(...).isLoading`) and does not use `!setup` as its loading condition. The later `!setup?.isConfigured` branch is an explicit empty/setup gate, not a loading inference. Timeline loading is separately driven by `isTimelineLoading`.

3. **Timeline status and refresh behavior — PARTIAL/FAIL.** `useHealthTimeline` explicitly returns `isLoading`, `isRefreshing`, `error`, and `refetch`; the stale-while-revalidate primitive retains the prior data during refresh. However, `HealthHistoryScreen` still has a telemetry effect that infers `setup` and each timeline collection's loading state from `=== undefined` (lines 120–126), contrary to the strict no-undefined-based-loading-inference requirement. There are also no runtime tests proving refresh retention/error behavior at the timeline-hook level.

4. **ActivityDay — PARTIAL/FAIL.** `useActivityDay` uses separate primitive instances for ingested workouts and steps/tracker data and exposes aggregate `isLoading`, `isRefreshing`, and `error`. The implementation is wired correctly at the hook return boundary, but there are no runtime tests proving aggregate status, refresh retention, or error behavior. The required blocker therefore remains unverified.

5. **WorkoutDay — FAIL.** Separate primitive instances are present and wired for assignment, routine name, exercises, current logs, current notes, previous logs, previous notes, planner, and volume. Dependent queries use `enabled` and resource identities, and current log/note success paths use `updateData` for optimistic/local snapshot updates. But the aggregate `isLoading`, `isRefreshing`, and `error` only include WorkoutDay's local instances; the status returned by `useActivityDay` is discarded, so the aggregate does not cover all data rendered by WorkoutDay. Planner and previous-log/note empty/disabled semantics, dependent identity resets, aggregate status, and optimistic writes lack required React-runtime tests. The existing WorkoutDay test is only a source-contract scope assertion.

6. **Empty effects removed — PASS for the migrated read effects.** The old repository read effects were removed from the migrated dashboard/timeline/activity/workout-detail paths. Remaining effects in the inspected changed files are state synchronization, setup-form hydration, or telemetry and are not empty invalidation effects. This does not cure the missing runtime coverage above.

## Scope and Rules

- **Scope creep:** no material scope creep in the application diff; changed application files are limited to the Health, Routines, Workouts, and shared-hook migration areas. The diff also includes package metadata and documentation changes. No excluded Finance, Social, Settings, Wealth, or Issue1 application files were found.
- **Rule violations:** the implementation remains uncommitted in the current worktree, so one-commit sequencing cannot be verified as a completed task commit. No P1 strangler-fig rule is implicated by this task.
- **Optimistic writes:** WorkoutDay log and note writes update the corresponding primitive snapshots on success, but there is no runtime test proving this behavior or failure preservation.

## Boundary Violations

No new `lib/ -> convex/`, repository -> Convex, or domain-internal cross-domain import violations were found in the inspected changed files.

## Test/Tool Results

- Targeted tests: **3 files passed, 10 tests passed** (`useStaleWhileRevalidate`, HealthDashboard contract, HealthTimeline contract).
- `npm run test`: **155 files passed; 2 documented baseline failures; 1467 passed, 2 failed** (`convex/tests/transactionTime.test.ts`, `domains/finance/screens/LoanDetailScreen.test.ts`).
- `npm run check-domains`: blocked by the environment command-permission policy.
- `npx tsc --noEmit`: blocked by the environment command-permission policy.
- `npm run lint`: blocked by the environment command-permission policy.
- `git diff --check`: passed.

## Verdict

- **Overall assessment:** FAIL. The status is FAIL because blockers 1, 3, 4, and 5 are not fully satisfied, despite the targeted and full test results being consistent with the documented baseline.
- **Required changes:** add separate passing React-runtime tests for every required primitive case and for ActivityDay/WorkoutDay dependent identity/enabled transitions, aggregate status, empty semantics, and optimistic writes; remove the remaining undefined-based loading inference from HealthHistory timeline telemetry; include ActivityDay status in WorkoutDay's aggregate status if its data is rendered as part of the day.
- **Recommended changes:** run the blocked domain, typecheck, and lint checks in an environment that permits them; clean up formatting before final acceptance.

### local-data-hooks-third
- **Commit**: `HEAD` (`e92a338`; implementation remains uncommitted)
- **Behavior match**: partial
- **Scope creep**: none material
- **Rule violations**: required acceptance/runtime coverage incomplete; commit sequencing not verifiable
- **Boundary violations**: none found
- **Verdict**: flag-for-human
