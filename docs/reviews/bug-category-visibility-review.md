# Review: bug-category-visibility

## Status
FAIL

## Summary
The visibility implementation removes the broad synced-category fallback and adds user-scoped listAll behavior, with focused functional coverage. However, the repository-wide test run has a new failure in the existing useFinanceCategories source-contract test, and the working tree contains no implementation commit. This is a security-sensitive task, so the review is blocked until the test contract and implementation are reconciled and the required checks are run.

## Requirements Verification
- Unrelated synced categories hidden: implemented and covered by focused tests; the broad fallback was removed.
- Owned categories visible: preserved by the userId predicate and covered indirectly by existing focused tests.
- Direct category grants visible: preserved through getVisibleCategoryIds(userId), with focused coverage.
- Shared-account categories visible: preserved through transactions on getVisibleAccountIds(userId), with focused coverage.
- Ancestor categories visible: preserved through expandCategoryAncestors(), with focused coverage.
- listAll(userId) user-scoped and system-filtered: implementation delegates to list(userId) and filters system categories; focused coverage passes.
- All listAll callers updated: repository search found only the two production callers, both now pass userId (including the unauthenticated empty fallback in receipt extraction).
- Tests: focused repository test passed (16/16). Full npm run test failed (3 failed, 1501 passed); one failure is directly related to this change.

## Code Quality Findings
- BLOCKER: npm run test fails at domains/finance/hooks/useFinanceCategories.test.ts: the source-contract assertion still requires `!r.isSystem`, while the implementation now filters mapped categories with `!category.isSystem`. The test suite is not green.
- The same stale source-contract test still asserts that listAll must not filter by userId, directly contradicting the task requirement that listAll(userId) be user-scoped. It did not surface as a separate failure because the first assertion aborts that test.
- `git diff --check` passed.
- Typecheck and domain-boundary checks could not be executed in this environment because the command permission policy denied those bash invocations; they remain required before acceptance.

## Boundary Violations
- No new repository-to-convex or domain-to-convex internal imports found in the changed files.
- Existing unrelated `lib/repositories/finance/dashboardRepository.ts` import from `@/lib/convex/queries` remains outside this task diff.

## Verdict
- Overall assessment: flag-for-human.
- Required changes: update or replace stale tests so they assert the requested user-scoped/system-filtered behavior, then rerun the full test suite and type/domain checks.
- Rule issue: no implementation commit is present; the changed files are uncommitted, so commit sequencing cannot be verified.

### bug-category-visibility
- **Commit**: none (implementation is uncommitted; current HEAD is bf2586b)
- **Behavior match**: partial
- **Scope creep**: none observed in the four changed implementation/test files; task spec is untracked
- **Rule violations**: full test suite failing; no implementation commit available for one-task/one-commit verification
- **Boundary violations**: none new found
- **Verdict**: flag-for-human
