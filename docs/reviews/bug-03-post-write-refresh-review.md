# Review: bug-03-post-write-refresh

## Status
FAIL

## Summary
The hooks remove redundant post-write reloads and add request guards, but the current change has an incomplete invalidation scope in `useWealthManagement`. Goal writes are not subscribed to, so goal create/update/delete can leave the wealth screen stale indefinitely.

## Requirements Verification
- **Mutation result semantics:** pass. Transaction and workout methods still return repository results; wealth and routines retain their prior effectively-void handlers.
- **Explicit reload removal:** partial. The removals are justified for transaction/routine/workout writes covered by their scoped write counters. Wealth investment writes are covered, but goal writes are not.
- **Retained-data loading behavior:** partial. Transactions, routines, and workout detail retain the last successful snapshot on refresh errors. Wealth has no error handling around its async load, so a failed refresh can reject unhandled and leave `isLoading` true.
- **Stale request guards:** partial. Transaction and wealth aggregate snapshots are guarded; routines exercise loading uses cancellation and workout/transaction snapshots use request IDs. However, routines exercise requests have no rejection handling, and invalid-user/invalid-workout early returns do not consistently clear loading state.
- **Scoped dependencies:** fail. `useWealthManagement` subscribes to `finance_wealth_allocations`, `finance_investment_groups`, and `finance_investment_assets`, but `load` also reads `finance_goals` and `finance_transactions`. Goal repository writes bump `finance_goals`, and transaction writes can affect contributions/progress.

## Code Quality Findings
- Major: add `finance_goals` and `finance_transactions` (and verify all relevant allocation paths) to the wealth invalidation scope, or otherwise provide an equivalent dependency. Without this, `deleteGoal`/goal updates and relevant transaction changes do not refresh the displayed goals/contributions.
- Add `try/catch/finally` to wealth loading while preserving the prior snapshot and ensuring the latest request clears `isLoading`.
- Handle rejected `listExercises` promises and clear/retain data intentionally on failure.

## Boundary Violations
- None found in the reviewed hooks. No repository-to-Convex imports were introduced.

## Validation
- Targeted tests: **PASS**, 4/4 (`postWriteReloads.test.ts`, `transactionInvalidationScopes.test.ts`).
- Full `npm run test`: **FAIL**, 1383 passed / 5 documented baseline failures; no new failure attributable to this change was observed, but the source-contract tests do not cover the missing wealth scopes.
- Scope: exactly the four target hooks plus the new targeted test.

## Verdict
- Overall assessment: **flag-for-human** due to the missing wealth invalidation dependency, which causes a user-visible stale-data regression.
- Required changes: fix wealth invalidation coverage and add runtime/source-contract tests for goal and transaction-triggered refresh; harden wealth loading error state.

### bug-03-post-write-refresh
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none
- **Rule violations**: task file unavailable; commit sequencing not verifiable
- **Boundary violations**: none
- **Verdict**: flag-for-human

---

## Final Re-review (wealth scope remediation)

### Status
FAIL

### Summary
The wealth invalidation scope now covers the tables read by the hook, including the transitive category/share-grant reads performed by `transactionRepository.list`; the four focused contract tests pass. However, `useWealthManagement.load` no longer sets `isLoading` to `true` when a refresh begins, unlike its pre-change behavior and unlike the other three hooks. A post-write refresh therefore leaves stale content visible while reporting a non-loading state. Wealth loading also still has no rejection/finally handling, so an initial read failure can leave `isLoading` stuck and produce an unhandled rejection.

### Requirements Verification
- **Wealth scope matches reads:** pass. Direct reads cover goals, goal progress (including `finance_budget_rules`, `finance_transactions`, and `finance_wealth_allocations`), investment assets/groups, transactions, and allocation rows. The transaction repository additionally reads `finance_categories` and `share_grants` transitively; all are included in the scope.
- **Post-write reload removal:** pass. The audited writes no longer explicitly call `load`; refresh is delegated to scoped write-counter invalidation.
- **Behavior match across all four hooks:** partial. Transactions, routines, and workout detail preserve last-successful snapshots and return repository results. Wealth changed refresh loading-state semantics and does not safely settle loading on read failure.
- **Stale-request protection:** pass for committed wealth aggregate snapshots and transaction/routine/workout snapshots; routines exercise loading retains cancellation, though its pre-existing rejection gap remains.
- **Focused tests:** pass, 4/4 tests in `postWriteReloads.test.ts` and `transactionInvalidationScopes.test.ts`.
- **Full suite:** fail, 1383 passed / 5 documented baseline failures; no new failure was attributable to this task.
- **Typecheck/check-domains:** attempted but blocked by the environment command policy.

### Code Quality Findings
- **Major blocker:** restore wealth refresh loading semantics and add `try/catch/finally` (or equivalent) so every latest wealth load settles `isLoading` and preserves the previous snapshot on refresh errors. This is a user-visible behavior regression, so the task cannot be accepted as-is.
- Add a source/runtime regression test covering wealth refresh loading state and rejected repository reads.

### Boundary Violations
None found in the reviewed target hooks. No repository-to-`convex/` imports were introduced by this diff. Existing unrelated `lib/convex` adapter/type imports were not treated as violations.

### Scope and sequencing
- **Scope creep:** none; the worktree contains the four target hooks plus the focused test and review artifact.
- **Rule violations:** no task file or task commit is present, so one-task/one-commit sequencing cannot be independently verified. No application files outside the four target hooks were changed.

