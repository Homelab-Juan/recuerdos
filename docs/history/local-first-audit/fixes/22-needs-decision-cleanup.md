# Dead Convex Functions — Needs-Decision Cleanup (Priority 4, second pass)

**Status: implemented (2026-08-02)**

This pass executed doc 12's **needs-decision** category. The human gate is
now cleared: the user confirmed this is a **2-user household, both on the
current app version**, so the July-3 telemetry call counts (finance
dashboard/transactions/loans, health reads, workout reads) are their own
pre-migration usage, not old app versions in the field. Every function in the
category was re-verified with fresh `rg` searches (per the doc 21 method and
the task rule: *if a function now shows a caller, STOP and flag it*), then
deleted function-by-function / file-by-file.

**No unexpected callers were found.** Every target function had zero first-party
callers (only barrels, tests, comments, or same-named local
`lib/repositories/*` methods, which per doc 12's method do not count as
callers). No STOP-and-flag case arose.

## What was deleted

### Finance — `convex/finance/`

| Function(s) | File | Reasoning |
| --- | --- | --- |
| `listStores` | `stores.ts` (file deleted) | No caller; local `storeRepository.list`. Snapshot calls = own pre-migration usage. |
| `getRecurringYearProjection`, `getUpcomingRecurring` | `recurring.ts` (trimmed) | No callers; local `recurringRepository.getYearProjection`. Kept `getLastDayOfMonth` + `resolveDayOfMonth` (used by live `autoRecurring.ts`). |
| `createLoan`, `updateLoan`, `deleteLoan`, `getLoanDetail`, `getLoanStatus`, `getYearlyLoansProjection`, `applyRateReview`, `recordAmortization`, `listLoanNotifications`, `dismissLoanNotification` | `loans.ts` (trimmed) | No callers; local `loanRepository` + local `useSetNextReviewDate` hook. **Kept** `setNextReviewDate` (mutation, has local hook usage) + `seedRateReviewNotifications` (internal, cron target) + helpers `requireOwnedLoan`, `dayKeyToUtcMs`, `dayDiff`. |
| `listBudgets` | `budgets.ts` (file deleted) | No caller; local `budgetRepository.list`. |
| `getPillarBubbleView` | `budgetEngine.ts` (file deleted) | No caller; local `budgetEngineRepository.getPillarBubbleView`. |
| `getBudgetTree`, `getBudgetTreeForYear` | `budgetTree.ts` (trimmed) | No callers. **Kept** `computePlannedForRule` + types `BudgetTree`/`BudgetTreeNode`/`BudgetYearGrid`/`PillarScopedAmounts` (doc 21 flagged `computePlannedForRule` as live). |
| `getMonthlySummary`, `getCategoryBreakdown`, `getAccountBalances`, `getFinanceDashboard`, `getFinanceDashboardAsOf`, `hasAnyTransactions` | `dashboard.ts` (file deleted) | No callers; local `dashboardRepository`. |
| `listTransactions`, `paginatedListTransactions`, `listSharedTransactions`, `listGroupTransactions`, `listTransactionsPage` | `listTransactions.ts` (file deleted) | No callers; local `transactionRepository.list`/`paginatedList`/etc. |
| `listCycleBoundaries`, `listOpenBillingCycles` | `listCycleBoundaries.ts` + `billingCyclesQueries.ts` (files deleted) | No callers; local `billingCycleRepository.listBoundaries`/`listOpen`. |
| `listSplitItemsForTransaction` | `splits.ts` (trimmed) | Doc 12/21 flagged a dev-only snapshot signal to recheck — re-verified **zero callers**, deleted. Kept `batchLoadSplitItems`, `MAX_SPLIT_ITEMS_PER_PARENT`, `SPLIT_CONFLICT_CODE`, `ExpandedLine`, `SplitConflictData` re-exports. |

### Health — `convex/health/` (whole read surface)

`getSetupState`, `getDashboard`, `getStepsGoalsForRange`, `getReferenceData`
(`dashboard.ts`), `listWeightHistory` (`weight.ts`), `listStepsHistory`
(`steps.ts`), `listMeasurementHistory`, `listHealthMeasurements`
(`measurements.ts`), `listInjectionCycles` (`medication.ts`), plus the
`index.ts` barrel (file deleted). No callers; local `trackerRepository` /
`eventRepository`.

### Workout — `convex/workout/` (whole read surface)

