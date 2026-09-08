# Convex Legacy Audit

No code was modified. Worktree remains clean.

## Summary

| File path | Issue type | Severity | Short description |
|---|---|---|---|
| `domains/finance/components/transactions/FiltersSheet.tsx:1-5,50-55` | Direct Convex query | blocks correctness | Accounts/categories use live Convex data while stores and transactions use SQLite. |
| `domains/finance/components/transactions/CategoryTransactionsModal.tsx:1-3,28-39` | Direct Convex query | blocks correctness | Categories and recurring status bypass local repositories while transactions are local. |
| `domains/finance/components/budget/EditableBudgetCell.tsx:19-21,89-159,191-218` | Direct Convex mutation | blocks correctness | Budget edits update Convex optimistic state, not SQLite or `sync_queue`. |
| `domains/finance/components/budget/BudgetSwitcher.tsx:7-8,21,42-53` | Direct Convex mutation | blocks correctness | `syncBudgetWithRecurrings` bypasses local budget/recurring repositories. |
| `domains/finance/hooks/useCycleBoundaries.ts:1-3,37-39` | Mixed source/write path | blocks correctness | Reads billing cycles locally but writes directly to Convex. |
| `domains/health/components/modals/WorkoutDetailModal.tsx:1-5,74-83,140-166` | Direct Convex query/mutations | blocks correctness | Workout detail, metadata updates, and deletion bypass `workoutRepository`. |
| `shared/hooks/useCachedQuery.ts:1-10,69-101` | Convex-only state/cache | blocks correctness | Active finance/workout consumers still use Convex live subscriptions and MMKV cache. |
| `lib/convex/queries.ts:1-4`, `lib/convex/mutations.ts:1-7` | Generated API facade | cosmetic | Direct generated API imports remain outside sync; wrappers expose Convex APIs to UI. |
| `lib/repositories/finance/budgetEngine.ts:8-9` | Convex coupling | cosmetic | Repository imports pure helpers from `convex/`; violates the repository boundary. |
| `lib/db/schema/finance.ts:234-288`, `convex/sync/index.ts:1310-1345`, `lib/sync/SyncEngine.ts:503-571` | Schema/strategy mismatch | blocks correctness | `finance_loan_rate_periods`, `finance_loan_amortization_events`, and `finance_notifications` lack local `updatedAt`, although sync strategies require it. |
| `lib/db/schema/finance.ts:83-97`, `lib/sync/SyncEngine.ts:489-493,541-571` | Monthly-summary mismatch | blocks correctness | Pull/delete code assumes `convexId`/`syncedAt`, but `finance_monthly_summaries` has neither. |
| `convex/sync/index.ts:1261-1268`, `convex/tests/sync.watermarkCoverage.test.ts:380-403` | No-op sync cases | blocks correctness | `finance_monthly_summaries` and `sync_deletions` can be reported accepted without persistence; coverage test checks only watermark advancement. |
| `convex/sync/index.ts:172-180,413-422,852-909,1172-1213`, `lib/sync/SyncEngine.ts:358-388` | Foreign-key remapping gap | blocks correctness | Only selected finance IDs are remapped. Routine, exercise, loan-child, split, and workout references can retain client UUIDs. |
| `lib/repositories/finance/loanRepository.ts:211-219,346-370,395-419` | Missing local Convex IDs | blocks correctness | Loan rate periods and amortization events are inserted without `convexId`, so pull matching and later writes can fail. |
| `convex/schema.ts:254-333,835-882`, `lib/db/migrations/0008_living_cerise.sql:1-7`, `lib/sync/SyncEngine.ts:496-510` | Delete-field mismatch | blocks correctness | Server `deletedAt` fields were removed locally, but pulled payloads are not stripped or translated. |
| `convex/workout/routines.ts:26-203`, `convex/workout/calendar.ts:88-135`, `convex/workout/workoutLogs.ts:23-179`, `convex/shared/trackerUtils.ts:18-53` | Missing `updatedAt` writes | blocks correctness | Legacy server writes bump watermarks but omit the indexed timestamp, making rows invisible to later pulls. |
| `convex/finance/splits.ts:153-180,256-266` | Missing `updatedAt` writes | blocks correctness | Legacy split-item writes omit the timestamp required by sync strategy. |
| `convex/finance/loans.ts:1942-1976` | Missing notification watermark | blocks correctness | Newly seeded loan notifications do not add their owner to the watermark bump set. |
| `convex/migrations.ts:49-94` | Backfill uncertainty | blocks correctness | Backfill functions exist, but repository evidence cannot prove they have run in deployed databases. |
| `lib/sync/providers/ConvexSyncProvider.ts:135-149`, `lib/sync/SyncEngine.ts:429-446` | Cursor advancement race | blocks correctness | No-change pulls advance `lastPulledAt` with client `Date.now()`, potentially skipping writes occurring during the pull. |
| `convex/sync/index.ts:1434-1449,1334` | Shared-child omission | blocks correctness | Shared loan rate/amortization children and split items are not loaded through shared roots. |
| `convex/finance/sharedAccess.ts:18,175-190,234-242` | Shared-data truncation | blocks correctness | Multiple shared snapshots use `.take(300)` with no continuation. |
| `convex/sync/index.ts:1275-1285` | Watermark fan-out gap | blocks correctness | `applyChanges` bumps only the caller for ordinary writes, not all affected resource owners/grantees. |
| `convex/sync/index.ts:47-64`, `convex/finance/grants.ts:175-180` | Tombstone collision | blocks correctness | `recordDeletion` deduplicates by table/record only, suppressing the second user’s grant tombstone. |
| `convex/finance/functions.ts:13-65`, `convex/sync/index.ts:141-145`, `lib/repositories/finance/triggers.ts:567-575` | Duplicate trigger paths | blocks correctness | Local triggers run for SQLite writes, but raw sync writes bypass Convex transaction-summary/cycle triggers. |
| `lib/repositories/fitness/routineRepository.ts:77-109` | Missing queue entries | blocks correctness | Routine creation inserts exercises locally but queues only the routine insert. |
| `lib/repositories/finance/loanRepository.ts:144-257`, `convex/finance/loans.ts:416-758` | Duplicate/divergent loan lifecycle | blocks correctness | Local creation omits linked recurring, budget rule, and first-installment side effects. |
| `lib/repositories/finance/recurringRepository.ts:73-213`, `convex/finance/recurring.ts:297-521` | Duplicate/divergent recurring lifecycle | blocks correctness | Local CRUD does not maintain linked budget rules like the Convex implementation. |
| `lib/repositories/finance/transactionRepository.ts:173-228`, `convex/finance/createTransaction.ts:167-183` | Duplicate/divergent transaction lifecycle | blocks correctness | Local writes do not update credit-card cycle accumulation. |
| `lib/repositories/finance/budgetEngine.ts:192-1154`, `convex/finance/budgetEngine.ts:200-648`, `convex/finance/budgetTree.ts:339-884` | Duplicate business logic | dead code | Large local and Convex budget engines remain; documentation records remaining duplication. |
| `lib/repositories/finance/dashboardRepository.ts:122-747`, `convex/finance/dashboard.ts:21-1085` | Duplicate business logic | dead code | Local dashboard calculations replaced Convex reads, but Convex implementations remain. |
| `convex/finance/*.ts` | Legacy server functions | dead code | Most finance CRUD, dashboard, budget-tree, loan, recurring, split, and grant APIs have no shipped-client references. |
| `convex/health/*.ts` | Legacy server functions | dead code | Public health queries/mutations are no longer called by migrated health hooks. |
| `convex/workout/routines.ts`, `calendar.ts`, `workoutLogs.ts` | Legacy server functions | dead code | Local fitness repositories replaced these APIs. |
| `convex/finance/goals.ts:106-298`, `convex/schema.ts:811-833` | Convex-only legacy domain | dead code | `trackerGoals` has no Drizzle table, local map, pull strategy, or upsert path. |
| `domains/settings/hooks/useSyncStatus.ts:34,96-119` | Residual polling | cosmetic | Five-second polling remains, although it polls local SQLite rather than Convex. |
| `lib/sync/useSyncEngine.ts:33`, `docs/history/local-first-migration/sync-watermark-status.md:17,117` | Documentation/config drift | cosmetic | Docs claim a 60-second backstop; actual configuration is 300 seconds. |
| `domains/finance/hooks/useAccountForm.ts:350-353` | Migration TODO | cosmetic | Legacy `"credito"` normalization remains pending data cleanup. |

