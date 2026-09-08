# Task: p3-01 — Move budgetMath from convex/ to lib/finance/

## Status
pending

## Scope
Move `convex/finance/budgetMath.ts` (112 lines, pure functions, zero Convex deps) to `lib/finance/budgetMath.ts`. Update the single consumer (`lib/repositories/finance/budgetEngine.ts`) to import from the new location. Leave a re-export in `convex/finance/budgetMath.ts` so Convex functions that import from it continue to work.

## Preconditions
- None. This is the first task.

## Steps
1. Copy `convex/finance/budgetMath.ts` to `lib/finance/budgetMath.ts`.
2. Replace `convex/finance/budgetMath.ts` contents with re-exports from `@/lib/finance/budgetMath`:
   ```ts
   export { getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction } from '@/lib/finance/budgetMath'
   export type { RecurringFrequency } from '@/lib/finance/budgetMath'
   ```
3. In `lib/repositories/finance/budgetEngine.ts`, change lines 8-9 from:
   ```ts
   import type { RecurringFrequency } from '@/convex/finance/budgetMath'
   import { getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction } from '@/convex/finance/budgetMath'
   ```
   to:
   ```ts
   import type { RecurringFrequency } from '@/lib/finance/budgetMath'
   import { getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction } from '@/lib/finance/budgetMath'
   ```
4. Run `npx convex codegen` to verify no Convex type breakage.
5. Run `npm run test` to verify all tests pass.

## Verification
- `grep -rn "convex/finance/budgetMath" lib/` returns 0 results (no more convex/ imports in lib/)
- `npm run test` shows same 3 failed files / 5 failed tests as baseline (no regressions)

## Done when
- `lib/finance/budgetMath.ts` exists with the same exports as the original
- `convex/finance/budgetMath.ts` re-exports from the new location
- `lib/repositories/finance/budgetEngine.ts` imports from `@/lib/finance/budgetMath`
- All tests pass (same baseline failures only)
