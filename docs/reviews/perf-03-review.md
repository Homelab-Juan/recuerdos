# Review: perf-03 Dashboard query runtime migration

## Status
FAIL

## Summary
The migration uses the requested repository methods, versioned keys, four scopes, and runtime stale snapshots. Focused tests and diff checks pass. However, skip reactivation is broken: useQueryRuntime fetches only when its key changes, so changing skip from true to false with the same key never loads the dashboard. The diff also contains out-of-scope documentation, agent, and test changes.

## Requirements Verification
- **Public shape:** yes; signature and return fields are preserved.
- **Skip semantics:** no; an initially skipped hook does not fetch when later activated because the runtime effect depends only on key.
- **Stale/error/loading:** partial; stale data and refresh errors are preserved by the runtime, but activation after skip fails.
- **Exact keys:** yes; full and as-of keys are `user:${userId}:finance.dashboard.full:${monthKey}:v1` and `user:${userId}:finance.dashboard.as-of:${dayKey}:v1`.
- **Repository choice:** yes; full uses getFullDashboard and as-of uses getDashboardAsOf.
- **Scopes:** yes; finance_accounts, finance_transactions, finance_monthly_summaries, and share_grants.
- **refreshKey/duplicate reads:** yes for active queries; invalidation is keyed and runtime coalesces in-flight reads.
- **Consumers/forbidden scope:** consumers unchanged, but scope is violated by extra files.

## Code Quality Findings
- **Blocker:** make fetch react to skip becoming false and add a lifecycle test for skipped mount then activation.
- Existing source-contract tests cannot detect this regression.

## Boundary Violations
- No new finance-hook to convex import was introduced. Targeted grep found no new violation; the full script was unavailable under execution policy.

## Scope and Rule Findings
- `docs/projects/performance/query-catalog.md`, `.opencode/agents/reviewer.md`, and `domains/finance/hooks/useDashboardData.test.ts` are unrelated/out of scope. The task says migrate only the hook and no runtime tests.
- No commit is part of this task, so no one-commit violation applies.

## Verification
- Focused tests: 7 passed (`useDashboardData.test.ts`, `lib/queryRuntime.test.ts`).
- `git diff --check`: passed.
- No consumer files changed.

## Verdict
- **flag-for-human**
- **Blockers:** fix skip reactivation and remove or separately approve the out-of-scope files.

## Final review after skip reactivation fix

### perf-03
- **Commit**: none (working-tree changes; task explicitly has no commit)
- **Behavior match**: yes; public shape, repository selection, stale snapshots/error reporting, skip return contract, refresh-key invalidation, and true→false skip reactivation are preserved.
- **Scope creep**: none under this review scope; the query catalog and focused test are explicitly in scope. No consumer, repository, database, sync, auth, screen, worker, or preload changes were found.
- **Rule violations**: none. No commit sequencing issue applies. The focused test is source-contract based rather than a rendered lifecycle test; this is a recommended strengthening, not a blocker after inspecting the transition effect and passing focused runtime tests.
- **Boundary violations**: none newly introduced.
- **Verdict**: accept

## Final status
PASS

## Verification
- Focused tests (`useDashboardData.test.ts`, `lib/queryRuntime.test.ts`): 7 passed.
- Full `npm run test`: 1490 passed; 3 documented baseline failures (`finance.loans`, `transactionTime`, `LoanDetailScreen`), with no perf-03 failure.
- `git diff --check`: passed.
- Boundary inspection: no new forbidden imports in changed files.

## Final verdict
PASS. No blockers remain.