`getWorkoutsForUser` (`workouts.ts`), `getTodayContext` (`calendar.ts`),
`getSessionData`, `getVolumeForRange` (`workoutLogs.ts`), `getExercises`
(`routines.ts`), plus `getPreviousNotesForExercises` /
`getPreviousLogsForExercises` (doc 12/21 flagged a dev-call recheck —
re-verified **zero callers**, deleted), plus the `index.ts` barrel (file
deleted). No callers; local `workoutRepository` / `routineRepository`.

### Users — `convex/users.ts`

Deleted `getExternalIngestionSecret` (query). Kept `ensureExternalIngestionSecret`,
`regenerateExternalIngestionSecret`, `ensureSyncSalt`, `viewer`,
`normalizeUserId`, `getUsersPublicProfiles`.

## Bonus: orphaned helper files (opportunistic, beyond doc 12's list)

Doc 12 never enumerated these; they became dead the moment the health/workout
read surfaces were removed. Re-verified **zero consumers** outside their own
directories before deleting:

| File | Why safe |
| --- | --- |
| `convex/health/eventUtils.ts` | No cross-domain consumers; health dashboard was the only user. |
| `convex/health/internal.ts` | Internal health helpers; no consumers after health reads deleted. |
| `convex/workout/helpers.ts` | Workout-local helpers; no consumers after workout reads deleted. |
| `convex/shared/monthlyGoalResolver.ts` | No consumers after the health/workout dashboard reads were deleted. |

## Barrel cleanup

- `convex/finance/index.ts` — removed the deleted loans, dashboard, budget
  engine, budget-tree, stores, and transaction-list re-exports; kept
  `createTransaction`/`deleteTransaction`/`updateTransaction`,
  `budgetMath.*`, `goalMath.*`, `monthKeys.*`, `validators.*`,
  `computePlannedForRule` + `BudgetTree` types, `archiveBudgetRuleFromMonth`.
- `convex/health/index.ts`, `convex/workout/index.ts` — deleted whole (no
  remaining exports).
- `convex/finance/splits.ts` / `transactions.ts` — dropped the
  `listSplitItemsForTransaction` / `listTransactions` re-exports; kept the
  write-path re-exports and types.

## Tests updated/deleted

