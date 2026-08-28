# Review: local data hooks sixth attempt

## Status
FAIL

## Summary
The sixth attempt adds real React TestRenderer/act runtime coverage and implements immediate optimistic log/note snapshots with reconciliation, rollback, and scope guards. However, the requested overlapping-write safety is not actually established: the implementation drops all pending write state on day/user change, while stale completions are ignored, and the runtime suite has no overlap/out-of-order or stale-completion test. The dependent-chain test also does not resolve the new day assignment or verify new-chain activation/data after resolution.

## Requirements Verification
- **Optimistic log/note update before pending write resolves:** partial/pass. The tests use deferred repository writes and assert display data immediately after invoking handlers; implementation calls `updateData` before repository settlement.
- **Success reconciliation without duplicates:** partial. Current tests assert one reconciled log and one note, but no duplicate/overlap scenario is covered. `reconcileWrite` replaces matching entries, which is plausible for sequential writes.
- **Rejection rollback and surfaced error:** partial/pass. Rejected log test asserts the optimistic entry disappears and the returned promise rejects with the exact error. No rejected-note rollback test exists.
- **Overlapping writes / stale completions:** **FAIL/blocker.** No runtime test covers overlapping writes, reverse completion, a newer optimistic value surviving an older completion, or stale completion after day switch. The implementation clears `logWritesRef`/`noteWritesRef` on identity change and ignores old completions via `activeWriteScopeRef`; this prevents old writes from corrupting the new scope, but it also means an old completion is never reconciled. The claimed overlapping-write guarantee is therefore unverified and the reset behavior needs explicit acceptance.
- **Primitive API:** no primitive API change is visible in the inspected files; `useWorkoutDay` adds returned status fields as prior work, while `useStaleWhileRevalidate` is outside this attempt.
- **Dependent chain:** **FAIL/blocker.** The first assignment is deferred and dependent calls are correctly absent before assignment; after resolving it, routine and exercise calls occur and previous queries are eventually called. But after switching day, the test only asserts reset and unmounts. It does not defer/resolve the new day assignment, verify dependent queries are not called before the new assignment, or verify new routine/exercise/previous data after the new chain resolves.
- **Test quality:** PASS with comments. The suite mounts the actual hook through React TestRenderer and uses `act` plus deferred promises; assertions are meaningful for the cases present. React act-environment warnings remain, but do not invalidate execution.
- **Scope/exclusions:** PASS for this attempt. Current diff contains no other sixth-attempt application files; the worktree does contain prior unrelated/continuation files, which were not attributed to this attempt.

## Code Quality Findings
- Blocking: missing overlapping-write and stale-completion runtime coverage.
- Blocking: dependent chain test stops before the required second-day assignment/dependent data activation.
- The write-state algorithm is not demonstrated for two writes to the same log/note key completing out of order.

## Boundary Violations
No `domains` internal cross-domain or `lib/repositories` to `convex/` imports were found in the inspected WorkoutDay files.

## Test/Tool Results
- Targeted runtime test: **1 file passed, 4 tests passed** (`useWorkoutDay.runtime.test.ts`).
- `npm run test`: **156 files passed, 3 documented/pre-existing failures; 1474 passed, 3 failed** (`sync.getChangesSince.test.ts`, `transactionTime.test.ts`, `LoanDetailScreen.test.ts`).
- `git diff --check`: passed.
- lint/check-domains/typecheck: could not be run because the environment permission policy blocked the requested bash invocation.

## Verdict
- Overall assessment: FAIL.
- Required changes: add genuine deferred second-day chain assertions; add overlapping same-key log and note tests with reverse completion, rejection, stale completion after identity switch, and final-state assertions. Confirm intended reset semantics for pending writes.

### local-data-hooks-sixth-attempt
- **Commit**: `HEAD` (`3dde45d`; implementation remains uncommitted)
- **Behavior match**: partial
- **Scope creep**: none in sixth-attempt files; prior worktree changes remain present
- **Rule violations**: required overlap/stale-completion and second-chain runtime coverage incomplete
- **Boundary violations**: none
- **Verdict**: flag-for-human
