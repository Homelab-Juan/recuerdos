# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
The uncommitted refinements correctly narrow several scopes and preserve cancellation guards, but multiple narrowed scopes omit direct or transitive repository tables. These omissions can leave budget/wealth/loan displays stale after local writes. The targeted suite passes the new scope tests, while the full suite retains five documented failures plus three stale Task 3 contract failures.

## Requirements Verification
- **Repository-read scope completeness:** fail. `useFundsSource` reads goals plus `listWithProgress`, which also reads `finance_budget_rules`, `finance_transactions`, and `finance_wealth_allocations`; its scope contains only `finance_goals`. `useTransferAllocation` has the same progress dependencies and also reads assets, but scopes only goals/assets.
- **Budget engine scopes:** fail. `useBudgetTree`, `useBudgetYearGrid`, and `usePillarBubbleView` call budget-engine methods whose transaction loader reads `finance_split_items`; that table is absent from all three scopes. The engine also reads share grants and accounts/recurring data, which are otherwise covered.
- **Budget pillar wealth reload:** partial/fail. Its wealth effect covers goal/progress, assets, budget rules, allocations, and transactions, but transaction repository reads are transitively dependent on account grants (`share_grants`); grant changes can alter visible transactions without rerunning the effect.
- **Loan dependencies:** partial/fail. Detail scope covers the tables read by `getDetail` and category loading. `useLoanList` calls `getStatusList`, which reads `finance_loans`, `finance_recurring`, and `finance_loan_amortization_events` plus `getVisibleAccountIds`/`share_grants`; `share_grants` is missing.
- **Split `useWorkoutDay` effects:** partial/fail. Assignment, exercise, session, previous-data, and planner effects retain cancellation cleanup and dependent resets. However, the volume effect calls `getVolumeForRange` (which reads `fitness_workout_logs`) but subscribes only to `fitness_workouts`; logging a set can therefore leave week-volume/day completion stale.
- **Activity/workout scopes:** pass for the shown reads: ingested workouts use `fitness_workouts`; steps use `health_trackers`/`health_events`; `WorkoutsCard` uses `fitness_workouts`.
- **Finance planning independence:** pass structurally. Category, loan, and recurring effects have independent counters and dependency arrays.
- **Sharing modals:** pass. All four modal reload scopes are grant-only, matching their grant repository reads.
- **Home unchanged:** pass. No `domains/home` or home-screen file appears in the diff.
- **Stale-request/cancellation behavior:** partial. Existing cancellation guards remain in workout/activity effects. The narrowed scopes introduce the volume stale-data regression above.

## Code Quality Findings
- **Blocker:** add `finance_budget_rules`, `finance_transactions`, and `finance_wealth_allocations` to `useFundsSource` and `useTransferAllocation` (or an equivalent dependency contract).
- **Blocker:** add `finance_split_items` to all budget-engine hook scopes.
- **Blocker:** add `fitness_workout_logs` to the `useWorkoutDay` volume effect scope (or split a log-specific counter for it).
- **Blocker:** add `share_grants` to `useLoanList`; verify grant changes are intended to refresh all account-derived loan rows.
- **Likely blocker:** add `share_grants` to the wealth effect in `useBudgetPillarViewData`, because its transaction list includes shared-account transactions.
- The new tests assert literal scopes but do not verify the repository call graph, so they missed these direct/transitive omissions. Add contract tests for each transitive dependency and for log writes refreshing volume.

## Boundary Violations
No new repository-to-`convex/` imports or domain deep-import violations were found in the reviewed diff.

## Validation
- Targeted tests: **25 passed / 3 failed**. The three failures are the existing `useRecurringStatus.test.ts` expectations against BubbleCanvas/PillarListView, not caused by the changed files.
- Full `npm run test`: **1386 passed / 5 failed tests in 3 files**; the five failures are the documented/pre-existing recurring-status contract failures.
- `git diff --check`: no reported whitespace errors before the combined check command was blocked by environment policy.
- No application files were modified by this review.

