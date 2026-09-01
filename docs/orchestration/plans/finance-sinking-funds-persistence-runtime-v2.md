# Plan: finance-sinking-funds-persistence-runtime-v2

complexity: high
needsDesign: yes

## Objective

Produce executable runtime evidence for the sinking-fund persistence boundary
created by `finance-sinking-funds-persistence-integrity`. Verify the real
ordered SQLite migration chain and supported runtime, then verify the public
authenticated Convex finance and sync boundaries. Repair only a defect proven
by those fixtures. UI, hooks, quota math, timeline semantics, and presentation
behavior remain outside this task.

## Ordered work sequence

1. Inspect the migration registry, migration runner, SQLite runtime harness,
   finance schema, public finance functions, sync serialization, and
   `getChangesSince` index definitions. Preserve the existing `0aac2fb9`
   persistence baseline and classify the dirty UI/math/runtime baseline before
   making any edit.
2. Build a representative legacy SQLite fixture through the supported native
   Expo/Drizzle harness. Apply the migrations in registry order, including
   duplicate funding rows, and assert deterministic retention using the
   migration's explicit ordering key. Assert the completed schema, indexes,
   retained values, persisted row state, and unchanged results after an
   idempotent second application.
3. Exercise supported SQLite initialization and application-level sinking-fund
   and funding CRUD, uniqueness, archive/delete behavior, reopen or
   reinitialize persistence, and all persisted values. If native SQLite cannot
   execute in this environment, use only the project's supported source-
   contract substitute and state clearly that it proves registration/order,
   SQL/index contracts, idempotence, and values but not native persistence.
4. Add authenticated `convex-test` coverage for both sinking-fund tables:
   complete create/read/update/delete funding CRUD, all serialized fields and
   timestamps in push/pull round trips, ownership isolation, deletion and
   tombstone visibility, repeated push idempotence, interrupted/retried push,
   and repeated tombstone application. Assertions must verify values and
   timestamps, not merely accepted IDs.
5. Add cursor-boundary coverage proving strict equality exclusion
   (`updatedAt === since`), inclusion after the cursor, exclusion of older
   owned records, isolation of another user's records, deterministic cursor
   advancement, serialized payload shape for both tables, and pullable
   tombstones. Repair `convex/sync/getChangesSince.ts` only if this evidence
   demonstrates an index/query mismatch; use the established index and cursor
   semantics without broadening the change.
6. Run the focused suites first, then codegen after any Convex source change,
   and the repository validation commands. Separate documented baseline
   failures from regressions; never deploy or use a production Convex command.

## Risks and mitigations

- Duplicate legacy rows can make a uniqueness migration nondeterministic;
  assert the ordering key, retained row, and post-migration uniqueness.
- Native Expo/SQLite may be unavailable in a host test runner; do not fake
  native execution. Use the supported fallback and report its evidence limits.
- Convex test module discovery or identity setup can accidentally test helpers
  or bypass auth; use the canonical sandbox and authenticated public APIs.
- Index repairs can affect unrelated sync entities; require a failing
  sinking-fund boundary fixture before changing the query and add a regression
  assertion for ownership and tombstones.
- Existing dirty files are baseline, not task output; never stage, rewrite, or
  “fix” them.

## Ownership

- `lib/db/migrations/index.ts`
- `lib/db/migrate.ts`
- `lib/db/migrations/runtime.test.ts`
- `lib/db/sqliteRuntime.test.ts`
- `convex/finance/migrations.test.ts`
- `convex/tests/finance.sinkingFundsRuntime.test.ts`
- `convex/tests/sync.sinkingFundsRuntime.test.ts`
- `convex/sync/getChangesSince.ts`
- `docs/tasks/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/tasks/INDEX.md`
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime.md`
- `docs/designs/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/designs/finance-sinking-funds-persistence-runtime.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-v2-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-2.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`

## Validation

- `npm run test -- --run lib/db/migrations/runtime.test.ts lib/db/sqliteRuntime.test.ts convex/finance/migrations.test.ts convex/tests/finance.sinkingFundsRuntime.test.ts convex/tests/sync.sinkingFundsRuntime.test.ts`
- `npx convex codegen` after any Convex source change; never deploy or use
  `npx convex run --prod`.
- `npx tsc --noEmit`
- `npm run lint`
- `npm run check-sync`
- `git diff --check`
- Run the relevant full test command from
  `docs/architecture/validation.md`, separating baseline failures from
  regressions.

## Handoff

The design decisions are durable in
`docs/designs/finance-sinking-funds-persistence-runtime-v2.md`. The Builder
may modify only this Ownership list, never stages or commits, and reports exact
files, deviations, and self-check results.
