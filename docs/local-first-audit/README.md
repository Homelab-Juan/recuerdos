# Local-First Audit Docs

Documentation for the local-first sync-engine audit and the migration that
closed its findings. **`STATUS.md` is the authoritative status doc** — read it
first, then dive into the documents below.

## Layout

| Folder | Contents |
| --- | --- |
| `findings/` | Audit knowledge: the original audit, detailed sync-engine findings, investigations, and inventories. |
| `fixes/` | Implementation logs: what was changed per phase/fix, with tests, validation results, and "noticed but not fixed" notes. |
| `plans/` | Implementation plans. Phases A/B/C and the reconnect plans are implemented; the trackerGoals backfill is superseded. |

## Status

- **[`STATUS.md`](STATUS.md)** — the single status document: the 12 audit
  findings, every fix landed with validation counts, and the honest summary of
  what remains open (Thread 3 residuals + the historical-cycle-repair deferral
  + one human decision). The final entry is the verification-only Fix 29
  (encryption + pruning closure, see the fixes table below).

## Findings & investigations

| Doc | What it covers | Status |
| --- | --- | --- |
| [`findings/00-original-audit.md`](findings/00-original-audit.md) | Original full-repo audit: direct-Convex UI paths, dead server functions, sync-table coverage, polling, TODO/FIXME inventory, priority list. | Historical snapshot |
| [`findings/01-sync-engine-findings.md`](findings/01-sync-engine-findings.md) | The 12 confirmed sync-engine findings (timestamps, FK remapping, tombstones, cursor race, sharing, watermark fan-out…). | Closed |
| [`findings/07-timing-multiuser-investigation.md`](findings/07-timing-multiuser-investigation.md) | Deep investigation of findings #7 (cursor race), #10 (fan-out), #12 case 2 (cycle accumulation). | Closed by fixes 08/09/10 |
| [`findings/11-ui-migration-investigation.md`](findings/11-ui-migration-investigation.md) | Priority 1 investigation: the six direct-Convex UI components, migration order. | 100% migrated |
| [`findings/12-dead-functions-inventory.md`](findings/12-dead-functions-inventory.md) | Priority 4 inventory: every dead Convex function, three-way classification. | Executed in `fixes/21` (safe-to-remove) + `fixes/22` (needs-decision) |
| [`findings/13-consolidated-debt-status.md`](findings/13-consolidated-debt-status.md) | 31 de-duplicated deferred items, re-verified; what is moot vs still open. | Reference |

## Fixes (implementation logs)

### Sync phases

| Phase | Doc | Scope |
| --- | --- | --- |
| 2a | [`fixes/02-phase2a-fixes.md`](fixes/02-phase2a-fixes.md) | Loan-child `convexId`, tombstone dedup, loan FK remap. |
| 2b | [`fixes/03-phase2b-fixes.md`](fixes/03-phase2b-fixes.md) | Legacy `updatedAt` stamps, local credit-cycle accumulation. |
| 2c | [`fixes/04-phase2c-fixes.md`](fixes/04-phase2c-fixes.md) | Monthly-summary delete, shared loan children, `deletedAt` audit. |
| 2d | [`fixes/05-phase2d-fixes.md`](fixes/05-phase2d-fixes.md) | Server-write-only table rejection, shared-truncation logging. |
| 2e | [`fixes/06-phase2e-fixes.md`](fixes/06-phase2e-fixes.md) | FK remapping for every remaining Finding #4 table. |
| A | [`fixes/08-phase-A-fixes.md`](fixes/08-phase-A-fixes.md) | Finding #7: cursor overlap + empty-pull retry. |
| B | [`fixes/09-phase-B-fixes.md`](fixes/09-phase-B-fixes.md) | Finding #10: transaction watermark fan-out. |
| C | [`fixes/10-phase-C-fixes.md`](fixes/10-phase-C-fixes.md) | Finding #12 case 2: sync-insert cycle accumulation. |

### Individual fixes