### Verdict
**FAIL — flag-for-human.** Wealth scope remediation is correct, but the loading-state regression and unhandled wealth-load failure path are unresolved major behavior issues. Required change: harden `useWealthManagement.load` while preserving the prior loading contract, then rerun focused and full tests.

### bug-03-post-write-refresh
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none
- **Rule violations**: task file/commit sequencing not verifiable
- **Boundary violations**: none
- **Verdict**: flag-for-human

---

## Final Re-review (useWealthManagement try/catch/finally remediation)

### Status
FAIL

### Summary
The wealth load now catches failures, preserves prior snapshots, guards committed results, and settles loading for the latest request. The invalidation scope and removal of explicit post-write reloads are correct. However, `useWealthManagement.load` does not set `isLoading` to `true` when a refresh starts, so write-triggered refreshes retain stale data while incorrectly reporting a settled/non-loading state. This remains a user-visible blocker.

### Requirements Verification
- **No mutation reload duplication:** pass. None of the audited mutation handlers explicitly calls `load`; scoped write counters drive refreshes.
- **Retained data during refresh/failure:** partial. Data is retained on wealth load failure, but refresh loading state is not entered in `useWealthManagement`; transactions, routines, and workout detail retain snapshots and mark active loads.
- **Latest-request guards:** pass for transaction, wealth, and workout snapshots; routine list snapshots are guarded and exercise requests are cancellation-guarded.
- **Complete scopes:** pass. Wealth scope covers direct reads and transitive transaction/category/share-grant, goal-progress, budget-rule, and wealth-allocation dependencies.
- **Settled loading state:** partial/fail. Wealth `finally` settles the latest request, but omitting `setIsLoading(true)` means refreshes are reported as not loading; transactions/routines also retain their existing no-user early-return loading edge case.
- **Focused tests:** pass, 4/4 tests. The current contract tests do not assert wealth refresh loading transitions or rejected reads.
- **Full suite:** fail, 1382 passed / 6 failures. The six failures are documented/pre-existing `useRecurringStatus` contract failures (including the BubbleCanvas/PillarListView expectations); no failure was attributable to these four hooks.
- **Static checks:** `check-domains` and `tsc --noEmit` were blocked by the environment command policy. Boundary inspection found no target-hook imports from `convex/`.

### Code Quality Findings
- **Major blocker:** set `isLoading(true)` at the start of the wealth load (after the no-user early return), while preserving the prior snapshot, and add a regression test for refresh loading plus rejected repository reads.

### Boundary Violations
None found in the four target hooks.

### Scope and sequencing
- **Scope creep:** none in the application diff; changes are limited to the four target hooks and focused test.
- **Rule violations:** no task commit/task file was available, so one-task/one-commit sequencing remains unverifiable.

### Verdict
**FAIL — flag-for-human.** The try/catch/finally path is present and scope coverage is complete, but wealth refresh loading semantics remain incorrect.

### bug-03-post-write-refresh
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep:** none
- **Rule violations:** task/commit sequencing not verifiable
- **Boundary violations:** none
- **Verdict:** flag-for-human

---

## Final Re-review (adjudicated additive refresh semantics)

### Status
PASS

### Summary
The current implementation matches the intended final semantics. `useWealthManagement.isLoading` remains the initial full-screen loading flag, while the additive `isRefreshing` flag covers initial and background requests. Existing snapshots are retained during refreshes and failures, and request IDs ensure only the latest request commits data or settles loading state.

### Requirements Verification
- **Initial vs. background loading:** pass. Wealth initializes `isLoading` to `true` and settles it only after the latest request; refreshes use `isRefreshing` without forcing full-screen loading. The absence of `setIsLoading(true)` during refresh is intentional per adjudicated requirements.
- **Retained data during refresh/failure:** pass. Wealth updates snapshots only after a successful latest request and leaves prior data unchanged on rejected reads.
- **Latest-request safety:** pass. Wealth, transactions, routines, and workout detail guard snapshot commits and loading settlement with request identity/cancellation logic. Wealth's latest request settles both `isLoading` and `isRefreshing` in `finally`.
- **Post-write reload removal:** pass. Audited mutation handlers no longer explicitly call `load`; scoped invalidation drives refreshes.
- **Invalidation scope:** pass. Wealth includes direct and transitive read dependencies, including goals, transactions, budget rules, categories, share grants, and wealth tables.
- **Focused tests:** pass, 5/5 tests across `postWriteReloads.test.ts` and `transactionInvalidationScopes.test.ts`.
- **Full suite:** 1384 passed, 5 failures in pre-existing `useRecurringStatus` contract tests unrelated to this task.

### Code Quality Findings
- No blocking findings.
- The focused source-contract tests explicitly encode the intentional additive semantics (`isLoading` is not set during refresh).

### Boundary Violations
None found in the reviewed target hooks. No repository-to-`convex/` imports were introduced by this diff.

### Scope and sequencing
- **Scope creep:** none in the application diff; changes remain limited to the four audited hooks and focused test.
- **Rule violations:** no task file or commit is available for independent sequencing verification; this does not block behavioral acceptance of the current worktree.

### Verdict
**PASS.** The prior concern about omitting `setIsLoading(true)` during wealth refresh is resolved by the clarified intended semantics and is not a defect.

### bug-03-post-write-refresh
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes, under adjudicated additive refresh semantics
- **Scope creep**: none
- **Rule violations**: sequencing not independently verifiable
- **Boundary violations**: none
- **Verdict**: accept
