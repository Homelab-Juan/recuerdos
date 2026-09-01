# ABANDONED — finance-sinking-funds-math-timeline-v3 — scoped math rework

workstream: wealth
complexity: high
design: done
build: done
review: PASS
verification: blocked
next: orchestrator staging capability required
auto-continue: no

Status: abandoned
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Builder → independent Reviewer
Dependencies: preserve the pure math implementation and reviewed design as the
starting point. The original `finance-sinking-funds-math-timeline` task and v2
task remain blocked historical records. Do not reopen or modify the deferred
`finance-sinking-funds-persistence-runtime-v2` task.

Unblocker: runtime capability authorization: stage_owned_path/commit_owned rejects current agent identity

## Goal

Complete the human-approved, narrowly scoped v3 math rework after the v2
attempt-1 FAIL. Preserve timezone-independent calendar arithmetic, pure
imports, the reviewed gross/net model, and the existing public sinking-fund
scope while resolving only the documented review gaps.

## Prior review evidence

- `docs/reviews/finance-sinking-funds-math-timeline-v2-review-1.md` records the
  v2 FAIL: one stale duplicate-timeline assertion remained red, exported
  boundary documentation was incomplete, malformed selected-month options
  could throw, and later recurrence metadata incorrectly marked every
  occurrence as due.
- `docs/reviews/finance-sinking-funds-math-timeline-review-2.md` and
  `docs/reviews/finance-sinking-funds-math-timeline-review.md` preserve the
  original task's prior failure evidence.
- `docs/designs/finance-sinking-funds-math-timeline.md` is the reviewed pure
  math contract; the deferred runtime work is unrelated.

## Bound fixes

1. Correct the stale duplicate funding/timeline assertion to target the actual
   due-month entry in the canonical January-through-requested-month timeline;
   do not weaken the assertion or change unrelated behavior.
2. Complete exported boundary documentation for every public math API,
   including malformed records and keys, inactive or archived funds, and
   non-finite or non-positive amounts and balances.
3. Make null or malformed selected-month options non-throwing while preserving
   the existing pure API and stable normalization behavior.
4. Set `dueMonth` metadata true only for an occurrence in the fund's actual due
   month; later annual or semi-annual recurrences must be false.

Do not broaden into UI, persistence, sync, Convex, SQLite, runtime harnesses,
or any deferred task. Preserve the pure scope.

## Ownership

- `lib/finance/sinkingFundMath.ts`
- `lib/finance/sinkingFundMath.test.ts`
- `lib/types/finance.ts`
- `docs/tasks/finance-sinking-funds-math-timeline-v3.md`
- `docs/orchestration/plans/finance-sinking-funds-math-timeline-v3.md`
- `docs/reviews/finance-sinking-funds-math-timeline-v3-review-1.md`
- `docs/tasks/INDEX.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`
- `docs/orchestration/state.json`

## Validation

- Run the focused math suite and repository-approved typecheck, lint, and
  domain checks; run `git diff --check`.
- Verify pure imports, due-month metadata, malformed-option non-throwing
  behavior, complete public boundary docs, exact ownership, and preservation
  of all unrelated dirty baseline files. Builder never stages or commits.
