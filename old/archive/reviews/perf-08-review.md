# Review: perf-08 Category visibility runtime

## Status
FAIL

## Summary
The focused tests pass and the transaction hook migration is narrow, but the visibility boundary is unsafe: `categoryRepository.list(userId)` can include every locally synced non-owned category whenever any shared category exists.

## Requirements Verification
- Runtime-backed hook and `list(userId)`, never `listAll()`: pass.
- Exact key `user:${userId}:finance.categories.visible:v1`: pass.
- Exact scopes (`finance_categories`, `finance_accounts`, `finance_transactions`, `share_grants`): pass.
- Anonymous undefined semantics: pass.
- Only `useFinanceTransactionsData` migration: pass in the requested screen-data hook; other hooks remain unchanged.
- Public shape, derivations, loading/refresh/error behavior: partial; wiring is preserved, but the shared hook now affects its existing callers.
- `listAll()` compatibility: pass; it remains exported and available to intentional callers.
- ADR/docs/tests: partial; ADR, task, catalog entry, and focused contract tests exist, but tests do not exercise actual multi-user visibility.

## Code Quality Findings
- **Blocker:** `categoryRepository.ts:77-87` falls back to `and(ne(userId, userId), convexId IS NOT NULL)` whenever any shared category exists. This returns unrelated users’ categories and violates the required visibility boundary. Constrain the predicate to explicitly visible IDs and add behavioral tests for owned, account-derived, direct-grant, unrelated, and no-grant cases.
- Focused tests: 3 files, 18 passed.
- Full `npm run test`: 1500 passed, 2 documented/pre-existing unrelated failures (`transactionTime.test.ts`, `LoanDetailScreen.test.ts`).
- `git diff --check`: passed.

## Boundary Violations
- None found in reviewed imports. The dedicated boundary command was unavailable in this environment.

## Verdict
- Overall: flag-for-human.
- Required blocker: fix the broad non-owned-category predicate and add real visibility regression coverage.

### perf-08-category-visibility-runtime
- **Commit**: uncommitted working-tree changes (no perf-08 commit present)
- **Behavior match**: partial
- **Scope creep**: none material
- **Rule violations**: none; task explicitly says no commit is part of this task
- **Boundary violations**: none found
- **Verdict**: flag-for-human — unsafe category visibility boundary.


## Current rollback/documentation-only review (2026-08-28)

### perf-08-category-visibility-runtime
- **Commit**: no perf-08 application commit exists; current worktree changes are documentation-only (`docs/refactor-state.md` and this review artifact).
- **Behavior match**: not applicable — the attempted perf-08 application change is absent/rolled back.
- **Scope creep**: none in application code; the state update records the blocked status and backlog.
- **Rule violations**: none observed for this rollback state; no unsafe migration is marked done.
- **Boundary violations**: no new perf-08 violations. Existing unrelated imports remain in `lib/convex`, `lib/sync`, `lib/auth`, and three finance form components importing Convex generated types; these are outside the documentation-only change and should not be attributed to perf-08.
- **Verdict**: accept — documentation accurately preserves the security blocker and backlog; do not retry deduplication until category visibility correctness is separately fixed and tested.

### Verification
- `npm run test`: 1499 passed, 2 failed in the documented pre-existing tests (`convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`). No perf-08 regression was introduced.
- `docs/refactor-state.md` explicitly records perf-08 as **blocked/not started**, states the unrelated-category visibility security issue, and requires a separate correctness fix before deduplication.
- No perf-08 task file exists; the closest task is perf-07, whose committed application change is `40813eb`.
