# Review: p4-01 split loan CRUD

## Status
PASS_WITH_COMMENTS

## Summary
The uncommitted extraction preserves the five requested public CRUD operations through `loanRepository`, keeps lifecycle methods in `loanRepository.ts`, and passes all relevant loan tests. No application boundary violation was found. The full suite remains at the documented baseline of 5 failures in 3 files.

## Requirements Verification
- CRUD extraction: yes — `list`, `getById`, `create`, `update`, and `deleteLoan` are implemented in `loanCrud.ts`.
- Public compatibility: yes — `loanRepository` imports and exposes all five operations; `CreateLoanData` is re-exported.
- Delete API: yes — the existing `deleteLoan` name/lifecycle cascade is retained; no `softDelete` rename was introduced.
- Lifecycle retention: yes — amortization, rate-review, balance-adjustment, detail/status, and projection logic remain in `loanRepository.ts`.
- Helper ownership/cycles: yes — CRUD helpers are owned by `loanCrud.ts`; no loan CRUD import cycle or `lib/ -> convex/` / domain-internal boundary violation was found.
- Scope: application changes are limited to the requested repository split. Existing unrelated modifications to `docs/refactor-state.md` and `docs/reviews/p2-review.md` were present and are not attributed to this task.

## Code Quality Findings
- `loanRepository.ts` is reduced from 1,938 to 1,078 lines; `loanCrud.ts` contains the extracted implementation.
- Relevant tests: 4 files, 30 tests passed.
- Full `npm run test`: 140 passed files / 3 failed files, 1,362 passed tests / 5 failed tests. Failures match the documented baseline (`transactionTime`, `LoanDetailScreen`, and `useRecurringStatus`); no new task-related failure was observed.
- `git diff --check` passed.
- Typecheck/lint commands could not be completed in this review environment because the command permission policy rejected those invocations.

## Boundary Violations
- None found in repository or domain imports. The existing `lib/convex` infrastructure imports are expected architecture, not introduced by this task.

## Verdict
- Overall assessment: accept.
- Required changes: none.
- Recommended: run `npx tsc --noEmit` and `npm run lint` in the orchestrator environment before commit, then verify only the two intended repository files are staged.

### p4-01-split-loan-crud
- **Commit**: uncommitted working tree
- **Behavior match**: yes (relevant tests pass; full-suite failures match baseline)
- **Scope creep**: none in task files; unrelated pre-existing docs modifications are present
- **Rule violations**: none
- **Boundary violations**: none
- **Verdict**: accept

### p4-02-extract-amortization
- **Commit**: uncommitted working tree
- **Behavior match**: partial
- **Scope creep**: none in application files; only `loanRepository.ts` and new `loanAmortization.ts` are task changes (other docs changes are pre-existing/unrelated)
- **Rule violations**: public type compatibility gap: `LoanEffectiveBalance` was exported by `loanRepository.ts` before extraction but is not re-exported there now. The new module exports it, so consumers importing it from the repository path break.
- **Boundary violations**: none found; no repository-to-Convex imports and no loan module cycle found. Rate-review logic remains in `loanRepository.ts`; amortization uses rate-period data but does not move rate-review behavior.
- **Verdict**: flag-for-human

## Review: p4-02 extract amortization

### Verification
- Task scope: `loanAmortization.ts` was added and amortization events, detail/schedule computation, status listing, effective-balance computation, and year projection were moved. `loanRepository.ts` imports and exposes the moved repository methods.
- API compatibility: `listAmortizationEvents`, `createAmortizationEvent`, `getDetail`, `getStatusList`, `getYearProjection`, and `getListEffectiveBalances` remain on `loanRepository`; the object alias `listEffectiveBalances: getListEffectiveBalances` remains. `LoanStatusRow` is re-exported. However, the prior repository module export `LoanEffectiveBalance` is missing from `loanRepository.ts`; restore `export type { LoanEffectiveBalance } ...` (or equivalent) before accepting.
- Rate logic: `listRatePeriods`, `addRatePeriod`, and `applyRateReview` remain in `loanRepository.ts`; no rate-review code was moved.
- Cycles/import boundaries: no `loanRepository`/`loanAmortization` cycle found; no `lib/repositories` import from `convex/` found. Existing `lib/convex`/sync infrastructure imports are unrelated.
- Tests: targeted loan suite passed: 4 files, 30 tests. Full `npm run test` passed 140 files / 1,362 tests and retained the documented baseline of 3 failing files / 5 failures (`transactionTime`, `LoanDetailScreen`, `useRecurringStatus`).
- Checks: `git diff --check` passed. `npm run check-domains` and `npm run check-sync` were blocked by the environment command policy, not by source failures.

