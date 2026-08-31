# Review: perf-02 Budget screen query runtime migration

## Status
FAIL

## Summary
The hook migration preserves the requested read sequencing, public return shape, callbacks, runtime key/scopes, and runtime coalescing behavior. Focused tests pass and `git diff --check` is clean. However, the working tree also changes `docs/projects/performance/query-catalog.md`, despite the task requiring migration only in `useBudgetScreenData.ts`; this is scope creep and blocks acceptance.

## Requirements Verification
- **Runtime migration:** yes — `useQueryRuntime` is used.
- **Read order:** yes — active budget and categories are read in `Promise.all`; rules are read afterward, scoped by budget or user.
- **Public return shape:** yes — `rules`, `categories`, `isLoading`, `archiveFromMonth`, and `restoreFromMonth` remain present with the same types.
- **Error and empty states:** yes — errors expose empty arrays and stop refreshing; unauthenticated state returns empty data.
- **Runtime key/scopes:** yes for authenticated users — key is `user:${userId}:finance.budget-screen-data:v1`; scopes are exactly `finance_budgets`, `finance_budget_rules`, `finance_categories`, and `share_grants`.
- **refreshKey / duplicate reads:** yes — refresh invalidates the keyed runtime entry, and the runtime coalesces an in-flight load rather than starting an overlapping read. `writeCount` remains compatibility-only.
- **Archive/restore:** yes — callback repository calls and arguments are unchanged.
- **Scope:** no — `docs/projects/performance/query-catalog.md` was modified in addition to the sole requested implementation file.
- **Commit sequencing:** no violation observed; task explicitly says no commit is part of this task. The implementation is currently uncommitted.

## Code Quality Findings
- No functional blocker found in the requested hook behavior.
- The catalog edit is unnecessary for this task and should be reverted or explicitly approved as a separate documentation change.

## Boundary Violations
- None observed in the changed hook; it imports auth, repositories, shared UI, performance diagnostics, and `lib/queryRuntime`, with no `convex/` import.
- The focused boundary-related tests passed. The dedicated `npm run check-domains` invocation was blocked by the execution permission policy, so this is based on changed-file inspection and the passing boundary-focused test.

## Verification
- Focused tests: **12 passed** (`transactionInvalidationScopes.test.ts`, `lib/queryRuntime.test.ts`).
- Full `npm run test`: **1486 passed, 4 pre-existing/unrelated failures** (budget engine timeout/assertion, LoanDetailScreen card count, and transaction cycle status).
- `git diff --check`: passed.

## Verdict
- **flag-for-human**
- **Blocker:** revert the out-of-scope `docs/projects/performance/query-catalog.md` change, or obtain explicit approval to include it. After that, the implementation itself is acceptable based on the verified behavior.
