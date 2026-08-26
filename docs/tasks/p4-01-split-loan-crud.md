# Task: p4-01 — Split loan CRUD from loanRepository.ts

## Status
pending

## Scope
Extract the core CRUD operations (list, getById, create, update, softDelete) from `lib/repositories/finance/loanRepository.ts` (1,938 lines) into `lib/repositories/finance/loanCrud.ts`. Keep the lifecycle logic (amortization, rate review, balance adjustments) in the original file for now.

## Preconditions
- risk-03 (loanRepository tests) must be `done` — safety net must be in place first
- p3-01 and p3-02 must be `done`

## Steps
1. Read `loanRepository.ts` and identify CRUD functions vs lifecycle functions.
2. Create `loanCrud.ts` with list, getById, create, update, softDelete.
3. Update `loanRepository.ts` to import from `./loanCrud` and re-export.
4. Update `lib/repositories/index.ts` barrel if needed.
5. Run tests.

## Verification
- `loanCrud.ts` exists with CRUD operations
- `loanRepository.ts` is shorter (target: ~1200 lines)
- All CRUD operations still accessible via `loanRepository.*`
- Tests pass

## Done when
- CRUD is in `loanCrud.ts`
- `loanRepository.ts` retains lifecycle logic only
- Tests pass (same baseline)
