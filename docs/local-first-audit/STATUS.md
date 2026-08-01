# Sync Engine Audit Status

- [x] 1. Missing local `updatedAt` and legacy timestamp/watermark writes — **partial**
- [x] 2. `finance_monthly_summaries` metadata/delete mismatch — **partial**
- [x] 3. `finance_monthly_summaries` / `sync_deletions` no-op acceptance — **confirmed**
- [x] 4. Foreign-key remapping coverage — **confirmed**
- [x] 5. Missing local `convexId` on loan children — **confirmed**
- [x] 6. `deletedAt` field mismatch — **confirmed**
- [x] 7. Pull cursor advancement race — **confirmed**
- [x] 8. Shared loan/split child omission — **confirmed**
- [x] 9. Shared-data `.take(300)` truncation — **confirmed**
- [x] 10. Watermark fan-out — **partial**
- [x] 11. Tombstone collision — **confirmed**
- [x] 12. Duplicate trigger paths and stale derived data — **confirmed**

## Phase 2a fixes

- [x] **Fix 1 — Missing local `convexId` on loan children (Finding #5)** —
  `loanRepository.ts` now sets `convexId` (client UUID) on the three loan-child
  insert sites so the SyncEngine post-push update matches. Done; 2 regression
  tests added, suite stable (see `02-phase2a-fixes.md`).
- [x] **Fix 2 — Tombstone collision on grant revocation (Finding #11)** —
  `recordDeletion` dedup key now includes `userId` via the new
  `by_record_user` index on `sync_deletions`; both owner and grantee get their
  own tombstone. Done; 2 regression tests added, suite stable.
- [x] **Fix 3 — Foreign-key remapping for loans (Finding #4, loans only)** —
  `applyChanges` now remaps `loanId` (and `principalTransactionId` /
  `feeTransactionId`) on loan-child inserts through `insertIdMap` within the
  same batch. Done (partial scope: loans only); 2 regression tests added, suite
  stable.

## Phase 2b fixes

- [x] **Fix 1 — Legacy Convex writes missing server-side `updatedAt` (Finding
  #1)** — every `ctx.db.insert`/`ctx.db.patch` on a synced table in
  `convex/workout/routines.ts`, `calendar.ts`, `workoutLogs.ts`,
  `convex/shared/trackerUtils.ts`, `convex/finance/splits.ts`, and
  `convex/finance/loans.ts` now stamps `updatedAt` (schema field stays
  optional). Also fixed `seedRateReviewNotifications` so a brand-new
  notification adds its owner to `ownersToBump` (watermark now bumps on seed,
  not just on overdue-flip). Done; 11 regression tests added, suite stable.
- [x] **Fix 2 — Local credit-card cycle accumulation (Finding #12, case 1)** —
  new local port of `applyTransactionToCreditCardCycle` in
  `lib/repositories/finance/triggers.ts`
  (`computeCycleAccumulationOps` + `applyTransactionToCreditCardCycles`),
  wired into `applyTransactionTriggers`, so a local transaction write on a
  credit account updates the local open-cycle amount on `finance_recurring`.
  Non-credit accounts are untouched. Done; 16 regression tests added, suite
  stable. (Case 2 — sync-applied writes not updating the Convex-side cycle
  accumulation — remains open, see `03-phase2b-fixes.md`.)
