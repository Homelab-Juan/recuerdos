verdict: FAIL
major: 4
minor: 1
attempt: 1

# Review findings

1. **Major — focused validation fails (3/5 tests).** `npx vitest run lib/finance/sinkingFundMath.test.ts` failed the semi-annual recurrence, duplicate-funding timeline, and rollover/catch-up cases. This alone prevents acceptance and commit.

2. **Major — semi-annual recurrence emits an occurrence before the due month.** `getSinkingFundOccurrences` computes `n = ceil((start - first) / step)` and permits negative `n`; for due month `2026-11`, range `2026-01..2027-12` returns `2026-05, 2026-11, 2027-05, 2027-11`. The design explicitly requires due month plus six-calendar-month recurrences, and its example requires `2026-11, 2027-05, 2027-11`.

3. **Major — timeline aggregation creates duplicate month entries and loses funding.** `buildSinkingFundTimeline` appends January–due-month entries once per fund, then uses `find` against the first matching entry. With two funds sharing a due month, later fund occurrences do not aggregate into the same canonical month entry; the focused test consequently observes a zero-required/zero-funded first entry instead of `100/75/25`. This violates sorted one-entry-per-month aggregation, duplicate fund handling, and funded/remaining invariants.

4. **Major — implementation does not typecheck its own aggregate API.** `calculateAggregateCoverage` passes the union `number | { required: number }` to `positive`, causing TS2345/TS2365 in `lib/finance/sinkingFundMath.ts:114`. The repository typecheck also reports the new WealthScreen consumer shape mismatch, but the math module's own error is directly attributable to this task.

5. **Minor — tests do not cover the required edge surface.** The added suite has only five tests and omits explicit invalid dates/month boundaries, zero/non-finite amounts, past-due timeline behavior, due-date recurrence quotas, explicit duplicate timeline inputs, archived historical funding, insufficient/zero coverage, and invalid funding records. The missing cases make the semantic regressions above easy to miss.

# Evidence and acceptance review

- Reviewed task, plan, design, implementation, tests, and `docs/architecture/validation.md`.
- Pure-import inspection: `sinkingFundMath.ts` imports only the finance type; no SQLite, Convex, hooks, UI, or network imports found.
- Approved focused validation was run exactly once as one command sequence: focused Vitest, `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and `git diff --check`.
- Focused Vitest: 2 passed, 3 failed. Lint and domain checks passed; `git diff --check` produced no output. Typecheck reports pre-existing repository errors plus the task-local aggregate error and WealthScreen timeline type mismatch.
- Scope review: implementation changes examined are in the plan Ownership paths; unrelated dirty files were preserved and not staged or committed.
- Result: cadence, timeline aggregation, rollover/catch-up behavior, validation completeness, and type safety are not acceptable for PASS or PASS_WITH_COMMENTS.
