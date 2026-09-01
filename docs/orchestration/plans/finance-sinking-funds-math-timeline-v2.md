# Plan: finance-sinking-funds-math-timeline-v2

status: done
complexity: high
needsDesign: no
summary: Deliver the approved, narrowly scoped v2 rework of the pure sinking-
fund math boundary. Make the focused suite green, clarify rollover/catch-up
semantics, close invalid-input and recurrence edge coverage, and preserve the
reviewed gross/net coverage model. Do not broaden into UI, persistence, sync,
Convex, SQLite, or the deferred runtime task.

## Implementation plan

1. Inspect the existing pure math API and the reviewed design contract before
   changing behavior. Keep calendar arithmetic timezone-independent and use
   strict ISO month/date validation at every exported boundary.
2. Correct monthly quota normalization for malformed dates, invalid quota
   modes, non-positive/non-finite targets, current due months, and past-due
   due dates. Preserve fixed annual and inclusive due-date quota semantics.
3. Correct recurrence expansion so annual and semi-annual occurrences are
   anchored at the fund due month, never manufacture a pre-due occurrence,
   cross year boundaries correctly, and emit each month key once per range.
4. Rework timeline aggregation around one canonical month-key map. Produce
   sorted January-through-requested-due-month entries, merge duplicate funds
   and funding records, ignore inactive/archived funds and malformed records,
   and calculate required, funded, remaining, occurrence count, and past-due
   values without double counting.
5. Keep rollover and catch-up explicit inputs to selected-month funding. Report
   them separately, add them once to funded capacity, and never rewrite or
   duplicate historical funding; ordinary quota calculation must not infer
   catch-up automatically.
6. Normalize progress and individual/aggregate coverage inputs before numeric
   calculation. Preserve gross reservations versus caller-provided net
   availability and the existing controlled coverage states.
7. Add or update focused regression tests for fixed and due-date quotas,
   strict month/date boundaries, zero/negative/non-finite values, current and
   past due dates, annual and cross-year recurrence, duplicate occurrences and
   funding, archived records, timeline ordering, rollover/catch-up, progress,
   and gross/net aggregate coverage.
8. Add exported boundary documentation for each public math API, documenting
   non-throwing behavior for malformed records, invalid keys, inactive or
   archived funds, and invalid amounts/balances.

## Invariants and risks

- Preserve the existing pure API and finance state unions; add no persistence
  models or unrelated application behavior.
- Invalid user data must yield stable empty/zero results and must not throw or
  inflate valid totals.
- Funding sums finite non-negative amounts by fund and month; duplicate input
  records are accepted and grouped canonically.
- Timeline required is occurrence quota total; funded includes matching valid
  records; remaining is `max(required - funded, 0)`; overfunding never rolls
  automatically.
- Rollover and catch-up are caller-provided capacity, reported independently,
  and counted exactly once.
- Aggregate coverage sums normalized reservations once, then delegates to the
  individual coverage rule; gross reservations must not be subtracted twice.
- Keep changes limited to the Ownership list and preserve all dirty baseline
  files. Do not edit the original blocked task or deferred runtime task.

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

- Run `npx vitest run lib/finance/sinkingFundMath.test.ts`.
- Run the repository-approved typecheck, lint, and relevant domain checks.
- Run `git diff --check`.
- Verify the math module imports only pure types/utilities and has no SQLite,
  Convex, repository, hook, UI, date-runtime, or network dependency.
- Verify changed paths are within Ownership and unrelated dirty baseline files
  remain untouched; Builder never stages or commits.
