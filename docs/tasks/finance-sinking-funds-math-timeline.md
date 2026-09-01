# ABANDONED — finance-sinking-funds-math-timeline — quota, recurrence, and coverage math

workstream: wealth
complexity: high
design: done
build: done
review: FAIL
verification: pending
next: human decision required after exhausted rework cap
auto-continue: no

Status: abandoned
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Designer (if required) → Builder → independent Reviewer
Dependencies: `finance-sinking-funds-persistence-integrity` committed and
reviewed; agreed annual-provisions domain inputs and the uncommitted baseline
reconciled without discarding unrelated changes. Runtime evidence task
`finance-sinking-funds-persistence-runtime-v2` is deferred and is not a
dependency for this planning activation.

## Goal

Provide pure, deterministic quota, timeline, progress, recurrence, and
coverage calculations that later UI code can consume without network or UI
dependencies.

## Ownership

- `lib/finance/sinkingFundMath.ts`
- `lib/finance/sinkingFundMath.test.ts`
- `lib/types/finance.ts`

## Acceptance criteria

- Fixed annual and semi-annual schedules, due-date schedules, inclusive months
  remaining, zero/invalid/past-due inputs, and month boundaries have explicit,
  documented deterministic behavior.
- Timeline represents provisions through the due month, emits correct annual
  and monthly totals, handles year-boundary semi-annual recurrence, and never
  double-counts occurrences.
- Rollover and catch-up semantics are implemented as specified by the contract,
  including funded, required, and remaining values for a selected month.
- Coverage compares savings balances against gross reservations and net
  reservations according to the agreed model, producing covered, partial, and
  uncovered states for individual and aggregate reserves.
- Pure functions remain free of SQLite, Convex, hooks, and UI imports.
- Tests cover all edge cases above plus archived records, partial funding,
  sufficient/insufficient balances, recurrence across years, and duplicate
  timeline inputs.

## Validation

- Run the focused math suite, typecheck, lint, and domain checks.
- Run `git diff --check` and inspect source imports for UI/network coupling.
- Verify the diff contains only Ownership files and that persistence interfaces
  match the reviewed first task.

This task is exactly one commit and requires independent review before Wealth
UI work begins. Builder never stages or commits.