## Verdict
**FAIL — flag-for-human.** The omitted scopes are user-visible stale-data regressions, especially wealth allocation forms, budget views, and workout completion indicators. Required changes are the five dependency fixes above, followed by targeted and full test reruns.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none in the application diff; all changed files are related scope refinements/tests
- **Rule violations**: task file/commit sequencing not independently verifiable
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final remediation review (2026-08-27)

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none in the application diff; changes remain limited to invalidation scopes and contract tests
- **Rule violations**: no sequencing violation found; the requested task file is not present, so task-specific commit sequencing cannot be independently verified
- **Boundary violations**: none introduced by the current diff; existing domain-to-`lib/convex` imports remain outside this task and are not new
- **Verdict**: flag-for-human

### Final findings
The prior remediation blockers are fixed: funds/transfer scopes include their goal-progress dependencies, budget-engine scopes include split items and shared grants, the budget-pillar wealth reload includes grants, the loan list includes grants, and workout volume includes workout logs. Targeted scope tests pass (26/26).

However, the current scopes still omit transitive grant dependencies in several readers:
- `useTransactions` calls `transactionRepository.list`, which calls `getVisibleAccountIds`; its scope lacks `share_grants`.
- `useTransactionsScreenData` calls both transaction listing and `listUpcoming`, both of which resolve visible accounts through grants; its scope lacks `share_grants`.
- `useFinancePlanningData` reloads loan status and recurring data, both grant-aware, but the loan and recurring scopes lack `share_grants`.
- `useYearlyLoansProjection` calls `getYearProjection`, which calls `getVisibleAccountIds`; its scope lacks `share_grants`.
- `useWealthManagement` loads transactions through the grant-aware transaction repository, but its scope no longer includes `share_grants`; shared-account wealth contributions can remain stale after a grant change.

These are user-visible stale-data regressions for shared-account transactions, recurring entries, loan projections/status, and wealth totals. The literal contract tests do not cover these transitive dependencies.

### Validation
- Targeted tests: **4 files passed, 26 tests passed** (`transactionInvalidationScopes`, `postWriteReloads`, `useWorkoutDay`, `useBudgetPillarViewData`).
- Full `npm run test`: **143 passed files; 1389 passed, 5 failed tests in 3 files**. Failures match the documented baseline: `convex/tests/transactionTime.test.ts`, `domains/finance/screens/LoanDetailScreen.test.ts`, and three stale `domains/finance/hooks/useRecurringStatus.test.ts` contracts.
- `git diff --check`: passed.

## Verdict
**FAIL — flag-for-human.** The major prior omissions were remediated, but grant-driven transitive readers remain under-scoped and can leave shared data stale. Add `share_grants` to the affected scopes, add dependency-contract coverage for grant-aware repository calls, and rerun targeted plus full tests.

### Final review (2026-08-27)

# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
The grant-aware fixes from the previous review are present for the main transaction, budget-engine, wealth, planning loan/recurring, yearly-loan, and workout paths. Category writes remain excluded from transaction scopes. However, other current repository readers that resolve shared accounts through `share_grants` remain under-scoped, so the final worktree still permits stale shared data.

## Requirements Verification
- **Grant-aware repository readers:** partial/fail. `useTransactions`, `useTransactionsScreenData`, `useFinancePlanningData` loan/recurring effects, `useYearlyLoansProjection`, `useWealthManagement`, budget-engine hooks, budget-pillar wealth reload, and `useLoanList` now include `share_grants`. But `usePaginatedTransactions` calls `transactionRepository.listPage` (grant-aware) without `share_grants`; `useRecurringYearGrid` calls `recurringRepository.getYearProjection` (which calls grant-aware `list`) without `share_grants`; `useFinanceLoansSummary` calls grant-aware `loanRepository.list` without `share_grants`; and `useFinanceDashboard` calls the grant-aware dashboard loader without `share_grants`.
- **Category exclusion from transaction scopes:** pass. The changed transaction scopes contain transactions/splits/grants and do not contain `finance_categories`; category loading remains independently subscribed.
- **Prior split/fitness/health/budget/loan fixes:** pass for the reviewed changed paths. Budget engine scopes include `finance_split_items` and `share_grants`; workout volume includes `fitness_workout_logs`; health injection reload is event-only; modal scopes are grant-only; loan list/projection and planning scopes include grants; cancellation guards remain.
- **No unrelated application changes:** pass. All application changes are within the finance, workouts, and health scope-refinement paths, with related contract tests.

