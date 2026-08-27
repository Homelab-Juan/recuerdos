# Review: Fix reload flash on tab switch — Stage 1 (stale-while-revalidating hooks)

## Status
FAIL

## Summary
The changes are directionally correct: snapshots are generally retained, request IDs/cancellation are introduced, and the specified screens still gate on `isLoading`, not `isRefreshing`. However, four hooks read state inside callbacks while omitting that state from callback dependencies. Their callbacks can retain the initial `undefined` value and set `isLoading` during every refresh, allowing the reload flash to recur.

## Requirements Verification
- **Initial `isLoading` only:** **fail**. `useBudgetTree`, `useBudgets`, `useActiveBudgetRow`, and `useDashboardData` use `tree/budgets/active/data === undefined` inside callbacks whose dependency arrays omit those values. The initial callback can therefore set `isLoading(true)` on later invalidations. `useTransactions` also treats a successful empty result as not loaded because it uses `transactions.length > 0` as its marker.
- **Refresh preserves data:** **partial**. Most changed repository hooks no longer clear snapshots and retain them on refresh failure. Nevertheless, the incorrect `isLoading` transitions can hide retained data behind full-screen gates. The category refresh catch in `useFinanceTransactionsData` also updates state without checking `cancelled`.
- **Separate `isRefreshing`:** **partial**. The additive flag is added and composed through finance data hooks, but stale category failures can clear/update refresh state for a newer request, and stale closures can incorrectly turn on `isLoading` during refresh.
- **Refresh failures preserve data and expose error:** **partial/pass for most hooks**. Transactions, dashboard, budgets, budget tree, setup, and visible accounts retain snapshots and expose errors. The uncancelled category catch can expose an obsolete error after a newer request starts.
- **Stale requests cannot overwrite newer data:** **partial**. Request IDs guard data commits in the request-ID hooks and cancellation guards successful category/loan/recurring commits. Error/loading state is not consistently guarded, and empty transaction results have no explicit loaded marker.
- **Screen loading gates:** **pass structurally, fail behaviorally**. `BudgetScreen`, `OverviewScreen`, `TransactionsScreen`, `RecurrentesScreen`, and `FinanceShell` do not check `isRefreshing`; they check `isLoading`. Because several hooks can set `isLoading` on refresh, the intended no-flash behavior is not achieved.
- **API compatibility:** **mostly pass**. Added return fields are additive and existing fields/actions remain. No task-specific API contract tests were found.

## Code Quality Findings
- **Major:** `useBudgetTree` uses `setIsLoading(tree === undefined)` in a callback that omits `tree` from dependencies. The same stale-closure pattern exists in `useBudgets` (`budgets`), `useActiveBudgetRow` (`active`), and `useDashboardData` (`data`). Use stable loaded refs that also represent empty successful results, or otherwise correct callback/state handling.
- **Moderate:** `useTransactions` uses `transactions.length > 0` as its loaded marker, so refreshing a valid empty month can still trigger full-screen loading.
- **Moderate:** The category-list catch in `useFinanceTransactionsData` does not check `cancelled`, unlike its success path. An obsolete rejection can set `categoriesError` and `categoriesRefreshing` after a newer request begins.
- **Testing gap:** No new tests cover initial vs refresh state, empty-success refresh, refresh rejection, or out-of-order completion. Existing tests do not protect these temporal requirements.

## Scope Creep
The diff touches eight finance hook files: `useBudgetTree.ts`, `useBudgets.ts`, `useDashboardData.ts`, `useFinanceDashboard.ts`, `useFinanceScreenData.ts`, `useFinanceSetupStatus.ts`, `useFinanceSharing.ts`, and `useTransactions.ts`. The extra finance hooks are plausibly justified because they feed the specified finance screens and compose their loading state. `WealthScreen.tsx` and Wealth-specific files are untouched, as required. No non-finance application files are in the diff.

## Boundary Violations
No remaining `domains/finance/hooks` → `convex/` internal imports were found. Changed hooks continue to use repository/auth/shared imports. No domain-boundary violation was identified.

