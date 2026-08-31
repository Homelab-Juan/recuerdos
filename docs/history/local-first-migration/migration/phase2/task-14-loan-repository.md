# Task 14 — Create loan repository (incl. rate periods + amortization events)

## Goal
Create `lib/repositories/finance/loanRepository.ts` with full CRUD for loans + rate periods + amortization events. Extract pure math functions from `convex/finance/loanMath.ts` into a shared file.

## Context
- Loans are complex: create requires computing installments, creating rate periods, linking to accounts
- The Convex backend has `convex/finance/loanMath.ts` with pure math functions like `frenchInstallment`, `proratedFirstInstallment`, `computeInterestBreakdown` — these have zero Convex dependencies and can be extracted to `lib/`
- Drizzle tables `financeLoans`, `financeLoanRatePeriods`, `financeLoanAmortizationEvents` exist (after Task 12)
- Study `accountRepository.ts` for the CRUD pattern

## Steps

**Step 1:** Read `convex/finance/loanMath.ts` fully. Identify all pure functions that have no Convex dependencies (no `ctx`, no `v.`, no auth). Extract them into `lib/repositories/finance/loanMath.ts`.

**Step 2:** Create `lib/repositories/finance/loanMath.ts` with extracted pure functions:
- `frenchInstallment(principal: number, monthlyRate: number, termMonths: number): number`
- `proratedFirstInstallment(principal: number, annualRate: number, startDate: string, paymentDay: number): number`
- `resolveFirstInstallment(...)`
- `applyAmortization(...)`
- `findActiveTranche(...)`
- `computeInterestBreakdown(...)`
- `mergeRealAndExpectedPayments(...)`

**Step 3:** Create `lib/repositories/finance/loanRepository.ts`:

Methods:
- `list(userId)` — non-deleted loans
- `getById(id: LoanId)` — single loan
- `create(data)` — computes first installment via loanMath, generates UUID, inserts loan + initial rate period, enqueues
- `update(id: LoanId, patch)` — updates loan fields, enqueues
- `softDelete(id: LoanId)` — marks deleted, enqueues
- `listRatePeriods(loanId: LoanId)` — rate periods for a loan
- `addRatePeriod(loanId: LoanId, data)` — insert rate period, enqueues
- `listAmortizationEvents(loanId: LoanId)` — amortization events
- `createAmortizationEvent(data)` — insert, enqueues

**Step 4:** Update `lib/repositories/index.ts`

## Files to create
- `lib/repositories/finance/loanRepository.ts`
- `lib/repositories/finance/loanMath.ts` (extracted from Convex)

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- Pure math functions extracted successfully with zero Convex dependencies
- Loan creates write to SQLite + sync_queue
- Original `convex/finance/loanMath.ts` imports from the new `lib/` location (re-export or re-import) — the Convex file should be updated to import from `@/lib/repositories/finance/loanMath` to avoid code duplication
