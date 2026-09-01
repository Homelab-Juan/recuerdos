verdict: FAIL
major: 2
minor: 2
attempt: 1

# Review

## Scope and diff

The application diff is not cleanly isolated: `convex/sync/getChangesSince.ts` is the only tracked implementation change for this task, while the working tree also contains the stated unrelated UI/math and orchestration changes. I preserved those changes and did not stage or commit anything. The sync repair uses the schema’s `by_user_updatedAt` index for both sinking-fund tables, which is directionally correct and remains narrowly scoped, but the required runtime evidence is insufficient.

## Major findings

1. **SQLite acceptance is not exercised.** `lib/db/sqliteRuntime.test.ts` explicitly performs only source-contract string checks and says native coverage is absent. It does not open a database, apply the real migration, insert duplicate legacy rows, verify deterministic survivor values, rerun migration, perform CRUD/archive/delete, or reopen and verify persistence. `lib/db/migrations/runtime.test.ts` likewise checks serialized migration text only. This does not satisfy the acceptance criterion requiring a supported native harness or a documented substitute that still verifies the stated migration/runtime behavior.

2. **Convex runtime coverage is materially incomplete.** The two Convex tests seed with `t.run` and test one funding insert/retry/ownership rejection plus one pull collection. They do not exercise public sinking-fund CRUD, update/delete, tombstones, deletion pullability, serialized push/pull round trips, cursor boundary behavior, or retry/idempotence for fund records. The sync test claims an exclusive time boundary but uses `since: now - 1` for all rows, so it never asserts exclusion at `updatedAt === since`; it also does not establish changes before/after the cursor or deletion records. Passing these tests therefore cannot establish the task’s stated Convex acceptance.

## Minor findings

- `convex/finance/migrations.test.ts` is unrelated to sinking-fund migration behavior: it checks the pre-existing wealth transfer migration source and contributes no evidence for this task.
- `convex/sync/getChangesSince.ts` has visible indentation-only churn around adjacent switch cases. It is harmless, but avoidable noise in a narrowly scoped repair.

## Validation

Focused command passed: 5 files, 8 tests. `npx convex codegen` passed. `npm run lint` and `npm run check-sync` passed; `git diff --check` passed. `npx tsc --noEmit` failed with the documented baseline family of errors (including the existing finance repository errors and current dirty WealthScreen/UI errors). The full `npm run test` run failed 18 tests across 10 files; the failures are in the documented pre-existing drift areas (including WealthScreen, useTransactions, DayStripDatePicker, syncLogs.schema, Skeleton, and related baseline files), with no focused sinking-fund test failure observed. These baseline results do not cure the missing runtime coverage above.

## Top findings

1. Native SQLite migration/persistence behavior is untested; source-string assertions are not an acceptable substitute for this acceptance set.
2. Convex tests omit deletion/tombstones, serialization round trips, true cursor boundaries, and fund CRUD, so the five-file change set does not cover the required contract.
3. The focused green result is therefore insufficient for PASS; rework should add executable supported-harness coverage or explicitly route/document a substitute that verifies equivalent behavior without claiming native persistence.
