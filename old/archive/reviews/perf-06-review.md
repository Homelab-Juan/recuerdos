x# Review: perf-06 Stores query runtime migration
## Status
PASS_WITH_COMMENTS
## Summary
Migration matches the requested runtime contract. Focused tests and invalidation tests pass; the full suite has three unrelated failures.
## Requirements Verification
- Keys, anonymous fallback, exact scopes, repository loader, anonymous empty behavior, and error-to-empty behavior: satisfied.
- useSwipeableTab finance_stores reactivity: satisfied.
- refreshKey and writeCount invalidate the exact runtime key; runtime coalescing avoids duplicate reads: satisfied.
- Result shape, unchanged callers, and limited scope: satisfied.
## Code Quality Findings
- Focused source-contract tests pass but do not execute the hook or directly prove invalidation; this is a non-blocking coverage suggestion.
- npm run test: 1498 passed, 3 failed in unrelated baseline files: sync.getChangesSince, transactionTime, and LoanDetailScreen.
## Boundary Violations
- None introduced. npm run check-domains and git diff --check passed.
## Verdict
- Accept; no blockers.
- Recommended: add behavioral hook coverage for anonymous loading, loader failure, and refresh/write invalidation.
### perf-06-stores-runtime-migration
- **Commit**: uncommitted (task explicitly requires no commit)
- **Behavior match**: yes
- **Scope creep**: none
- **Rule violations**: none
- **Boundary violations**: none introduced
- **Verdict**: accept