## Code Quality Findings
- **Blocker:** add `share_grants` to `usePaginatedTransactions`, `useRecurringYearGrid`, `useFinanceLoansSummary`, and `useFinanceDashboard` (or provide an equivalent shared dependency contract). These are user-visible shared-account stale-data regressions.
- Existing literal scope tests pass but do not cover the complete repository call graph; add contract coverage for these grant-aware readers.

## Boundary Violations
No new domain deep-import violations were found. Repository-to-Convex imports are confined to the documented infrastructure/adapters (`lib/convex`, auth, and sync); no repository import from `convex/` was introduced by this worktree.

## Validation
- Targeted tests: **4 files passed, 26 tests passed** (`transactionInvalidationScopes`, `postWriteReloads`, `useWorkoutDay`, `useBudgetPillarViewData`).
- Full `npm run test`: **143 passed files; 1389 passed, 5 failed tests in 3 files**. Failures are the documented baseline (`transactionTime`, `LoanDetailScreen`, and three stale `useRecurringStatus` contracts).
- `git diff --check`: passed.
- The combined boundary/static command was blocked by the environment command policy; targeted grep inspection found no new boundary violation.

## Verdict
**FAIL — flag-for-human.** The requested remediation fixed the previously identified blockers, but the current uncommitted work still omits `share_grants` from four grant-aware repository readers.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none
- **Rule violations**: task file is absent; commit sequencing cannot be independently verified
- **Boundary violations**: none introduced
- **Verdict**: flag-for-human

## Final approval review (2026-08-27)

# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
The previously identified four reader gaps are fixed, and targeted scope tests pass. However, the current uncommitted work still leaves grant-aware recurring readers under-scoped: `useRecurringStatus` subscribes only to `finance_recurring`, while its repository resolves shared accounts through `share_grants`; `useSavingsGoalRecurrings` also reads `listUpcoming` without any reactive grant subscription. The full suite still has six failures, including three stale Task 3 recurring-status contracts.

## Requirements Verification
- **Grant-aware readers:** fail. Paginated transactions, recurring year projection, loan summary, dashboard, dashboard/as-of, transaction, planning, wealth, budget-engine, budget-pillar, loan-list, and yearly-loan paths include `share_grants`. `useRecurringStatus` does not, despite `listRecurringStatus` calling `getVisibleAccountIds`; `useSavingsGoalRecurrings` has no write-count subscription despite calling grant-aware `listUpcoming`.
- **Prior blocker fixes:** pass for the reviewed paths: split-item and workout-log scopes, budget/wealth dependencies, loan and recurring planning scopes, dashboard/as-of grants, cancellation guards, and category exclusion from transaction scopes remain present.
- **Scope precision:** partial. The main scopes are narrowed and no new broad/global invalidation was found, but the omission above is a stale shared-data defect.
- **No unrelated application changes:** pass. The diff is confined to scope-refinement hooks/tests and related health/workout paths; the review artifact and new workout contract test are documentation/test scope.

## Code Quality Findings
- **Blocker:** add `share_grants` to `useRecurringStatus` (and cover the repository call graph with a contract test).
- **Blocker/required clarification:** make `useSavingsGoalRecurrings` reactive to `share_grants` and recurring writes, or document that it is intentionally one-shot and provide an explicit reload contract to callers.
- Existing literal tests do not cover all grant-aware readers; they should include recurring status and goal-recurring eligibility.

## Boundary Violations
No new domain deep-import or repository-to-`convex/` violations were found by targeted inspection.

## Validation
- Targeted scope suite: **4 files passed, 27 tests passed**.
- Full `npm run test`: **142 passed files; 1389 passed, 6 failed tests**. The six failures are the three documented stale `useRecurringStatus` contracts plus three existing baseline failures in `transactionTime`, `LoanDetailScreen`, and `useRecurringStatus`; no new application behavior failure was demonstrated, but the stale contracts mean the full suite is not green.
- `git diff --check`: passed.
- Task file: no matching `docs/tasks/bug-04*` file exists, so task-specific sequencing cannot be independently verified.