## Direct Convex Usage

No UI file directly imports `useQuery`, `useMutation`, or `useAction` from `convex/react`.

There are no `useAction` calls outside the sync provider.

The equivalent calls still occur through wrappers:

- `finance/accounts.listAccounts`
- `finance/categories.listCategories`
- `finance/recurring.listRecurring`
- `finance/budgetRules.setBudgetForMonth`
- `finance/budgets.syncBudgetWithRecurrings`
- `finance/cycleBoundaryShift.shiftCycleEndDay`
- `workout.workouts.getWorkoutDetail`
- `workout.workouts.updateWorkoutUserMetadata`
- `workout.workouts.deleteWorkout`

Intentional exceptions:

- Convex Auth: `lib/auth/useAuthState.ts`
- Sync transport: `lib/sync/providers/ConvexSyncProvider.ts`
- Social/friend data: `domains/social/hooks/useSocialHub.ts`
- Friend/profile lookup for share modals
- Server-generated ingestion secrets: `domains/settings/hooks/useUserSettings.ts`

Generated API imports outside the sync provider are:

- `lib/convex/queries.ts:1`
- `lib/convex/mutations.ts:1`

`lib/sync/keyStore.ts:4` is sync-related and expected. Backend imports and Convex tests are also expected.

## Dead Server Functions