## Validation
- `npm run test`: **152 files passed, 2 failed; 1446 passed / 2 failed tests**.
- The failures match the documented pre-existing baseline: `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. No task-specific failure was observed, but the suite lacks tests for the new hook behavior.
- Typecheck and domain-check commands were attempted but were blocked by the review environment's command permission restriction; no passing result is claimed.

## Verdict
**Flag for human review.** The stale-closure defects are major behavior risks because they can make the required screen-level `isLoading` gates flash during refresh. Correct loaded-state tracking and cancellation guards, then add targeted temporal hook tests before acceptance.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: partial
- **Scope creep**: extra finance hooks touched; plausibly justified; Wealth files untouched
- **Rule violations**: none identified; no commit exists yet
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final Re-review (corrective edits)

## Status
FAIL

## Summary
The stale-closure and empty-result tracking corrections are present in the changed hooks, and the requested screen/loading and Wealth scope constraints are satisfied. However, the current working tree still contains a TypeScript-breaking reference to `transactionsData` in `useFinanceOverviewData`; it should use the already destructured `transactions` value (or a defined equivalent). The full test suite also has three failures, matching documented baseline failures.

## Requirements Verification
- **Initial `isLoading` only:** pass for the corrected request-ID/ref-based hooks; successful empty arrays and `null` budget trees are marked loaded. The current type error prevents a clean implementation acceptance.
- **Refresh preserves prior data:** pass in the changed hooks; refreshes do not clear snapshots, including empty arrays/null results, and catches retain them.
- **Separate `isRefreshing`:** pass structurally; composite finance hooks propagate/combine it without using it as a full-screen gate.
- **Refresh failures preserve data and expose error:** pass in changed hooks; errors are stored while prior data remains.
- **Stale request guards:** pass for request-ID hooks and cancellation-guarded category/loan/recurring effects; latest request alone commits data and final flags.
- **Screen loading gates:** pass; audited screens gate full-screen loading on `isLoading`, not `isRefreshing`.
- **Wealth exclusion:** pass; no WealthScreen or Wealth-specific application file is in the diff.
- **Scope:** appropriate finance hooks only; no unrelated application files changed.

## Code Quality Findings
- **Major:** `domains/finance/hooks/useFinanceScreenData.ts:51` references undefined `transactionsData` in `useFinanceOverviewData`. This causes typecheck/build failure and must be corrected before acceptance.
- No targeted temporal tests were added for empty-success, refresh rejection, or out-of-order completion; this remains a testing gap.

## Boundary Violations
No new `domains/finance/hooks` → `convex/` internal imports were introduced. Existing `lib/convex` adapter imports are outside this change and are not new boundary violations.

## Validation
- `npm run test`: **151 files passed, 3 failed; 1445 passed / 3 failed tests**. Failures: documented `sync.getChangesSince`, `transactionTime`, and `LoanDetailScreen` baseline failures.
- Typecheck, lint, domain-check, and sync-strategy checks were unavailable because the review environment denied those command invocations. Independently, source inspection identifies the undefined `transactionsData` reference above.
- Working-tree diff touches eight finance hook files only; Wealth files are untouched.

## Verdict
**FAIL — flag-for-human.** Corrective stale-refresh behavior is substantially improved, but the current tree has a major type correctness defect. Fix the undefined reference and rerun typecheck before acceptance.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: partial
- **Scope creep**: none; finance hook scope appropriate, Wealth untouched
- **Rule violations**: none identified; no commit exists
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final Gate Review

## Status
FAIL

## Summary
The optional-chaining/identifier correction removes the undefined `transactionsData` reference, but the current composite loading logic is still incorrect: `useFinanceOverviewData` checks `transactions === undefined` while `useTransactions` initializes `transactions` to `[]`. Therefore the overview can stop reporting initial loading before transactions have loaded. The stale-while-revalidate ref tracking is otherwise substantially improved.

## Requirements Verification
- **Optional-chaining fix:** partial. The source now references the defined `transactions` binding, so the prior TypeScript error is gone; however, this is not the correct loading contract for the hook because the value is always an array.
- **Initial loading only:** fail. `useFinanceOverviewData` does not include the transactions hook's `isLoading` in its composite `isLoading` calculation (`useFinanceScreenData.ts:47-51`).
- **Refresh preserves data:** pass for the changed request/ref hooks; snapshots are not cleared and failed refreshes retain prior data.
- **Separate `isRefreshing`:** pass structurally; changed finance composites expose/combine refresh state without using it as the full-screen gate.
- **Refresh errors:** pass in the changed hooks; errors are retained/exposed while snapshots remain visible.
- **Stale requests:** pass for request-ID and cancellation-guarded paths inspected.
- **Screen gates / scope:** screens continue to gate on `isLoading`; only the eight intended finance hook files are application changes and Wealth files are untouched.

## Code Quality Findings
- **Major:** destructure `isLoading` from `useTransactions` (or retain the full transaction state) and use it in the overview composite. Checking `transactions === undefined` is ineffective because `useTransactions` initializes the state to `[]`; this can render the overview before transaction data is ready.
- No targeted temporal tests were added for the stale-refresh behavior.

## Boundary Violations
No new direct `domains/finance/hooks` → `convex/` imports were found. Existing `lib/convex` adapter imports remain outside this working-tree change.

## Validation
- `npm run test`: **152 files passed, 2 failed; 1446 passed / 2 failed tests**. Failures are the documented baseline failures in `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- Typecheck/lint/domain checks were unavailable in this environment due command restrictions; source inspection found the loading defect above.

