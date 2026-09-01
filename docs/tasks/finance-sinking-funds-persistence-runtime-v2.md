# ABANDONED — finance-sinking-funds-persistence-runtime-v2 — executable runtime evidence

workstream: wealth
complexity: high
design: done
build: done
review: FAIL
verification: pending
next: deferred by human decision; retain the runtime evidence blocker for a future explicitly scoped task
auto-continue: no

Status: abandoned
Blocker: Major review failure: strict cursor regression, unsupported host sqlite3/reopen gap, and missing complete Convex CRUD/serialization/retry/tombstone coverage.
Decision: Human decision: defer/ignore runtime coverage for now; retain the blocker and do not authorize another runtime task in this activation.
Unblocker: Future explicit authorization of a newly scoped supported SQLite runtime/reopen and authenticated Convex persistence evidence task; auto-continue is disabled.
Dependencies: `finance-sinking-funds-persistence-runtime` (blocked after attempt 2); `finance-sinking-funds-persistence-integrity` committed at `0aac2fb9`.
Baseline: preserve the uncommitted UI/math baseline and all existing runtime changes in the working tree.
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Designer → Builder → independent Reviewer

## Contract

This is a newly scoped task authorized after the exhausted attempt-2 review. It
is not an attempt-3 continuation. Its purpose is to produce executable evidence
for, and repair only when demonstrated necessary, the sinking-fund persistence
runtime. It covers SQLite migration/runtime persistence and Convex persistence
and sync only; it does not rework UI, hooks, quota math, timeline semantics, or
presentation behavior.

## Required evidence and repair scope

- Execute the ordered migration chain against a representative legacy SQLite
  database, including duplicate funding rows; prove deterministic retention,
  schema/index completion, rerun idempotence, and persisted row state.
- Exercise supported SQLite runtime initialization and application-level
  sinking-fund and funding CRUD, uniqueness, archive/delete behavior, reopen or
  reinitialize persistence, and persisted values. If native runtime is
  unavailable, document and implement a project-supported source-contract
  substitute that still proves ordering, idempotence, and values.
- Exercise the public authenticated Convex persistence boundary for both
  sinking-fund tables, with complete create/read/update/delete funding CRUD and
  complete serialized push/pull round trips (including all persisted fields and
  timestamps), ownership isolation, and deletion/tombstone behavior.
- Prove retry idempotence after interrupted/repeated push operations, including
  complete persisted values, updated timestamps, and repeated tombstone
  application; no assertion may rely only on an accepted ID.
- Prove pull cursor equality/exclusion: records with `updatedAt === since` are
  excluded, records after the cursor are included, and owned records before the
  cursor do not leak; assert serialized payload shape for both sinking-fund
  tables.
- Repair implementation only within the Ownership list and only where the
  executable evidence demonstrates a defect. Preserve established interfaces,
  the `0aac2fb9` persistence baseline, unrelated runtime behavior, and the
  uncommitted UI/math baseline.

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
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime.md`
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/designs/finance-sinking-funds-persistence-runtime.md`
- `docs/designs/finance-sinking-funds-persistence-runtime-v2.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-v2-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-2.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`

## Validation

- Run focused ordered-migration, SQLite runtime, finance Convex, and sync
  Convex tests, including the executable fixtures named above.
- After any Convex source change run `npx convex codegen`; never deploy or use
  `npx convex run --prod`.
- Run `npx tsc --noEmit`, `npm run lint`, `npm run check-sync`, the relevant
  full test command from `docs/architecture/validation.md`, and
  `git diff --check`; separate documented baseline failures from regressions.
- Verify the final diff contains only Ownership files plus preserved baseline
  dirty files. Builder never stages or commits.