## Verdict
**FAIL — flag-for-human.** Add grant-aware invalidation to recurring status and resolve the missing reactive subscription for goal recurring projections, then rerun targeted and full tests.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none found
- **Rule violations**: task file absent; sequencing not independently verifiable
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final review (2026-08-27)

# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
The requested recurring reactivity is now present: both recurring hooks subscribe to recurring, transaction, and share-grant writes. The accumulated scope refinements also retain the previously fixed grant/split/log dependencies. However, the full suite is not limited to the documented baseline: an existing `usePaginatedTransactions.test.ts` contract still fails against the changed scope, in addition to the three documented stale Task 3 contracts and the two other baseline failures.

## Requirements Verification
- **`useRecurringStatus` reactivity:** pass. `useSwipeableTab(['finance_recurring', 'finance_transactions', 'share_grants'])` drives its reload effect, so recurring, transaction, and share-grant writes trigger `listRecurringStatus`.
- **`useSavingsGoalRecurrings` reactivity:** pass. It uses the same three-table scope and includes `refreshKey` and `writeCount` in the reload effect while preserving the manual `reload` API.
- **Previously identified scope refinements:** pass on inspection. Budget-engine scopes include split items and grants; transaction, dashboard, planning, wealth, loan, recurring-year, and workout-volume paths retain their grant/log dependencies; category writes remain excluded from transaction scopes.
- **Stale-data/race safety:** partial. The recurring hooks reload on all required writes, but their async loads have no cancellation/request-generation guard; a slower earlier load can theoretically overwrite a newer result. This is a secondary robustness concern, not the primary failure below.
- **Scope precision / over-broad invalidation:** pass for the requested recurring paths. The three dependencies are all read transitively by `listRecurringStatus`/`listUpcoming`; no global invalidation was introduced.
- **No unrelated application changes:** pass. The accumulated application diff remains confined to the scope-refinement paths and associated tests.

## Code Quality Findings
- **Blocker:** the full test run has a new non-baseline failure in `domains/finance/hooks/usePaginatedTransactions.test.ts`: it still expects the old two-table scope, while the implementation correctly includes `share_grants`. Update that contract test or otherwise reconcile the expected scope, then rerun the full suite.
- **Recommended:** add cancellation or request-id protection to `useRecurringStatus` and `useSavingsGoalRecurrings`, matching the stale-result protections used by other data-loading hooks.
- The new savings-goal contract test verifies literal source text and reload dependencies, but does not exercise behavior; a focused hook test would better prove each scoped write causes a reload.

## Boundary Violations
No new repository-to-`convex/` imports or domain deep-import violations were found by targeted inspection.

## Validation
- Targeted scope suite: **3 files passed, 31 tests passed; 1 file failed, 3 tests failed**. The three failures are stale `useRecurringStatus.test.ts` contracts against the current consolidated `BubbleCanvas`/`PillarListView` implementation.
- Full `npm run test`: **143 passed files; 1392 passed, 6 failed tests**. Failures: the documented `transactionTime` and `LoanDetailScreen` baseline failures, the three documented stale Task 3 recurring-status contracts, and the additional stale `usePaginatedTransactions.test.ts` scope contract.
- `git diff --check`: passed.
- No application files were modified by this review.

## Verdict
**FAIL — flag-for-human.** The two requested recurring hooks now have the required reactive scopes, but the worktree does not meet the requested validation condition because one additional test failure is not part of the documented baseline. Reconcile that contract test and rerun the full suite before approval.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes for requested recurring invalidation; partial overall because validation is not baseline-clean
- **Scope creep**: none found
- **Rule violations**: task file absent; sequencing cannot be independently verified
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Re-review after stale-test remediation (2026-08-27)

# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
Stale contract remediation is complete and targeted scope tests are green. The full suite now has only documented baseline failures. Category writes remain excluded from transaction scopes, with no new over-broad invalidation or boundary violation. However, grant-aware category readers remain under-scoped: category data can stay stale after a grant changes.

