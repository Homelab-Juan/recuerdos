verdict: FAIL
major: 3
minor: 1
attempt: 1

# Review

## Scope and diff

The task-owned additions are within the plan Ownership list, and the changed
`convex/sync/getChangesSince.ts` is also owned. The complete worktree includes
many unrelated dirty UI/math, orchestration, and other task files; these were
preserved and not staged. The requested review artifact is the only file written
by this review.

## Major findings

1. **The required cursor equality exclusion is broken, and the focused test
   fails.** `loadUserTableChanges` uses `.gte(strategy.timeField, since)` for
   the `user` strategy, which includes `finance_sinking_funds` records whose
   `updatedAt === since`. The focused sync fixture explicitly expects the
   at-cursor record to be absent and fails at line 25. The special `.gt` branch
   in `loadOwnedFinanceRows` is not used by this user-strategy path. This is a
   direct v2 regression/blocker for strict cursor semantics.

2. **SQLite evidence still does not exercise the supported runtime.** The
   migration test invokes a host `sqlite3` executable, manually catches broad
   migration errors (including `no such column`), and seeds target tables just
   before m0016; it does not exercise `initializeDatabase` or the Expo/Drizzle
   driver. The CRUD test performs direct SQL, does not use application CRUD,
   and does not close/reopen or reinitialize the database. Thus native runtime
   persistence, ordered execution without hidden errors, and the required
   reopen evidence remain unproven. The migration fixture also asserts only a
   limited row/index string snapshot rather than complete schema/index and
   persisted-state equivalence.

3. **Convex coverage is not complete for the public persistence contract.** The
   finance fixture routes inserts/updates/deletes through `sync.applyChanges`,
   not the public finance fund/funding CRUD boundary. It does not perform
   complete funding update/delete CRUD, verify every serialized field and
   timestamp for both tables in push/pull round trips, simulate an interrupted
   push, or repeat and validate tombstone application and full persisted state.
   The retry assertions primarily establish accepted IDs/cardinality, which the
   contract explicitly disallows as sufficient evidence.

## Minor findings

- `getChangesSince.ts` contains avoidable indentation/formatting churn in the
  adjacent finance switch cases, making the narrowly scoped cursor change harder
  to audit.

## Validation

- Focused command: **failed** (4 passed, 1 failed); the failing test is
  `convex/tests/sync.sinkingFundsRuntime.test.ts` because the equality record is
  returned. `lib/db/migrations/runtime.test.ts`, `lib/db/sqliteRuntime.test.ts`,
  `convex/finance/migrations.test.ts`, and the finance Convex test passed.
- `npx convex codegen`: passed; no production command or deploy was used.
- `npm run lint`, `npm run check-sync`, and `git diff --check`: passed.
- `npx tsc --noEmit`: failed in the documented pre-existing UI, hooks, AI, and
  finance repository error families; no focused runtime type error was isolated.
- Full `npm run test`: failed 19 tests across 11 files, matching the documented
  baseline drift families (including WealthScreen/hooks, DayStripDatePicker,
  sync_logs schema, Skeleton, and related UI contracts), while the focused sync
  failure above is a new task regression.

## Top findings

1. Fix the user-strategy `updatedAt` query so equality is excluded and make the
   failing cursor fixture pass without broadening global semantics.
2. Replace or honestly document the SQLite source-contract fallback and add
   supported initialization, complete migration/idempotence, and reopen/runtime
   persistence evidence.
3. Add authenticated public fund and funding CRUD plus complete serialized retry,
   tombstone, ownership, and timestamp assertions.
