# Review: bug-05-sync-coalescing

## Status
PASS_WITH_COMMENTS

## Summary
The uncommitted SyncEngine drain gate serializes push/pull work and coalesces requests while work is in flight. Targeted sync coverage and the full suite pass relative to the documented baseline. No implementation blocker was found. The added concurrency test is narrower than the requested risk matrix and does not directly assert provider-call overlap, enqueue preservation, app-state/startup cleanup, or isSyncing transition counts.

## Requirements Verification
- **Push/pull never overlap:** pass by inspection. All public sync, push, and pullAll entry points feed one `drainPromise`; provider calls are awaited sequentially inside the drain loop.
- **Queued enqueue/watermark/appstate work is not lost:** pass by inspection for requests arriving during a cycle. `pendingPush` and `pendingSyncTrigger` are checked after each completed unit. A full cycle also performs push, so a queued enqueue is consumed by that cycle.
- **No infinite drain:** pass by inspection. Flags are cleared before work and the loop only repeats for newly-arrived work; an empty queue does not reassert a flag.
- **isSyncing transitions/logging:** pass. The drain owns one true/false transition pair and existing `runSyncCycle` logging remains in place. Existing cycle-stat and error-propagation tests pass.
- **Startup/retry cleanup:** pass by inspection. `start()` now awaits initial work and checks cancellation before installing subscription/interval; cleanup stops the engine and removes the app-state listener. No duplicate provider contract changes were introduced.
- **Provider contract:** pass. `SyncProvider` was not changed.
- **Existing sync behavior:** pass relative to baseline. Pagination, cursor, delete, deletedAt, cycle-stat, error, and concurrency tests passed.

## Code Quality Findings
- **Recommended test expansion:** the new test does not instrument active provider calls, so it would still pass if push/pull overlap occurred in another path. Add an in-flight counter/assertion and cover enqueue during pull, appstate/watermark during push, multiple coalesced requests, and `isSyncing` transition count/order.
- **Recommended test expansion:** cover `pullAll` coalescing with a concurrent watermark/enqueue request and cancellation during awaited startup/retry. These are asserted only by source inspection currently.
- The current diff is limited to `lib/sync/SyncEngine.ts`, `lib/sync/useSyncEngine.ts`, and the new concurrency test.

## Boundary Violations
No new repository-to-`convex/` or domain deep-import violations were found. The documented infrastructure imports under `lib/sync`, `lib/auth`, and `lib/convex` remain unchanged/allowlisted.

## Validation
- Targeted sync suite: **7 files passed, 18 tests passed**.
- Full `npm run test`: **147 passed files; 1400 passed, 2 failed tests**. Failures match documented baseline: `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- No application files were modified by this review.
- No matching Task 4 file was present under `docs/tasks/`; task-specific commit sequencing cannot be independently verified. The work is uncommitted as requested.

## Verdict
**PASS_WITH_COMMENTS.** Accept the implementation pending stronger concurrency/cleanup regression coverage. No blocker or behavior regression was demonstrated.

### bug-05-sync-coalescing
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes
- **Scope creep**: none
- **Rule violations**: task file absent; commit sequencing cannot be independently verified
- **Boundary violations**: none
- **Verdict**: accept
