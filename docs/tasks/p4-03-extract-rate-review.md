# Task: p4-03 — Extract rate review logic from loanRepository.ts

## Status
pending

## Scope
Extract rate review functions from `loanRepository.ts` into `lib/repositories/finance/loanRateReview.ts`. After this, `loanRepository.ts` should be a thin barrel re-exporting from `loanCrud.ts`, `loanAmortization.ts`, and `loanRateReview.ts`.

## Preconditions
- p4-02 must be `done`

## Steps
1. Identify rate review functions.
2. Create `loanRateReview.ts`.
3. Convert `loanRepository.ts` into a re-export barrel.
4. Run tests.

## Verification
- `loanRateReview.ts` exists
- `loanRepository.ts` is <300 lines (re-export barrel)
- Tests pass

## Done when
- Rate review is isolated
- `loanRepository.ts` is a thin barrel
- Tests pass (same baseline)