| File | Change |
| --- | --- |
| `billingCyclesQueries.test.ts`, `budgetExclusion.test.ts`, `dashboardExclusion.test.ts`, `finance.budgetEngine.test.ts`, `finance.budgetEngineOwnerVisibility.test.ts`, `finance.budgetEngineYearly.test.ts`, `finance.budgetShare.test.ts`, `finance.budgets.test.ts`, `finance.budgetTree.test.ts`, `finance.budgetTreeOwnerVisibility.test.ts`, `finance.getUpcomingRecurring.test.ts`, `finance.recurringYear.test.ts`, `finance.shareContract.test.ts`, `sync.legacyUpdatedAt.test.ts` | Deleted whole (tested only deleted functions). |
| `finance.dashboardQueries.test.ts` | Truncated at line 367 — removed the `getFinanceDashboard`/`getFinanceDashboardAsOf` describes; kept the two `listFinanceTransactionsInMonthUpTo` / `listAllFinanceTransactionsUpTo` describe blocks. |
| `finance.budgetTreeYear.test.ts` | Rewritten to keep only the `monthKeys` helper describes (`enumerateMonths`, `shiftMonth`); dropped the `getBudgetTreeForYear` coverage. |
| `finance.loans.test.ts` | Rewritten: kept the `seedRateReviewNotifications` describes (dedup, overdue flip, self-chaining, watermark bump) + `processRecurringDueDates` describe; dropped all `createLoan`/`getLoanDetail` coverage. Loan seeding switched from the deleted `createLoan` mutation to raw `t.run` inserts (`seedLoan` helper). |
| `crossOwnership.test.ts` | Added a raw `seedLoan` helper; replaced two `api.finance.loans.createLoan` calls. |
| `sync.sharedTruncation.test.ts` | **Drive-by fix (see Discrepancies #1):** annotated the `page` variable (`Page` type) to clear a pre-existing TS7022 that was blocking `npx convex codegen`'s typecheck. No behavioral change. |

## Validation results

| Check | Result |
| --- | --- |
| `npx convex codegen` | Passed; `convex/_generated/` regenerated and clean. |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (10 known files: `useSplitTransaction`, `accountRepository`, `billingCycleRepository`, `budgetEngine`, `goalRepository`, `recurringRepository`, `triggers`, `workoutRepository`, `SyncEngine`, `prune`). **Zero errors in any edited/deleted Convex file.** |
| `npm run test` | **1111–1112 passed, 6 stable failures + 2 rotating flakes.** The 6 stable failures are a **strict subset** of the 11 documented pre-existing ones (`finance.loanMath`, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`). The other 5 documented failures lived in functions/tests this pass deleted (`dashboardExclusion`, `finance.dashboardQueries` ×2, `finance.loans` ×2 getLoanDetail) — legitimately gone. The two intermittent hits (`sync.getChangesSince` serverTimestamp, `finance.loans` self-chains) were confirmed flaky at pristine HEAD too. **No new stable failures.** |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-domains` | Passed, no cross-domain violations. |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables — all tables use `updatedAt`/`deletedAt`). |
| Final `rg` sweep of all ~40 deleted function names + deleted module exports | Zero **code** references remain. Only doc-style comments mention deleted names (e.g. `loanMath.ts`, `monthKeys.ts`, `autoRecurring.ts`, `schema.ts`, `splits.ts`, test comments). Local Drizzle `tableName: 'finance_stores'` / `'finance_budgets'` strings in `lib/repositories/*` are the local table names, not Convex module refs. Per doc 12's method, comments/strings do not count as callers. |

## Discrepancies flagged

1. **Pre-existing TS7022 in `convex/tests/sync.sharedTruncation.test.ts:53`.**
   `'page' implicitly has type 'any'...` failed `npx convex codegen`'s
   typecheck. Reproduced at pristine HEAD (strict `convex/tsconfig.json`; root
   tsconfig's `noImplicitAny: false` hides it). Introduced by commit `295ee66`
   (after doc 21), **unrelated to this task** — fixed as a drive-by (explicit
   `Page` type annotation) since it blocked validation.
2. **Finding #9 reconciliation.** The task assumed Finding #9's truncation
   limits (300/500) were still present and only "closed as not-applicable."
   In reality, real cursor-based pagination was **already implemented in
   commit `295ee66`** (`fixes/23-shared-snapshot-pagination.md`) — a separate,
   already-completed task that replaced every Finding #9 capped read with
   `.paginate()`. The `.take(300)`/`.take(500)` limits no longer exist.
   Doc 13 (`findings/13-consolidated-debt-status.md`) and `STATUS.md` already
   record this correctly (item 14/15/16 = "Closed by Fix 23"). **This doc's
   role for Finding #9 is confirming/cross-referencing that closure, not
   re-closing it.** No pagination was implemented or limits changed by this
   pass.
3. **No other discrepancies.** Every needs-decision function was re-verified
   caller-free before deletion; the only kept items in the target files are
   the confirmed-live subsets listed above.

## Files changed

- Deleted source files (22): `convex/finance/{stores,budgets,budgetEngine,dashboard,listCycleBoundaries,listTransactions,billingCyclesQueries}.ts`,
  `convex/health/{dashboard,index,measurements,medication,steps,weight,eventUtils,internal}.ts`,
  `convex/shared/monthlyGoalResolver.ts`,
  `convex/workout/{calendar,index,routines,workoutLogs,workouts,helpers}.ts`.
- Edited source files: `convex/finance/{loans,recurring,budgetTree,splits,transactions,index}.ts`, `convex/users.ts`.
- Deleted test files (14): see table above.
- Edited test files (5): `finance.dashboardQueries.test.ts`, `finance.budgetTreeYear.test.ts`, `finance.loans.test.ts`, `crossOwnership.test.ts`, `sync.sharedTruncation.test.ts`.
- Edited docs: `AGENTS.md` (canonical `convex-test` example now calls live `api.users.viewer` instead of the deleted `getPillarBubbleView`).
- `convex/_generated/` (regenerated by codegen; no references to deleted modules).

## Remaining (needs-decision — now empty)

Doc 12's needs-decision category is **exhausted**. The only live surface
remaining in Convex is the confirmed-keep set: transaction writes
(`createTransaction`/`updateTransaction`/`deleteTransaction`), the budget-rule
archive mutation, the engine/math/validator helper modules (group g from doc
21), `setNextReviewDate` + `seedRateReviewNotifications` (loans cron), the
sync endpoints, auth/users functions, and the social read functions.
