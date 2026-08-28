# Review: perf-01 query runtime contract and Finance inventory

## Status
Resolved pending re-review

## Summary
RefreshKey invalidation and the existing two-read Promise.all pair are preserved. The
writeCounter bridge is explicitly approved for this task, and the runtime now
implements bounded age retention plus safe invalidation during an in-flight load.

## Requirements Verification
- RefreshKey behavior: partial/pass for key invalidation; no duplicate repository reads added.
- Coalescing, stale-result protection, stale snapshots, scoped invalidation, clear, and cross-user isolation: pass in focused runtime tests (11/11).
- Public return shape: pass. No auth or logout changes found.
- Retention: addressed. retentionMs evicts inactive entries by age, while active subscribers are retained; the 100-entry cap remains bounded.
- Finance inventory/catalog: pass within reviewed changes; FIN-00/FIN-02 remain explicitly unmigrated.
- Scope exactness: addressed. `lib/repositories/writeCounter.ts` is explicitly in the approved task scope as the local-write invalidation bridge.

## Code Quality Findings
- `writeCounter.ts` is explicitly approved as the local/remote table invalidation bridge.
- `retentionMs` is implemented with a documented five-minute default and active-subscriber protection.
- No separate hook test was added; the focused runtime test is the intended contract boundary.
- Full suite: 1487 passed, 2 documented pre-existing failures (`transactionTime`, `LoanDetailScreen`).
- Focused runtime and transaction invalidation tests: 11/11 passed. `useRecurringStatus` source-contract tests: 22/22 passed. No dedicated `useTransactionsScreenData` test file exists.

## Boundary Violations
None introduced by the changed implementation. No auth/logout implementation changes found.

## Verdict
FAIL — flag-for-human. Required changes: exact-scope diff and complete/remove retention contract.

### perf-01 (re-review after blocker fixes)
- **Commit**: working tree; no task commit present (HEAD `8879257`)
- **Behavior match**: addressed in working tree
- **Scope creep**: none; writeCounter bridge explicitly approved
- **Rule violations**: none found; no auth/logout changes
- **Boundary violations**: none found
- **Verdict**: ready for independent review

## Final Independent Review

### perf-01
- **Commit**: working tree; no task commit present (HEAD `8879257`)
- **Behavior match**: yes, with comments. The Transactions hook retains the same two repository reads in the same `Promise.all` pair and the same public return shape; `refreshKey` invalidates its keyed snapshot, and write notifications bridge through `bumpWriteCount`.
- **Scope creep**: none in application changes. Changed application files are limited to the approved runtime, focused test, write-counter bridge, and Transactions hook; the catalog/spec are the permitted documentation files.
- **Rule violations**: none found; one-task/one-commit cannot be confirmed because the task is currently an uncommitted working tree.
- **Boundary violations**: none introduced by this slice.
- **Verdict**: accept

## Final Status

**PASS_WITH_COMMENTS**

Focused runtime tests passed (4/4), covering coalescing, generation protection, stale snapshots, scoped/key invalidation, user clearing, and age-based inactive-entry eviction while retaining active subscriptions. `retentionMs` is enforced on runtime maintenance (`fetch`/eviction), not by a timer. Invalidation during an in-flight request is queued and the follow-up refresh starts only after settlement, so loads do not overlap. The catalog is consistent with the runtime and explicitly keeps FIN-00/FIN-02 unmigrated.

The full suite completed with 1488 passing and two documented pre-existing failures (`convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`). `git diff --check` passed. Boundary grep found no violations introduced by this slice.

Recommended follow-up: add a direct assertion that loader invocation count remains unchanged immediately after invalidation while a request is pending, and clarify whether lazy retention (rather than timer-driven eviction) is intentional.
