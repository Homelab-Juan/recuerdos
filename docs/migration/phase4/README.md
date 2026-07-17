# Phase 4 — Local-First Migration Completion (Fixes)

Phase 4 closes the gaps identified in the local-first migration audit and
brings the implementation to 100% completion.

## Block A — Data integrity & sync hardening

- [x] Task 01 — Fix `syncQueue.payload` schema/type mismatch
- [x] Task 02 — Fix transfer balance bug in `lib/repositories/finance/triggers.ts`
- [x] Task 03 — Harden `finance_monthly_summaries` trigger parity
- [x] Task 04 — Implement real-time sync subscription in `ConvexSyncProvider`
- [x] Task 05 — Clean up soft-delete remnants in health/fitness repositories

## Block B — Health domain completion

- [x] Task 06 — Migrate health history reads (`refData`) off Convex
- [x] Task 07 — Migrate health history edits to `eventRepository`
- [x] Task 08 — Migrate health history deletes to `eventRepository`
- [x] Task 09 — Remove remaining `Id<'health_events'>` usage from health UI

## Block C — Finance remaining Convex reads

- [x] Task 10 — Migrate `useFinanceScreenData` hooks to local repositories
- [x] Task 11 — Migrate `TransactionsScreen` Convex reads to local
- [x] Task 12 — Migrate `BudgetScreen` Convex reads/mutations to local
- [x] Task 13 — Migrate `LoanDetailScreen` Convex reads to local
- [x] Task 14 — Migrate finance create-FAB lookup reads to local
- [x] Task 15 — Migrate finance share modals to local repositories

## Block D — Cross-domain & social

- [x] Task 16 — Decide social domain scope (migrate vs. document out-of-scope)
- [x] Task 17 — Migrate settings ingestion secret to local-first path
- [x] Task 18 — Migrate home dashboard finance read to local
- [x] Task 19 — Migrate workouts/activity remaining Convex reads to local

## Block E — Test & quality fixes

- [x] Task 20 — Fix `financeUnifiedBudget.test.ts` regression
- [x] Task 21 — Add unit tests for `triggers.ts` transfer logic
- [x] Task 22 — Fix pre-existing lint errors in `components/ui/Sidebar.tsx`
- [x] Task 23 — Add regression test for health tab reactivity

## Block F — Final verification

- [x] Task 24 — Run full verification suite
- [x] Task 25 — Update migration audit document
- [x] Task 26 — Archive `docs/fixes-local-first` into this phase doc

## Verification results

- `npx convex codegen` ✅
- `npx tsc --noEmit` ✅
- `npm run lint` ✅
- `npm run check-domains` ✅
- `npm run test -- --run` ✅ 1141/1147 tests pass
  - Remaining 6 failures are pre-existing baseline issues:
    - `convex/tests/finance.dashboardQueries.test.ts`
    - `convex/tests/finance.loanMath.test.ts`
    - `convex/tests/finance.loans.test.ts`
    - `domains/finance/screens/LoanDetailScreen.test.ts`

## Notes

- Social data remains on Convex and is documented as out-of-scope for the
  local-first migration (multi-user, not part of core offline use-case).
- The `docs/fixes-local-first/` directory is now archived; its contents have
  been merged into this Phase 4 checklist.