## Requirements Verification
- **Stale test remediation:** pass. Targeted scope tests: 6 files, 39 tests passed.
- **Full test validation:** pass relative to baseline. `npm run test`: 145 passed files, 1397 passed tests, 2 failed tests; only documented baseline failures remain (`transactionTime` and `LoanDetailScreen`).
- **Grant-aware readers:** fail. `useLoanDetail` calls grant-aware `categoryRepository.list(userId)` but subscribes to `finance_categories` without `share_grants`. The unchanged `useBudgetScreenData` and category-loading effects in `useFinanceScreenData` likewise call grant-aware category reads while subscribing only to category writes.
- **Category exclusion from transaction scopes:** pass. Transaction scopes contain transaction/split/grant dependencies and exclude `finance_categories`; category loading remains separate.
- **Prior transitive fixes:** pass on reviewed paths. Transaction, recurring, loan, dashboard, wealth, budget-engine, budget-pillar, workout-log, and savings-goal paths retain required grant/split/log dependencies.
- **Stale-data/race safety:** partial. Existing transaction, wealth, and workout guards remain; reactive recurring loads still lack overlapping-request guards.
- **Over-broad invalidation:** pass. No global invalidation was introduced.
- **Scope creep:** none found in the application diff.

## Code Quality Findings
- **Blocker:** add `share_grants` to `useLoanDetail`.
- **Required follow-up:** audit and scope `useBudgetScreenData` and all category effects in `useFinanceScreenData` with `share_grants`, or define an equivalent category-read dependency contract.
- Recommended: add cancellation/request-id protection to the reactive recurring hooks.

## Boundary Violations
No new repository-to-`convex/` or domain deep-import violations were found. Convex imports under `lib/convex`, auth, and sync are documented infrastructure boundaries.

## Validation
- Targeted tests: **6 files passed, 39 tests passed**.
- Full `npm run test`: **145 passed files; 1397 passed, 2 failed tests**. Only documented baseline failures remain.
- `git diff --check`: passed.
- No `docs/tasks/bug-04*` file exists; task-specific sequencing cannot be independently verified.

## Verdict
**FAIL — flag-for-human.** Test remediation succeeded, but the all-grant-aware-readers requirement is not met: shared category-derived data can remain stale after grant changes.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: none
- **Rule violations**: task file absent; sequencing cannot be independently verified
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final approval review (2026-08-27)

# Review: bug-04-scope-refinements

## Status
FAIL

## Summary
The category-grant scope fixes are present and the grant-aware finance readers reviewed now subscribe to `share_grants`. Local-only `listAll` readers remain narrow. Prior transaction, recurring, budget/wealth, loan, split, workout, and health refinements remain present. Approval is blocked by a non-baseline failing contract test in the current worktree.

## Requirements Verification
- **Grant-aware readers:** pass on inspection. Transactions, recurring status/year/upcoming, loan detail/list/projection/summary, dashboards, category loaders, budget screens/engines, wealth, and planning paths include `share_grants` where their repositories resolve shared data.
- **Category grant scope:** pass. `categoryRepository.list(userId)` includes direct category grants and account-derived category visibility; category-loading effects in finance screens, budget screen, and loan detail include `share_grants`.
- **Local-only `listAll` readers:** pass. `useFinanceCategories` and receipt extraction use `listAll()` without broad grant-aware scopes; these are local-only reads as requested.
- **Scope precision:** pass on the reviewed paths. Transaction scopes exclude `finance_categories`; category invalidation is separate. No new global invalidation or stale extra scope was found.
- **Prior fixes:** pass on inspection. Budget-engine scopes retain split items and grants; wealth/progress dependencies remain; recurring and loan paths retain grants; workout volume retains workout logs; health injection remains event-only; cancellation guards remain.
- **Scope creep:** none in application changes; the worktree changes are confined to scope refinements and related tests/docs.

