# ABANDONED — finance-sinking-funds-persistence-runtime — runtime persistence and sync behavior

workstream: wealth
complexity: high
design: not-started
build: done
review: FAIL (attempt 2; 2 major, 2 minor)
verification: pending
next: human decision on further runtime harness work
auto-continue: no

Status: abandoned
Blocker: Review attempt 2 still has two major findings: SQLite does not execute the ordered migration/runtime CRUD path, and Convex coverage does not prove public CRUD, serialization round trips, or retry/tombstone idempotence; the attempt cap is exhausted.
Unblocker: Human decision on whether to authorize further scoped native SQLite and real Convex runtime harness work.
Dependencies: `finance-sinking-funds-persistence-integrity` committed at
`0aac2fb9`; existing uncommitted UI/math baseline must be preserved.
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Designer (if required) → Builder → independent Reviewer

## Goal

Validate and, only where required, repair the runtime behavior of the sinking-
fund persistence boundary. This follow-up covers migration execution, SQLite
runtime behavior, and Convex persistence/sync behavior only. It does not
rework UI, hooks, quota math, timeline semantics, or presentation behavior.

## Scope constraints

- Treat `0aac2fb9` as the persistence implementation baseline and verify its
  behavior through the real migration/SQLite and Convex test harnesses.
- Preserve the existing uncommitted annual-provisions UI/math baseline; do not
  reset, reformat, or reconcile unrelated dirty files.
- Keep runtime coverage focused on migration application/idempotence, SQLite
  persistence and duplicate constraints, and Convex pull/push round trips,
  ownership, deletion, and retry behavior.
- Do not target production Convex, deploy, or change unrelated finance runtime.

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
- `docs/tasks/INDEX.md`
- `docs/orchestration/plans/finance-sinking-funds-persistence-runtime.md`
- `docs/designs/finance-sinking-funds-persistence-runtime.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-1.md`
- `docs/reviews/finance-sinking-funds-persistence-runtime-review-2.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`

## Acceptance criteria

- The migration can be applied against a representative existing SQLite
  database, including duplicate legacy funding rows, without data loss beyond
  the specified deterministic deduplication; rerunning it is safe.
- SQLite runtime tests exercise initialization, migration completion, sinking-
  fund CRUD, funding uniqueness, archive/delete behavior, and persisted values
  using the project's supported test harness or a documented source-contract
  substitute when native SQLite is unavailable.
- Convex runtime tests exercise authenticated sinking-fund and funding
  persistence, pull/push serialization, ownership isolation, deletion/tombstone
  handling, and retry/idempotence against `convex-test`.
- Any implementation change remains within this Ownership list and preserves
  the committed persistence interfaces and the uncommitted UI/math baseline.
- Focused runtime tests, required Convex code generation, typecheck/lint/sync
  checks, and `git diff --check` are recorded with documented pre-existing
  failures separated from regressions.

## Validation

- Run the focused SQLite/migration and Convex runtime tests, then the relevant
  full test command from `docs/architecture/validation.md`.
- After any Convex source change, run `npx convex codegen`; never use
  `npx convex run --prod` or deploy.
- Run `npx tsc --noEmit`, `npm run lint`, `npm run check-sync`, and
  `git diff --check`; verify the final diff contains only Ownership files or
  the preserved unrelated dirty baseline.

This task is one independently reviewed commit after the persistence task and
must not absorb the UI/math work already present in the working tree. Builder
never stages or commits.
