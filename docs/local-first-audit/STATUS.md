# Sync Engine Audit Status

- [x] 1. Missing local `updatedAt` and legacy timestamp/watermark writes — **partial**
- [x] 2. `finance_monthly_summaries` metadata/delete mismatch — **partial** (delete branch fixed in Phase 2c; tombstone no-op gap remains)
- [x] 3. `finance_monthly_summaries` / `sync_deletions` no-op acceptance — **confirmed**
- [x] 4. Foreign-key remapping coverage — **confirmed**
- [x] 5. Missing local `convexId` on loan children — **confirmed**
- [x] 6. `deletedAt` field mismatch — **partial** (pull-side handling confirmed harmless in Phase 2c; server soft-delete → local delete still open)
- [x] 7. Pull cursor advancement race — **confirmed**
- [x] 8. Shared loan/split child omission — **confirmed** (fixed in Phase 2c)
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

## Phase 2c fixes

- [x] **Fix 1 — `finance_monthly_summaries` delete branch uses undefined
  `convexId` (Finding #2)** — `SyncEngine.applyPulledRecords` delete branch now
  special-cases `finance_monthly_summaries`, matching the local `(userId,
  monthKey)` key (mirroring the insert/update special case) instead of the
  nonexistent `convex_id` column. Defensive: no producer exists today, but the
  old generic branch rendered an invalid `WHERE = ?` SQL. Done; 3 regression
  tests added (2 fail on pre-fix code), suite stable (see
  `04-phase2c-fixes.md`).
- [x] **Fix 2 — Shared loan children + split items omitted for grantees
  (Finding #8)** — the `via_loans` loader now unions loans shared to the
  requester (via `loadSharedFinanceSnapshots`) with owned loans so grantee pulls
  include `finance_loan_rate_periods` / `finance_loan_amortization_events`;
  `finance_split_items` moved from the per-user strategy to `via_grants` with an
  owned branch in `loadOwnedFinanceRows` and a shared branch in
  `loadSharedFinanceEntities` (same account-grant lookup the transactions branch
  uses). Done; 6 regression tests added (2 fail on pre-fix code), suite stable.
- [x] **Fix 3 — Pulled `deletedAt` field (Finding #6)** — investigated,
  **confirmed harmless, no code change**: Drizzle's SQLite dialect filters
  insert/update values against declared columns, so the server-side `deletedAt`
  on `fitness_exercises` / `fitness_workouts` / `health_events` /
  `health_tracker_items` is silently dropped; no local code reads a
  `deletedAt`-shaped field. 3 regression-guard tests added to lock in the
  silent-drop behavior. (Server soft-deletes are still not translated into
  local deletes — a data-visibility gap, not a stale-field-read bug.)
