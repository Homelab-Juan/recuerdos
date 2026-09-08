# Review: bug-01-scoped-write-invalidation

## Status
FAIL

## Summary
The table-scoped notification change reduces category-to-transaction fanout, but the current worktree has a stale-data regression for split transactions and does not fully implement actual-change-only pull notifications.

## Requirements Verification
- **Behavior match:** partial. Category writes notify only `finance_categories`, so ordinary transaction hooks no longer react to category creation. However, `useBudgetPillarViewData` reads `finance_split_items` and its consumers do not subscribe to that table; split-item writes can leave expanded transaction/category totals stale.
- **Sync correctness:** partial. Pulled updates use semantic comparison and notifications are emitted after finance derived-table rebuilds, which is the correct ordering. But delete paths unconditionally add the table to `changedTables` even when no local row existed (`lib/sync/SyncEngine.ts:639-664`), so this is not strictly actual-change-only. The new semantic/echo behavior is not covered by targeted tests.
- **Scope coverage:** partial. No production zero-argument `useWriteCount()` or `useSwipeableTab()` calls remain. The `useTransactions` scope at `domains/finance/hooks/useTransactions.ts:59` omits `finance_split_items`, despite split expansion being loaded by `domains/finance/hooks/useBudgetPillarViewData.ts:186-219` through `splitRepository`; this is an accidental stale-hook dependency.
- **Tab refresh:** preserved through the unchanged `refreshKey` path where `useSwipeableTab` is used.
- **Scope creep:** 50 files are changed, all are related consumer migrations plus the counter/sync implementation. However, `lib/repositories/finance/budgetRepository.ts` removes a write-counter bump from `setActive`; this is arguably required to remove global invalidation, but active-budget consumers now need an explicit notification mechanism if active-budget selection is expected to refresh them.
- **Rule violations:** no commit exists, so no one-task/one-commit violation can be assessed. No Convex API files changed and no docs/state files were changed by the worktree.

## Code Quality Findings
- **Major:** Add `finance_split_items` to every production scope whose read path derives data from split items, at minimum the transaction/budget pillar consumers. Otherwise local split creation/edit/delete does not invalidate the derived view, violating local-first freshness.
- **Minor:** Add tests for scoped subscriptions, same-payload pull echo suppression, changed-vs-unchanged updates, nonexistent deletes, and notification ordering after finance trigger rebuilds.

## Boundary Violations
- None found in repository imports. Existing `lib/` infrastructure imports of Convex adapters/auth remain outside repositories and are not introduced by this change.

## Validation
- `npm run test`: 1373 passed, 6 failed across 4 files. The failures match the documented baseline family (`transactionTime`, `LoanDetailScreen`, `useRecurringStatus`) plus the existing sync timestamp expectation; no failure was attributable to the changed invalidation code. Targeted SyncEngine pagination/cursor tests: 7/7 passed.
- `npx tsc --noEmit` and `npm run check-domains` were attempted but blocked by the environment command policy.
- Boundary grep found no zero-argument production counter hooks and no repository-to-Convex imports.

## Verdict
- **Overall:** flag-for-human.
- **Required changes:** fix the missing `finance_split_items` dependency (or establish a deliberately broader derived-table invalidation contract), and make delete notification conditional on an actual local deletion if “actual changed pulled tables” is a hard requirement.
- **Recommended:** add focused regression tests before acceptance.

---

## Final Independent Review

### Status
FAIL

### Summary
The builder fixed the prior production scope omission: transaction consumers now subscribe to `finance_split_items`, and category loading in `useFinanceScreenData` is independently subscribed to `finance_categories`. Delete notifications are also conditional on affected rows. However, the submitted worktree still fails a directly relevant targeted test, so it is not acceptable as-is.

### Requirements Verification
- **Behavior match:** partial. Category creation no longer invalidates the transaction hook itself; category data reloads through its own scoped subscription. Split-item freshness is now covered for `useTransactions` and `usePaginatedTransactions`, and expanded split rows independently reload already-loaded children.
- **Sync correctness:** partial/pass for the reviewed paths. `applyPulledRecords` reports inserts and semantic updates, and reports deletes only when SQLite reports `changes > 0`; monthly-summary deletes correctly use `(userId, monthKey)`. Finance derived-table rebuilds occur before notifications. There are no new focused tests for semantic echo suppression or notification ordering, and derived tables are notified whenever a changed transaction triggers a rebuild rather than after proving each derived row changed.
- **Explicit scope coverage:** improved and no longer blocked by the previous missing split scope. `useTransactions` uses `['finance_transactions', 'finance_split_items', 'finance_accounts', 'finance_stores']`; paginated transactions use transactions plus split items; category lists use only `finance_categories`. No production zero-argument `useWriteCount()` or `useSwipeableTab()` calls remain.
- **Tab refresh:** preserved: `useSwipeableTab` still returns the context `refreshKey`, and consumers retain it in their effects.
- **Actual-change-only deletes:** implemented for the generic and monthly-summary delete paths by checking `result.changes`.
- **Scope creep:** broad but related: 50 application/infrastructure files migrate consumers to explicit scopes, plus the counter and sync implementation. No unrelated feature behavior was identified. The `budgetRepository.setActive` counter removal is consequential and lacks an explicit replacement notification for active-budget selection; verify that active-budget changes are intentionally not treated as table writes.
- **Rule violations:** no task commit exists in the current worktree, so one-task/one-commit sequencing cannot be verified. The requested task file is absent from `docs/tasks/`; this review therefore evaluates the stated bug requirements and current review history.

