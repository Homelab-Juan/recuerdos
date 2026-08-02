# trackerGoals Deletion

**Status: implemented (2026-08-02)**

> **Supersedes** the backfill approach in
> [`15-trackerGoals-backfill-plan.md`](../plans/15-trackerGoals-backfill-plan.md).
> The user explicitly chose **not** to backfill the 2 prod `trackerGoals` weight
> rows into `health_trackers.config` and accepted the loss of that goal data
> rather than run a data migration. This document records the deletion step that
> the plan's Step 3 deferred; it supersedes the plan because the gate (backfill
> verified on both prod rows) was intentionally skipped by that decision.

## Decision

Per explicit user decision: **no backfill, no data migration**. The 2 prod rows'
weight-goal data (`targetValue` 90 / 48 kg, `desiredRate` 0.7 / 1 kg-per-week) is
**intentionally not preserved**. `health_trackers.config` was **not** touched —
any goal a user has set through the current local-first settings UI is
untouched, and the removed rows had no live writer or reader since 2026-05-28.

## What was deleted and why

`trackerGoals` was a Convex-only legacy goals table with no Drizzle table, no
`TABLE_MAP` entry, no pull strategy, and no upsert path. Its only writers
(`saveSetup` in `convex/health/weight.ts`, `convex/finance/goals.ts`) and
readers (`getSetupState`/`getDashboard` in `convex/health/dashboard.ts`) are all
dead in current first-party code (no `api.health.*` / `api.finance.*` caller;
see `../findings/12-dead-functions-inventory.md`).

| File | Change |
| --- | --- |
| `convex/schema.ts` | Removed the `trackerGoals` `defineTable` (was lines 811-833) and its `by_user` / `by_user_tracker` / `by_user_active` indexes. |
| `convex/finance/goals.ts` | **Deleted the whole file** (legacy `trackerGoals` CRUD: `listGoals`, `listActiveGoals`, `getGoal`, `createGoal`, `updateGoal`, `deleteGoal`, `hardDeleteGoal`, `getGoalProgress`). |
| `convex/finance/index.ts` | Removed the `./goals` re-export (`deleteGoal, getGoalProgress, hardDeleteGoal, listActiveGoals`) and its comment. |
| `convex/health/weight.ts` | In `saveSetup`, removed the trackerGoals write block (`estimateGoalDayKey` computation, the `by_user_tracker`+`active` `currentGoal` query, and the patch/insert). Kept `startDayKey` / `now` (still used by the `health_events` weight insert) and the `bumpWatermark` call. Dropped the now-unused `estimateGoalDayKey` import. |
| `convex/health/dashboard.ts` | Removed both dead `trackerGoals` readers: `getSetupState`'s `activeWeightGoal` and `getDashboard`'s `activeGoal`, plus all `activeGoal`-derived logic (`goalWeight`, `startWeight`, `desiredLossRate`, `differenceFromGoal`, `progressPct`, `estimatedGoalDayKey`). Both functions' returns simplified to drop those fields (the `isConfigured`/`setupReady` fallback is now just `Boolean(weightTracker)`). Dropped the now-unused `estimateGoalDayKey` import. Both functions have no live caller or test, so the return-shape change is safe. |
| `domains/finance/types/finance.types.ts` | Removed the vestigial `FinanceGoal` (`id: Id<'trackerGoals'>`) and `FinanceGoalProgress` types. Verified zero consumers: `rg "FinanceGoalProgress"` and `rg "FinanceGoal\b"` hit only `lib/types/finance.ts` / `domains/finance/hooks/useFinanceGoals.ts` / `lib/repositories/finance/goalRepository.ts`, which define and use their own distinct `finance_goals`-based types. |
| `convex/finance/migrateToGoals.ts` | Pass C surgically removed (see below). |
| `convex/tests/finance.migrateToGoals.test.ts` | Dropped `"trackerGoals"` from the `runBackfillPass` pass union. No test exercised Pass C, so Pass A/B/D tests are unchanged and still pass (5/5). |
| `README.md` | Removed `trackerGoals` from the "Generic Tracker Foundations" table list. |

## Pass C surgical-removal diff summary

`convex/finance/migrateToGoals.ts` referenced `trackerGoals` directly and would
not typecheck once the table was gone. Pass C (and its `"trackerGoals"` pass id)
was removed while Pass A/B (finance_savings / finance_recurring) and Pass D
(finance_transactions.savingId → goalAllocations) were **left fully intact**:

- Header comment: "Four sub-passes" → "Three sub-passes"; Pass C line removed,
  Pass D renumbered to C.
- `BackfillPassId` union and the `runBackfill` / `runBackfillPass` args unions:
  removed the `"trackerGoals"` literal.
- `loadBatch`: removed the `pass === "trackerGoals"` metricKey filter.
- `tableFor`: removed the `case "trackerGoals"` branch.
- `processOne`: removed the `case "trackerGoals"` branch.
- Deleted `backfillTrackerGoal` (the whole Pass C function) and its section
  header.
- `getBackfillStatus`: removed `trackerGoals` from the `Promise.all` counts, the
  `financeTrackerGoals` filter, the `trackerGoalsFinance` return key, and the
  `truncated` check. Now returns `{ savings, recurring, transactionsNeedingAllocations, truncated }`.

## Validation results

| Check | Result |
| --- | --- |
| `npx convex codegen` | Passed; `convex/_generated/` regenerated (schema + API bindings). |
| `rg -i "trackerGoals"` in `convex/` and `domains/` | **Zero matches.** |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (verified via `git stash`), none in any edited file. |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-domains` | Passed, no cross-domain violations. |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |
| `npm run test` | **1463 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). Baseline (stashed) run showed the same 11 plus the known-flaky `sync.getChangesSince`; no new stable failures. |
| Targeted suites | `finance.migrateToGoals.test.ts` 5/5, `sync.legacyUpdatedAt.test.ts` 10/10 (covers `saveSetup`). |

## Files changed

- `convex/schema.ts`
- `convex/finance/goals.ts` (deleted)
- `convex/finance/index.ts`
- `convex/health/weight.ts`
- `convex/health/dashboard.ts`
- `domains/finance/types/finance.types.ts`
- `convex/finance/migrateToGoals.ts`
- `convex/tests/finance.migrateToGoals.test.ts`
- `README.md`
- `convex/_generated/` (regenerated by codegen)
