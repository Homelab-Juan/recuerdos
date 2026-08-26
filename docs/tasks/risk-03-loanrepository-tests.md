# Task: risk-03 — Add tests for loanRepository

## Status
pending

## Scope
Add unit tests for the `loanRepository` module in `lib/repositories/finance/loanRepository.test.ts`. This is the safety net that must be in place before Priority 4 splits the file. Focus on the most critical paths: create, update, delete lifecycle, and amortization schedule computation.

## Preconditions
- None (should run before Priority 4)

## Steps
1. Read `loanRepository.ts` to understand the public API.
2. Read existing test patterns in `lib/repositories/finance/` (e.g., `loanLifecycle.test.ts`, `loanLifecycleDelete.test.ts`).
3. Create `lib/repositories/finance/loanRepository.test.ts` with tests covering:
   - `loanRepository.create()` — basic creation, auto-linking to recurring
   - `loanRepository.update()` — balance recalculation
   - `loanRepository.softDelete()` — cascade behavior
   - `loanRepository.list()` — basic listing
4. Mock the DB driver following the existing pattern.
5. Run `npm run test -- lib/repositories/finance/loanRepository.test.ts`.

## Verification
- `lib/repositories/finance/loanRepository.test.ts` exists
- At least 5 test cases covering CRUD + lifecycle
- Tests pass

## Done when
- Test file exists with meaningful coverage of loan CRUD
- Tests pass