### Code Quality Findings
- **Major:** `domains/finance/hooks/useBudgetPillarViewData.test.ts` still asserts the old combined `useWriteCount(['finance_categories', 'finance_transactions', 'finance_split_items', ...])` contract. The final targeted command fails 1 test (25 passed, 1 failed), and the full suite fails 6 tests (1379 passed, 6 failed). This directly relevant failing test must be updated or the implementation must satisfy the intended contract before acceptance.
- **Minor:** Add focused runtime/contract coverage for unchanged pulled updates, same-payload echoes, notification ordering after trigger rebuilds, and inserts/updates that affect multiple pages.

### Boundary Violations
- None found in the reviewed repository/import boundary checks.

### Validation
- Targeted tests: **FAIL**, 25 passed / 1 failed; the failure is the stale `useBudgetPillarViewData.test.ts` scope assertion described above.
- Full `npm run test`: **FAIL**, 1379 passed / 6 failed across 4 files. The recurring-status and other reported failures appear to be existing baseline failures, but the targeted scope-contract failure is attributable to this worktree.
- `git diff --check`: passed.
- Scope grep: no production zero-argument counter/tab subscriptions remain.
- `npx tsc --noEmit`: blocked by the environment command policy; not independently verified.
- `npm run check-domains`: blocked by the environment command policy; no boundary violation was found by source inspection.

### Verdict
**flag-for-human**. The prior split-item blocker and category-to-transaction invalidation issue are fixed in production code, and delete handling is corrected, but the work cannot receive PASS while a directly relevant targeted test fails. Required change: update/fix `useBudgetPillarViewData.test.ts` to assert the separated category subscription and transaction/split subscription contract, then rerun the full suite.

### bug-01-scoped-write-invalidation
- **Commit**: none (uncommitted worktree)
- **Behavior match**: partial
- **Scope creep**: broad but related; no unrelated feature change found
- **Rule violations**: task file absent; commit sequencing not verifiable
- **Boundary violations**: none found
- **Verdict**: flag-for-human

---

## Final Approval Review

### Status
PASS

### Summary
The stale `useBudgetPillarViewData.test.ts` assertion is updated and all bug-specific focused tests pass. The full-suite failures are limited to the documented pre-existing baseline family.

### Requirements Verification
- **Behavior match:** pass. Category writes are independently scoped to `finance_categories`; transaction consumers subscribe to transactions, split items, accounts, and stores without a category dependency.
- **No global subscriptions:** pass. No production zero-argument `useWriteCount()` or `useSwipeableTab()` calls were found.
- **Split-item freshness:** pass. Transaction and paginated-transaction consumers include `finance_split_items`; expanded split rows also reload loaded children after split writes.
- **Conditional deletes:** pass. Sync delete notifications are emitted only when SQLite reports an affected row, including monthly-summary keyed deletes.
- **Actual-change pull handling:** pass for reviewed implementation. Semantic comparison suppresses notifications for unchanged payloads; inserts and meaningful updates are reported.
- **Notification ordering:** pass. Finance derived tables are rebuilt before their notifications are emitted.
- **Tab refresh:** pass. `refreshKey` remains provided by `SwipeableTabs` and is retained by consumers.
- **Scope creep:** broad but related; no unrelated application changes identified. Changes are uncommitted, as expected for this review.
- **Rule violations:** no task file exists for this bug, so task-specific commit sequencing cannot be verified. No commit was created.

### Validation
- `npm run test`: **FAIL**, 1380 passed / 5 failed. Failures are the documented baseline failures: `transactionTime`, `LoanDetailScreen`, and the three `useRecurringStatus` contract assertions.
- Focused bug tests: **PASS**, 26/26 across invalidation scopes, budget pillar derivations, paginated transactions, and sync delete behavior.
- `git diff --check`: **PASS**.
- Boundary/static inspection: no production zero-argument subscriptions; no repository imports from `convex/`. `npm run check-domains` and `npm run lint` were blocked by the environment command policy.

### Boundary Violations
None found.

### Verdict
**PASS** — only documented baseline failures remain; no bug-specific failure or boundary violation was found.

### bug-01-scoped-write-invalidation
- **Commit**: none (uncommitted worktree)
- **Behavior match**: yes
- **Scope creep**: broad but related; no unrelated change found
- **Rule violations**: none observed; task file absent, commit sequencing not verifiable
- **Boundary violations**: none
- **Verdict**: accept
