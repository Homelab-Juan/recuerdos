# Review: local data hooks fourth attempt

## Status
FAIL

## Summary
The third-attempt changes do not clear the prior blockers. The complete worktree diff was inspected. The new ActivityDay and WorkoutDay runtime suites do not collect: both fail during Vitest transform (`Expected 'from', got 'typeOf'`), so the required runtime behavior is not verified. The implementation also still leaves required timeline data fields represented as `undefined` before load, and the ActivityDay refresh/error test does not actually perform or assert an active refresh/error.

## Requirements Verification
- **Primitive runtime tests:** FAIL. The shared primitive has eight React-test-renderer tests covering empty/null success, refetch, refresh retention/error/onError, identity reset, disabled-to-enabled, ordering, updateData, and unmount. However, required ActivityDay and WorkoutDay runtime tests fail to transform, so the broader required cases are not passing evidence.
- **HealthHistory loading gate:** PASS for the full-screen branch: it uses explicit `isSetupLoading`; setup/configuration emptiness is a separate explicit gate.
- **Timeline statuses/loading inference:** FAIL. The hook exposes explicit `isLoading`, `isRefreshing`, `error`, and `refetch`, and the screen uses explicit timeline statuses. But `useHealthTimeline` still returns `undefined` timeline collections before the first result, and the screen still uses `setup?.isConfigured` as an explicit empty gate; required strict no-undefined loading inference is not fully demonstrated by runtime tests.
- **ActivityDay:** FAIL. Separate primitives and aggregate `isLoading`/`isRefreshing`/`error` are present, but the runtime suite fails during transform. Its second test only changes a mock after initial loading and asserts `isRefreshing` remains false; it never triggers a refresh or proves retention/error behavior.
- **WorkoutDay:** FAIL. Separate primitives, dependent `enabled`/identity keys, planner empty `[]` semantics, aggregate status including ActivityDay, and snapshot updates are present structurally. The required runtime suite fails during transform and only contains two tests; it does not verify dependent identity/enabled transitions, aggregate statuses, planner transitions, failure preservation, or optimistic behavior comprehensively.
- **Empty effects:** PASS for migrated repository reads in the inspected changes; remaining effects are synchronization, hydration, or telemetry.
- **Strict exclusions:** PASS. No Finance, Social, Settings, Wealth, or Issue1 application files are in the diff.

## Code Quality Findings
- The newly required runtime suites are unusable in the current test configuration because both fail collection before running any test.
- The ActivityDay error/refresh test is not a meaningful behavior test: it does not invoke `refetch` or wait for the rejected promise.
- The timeline hook retains an `undefined` pre-load fallback, which conflicts with the strict explicit-status acceptance requirement even though the screen no longer infers loading from those fields.

## Boundary Violations
No new `lib/ -> convex/`, repository -> Convex, or domain-internal cross-domain imports were found in the inspected changed files.

## Test/Tool Results
- Targeted tests: **3 files passed (12 tests), 2 suites failed during transform**; the failing suites are `domains/workouts/hooks/useActivityDay.test.ts` and `domains/workouts/hooks/useWorkoutDay.runtime.test.ts` with `Expected 'from', got 'typeOf'`.
- `npm run test`: **154 files passed; 5 files failed; 1468 passed, 3 failed tests**. Failures include the two new runtime suites failing collection, plus documented baseline failures in `convex/tests/sync.getChangesSince.test.ts`, `convex/tests/transactionTime.test.ts`, and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- `npm run lint`, `npm run check-domains`, and `npx tsc --noEmit`: blocked by the environment command-permission policy.

## Verdict
- **Overall assessment:** FAIL.
- **Required changes:** fix the two runtime test transform failures; make the runtime tests genuinely execute and assert ActivityDay refresh retention/error and WorkoutDay dependent enabled/identity, aggregate status, planner empty semantics, and optimistic update/failure behavior; remove undefined collection fallbacks where they can be interpreted as loading, or otherwise provide explicit status-only semantics proven by tests.

### local-data-hooks-third-attempt
- **Commit**: `HEAD` (`3dde45d`; implementation remains uncommitted)
- **Behavior match**: partial
- **Scope creep**: none material
- **Rule violations**: required runtime acceptance suites fail collection; required behavior remains unverified
- **Boundary violations**: none found
- **Verdict**: flag-for-human
