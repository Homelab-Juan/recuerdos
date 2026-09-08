# Review: local data hooks fifth attempt

## Status
FAIL

## Summary
The fifth attempt fixes the prior Vitest transform failure and the targeted runtime suites now collect and pass. However, acceptance is not fully met: the WorkoutDay runtime suite does not genuinely exercise dependent assignment/routine identity transitions or failed/optimistic write timing, and the implementation performs snapshot updates only after successful writes rather than optimistic updates. The requested full suite passes with only the documented baseline failures.

## Requirements Verification
- **Step 1 — primitive syntax/runtime:** PASS. The isolated primitive suite collects and passes 8 tests, covering empty/null success, refetch, refresh retention/error/onError, identity reset, disabled-to-enabled, ordering, updateData, and unmount.
- **Step 2 — ActivityDay:** PARTIAL/FAIL. `refreshSteps` changes the refresh key; the runtime test now performs a real refresh, verifies retained steps, and asserts the exact rejected `Error` is exposed. Aggregate loading/refresh/error fields are wired. The test does not verify the complete aggregate error precedence or a successful refresh result, but the prior empty/non-executing test blocker is resolved.
- **Step 3 — WorkoutDay:** FAIL. All requested primitive instances are present and aggregate status includes ActivityDay; planner disabled state maps to `[]`. Runtime tests collect and pass, but they do not genuinely exercise dependent assignment → routine/exercise/previous-data enabled and identity transitions: the assignment mock always returns `null`, so routine-dependent queries never activate. The write test verifies post-success snapshot insertion and failed-write preservation, but not optimistic visibility before a pending write resolves; implementation updates snapshots only in `.then` success handlers, so it is not optimistic.
- **Step 4 — timeline collections/status:** PARTIAL. `useHealthTimeline` now types and returns arrays rather than undefined collections, and HealthHistory uses explicit timeline loading/refresh status for rendering. Consumers still retain redundant `?? []` checks, but no undefined collection fallback remains in the hook.
- **Scope/exclusions:** PASS for excluded domains. No Finance, Social, Settings, Wealth, or Issue1 application files are in the diff. The complete worktree also contains documentation/package/tooling changes and prior intended health/workout hook changes; no excluded application scope was touched.
- **Empty effects:** PASS for the inspected migrated hooks; remaining effects are telemetry, derived selection/state reset, or the primitive subscription boundary.

## Code Quality Findings
- **Blocking:** WorkoutDay's claimed runtime coverage is insufficient for the requested dependent transitions. The test changes `day`, but does not seed an assignment/routine and assert dependent queries/data reset across identity changes.
- **Blocking:** `handleLog` and `handleSaveNote` call repository writes and update `useStaleWhileRevalidate` data only after fulfillment. This is post-write snapshot reconciliation, not optimistic success behavior; no pending-write UI/data assertion exists.
- The new runtime suites emit extensive React `act(...)` environment warnings, though they pass.

## Boundary Violations
No new lib/repository → Convex or domain-internal cross-domain import violations found in the inspected changes. Existing allowed Convex/auth infrastructure references remain outside the changed feature paths.

## Test/Tool Results
- Targeted tests: **3 files passed, 13 tests passed** (primitive 8, ActivityDay 2, WorkoutDay 3).
- `npm run test`: **157 files passed; 2 documented baseline failures; 1474 passed, 2 failed** (`convex/tests/transactionTime.test.ts`, `domains/finance/screens/LoanDetailScreen.test.ts`). No new task-related failure.
- `npm run lint`: blocked by environment command-permission policy.
- `npm run check-domains`: blocked by environment command-permission policy.
- `npx tsc --noEmit`: blocked by environment command-permission policy.
- `git diff --check`: passed.

## Verdict
- **Overall assessment:** FAIL.
- **Required changes:** add genuine WorkoutDay runtime coverage for assignment/routine/exercise and previous-data enabled/identity transitions; test optimistic visibility while writes are pending and failed-write preservation; implement the intended optimistic update semantics if required by the acceptance contract.

### local-data-hooks-fifth-attempt
- **Commit**: `HEAD` (`3dde45d`; implementation remains uncommitted)
- **Behavior match**: partial
- **Scope creep**: none in excluded application areas; prior intended hook/doc/tooling changes remain in the complete worktree
- **Rule violations**: WorkoutDay acceptance coverage/optimistic behavior incomplete; lint/check-domains/typecheck unavailable
- **Boundary violations**: none found
- **Verdict**: flag-for-human
