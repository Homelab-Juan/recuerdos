# Phase C Final Baseline

Measured on the final Phase C tree after Scopes 1-7 and Scope 8 audit
coverage additions.

- Date: 2026-09-04
- Commit base: `005edcc6` (current worktree also contains the accepted Scope 7
  changes and the two Scope 8 test additions)
- Documented Phase C baseline: `npx tsc --noEmit` passes with 0 errors; the
  full suite has 15 known pre-existing failures listed below. These are not
  Phase C regressions. Other pre-existing unrelated failures are tracked in
  the same list; in particular, `HomeScreen` and `useFinanceScreenData` are
  separate failures, not one diagnostic issue.

## TypeScript

Command: `npx tsc --noEmit`

- Result: **pass**
- Exact count: **0 errors**

## Tests

Command: `npm run test`

- Result: fail with only the known documented set
- Tests: **1,675 passed, 16 failed** (1,691 total)
- Test files: **182 passed, 11 failed** (193 total)
- Stable known failures (15):
  - `convex/tests/transactionTime.test.ts` — `finance_transactions.transactionTime`
  - `domains/finance/screens/LoanDetailScreen.test.ts` — lower grid has exactly 6 stat cards
  - `domains/finance/hooks/postWriteReloads.test.ts` — 2 failures
  - `domains/finance/hooks/transactionInvalidationScopes.test.ts` — 2 failures
  - `domains/home/HomeScreen.test.ts` — source contract mismatch
  - `domains/finance/hooks/useFinanceScreenData.test.ts` — source contract mismatch
  - `domains/finance/hooks/useTransactions.test.ts` — 2 failures
  - `domains/workouts/components/DayStripDatePicker.test.ts` — initial positioning contract
  - `lib/db/schema/syncLogs.schema.test.ts` — 2 failures
  - `shared/ui/components/Skeleton.test.tsx` — 2 failures

- The rotating pre-existing failure in this run was
  `convex/tests/sync.getChangesSince.test.ts` — 1 timing failure. It is the
  documented 13/14 baseline rotator and may pass on a rerun.
- No Phase C test failure was observed; the final Phase C-targeted run passed
  **117 tests across 10 files**.

## Checks

- `npm run lint`: **pass** (exit 0)
- `npm run check-domains`: **pass** (exit 0)
- `npm run check-sync`: **pass** (exit 0)
- `npx convex codegen`: **pass** (dev-only); `convex/_generated` has **zero
  diff** after codegen

## Migration Integrity

- `m0000`-`m0017`: byte-identical to the pre-Phase-C `1f697edf` state
- Current extra entry: `m0018`, the authorized additive
  `0019_wealth_allocation_reserve_refs` migration with two nullable columns
- No orphaned `0016_sinking_funds` migration was added or changed
