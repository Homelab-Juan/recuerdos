# P3 Refactor Review — p3-01 move budgetMath

Reviewer: independent (mimo-v2.5-free)
Date: 2026-08-27
Commit: `74e8d14`

---

## Verdict: accept

### Behavior match: ✅
`lib/finance/budgetMath.ts` is a verbatim 112-line copy of the original
`convex/finance/budgetMath.ts`. All three exported functions (`getMonthlyAmount`,
`expectedOccurrencesInMonth`, `isBudgetedTransaction`) and the `RecurringFrequency` type are
identical. The re-export shim in `convex/finance/budgetMath.ts` preserves the same export
surface so all Convex consumers (`budgetTree.ts`, `transactionHelpers.ts`, `index.ts`,
`budgetMath.test.ts`, `getMonthlyAmount.test.ts`) resolve correctly through the shim.
`budgetEngine.ts` imports now resolve to the canonical `lib/finance/budgetMath`.
No behavioral change.

### Scope creep: ✅
Only the 3 files from the task spec were touched:
- `lib/finance/budgetMath.ts` (created — verbatim copy)
- `convex/finance/budgetMath.ts` (replaced with 2-line re-export shim)
- `lib/repositories/finance/budgetEngine.ts` (import paths updated + 1 comment)

### Rule violations: ✅
None. This is a strangler-fig P3 task — the canonical code now lives in
`lib/` and a thin re-export shim in `convex/` maintains backward compatibility for
Convex-side consumers. The shim will be removed when all Convex consumers are migrated off.

### Import boundaries: ✅
`grep -rn "convex/finance/budgetMath" lib/` returns 0 results — the
lib/→convex/ import is fully eliminated for this module.

### Deviation: non-blocking
Task spec Step 2 showed `@/lib/finance/budgetMath` for the re-export paths, but the Convex
bundler cannot resolve `@/` aliases outside the `convex/` directory. Implementation correctly
used relative paths `../../lib/finance/budgetMath` instead. Verified by `npx convex codegen`
passing after the fix.

### Test status
3 failed files / 5 failed tests — matches baseline exactly. No regressions.
