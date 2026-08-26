# Task: p4-02 — Extract amortization logic from loanRepository.ts

## Status
pending

## Scope
Extract amortization-related functions (schedule computation, payment recording, balance adjustment) from `loanRepository.ts` into `lib/repositories/finance/loanAmortization.ts`.

## Preconditions
- p4-01 must be `done`

## Steps
1. Identify amortization functions in `loanRepository.ts`.
2. Create `loanAmortization.ts`.
3. Update `loanRepository.ts` to import and re-export.
4. Run tests.

## Verification
- `loanAmortization.ts` exists
- `loanRepository.ts` is shorter (target: ~800 lines)
- Tests pass

## Done when
- Amortization logic is isolated
- Tests pass (same baseline)