| Doc | Scope |
| --- | --- |
| [`fixes/14-finding-17-exercise-sync-fix.md`](fixes/14-finding-17-exercise-sync-fix.md) | `routineRepository.create()` enqueues its exercises. |
| [`fixes/15-trackerGoals-deletion.md`](fixes/15-trackerGoals-deletion.md) | Legacy `trackerGoals` table + code removed (backfill skipped by user decision). |
| [`fixes/16-workoutdetailmodal-reconnect.md`](fixes/16-workoutdetailmodal-reconnect.md) | Priority 1 component #6: `WorkoutDetailModal` reconnected on local reads. |
| [`fixes/24-cross-batch-fk-map.md`](fixes/24-cross-batch-fk-map.md) | Finding #16 Strategy 16-A: persistent `sync_id_map` + enqueue-time FK resolution (prerequisite for docs 15/14). |
| [`fixes/25-lifecycle-loan-recurring-autolink.md`](fixes/25-lifecycle-loan-recurring-autolink.md) | Finding #15 Strategies 15-A/15-B: creation-time loan/recurring auto-linking lifecycle (linked recurring, budget rule, seeded rate period, first-installment tx). |
| [`fixes/26-lifecycle-loan-update-ratereview.md`](fixes/26-lifecycle-loan-update-ratereview.md) | Finding #15 Strategy 15-C: `updateLoan`/`applyRateReview` lifecycle ported to the local repositories (engine recompute, linked-recurring sync, first-installment reconciliation, rate-review propagation). |
| [`fixes/27-lifecycle-loan-delete-cascade.md`](fixes/27-lifecycle-loan-delete-cascade.md) | Finding #15 Strategy 15-D: `deleteLoan` cascade ported to the local repositories (rate periods, amortization events, notifications deleted; transaction `loanId` nullified; recurring deleted; loan last — one push batch). **Closes Thread 2 in full.** |
| [`fixes/28-server-trigger-parity.md`](fixes/28-server-trigger-parity.md) | Doc 14: `applyChanges`'s `finance_transactions` insert/update/delete branches now maintain credit-cycle accumulation, `finance_account_balances`, and `finance_monthly_summaries` exactly like the direct Convex mutations. **Closes doc 13 items 7 and 8 — Thread 1 (server derived-data parity), the final phase of the 16 → 15 → 14 sequence.** |
| [`fixes/29-encryption-pruning-verification.md`](fixes/29-encryption-pruning-verification.md) | **Verification-only closing entry** (not a fix in the 16 → 15 → 14 sequence): confirms Phase 3 encryption-at-rest + queue pruning hold under the Fix 24–28 write patterns (deferred multi-row batches, `{ field: null }` clearing updates, interrupted-batch retry, `sync_id_map` untouched by pruning). All checks CONFIRMED-FINE; no bug found. Logs one low-priority residual: `sync_id_map` grows append-only and unbounded. |

### UI migration (Priority 1 components)

| Doc | Component(s) |
| --- | --- |
| [`fixes/17-ui-migration-components-1-2.md`](fixes/17-ui-migration-components-1-2.md) | `FiltersSheet`, `CategoryTransactionsModal` (read-only swaps). |
| [`fixes/18-ui-migration-component-3-cycle-boundaries.md`](fixes/18-ui-migration-component-3-cycle-boundaries.md) | `useCycleBoundaries` shift write. |
| [`fixes/19-ui-migration-component-4-budget-cell.md`](fixes/19-ui-migration-component-4-budget-cell.md) | `EditableBudgetCell` budget-rule write. |
| [`fixes/20-ui-migration-component-5-budget-switcher.md`](fixes/20-ui-migration-component-5-budget-switcher.md) | `BudgetSwitcher` sync with recurrings — closes the last Priority-1 component. |

### Cleanup

| Doc | Scope |
| --- | --- |
| [`fixes/21-dead-functions-cleanup.md`](fixes/21-dead-functions-cleanup.md) | Priority 4 execution: doc 12's safe-to-remove category deleted. |
| [`fixes/22-needs-decision-cleanup.md`](fixes/22-needs-decision-cleanup.md) | Priority 4 execution: doc 12's needs-decision category deleted (finance dashboard/transactions/loans/budget/stores reads, health + workout reads, `getExternalIngestionSecret`). |

## Plans

See [`plans/README.md`](plans/README.md) for the full plan table. Phase A/B/C
and plan 16 (WorkoutDetailModal reconnect) are implemented; plan 15
(trackerGoals backfill) is superseded by `fixes/15-trackerGoals-deletion.md`.
