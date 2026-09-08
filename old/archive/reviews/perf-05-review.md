# Review: perf-05 visible accounts runtime migration

## Status
PASS_WITH_COMMENTS

## Summary
The requested migration is limited to `useVisibleAccounts`; the authenticated/anonymous keys, loader, exact invalidation scopes, return shape, alias, and other hooks are preserved. Focused tests pass. The full suite has two known baseline failures unrelated to this task.

## Requirements Verification
- `useVisibleAccounts` is the only hook implementation changed: **yes**.
- Authenticated key `user:${userId}:finance.visible-accounts:v1`: **yes**.
- Anonymous fallback key: **yes** (`finance.visible-accounts:anonymous:v1`).
- Loader calls `accountRepository.list(userId)`: **yes**; anonymous resolves an empty account list.
- Exact scopes `finance_accounts` and `share_grants`: **yes**.
- Return shape (`accounts`, `isLoading`, `isRefreshing`, `error`): **yes**.
- Stale data and refresh error behavior: **yes**; runtime snapshots retain `data` when refresh fails and expose `snapshot.error`.
- Alias and other hooks unchanged: **yes**; `useAccounts` still re-exports `useVisibleAccounts`, and the remaining hooks retain their prior machinery.
- Focused tests: **yes**; `domains/finance/hooks/financeSharing.test.ts` passes (5/5).

## Code Quality Findings
- No blocking findings.
- Tests are source-contract checks rather than behavioral hook tests; this is a coverage limitation, not a task failure.

## Boundary Violations
- None attributable to this task. Boundary search found no direct `domains/*` to `convex/*` imports. Existing infrastructure imports under `lib/convex` and `lib/sync` are outside this change.

## Verification
- `npm run test -- --run domains/finance/hooks/financeSharing.test.ts`: passed (5/5).
- `npm run test`: 1496 passed, 2 failed; failures are the known unrelated `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts` baseline failures.
- `git diff --check`: passed.
- `npm run check-domains`: not run because the environment permission policy rejected that command.

## Verdict
- Overall: accept.
- Required changes: none.
- Recommended: add runtime-level coverage for stale-data/error semantics if this hook contract becomes higher risk.

### perf-05-visible-accounts-runtime-migration
- **Commit**: working tree (no commit; task explicitly forbids committing)
- **Behavior match**: yes
- **Scope creep**: none
- **Rule violations**: none
- **Boundary violations**: none
- **Verdict**: accept
