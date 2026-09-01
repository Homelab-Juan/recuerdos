# ABANDONED — finance-sinking-funds-math-timeline-v2 — scoped math rework

workstream: wealth
complexity: high
design: done
build: done
review: FAIL (attempt 1; 1 major, 3 minor)
verification: pending
next: human decision required after major v2 review failure
auto-continue: no

Status: abandoned
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Builder → independent Reviewer
Dependencies: the prior math implementation and reviewed design remain the
starting point. The deferred `finance-sinking-funds-persistence-runtime-v2`
task is not a dependency and must not be reopened or modified.

## Goal

Complete the narrowly scoped math rework approved after the exhausted
attempt-2 FAIL. Preserve the pure sinking-fund API and the existing reviewed
gross/net model while making the owned focused suite green and closing the
documented contract and coverage gaps.

Prior evidence:

- `docs/reviews/finance-sinking-funds-math-timeline-review.md` records the
  attempt-1 FAIL and the original implementation defects.
- `docs/reviews/finance-sinking-funds-math-timeline-review-2.md` records the
  attempt-2 FAIL (1 major, 2 minor), including the red focused suite, unclear
  rollover/catch-up expectations, incomplete edge assertions, and incomplete
  exported invalid-input documentation.
- `docs/designs/finance-sinking-funds-math-timeline.md` is the reviewed design
  contract; `docs/orchestration/plans/finance-sinking-funds-math-timeline.md`
  records the prior rework scope.

## Bound fixes

1. Make `npx vitest run lib/finance/sinkingFundMath.test.ts` green without
   weakening assertions or changing unrelated application behavior.
2. Clarify and consistently test the rollover/catch-up contract: both are
   explicit inputs, are reported separately, are not counted twice, and do not
   silently rewrite historical funding. Update implementation/types only as
   needed to make that contract explicit.
3. Complete regression coverage for due-date quota and recurrence, strict
   invalid month/date boundaries, zero/negative/non-finite amounts and
   balances, past-due and archived records, duplicate funding/timeline inputs,
   cross-year recurrence, progress, and aggregate gross/net coverage.
4. Add exported boundary documentation for every public math API describing
   non-throwing handling of malformed records, invalid keys, inactive or
   archived funds, and non-finite or non-positive values.

Do not broaden into UI, persistence, sync, Convex, SQLite, or the deferred
runtime task. Preserve timezone-independent calendar arithmetic and pure
imports.

## Ownership

- `lib/finance/sinkingFundMath.ts`
- `lib/finance/sinkingFundMath.test.ts`
- `lib/types/finance.ts`
- `docs/tasks/finance-sinking-funds-math-timeline-v2.md`
- `docs/orchestration/plans/finance-sinking-funds-math-timeline-v2.md`
- `docs/designs/finance-sinking-funds-math-timeline-v2.md`
- `docs/reviews/finance-sinking-funds-math-timeline-v2-review-1.md`
- `docs/tasks/INDEX.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`
- `docs/orchestration/state.json`

## Validation

- Run the focused math suite and repository-approved typecheck, lint, and
  domain checks; run `git diff --check`.
- Verify pure imports and exact ownership; preserve all unrelated dirty
  baseline files. Builder never stages or commits.