## Verdict
**FAIL — flag-for-human.** The identifier fix is syntactically correct but semantically incomplete for the initial-loading requirement.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: partial
- **Scope creep**: none; finance hook scope appropriate, Wealth untouched
- **Rule violations**: none identified; no commit exists
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final Gate Review (current working tree)

## Status
FAIL

## Summary
The overview loading correction is now present and the stale snapshots/request guards are substantially correct, but `useFinanceAccountsData` composes dashboard refresh/error state from the dashboard data object rather than from `useFinanceDashboard`'s returned `isRefreshing` and `error`. Consequently account-screen dashboard revalidation is not exposed through the composite hook, violating the complete stale-while-revalidating contract.

## Requirements Verification
- **Overview initial loading:** pass. `useFinanceOverviewData` uses the transaction hook's `isLoading`, avoiding the prior ineffective `transactions === undefined` check.
- **Snapshot retention / separate refresh state:** pass for changed request-ID and cancellation-guarded hooks; refreshes do not clear successful snapshots and errors retain prior data.
- **Race/cancellation guards:** pass in inspected changed paths; request IDs guard budget/dashboard/transaction commits and category/loan/recurring effects guard stale success and failure paths.
- **Unsafe undefined dereferences:** no unsafe dereference found in the changed hooks; optional chaining/defaults are used for nullable snapshots.
- **Screen gates:** pass; audited finance screens gate on `isLoading`, not `isRefreshing`.
- **Dashboard composition:** fail. `useFinanceAccountsData` line 397 only destructures `{ dashboard, isLoading: dashboardLoading }`, then reads `dashboard?.isRefreshing` and `dashboard?.error` (data fields that are not part of `FinanceDashboard`). Dashboard refresh/error state is therefore dropped.
- **Wealth exclusion:** pass; `WealthScreen.tsx` is not changed.
- **Scope:** pass; only the eight intended finance hook files are application changes.

## Code Quality Findings
- **Major:** Fix `useFinanceAccountsData` to destructure and compose `isRefreshing` and `error` directly from `useFinanceDashboard`, as done by the planning composite. Add focused temporal/composite coverage if practical; no such tests are included in this diff.

## Boundary Violations
No new direct finance-hook imports from `convex/` were found. Existing `lib/convex` imports in unrelated legacy hooks are outside this diff.

