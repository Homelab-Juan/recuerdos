# Plan: finance-sinking-funds-persistence-runtime

complexity: high
needsDesign: yes

## Objective

Exercise the persistence boundary created by `finance-sinking-funds-persistence-integrity`
against representative SQLite and `convex-test` runtimes. Make only the runtime
repairs demonstrated by those tests. Preserve the existing UI, hook, quota-math,
and timeline work in the dirty baseline.

## Work sequence

1. Inspect the existing migration chain and SQLite test harness; add deterministic
   database fixtures covering legacy duplicate funding rows, migration completion,
   idempotence, CRUD, uniqueness, archive, delete, and persisted values.
2. Inspect the Convex finance and sync boundaries; add self-contained
   `convex-test` fixtures for authenticated persistence, serialization, ownership,
   deletion/tombstones, retry/idempotence, and pull/push round trips.
3. Repair `convex/sync/getChangesSince.ts` only if the runtime tests confirm the
   sinking-fund pull index mismatch. The repair must preserve the established
   sync contract and remain scoped to the sinking-fund change shape.
4. Run the focused tests and the validation commands below. Record pre-existing
   failures separately from regressions; do not target production Convex.

## Risks

- Legacy duplicate rows may require deterministic ordering and deduplication;
  fixtures must assert the retained row and the resulting uniqueness constraint.
- SQLite test environments may not provide native storage; use the supported
  runtime harness, or a documented source-contract substitute without weakening
  assertions about migration order and persisted values.
- Convex pull indexing can affect unrelated entity changes; add regression
  coverage before changing the index/query path.
- Existing typecheck/test failures are documented in
  `docs/architecture/validation.md`; distinguish them from new failures.

## Ownership

- `lib/db/migrations/index.ts`
- `lib/db/migrate.ts`
- `lib/db/migrations/runtime.test.ts`
- `lib/db/sqliteRuntime.test.ts`
- `convex/finance/migrations.test.ts`
- `convex/tests/finance.sinkingFundsRuntime.test.ts`
- `convex/tests/sync.sinkingFundsRuntime.test.ts`
- `convex/sync/getChangesSince.ts`
- `docs/tasks/finance-sinking-funds-persistence-runtime.md`
- `docs/tasks/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/tasks/INDEX.md`
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime.md`
- `docs/designs/finance-sinking-funds-persistence-runtime.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-2.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`

## Validation

- `npm run test -- --run lib/db/migrations/runtime.test.ts lib/db/sqliteRuntime.test.ts convex/finance/migrations.test.ts convex/tests/finance.sinkingFundsRuntime.test.ts convex/tests/sync.sinkingFundsRuntime.test.ts`
- `npx convex codegen` after any Convex source change.
- `npx tsc --noEmit`
- `npm run lint`
- `npm run check-sync`
- `git diff --check`
- Run the relevant full command from `docs/architecture/validation.md` (`npm run test`)
  and separate documented baseline failures from regressions.

## Handoff

Designer decisions are durable in `docs/designs/finance-sinking-funds-persistence-runtime.md`.
Builder may modify only this Ownership list, never stages or commits, and must
report exact files, deviations, and self-check results.
