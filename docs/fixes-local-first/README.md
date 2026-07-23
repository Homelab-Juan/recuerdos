# Fixes — Local-First Migration Completion

**Status:** Archived — merged into `docs/migration/phase4/README.md`  
**Goal:** Close the remaining gaps identified in the local-first migration audit and bring the implementation to 100% completion.  
**Style:** Same task-per-file format as `docs/migration/phase{1,2,3,4}`.

> This plan has been completed and merged into Phase 4 of the migration docs.
> See `docs/migration/phase4/README.md` for the final checklist and verification results.

---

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
  **Decision:** Option B — keep social on Convex and document as out-of-scope for the local-first migration. Social data is multi-user and not part of the core offline use-case; revisit later.
- [x] Task 17 — Migrate settings ingestion secret to local-first path
- [x] Task 18 — Migrate home dashboard finance read to local
- [x] Task 19 — Migrate workouts/activity remaining Convex reads to local

## Block E — Test & quality fixes

- [x] Task 20 — Fix `financeUnifiedBudget.test.ts` regression
- [ ] Task 21 — Add unit tests for `triggers.ts` transfer logic
- [x] Task 22 — Fix pre-existing lint errors in `components/ui/Sidebar.tsx`
- [x] Task 23 — Add regression test for health tab reactivity

## Block F — Final verification

- [x] Task 24 — Run full verification suite
  - `convex codegen`, `tsc --noEmit`, `lint`, and `check-domains` pass.
  - Test suite: 1141/1147 pass. Remaining 6 failures are pre-existing (documented in baseline): `finance.dashboardQueries`, `finance.loanMath`, `finance.loans`, `LoanDetailScreen`.
- [ ] Task 25 — Update migration audit document
- [ ] Task 26 — Archive or merge `docs/fixes-local-first` into phase docs
