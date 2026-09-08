# Review: local data hooks

## Status
FAIL

## Summary
The implementation is incomplete for the requested migration. It adds a stale-while-revalidate primitive and migrates only four hooks, while the required Health settings and Fitness day/activity hooks remain on the old implementation. Required primitive/behavior tests are also missing.

## Requirements Verification
- **Primitive API/semantics and required tests — blocker:** `shared/hooks/useStaleWhileRevalidate.ts` has the documented API and request-order guard, but no focused tests were added for initial/empty/null results, refresh retention, failures, out-of-order completion, disabled queries, or `refetch`. Existing Health tests are source-contract tests only and do not exercise the primitive.
- **Health migration — blocker:** `useHealthDashboard` and `useHealthTimeline` use the primitive, but `useHealthSettings` was not changed and still uses manual state/effect loading. Health history setup in `HealthHistoryScreen.tsx` also remains manual state/effect loading rather than the shared primitive. The required Health migration is incomplete.
- **Fitness migration — blocker:** `useRoutines` and `useWorkoutDetail` use the primitive, but `useWorkoutDay` and `useActivityDay` remain manual `useState`/`useEffect` repository reads. The required Fitness hooks are not all migrated; the lower-priority injection item is irrelevant.
- **Public APIs — partial:** Existing return fields appear preserved for modified hooks, with additive status fields. Omitted hooks cannot be verified as compliant with the requested primitive API.
- **Invalidation scopes — partial:** Modified dashboard/timeline/routines/detail hooks pass scoped refresh keys. `useWorkoutDay` and `useActivityDay` retain scoped effects, but neither uses the required primitive. The empty `useEffect(() => {}, [refreshKey])` in the two Health hooks is unnecessary and is not a meaningful invalidation boundary.
- **Optimistic writes — partial:** Existing optimistic updates were not comprehensively migrated or tested. Changed `useRoutines` mutations rely on invalidation rather than optimistic state for routine/exercise writes, with no behavioral coverage.
- **Loading semantics — partial:** Dashboard, settings, and workouts gate full-screen loading on `isLoading`. `HealthHistoryScreen` gates placeholders on undefined data rather than an exposed `isLoading`, and no refresh indicator is wired. The requested loading contract is not fully implemented.
- **Scope — pass:** No Finance, Social, Settings, Wealth, or Issue1 application changes were found.

## Code Quality Findings
- The primitive starts `isRefreshing` for the initial request too; this needs explicit tests/specification so consumers distinguish initial load from refresh.
- `useStaleWhileRevalidate` behavior when `enabled` changes from false to true for the same resource is untested.
- `useHealthDashboard.ts` contains an empty effect solely to satisfy a source-contract test and has visibly inconsistent indentation in the weight mapping.
- Modified hooks expose `error`/`refetch`, but screens do not consume them, and refresh-failure retention is untested.

## Boundary Violations
- No Convex imports were found in the inspected Health, Fitness, and Routines hook files.
- No `lib/` to `convex/` or domain-internal cross-domain imports were identified in changed files.

## Test/Tool Results
- `npm run test`: **154 passed, 2 failed files; 1463 passed, 2 failed tests**. Failures were the documented pre-existing `transactionTime` and `LoanDetailScreen` failures.
- `npm run check-domains`, `npm run check-sync`, and `npx tsc --noEmit` were rejected by the environment permission policy and could not be run.

## Verdict
- **Required changes:** migrate `useHealthSettings`, Health history setup, `useWorkoutDay`, and `useActivityDay` to the primitive while preserving public APIs and scopes; add focused runtime tests for primitive and migrated-hook refresh/loading/error behavior; verify full-screen loading uses `isLoading` and refreshes use `isRefreshing`.
- **Overall:** flag-for-human. The omissions are blockers because they directly contradict the required hook list and test requirements.

### local-data-hooks
- **Commit**: `HEAD` (`e92a338`; worktree changes are uncommitted)
- **Behavior match**: partial
- **Scope creep**: none in application domains; shared primitive and pattern documentation are within apparent task scope
- **Rule violations**: required migrations and tests omitted; no Finance/Social/Settings/Wealth/Issue1 changes
- **Boundary violations**: none found
- **Verdict**: flag-for-human