### Verdict
**FLAG_FOR_HUMAN** until the `LoanEffectiveBalance` repository-path type export is restored and targeted/full tests are rerun.

### p4-02-extract-amortization (final review)
- **Commit**: uncommitted working tree (blocker fix)
- **Behavior match**: yes — the amortization implementation in `loanAmortization.ts` matches the extracted pre-fix logic; the repository API remains wired to the same methods. Targeted loan tests pass (4 files, 30 tests).
- **Scope creep**: none in application code; task changes are `loanRepository.ts` plus `loanAmortization.ts`. Existing unrelated documentation modifications remain in the working tree.
- **Rule violations**: none found. The previous public type-export blocker is fixed: `loanRepository.ts` publicly re-exports `LoanEffectiveBalance` (and `LoanStatusRow`). Full `npm run test` reports 140 passed files / 1,362 passed tests and the documented baseline of 3 failing files / 5 failures.
- **Boundary violations**: none introduced; no `lib/repositories` → `convex/` imports, no domain-internal imports relevant to this change, and no loanRepository/loanAmortization import cycle.
- **Verdict**: accept

# Review: p4-02 extract amortization — final

## Status
PASS

## Summary
The blocker fix restores the `LoanEffectiveBalance` public type export from `loanRepository.ts`. The amortization extraction remains behaviorally exact based on the source diff, targeted tests pass, and the full suite is at the documented baseline.

## Requirements Verification
- `loanAmortization.ts` exists and contains the extracted amortization, detail/status, effective-balance, and projection logic: yes.
- `loanRepository.ts` is reduced to the expected thin integration surface while retaining the public object API: yes.
- `LoanEffectiveBalance` is publicly re-exported from `loanRepository.ts`: yes.
- Behavior/tests: targeted loan suite 30/30 passed; full suite 1,362 passed with the documented 5 baseline failures.
- Scope: no application scope creep found.

## Code Quality Findings
- No required changes.
- `git diff --check` passes.

## Boundary Violations
- None introduced. The loan modules have no circular import; repository and domain boundary checks found no task-related violations.

## Verdict
Accept. No blockers remain.

### p4-03-extract-rate-review
- **Commit**: uncommitted working tree
- **Behavior match**: yes — extracted rate logic matches the pre-extraction implementation.
- **Scope creep**: none in application code; unrelated docs changes were already present.
- **Rule violations**: none; repository barrel is 51 lines, preserves named exports, type exports, and `listEffectiveBalances` alias.
- **Boundary violations**: none; no repository-to-convex imports or cycles found.
- **Verdict**: accept

# Review: p4-03 extract rate review

## Status
PASS

## Summary
Rate-period and rate-review logic was extracted without behavioral or API regressions.

## Requirements Verification
- `loanRateReview.ts` exists and owns the rate mapper, listing, insertion, and review lifecycle: yes.
- `loanRepository.ts` is a 51-line thin barrel (<300 lines): yes.
- Named exports and object members remain compatible, including `listEffectiveBalances: getListEffectiveBalances`: yes.
- `LoanEffectiveBalance`, `LoanStatusRow`, and `CreateLoanData` remain exported: yes.
- No rate logic lost: validations, installment calculation, FK resolution, queueing, recurring update, notification dismissal, and sync push are retained.
- Targeted tests: 2 files / 17 tests passed. Full suite: 140 passed files / 1,362 passed tests; 3 files / 5 documented baseline failures only.
- `git diff --check`: passed.

## Code Quality Findings
- No required changes.

## Boundary Violations
- None found.

## Verdict
Accept. No blockers.