## Validation
- `npm run test`: **152 files passed; 2 failed; 1446 passed / 1448 tests**. Failures are the documented baseline `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- Typecheck/lint/domain checks could not be run in this environment due command restrictions.

## Verdict
**FAIL — flag-for-human.** The remaining composite-state defect means one specified finance screen path can fail to report dashboard refreshes/errors.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: partial
- **Scope creep**: none; finance hook scope appropriate, Wealth untouched
- **Rule violations**: none identified; no commit exists
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final Gate Review (accounts propagation fix)

## Status
FAIL

## Summary
The accounts composite fix is present: `useFinanceAccountsData` now receives dashboard `isRefreshing` and `error` directly from `useFinanceDashboard`. However, one remaining composite propagation defect exists in `useFinanceTransactionsData`: it destructures `accountsRefreshing` and `accountsError`, but its returned `isRefreshing` omits `accountsRefreshing`. Therefore account refreshes can still be invisible to the transactions screen's composite refresh state.

## Requirements Verification
- **Overview initial loading:** pass. Overview gates on the transaction hook's actual `isLoading`.
- **Snapshot retention / initial-vs-refresh loading:** pass in the changed request/ref-based hooks; successful empty results are tracked as loaded and refreshes retain snapshots.
- **Race/cancellation guards:** pass for inspected request-ID and effect-based loaders, including stale rejection guards.
- **Unsafe undefined dereferences:** no unsafe dereference identified in changed hooks; nullable dashboard/tree/collection values use defaults or optional chaining.
- **Separate `isRefreshing`:** fail. `useFinanceTransactionsData` line 254 computes `Boolean(transactionState.isRefreshing || categoriesRefreshing)` while `accountsRefreshing` is available at line 153 but omitted. Account refreshes are consequently not propagated by this screen-data hook.
- **Refresh errors:** partial. `accountsError` is included in the returned error fallback, but the omitted account refresh flag remains a stale-refresh contract defect.
- **Screen gates:** pass; audited screens use `isLoading` and do not gate on `isRefreshing`.
- **Wealth exclusion:** pass; no WealthScreen/application Wealth file changes.
- **Scope:** pass; application diff remains limited to the eight intended finance hook files.

## Code Quality Findings
- **Major:** Include `accountsRefreshing` in `useFinanceTransactionsData`'s returned `isRefreshing` expression. Add targeted composite temporal tests if practical; none are present in this diff.

## Boundary Violations
No new direct finance-hook → `convex/` imports found. Existing `lib/convex` imports in unrelated legacy hooks are outside this change.

## Validation
- `npm run test`: **152 files passed; 2 failed; 1446 passed / 1448 tests**. Failures remain the documented baseline `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- Lint and domain checks were attempted but blocked by environment command restrictions.

## Verdict
**FAIL — flag-for-human.** The accounts propagation correction fixed one path, but the transactions composite still drops account refresh state and does not fully meet the final stale-while-revalidate requirement.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: partial
- **Scope creep**: none; finance hook scope appropriate, Wealth untouched
- **Rule violations**: none identified; no commit exists
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final Gate Review (accountsRefreshing fix)

## Status
PASS_WITH_COMMENTS

## Summary
The final `accountsRefreshing` propagation fix is present. Account refresh state now reaches the transactions composite, and the Stage 1 stale-while-revalidating behavior is satisfied in the inspected finance hooks. The full suite has only the documented baseline failures.

## Requirements Verification
- **Initial loading only:** pass. Composite hooks use actual loading flags; loaded refs preserve loaded state for empty/null successful results.
- **Refresh preserves data:** pass. Refreshes do not clear snapshots, and failed refreshes retain the last successful data.
- **Separate `isRefreshing`:** pass. `useFinanceTransactionsData` now includes `accountsRefreshing`; screen composites expose refresh state separately from `isLoading`.
- **Refresh errors:** pass. Current-request errors are exposed while snapshots remain visible; stale failures are guarded.
- **Stale requests:** pass. Request IDs and cancellation guards prevent obsolete success/failure/finalizer updates from overwriting newer state.
- **Screen loading gates:** pass. Audited screens use `isLoading`, not `isRefreshing`.
- **Wealth exclusion:** pass. Wealth application files are untouched.
- **Scope:** pass. Only the eight intended finance hook files are application changes.

## Code Quality Findings
- No blocking findings. Targeted temporal tests for empty results, refresh rejection, and out-of-order completion would improve regression coverage.

## Boundary Violations
- None found in the changed finance hooks. No new internal `domains` or `lib` to `convex` imports were introduced.

## Validation
- `npm run test`: 151 files passed; 3 documented baseline failures; 1445 passed / 3 failed tests.
- `git diff --check`: passed.
- Boundary grep: no violations found.
- Typecheck/lint/domain checks were not available under the review command restrictions; no result is claimed for them.

## Verdict
**PASS_WITH_COMMENTS** — accept the current Stage 1 changes. Recommended follow-up: add focused temporal hook/composite tests and run typecheck/lint in the normal CI environment.

### stage1-stale-refresh
- **Commit**: none (working-tree diff)
- **Behavior match**: yes
- **Scope creep**: none
- **Rule violations**: none identified; changes remain uncommitted
- **Boundary violations**: none found
- **Verdict**: accept
