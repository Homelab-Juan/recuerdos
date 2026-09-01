# Plan: finance-sinking-funds-math-timeline-v3

status: done
complexity: high
needsDesign: no
summary: Complete the approved, narrowly scoped v3 rework of the pure sinking-fund math boundary. Fix the stale due-month assertion, finish exported boundary documentation, make malformed selected-month options non-throwing, and correct recurrence dueMonth metadata. Preserve timezone-independent calendar arithmetic, the reviewed gross/net model, and the existing public API. Do not broaden into UI, persistence, sync, Convex, SQLite, or deferred runtime work.

## Implementation plan

1. Inspect the existing pure math implementation, tests, and reviewed design contract before editing. Preserve the pure import boundary and timezone-independent month arithmetic.
2. Update the stale duplicate timeline assertion so it checks the actual due-month entry in the canonical January-through-requested-month timeline; do not weaken the behavior under test.
3. Complete JSDoc documentation at every exported math API boundary, covering malformed records and keys, inactive or archived funds, and non-finite or non-positive amounts and balances, while documenting stable non-throwing normalization.
4. Normalize null or malformed selected-month options defensively in `calculateSelectedMonthFunding`, preserving the existing pure API, default behavior, and stable zero normalization for invalid values.
5. Ensure occurrence metadata sets `dueMonth` only when the occurrence is in the fund's actual due month; annual and semi-annual later recurrences must report `false`.
6. Add focused regression coverage for the four v3 fixes, including malformed options, exported boundary behavior, canonical due-month timeline selection, and later recurrence metadata. Keep all existing reviewed coverage intact.
7. Run the validation commands below and verify that only Ownership files are changed; do not stage or commit.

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

- Run `npx vitest run lib/finance/sinkingFundMath.test.ts`.
- Run the repository-approved typecheck, lint, and relevant domain checks.
- Run `git diff --check`.
- Verify pure imports, dueMonth metadata, malformed-option non-throwing behavior, complete public boundary documentation, exact Ownership scope, and preservation of unrelated dirty baseline files.

## Risks

- Changing recurrence metadata or timeline assertions could mask a behavioral regression; retain explicit annual and semi-annual cross-year assertions.
- Defensive option normalization must not alter valid rollover, catch-up, or selected-month results.
- Existing unrelated dirty files and the original, v2, and deferred task records must remain untouched.
