# Plan: finance-sinking-funds-math-timeline

status: done
complexity: high
needsDesign: no
summary: Bound attempt-1 review rework to the reviewed math defects: correct semi-annual recurrence anchoring, aggregate timeline months and duplicate funding, repair aggregate coverage typing, and add regression coverage for the explicitly missing edge cases. Preserve the existing pure API and design semantics; do not broaden into Wealth UI, persistence, sync, or the deferred runtime task.

## Rework scope

1. Fix `getSinkingFundOccurrences` so semi-annual schedules never emit a
   pre-due occurrence, include the due month and later six-month occurrences
   across year boundaries, and deduplicate month keys within the requested
   range. Keep annual and due-date behavior unchanged unless required by a
   regression test.
2. Rewrite timeline accumulation around one canonical month-key map. Emit one
   sorted entry per month from January through the requested due month, merge
   all active funds and duplicate funding records into that entry, and preserve
   required/funded/remaining/past-due semantics without losing later funds.
3. Correct `calculateAggregateCoverage` to normalize reservation inputs before
   the numeric coverage calculation, retaining the existing gross/net model
   and controlled coverage states. Do not change public behavior beyond the
   design contract or introduce casts that hide invalid input.
4. Add focused regression tests for the three failed cases plus strict invalid
   month/date boundaries, zero and non-finite amounts, past-due and archived
   inputs, due-date quota behavior, duplicate timeline/funding inputs,
   rollover/catch-up, insufficient/zero coverage, and cross-year recurrence.

## Risks and constraints

- Use integer calendar month arithmetic and strict boundary validation; never
  parse ISO values through local-time `Date` behavior.
- Do not silently alter the reviewed interfaces, rollover/catch-up opt-in
  semantics, archived-record handling, or gross-versus-net distinction.
- Only the three source Ownership files may be implemented. Preserve all
  unrelated dirty baseline files and do not edit UI, persistence, sync, or the
  deferred `finance-sinking-funds-persistence-runtime-v2` task.

## Ownership

- `lib/finance/sinkingFundMath.ts`
- `lib/finance/sinkingFundMath.test.ts`
- `lib/types/finance.ts`

## Validation

- Run the focused math suite and the repository-approved typecheck, lint, and
  domain checks; run `git diff --check`.
- Verify the focused suite passes, the math module typechecks without a local
  aggregate-coverage error, and pure imports remain free of SQLite, Convex,
  hooks, UI, dates, and network dependencies.
- Verify every changed implementation path is in Ownership and that unrelated
  dirty baseline files remain untouched; independent REVIEW runs once after
  BUILD.