Static tracing found approximately 174 explicit public registrations. The following have no first-party production call sites. They may still be used by tests, CLI migrations, deployed external clients, or old app versions.

- Finance accounts: `createAccount`, `updateAccount`, `deleteAccount`
- Finance categories: `createCategory`, `updateCategory`, `deleteCategory`
- Finance stores: all public handlers in `convex/finance/stores.ts`
- Recurring: `createRecurring`, `updateRecurring`, `deleteRecurring`, `getRecurringYearProjection`, `getUpcomingRecurring`
- Loans: all public loan handlers in `convex/finance/loans.ts`
- Budgets: all public handlers except `syncBudgetWithRecurrings`
- Budget rules: all public handlers except `setBudgetForMonth` and `listBudgetRules`
- Budget engines: `getPillarBubbleView`, `getBudgetTree`, `getBudgetTreeForYear`
- Dashboard: all public handlers in `convex/finance/dashboard.ts`
- Goals/savings/grants/splits: public handlers in `financeGoals.ts`, `goals.ts`, `savings.ts`, `grants.ts`, and `splits.ts`
- Transactions: public handlers in `createTransaction.ts`, `updateTransaction.ts`, and `listTransactions.ts`
- Health: public handlers in `measurements.ts`, `weight.ts`, `sideEffects.ts`, `steps.ts`, `calories.ts`, `medication.ts`, `dashboard.ts`, and `utils.ts`
- Workouts: all routines, calendar, and workout-log handlers; `getWorkoutsForUser` in `workouts.ts`
- Users/social: `getExternalIngestionSecret`, `getSyncSalt`, and `getFriendshipStatus`
- Maintenance: `convex/finance/_deleteDuplicateRule.ts:4`

Keep cron, HTTP ingestion, migrations, and internal cycle functions until their operational callers are separately verified.

## Sync Table Coverage

The local `TABLE_MAP` contains 26 ordinary domain tables, and the Convex `TABLES` list contains the same 26 plus `sync_deletions`.

No ordinary Drizzle domain table is missing from `TABLE_MAP`.

Explicit exceptions and gaps:

- `finance_account_balances`: absent from sync registration intentionally; it is derived locally and rebuilt after transaction pulls in `lib/sync/SyncEngine.ts:454-458`.
- `sync_queue` and `sync_meta`: local sync infrastructure, not remote domain data.
- `sync_deletions`: server-only tombstone protocol table; it has no local Drizzle table.
- `trackerGoals`: Convex-only legacy table with no local representation or sync strategy.
- `users.activeBudgetId`: Convex comments claim sync, but the local implementation uses `user_preferences` instead.

The registry is therefore complete by name, but not complete operationally because of the timestamp, foreign-key, delete, sharing, and watermark issues above.

## Polling and State

The watermark subscription is present and correctly isolated in `lib/sync/providers/ConvexSyncProvider.ts:152-181`.

No application `refetch` or `refetchQueries` calls were found.

Remaining timers:

- `lib/sync/SyncEngine.ts:128-132`: intended backstop interval.
- `domains/settings/hooks/useSyncStatus.ts:98`: five-second local SQLite status refresh.
- `domains/workouts/WorkoutsScreen.tsx:86`: intentional calendar-day rollover timer, not data polling.

The remaining `useCachedQuery` calls are live Convex subscriptions, not polling, but they are still legacy source-of-truth paths in finance and workout UI.

## TODO/FIXME

- Runtime migration TODO: `domains/finance/hooks/useAccountForm.ts:350-353`
- No `TODO` or `FIXME` comments were found under `convex/`.
- Unrelated UI TODO: `domains/settings/components/SyncStatusIndicator.tsx:38`
- Two migration documents contain TODO suggestions for theme/UI follow-up:
  - `docs/history/local-first-migration/migration/phase3/task-08-update-sync-status-indicator.md:115-123`
  - `docs/history/local-first-migration/migration/phase3/task-10-restore-screen-ui.md:122-128`

## Priority

1. Replace the six active finance/workout Convex data paths with repository operations and local queue writes.
2. Fix sync correctness: local timestamp columns, foreign-key remapping, deleted-field handling, tombstones, cursor advancement, shared-child loading, and watermark fan-out.
3. Port missing local side effects for loans, recurring rules, transaction cycle accumulation, and health atomic workflows.
4. Quarantine or remove unreferenced Convex domain APIs after checking external clients, cron jobs, HTTP ingestion, and migration commands.
5. Remove redundant Convex cache/type facades and update stale migration documentation.

Validation performed: targeted sync tests passed (`31/31`), `npm run check-sync` passed, and the worktree remained unchanged.
