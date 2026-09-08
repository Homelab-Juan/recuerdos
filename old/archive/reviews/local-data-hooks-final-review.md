# Review: local data hooks final

## Status
FAIL

## Summary
The continuation improves the primitive migration, but required acceptance remains blocked by incomplete runtime coverage and strict loading semantics.

## Requirements Verification
- **Primitive runtime tests — fail:** `shared/hooks/useStaleWhileRevalidate.test.ts` executes a local hook runner and async promises, but only covers three scenarios. It does not cover `refetch`, explicit resource reset, `onError`, or every listed disabled/enabled and stale-request case. It therefore does not verify the full required contract.
- **Health settings and HealthHistory setup — partial:** both use the primitive and setup data wiring is present. HealthHistory full-screen loading gates on `isSetupLoading || !setup`, not `isLoading` only; timeline content still uses undefined-data checks and no refresh indicator is consumed.
- **ActivityDay — partial:** separate primitive instances read ingested workouts and steps tracker/events with scoped invalidation. Primitive loading/refresh/error states are not exposed or wired into the hook API.
- **WorkoutDay — partial/blocker:** separate primitive instances exist for assignment, routine name, exercises, current logs, current notes, previous logs, previous notes, planner, and volume, and current log/note writes update primitive snapshots. Planner empty semantics are represented by `[]`, but dependent identity/reset, aggregate loading/refresh, and optimistic behavior are not covered by runtime tests. The remaining effects are telemetry only, and no duplicate manual repository read effects remain.
- **Existing migrated hooks — partial:** `useHealthDashboard`, `useHealthTimeline`, `useRoutines`, and `useWorkoutDetail` retain repository reads and additive status fields, but empty effects remain in dashboard/timeline and should not be needed as invalidation boundaries.
- **Full-screen loading — fail:** Health dashboard/settings and Workouts use `isLoading`; HealthHistory additionally gates on `!setup`, contrary to the strict requirement.
- **Strict exclusions — pass:** no Finance, Social, Settings, Wealth, or Issue1 application files are in the current diff.

## Code Quality Findings
- The primitive tests use a custom runner that invokes the hook and promises, but do not exercise all required cases and do not model React effect dependencies/cleanup.
- Several changed files contain compressed one-line callbacks and indentation issues.
- `useHealthDashboard.ts` and `useHealthTimeline.ts` contain empty effects solely referencing refresh keys.

## Boundary Violations
No new `lib/ -> convex/`, repository -> Convex, or domain-internal cross-domain import violations found in inspected changed files.

## Test/Tool Results
- Targeted tests: 7 files passed, 21 tests passed.
- `npm run test`: 155 files passed; 2 documented baseline failures (`convex/tests/transactionTime.test.ts`, `domains/finance/screens/LoanDetailScreen.test.ts`); 1466 passed, 2 failed.
- `git diff --check`: passed.
- `npm run check-domains` and `npx tsc --noEmit`: unavailable/blocked by environment permission policy.

## Verdict
- **Overall:** flag-for-human.
- **Required changes:** complete and verify all primitive runtime cases, add runtime coverage for dependent identity/reset, planner empty semantics, aggregate loading/refresh, and optimistic writes; expose appropriate ActivityDay/HealthHistory loading/refresh state; and make full-screen gates use `isLoading` only.

### local-data-hooks-final
- **Commit**: `HEAD` (`e92a338`; implementation remains uncommitted)
- **Behavior match**: partial
- **Scope creep**: none material
- **Rule violations**: incomplete strict acceptance and test coverage
- **Boundary violations**: none found
- **Verdict**: flag-for-human
