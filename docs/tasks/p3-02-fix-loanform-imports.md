# Task: p3-02 — Fix LoanFormModal and useLoanForm convex/ imports

## Status
pending

## Scope
Remove 3 files' direct imports from `convex/` in the finance domain:
- `domains/finance/components/forms/LoanFormModal.tsx` lines 22-23: `dayDiff` from `convex/shared/dateUtils`, `frenchInstallment`/`proratedFirstInstallment` from `convex/finance/loanMath`
- `domains/finance/hooks/useLoanForm.ts` line 8: `isSamePaymentDay` from `convex/finance/loanMath`

Note: `convex/finance/loanMath.ts` already re-exports from `lib/repositories/finance/loanMath.ts` — so the frontend just needs to import from the lib/ source directly.

For `dayDiff`: add it to `shared/utils/dateUtils.ts` (which already exists but lacks `dayDiff`), then update the import.

## Preconditions
- p3-01 must be `done` (not required functionally, but per spec: one task at a time, P3 tasks in sequence)

## Steps
1. Read `convex/shared/dateUtils.ts` and `shared/utils/dateUtils.ts` to confirm function signatures match.
2. Add `dayDiff` function to `shared/utils/dateUtils.ts`. The implementation from `convex/shared/dateUtils.ts` (lines ~60-65) is a pure day-key arithmetic function with no deps.
3. In `domains/finance/components/forms/LoanFormModal.tsx`:
   - Change line 22 from `import { dayDiff } from '../../../../convex/shared/dateUtils'` to `import { dayDiff } from '@/shared/utils/dateUtils'`
   - Change line 23 from `import { frenchInstallment, proratedFirstInstallment } from '../../../../convex/finance/loanMath'` to `import { frenchInstallment, proratedFirstInstallment } from '@/lib/repositories/finance/loanMath'`
4. In `domains/finance/hooks/useLoanForm.ts`:
   - Change line 8 from `import { isSamePaymentDay } from '@/convex/finance/loanMath'` to `import { isSamePaymentDay } from '@/lib/repositories/finance/loanMath'`
5. Run `npm run test` to verify no regressions.

## Verification
- `grep -rn "from.*convex/" domains/finance/components/forms/LoanFormModal.tsx` returns 0 results (the `Id` type import from `convex/_generated/dataModel` is acceptable — it's a generated type, not a utility)
- `grep -rn "from.*convex/" domains/finance/hooks/useLoanForm.ts` returns 0 results
- `npm run test` shows same baseline failures only

## Done when
- No `convex/` imports remain in `LoanFormModal.tsx` (except the `Id` type from `_generated`)
- No `convex/` imports remain in `useLoanForm.ts`
- `dayDiff` is exported from `shared/utils/dateUtils.ts`
- All tests pass (same baseline failures only)