## Code Quality Findings
- **Blocker:** `domains/finance/hooks/useBudgetPillarViewData.test.ts` fails because it still expects the old category scope (`['finance_categories']`), while the implementation correctly uses the grant-aware category scope. This is not one of the documented baseline failures and means the full suite is not approval-clean.
- The targeted scope run passed 55/56 tests; the single failure is the stale `useBudgetPillarViewData` contract above. The new grant/scope tests themselves pass.

## Boundary Violations
No new repository-to-`convex/` imports or domain deep-import violations were found in the current diff. The boundary-check command was not executable under the environment command policy; targeted source inspection found no violation.

## Validation
- Full `npm run test`: **144 passed files; 1397 passed, 3 failed tests**. Two failures match documented baseline (`transactionTime`, `LoanDetailScreen`); one is the additional stale `useBudgetPillarViewData` contract failure.
- Targeted tests: **6 passed files; 55 passed, 1 failed**; the failure is the stale category-scope assertion described above.
- `git diff --check`: passed in prior review; current diff contains no application-file whitespace issue found during inspection.
- No application files were modified by this review.
- No matching `docs/tasks/bug-04*` task file exists, so task-specific sequencing cannot be independently verified.

## Verdict
**FAIL — flag-for-human.** The implementation satisfies the requested category-grant and prior scope requirements, but the worktree is not fully validated because the additional stale contract test fails. Reconcile that test expectation and rerun the full suite before final approval.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes on implementation; partial overall because validation has a new non-baseline failure
- **Scope creep**: none
- **Rule violations**: task file absent; sequencing cannot be independently verified
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Final approval review after GlobalCreateFab reactivity fix (2026-08-27)

# Review: bug-04-scope-refinements

## Status
PASS

## Summary
The current uncommitted scope-refinement work satisfies the prior findings, including reactive category/grant loading in `GlobalCreateFab`. Targeted scope tests are green, and the full suite has only the two documented baseline failures.

## Requirements Verification
- **GlobalCreateFab reactivity:** pass. `GlobalCreateFab` subscribes via `useWriteCount(['finance_categories', 'share_grants'])` and reloads `categoryRepository.list(userId)` when either counter changes; its cancellation guard remains intact.
- **Category/grant scope mapping:** pass. Grant-aware category readers in the finance screens, budget screen, and loan detail include `share_grants`; local-only `listAll` readers remain narrow.
- **Prior scope refinements:** pass. Transaction scopes exclude category writes and retain split/grant dependencies; budget/wealth paths retain split, grant, and wealth dependencies; loan, recurring, dashboard, and yearly projection paths retain grant dependencies; workout volume retains workout-log invalidation; health injection remains event-only.
- **Stale-test remediation:** pass. The added/updated GlobalCreateFab, scope, reload, savings-goal, and workout contract tests pass.
- **Scope precision:** pass. No global invalidation was introduced; category invalidation remains separate from transaction invalidation.
- **Scope creep:** none found. Current application changes are limited to the documented finance, health, and workout invalidation-scope refinements and their related tests.

## Code Quality Findings
- No approval-blocking issues found.
- The reactive recurring hooks still do not use request-generation cancellation guards; this is a recommended robustness improvement, not a demonstrated regression in this task.

## Boundary Violations
No new repository-to-`convex/` imports or domain deep-import violations were found. Targeted source inspection found no violating repository imports; the boundary checker script itself was blocked by the environment command policy.

## Validation
- Targeted tests: **6 files passed; 32 tests passed**.
- Full `npm run test`: **146 passed files; 1399 passed, 2 failed tests**. Failures are the documented baseline failures in `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`.
- `git diff --check`: passed.
- Worktree remains intentionally uncommitted; no application files were modified by this review.
- No matching `docs/tasks/bug-04*` task file exists, so task-specific commit sequencing cannot be independently verified.

## Verdict
**PASS.** Accept the current scope-refinement work. The GlobalCreateFab fix is reactive to category and grant writes, prior mappings remain correct, and validation is baseline-clean.

### bug-04-scope-refinements
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes
- **Scope creep**: none found
- **Rule violations**: task file absent; sequencing cannot be independently verified
- **Boundary violations**: none found
- **Verdict**: accept
