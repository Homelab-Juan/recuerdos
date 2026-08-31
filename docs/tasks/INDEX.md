# Task index

Canonical current status. Read this file to route work; do not infer status
from legacy `Status: pending` text in completed task contracts.

Last reconciled: 2026-08-31. Completed entries include the commit that closed them. Detailed contracts and reviews remain in place for traceability.
GitHub mirror: synchronized. See [`../github-tracking.md`](../github-tracking.md).

## in-progress

- [`finance-manual-recurring-goal`](finance-manual-recurring-goal.md) — manual
  recurring expenses can be dispatched on demand and linked to a deadline goal.
- [`finance-calendar-density-redesign`](finance-calendar-density-redesign.md) — replace cramped payment pills with day summaries and readable details.
- [`wealth-emergency-fund-account-breakdown`](wealth-emergency-fund-account-breakdown.md) — account-level emergency-fund allocation detail.
- [`perf-15-health-measurement-write-path`](perf-15-health-measurement-write-path.md) — narrow repeated measurement-chip persistence to the measurement tracker.
- [`perf-14-health-toggle-frame-priority`](perf-14-health-toggle-frame-priority.md) — prioritize optimistic chip rendering before setup persistence.
- [`perf-13-health-settings-instant-toggle`](perf-13-health-settings-instant-toggle.md) — make measurement chip changes immediate and persist the new selection.

## completed

- [`finance-budget-month-calendar`](finance-budget-month-calendar.md) — Dashboard `Mes` calendar modal; commit `baddb1c8`.
- [`finance-account-monthly-funding`](finance-account-monthly-funding.md) — Budget per-account funding view; commit `baddb1c8`.
- [`home-tab-redesign`](home-tab-redesign.md) — Home tab as cross-domain dashboard mirroring Finance Overview; commit `7a471dc0`.
- [`finance-overview-visual-upgrade`](finance-overview-visual-upgrade.md) — visual upgrade of `/finance` Resumen to match Recurrentes/Patrimonio density (top summary card, per-section card headers, 3-column metrics grids, progress bars, drill-down affordances); commit `678227af` — review `PASS_WITH_COMMENTS`.
- [`global-navigation-redesign`](global-navigation-redesign.md) — fixed 5-tab GlobalTabBar + Finance chip row + Hogar shell; commit `dfc36c42` — review `PASS_WITH_COMMENTS` in `docs/reviews/global-navigation-redesign-review.md` (23 targeted tests passed, full suite 1568/17 pre-existing drift, tabRoutes.test.ts 14/14).

## to-do

Ordered by dependency and user value:


1. [`sync-conflict-protocol`](sync-conflict-protocol.md) — [#4](https://github.com/moto999999/recuerdos/issues/4) — versioned
   base/local/remote snapshots and optimistic concurrency.
2. [`sync-durable-conflicts`](sync-durable-conflicts.md) — [#5](https://github.com/moto999999/recuerdos/issues/5) — durable conflict
   records and explicit Keep local / Keep remote / Review later actions.
3. [`sync-field-level-merge-ui`](sync-field-level-merge-ui.md) — [#6](https://github.com/moto999999/recuerdos/issues/6) — three-way
   field merge and targeted prompts.
4. `sync-web-persistence` — [#7](https://github.com/moto999999/recuerdos/issues/7) — safe OPFS-backed web SQLite with a tested fallback.
5. `navigation-device-harness` — [#8](https://github.com/moto999999/recuerdos/issues/8) — native back, gesture, and deep-link coverage.
6. `navigation-error-boundaries` — [#9](https://github.com/moto999999/recuerdos/issues/9) — retry/reset behavior for persistent tabs.

## blocked

- `perf-08` / category visibility — [#10](https://github.com/moto999999/recuerdos/issues/10) — reconcile the `listAll(userId)` API and
  stale contract test before changing category runtime behavior.
- [`perf-11-local-first-instant-navigation`](perf-11-local-first-instant-navigation.md) — [#16](https://github.com/moto999999/recuerdos/issues/16) — true route warming review failed; fix TypeScript/contracts, deduplicate dashboard loader, and isolate concurrent finance edits.

## deferred

- `perf-00` follow-up evidence — [#11](https://github.com/moto999999/recuerdos/issues/11) — Android 10/API 29, runtime instrumentation,
  offline/restore/logout validation, and the full startup matrix.

## needs-triage

These are documented workstreams or recent changes without a current task
contract. Do not implement from this section without first creating a scoped
task or explicitly classifying the request:

- `local-ai/` — [#13](https://github.com/moto999999/recuerdos/issues/13) — model/driver/UI documentation and progress ledger.
- `wealth/` — [#14](https://github.com/moto999999/recuerdos/issues/14) — wealth design, status, progress, and task notes.
- `sync-logging/` — [#15](https://github.com/moto999999/recuerdos/issues/15) — logging plan.
- [`usecachedquery-remaining.md`](usecachedquery-remaining.md) — [#12](https://github.com/moto999999/recuerdos/issues/12) — remaining
  legacy Convex query inventory.
- Recent commit-only work: `2c16abb` (DB initialization/UI loading), `52090b3`
  (recurring cache), `85f72c6` (local AI model/runtime update). Verify scope
  before opening follow-ups.

## completed

- `perf-12-fitness-local-snapshots` — shared local snapshots for health history, workouts, and routines; commit recorded in history.
- `perf-13-health-settings-instant-toggle` — instant optimistic measurement selection and same-event persistence; commit recorded in history.
- `perf-14-health-toggle-frame-priority` — frame-prioritized optimistic measurement toggles; commit recorded in history.
- `perf-15-health-measurement-write-path` — narrow measurement-tracker persistence for repeated toggles; commit recorded in history.

### Recent startup and UI

- `perf-10-offline-first-startup` — [`d5098eb`](../../commit/d5098eb)
- adjacent dashboard-tab preload and skeleton UI — [`6a0be06`](../../commit/6a0be06)
- persistent finance tabs — [`e9832f6`](../../commit/e9832f6)
- navigation transition surfaces — [`e9bf10c`](../../commit/e9bf10c)
- finance/fitness entry warm-up — [`09b5e90`](../../commit/09b5e90)
- finance startup optimization — [`982e066`](../../commit/982e066)
- finance overview warm loading — [`664a343`](../../commit/664a343)

### Performance/runtime program

- `perf-00` baseline, accepted with limitations — [`8879257`](../../commit/8879257)
- `perf-01` query runtime contract/inventory — [`a447106`](../../commit/a447106)
- `perf-02` budget runtime — [`2b2b3a6`](../../commit/2b2b3a6)
- `perf-03` dashboard runtime — [`77b2e69`](../../commit/77b2e69)
- `perf-04` session cache cleanup — [`a7ab98e`](../../commit/a7ab98e)
- `perf-05` visible accounts runtime — [`276845f`](../../commit/276845f)
- `perf-06` stores runtime — [`7b6a8f2`](../../commit/7b6a8f2)
- `perf-07` categories runtime — [`40813eb`](../../commit/40813eb)
- `perf-09` recurring status runtime — [`ade2f2f`](../../commit/ade2f2f)
- local data hooks continuation — [`0c2f702`](../../commit/0c2f702)

### Features and bug fixes

- emergency fund — [`c6e5501`](../../commit/c6e5501)
- wealth UI refinements — [`ab90f92`](../../commit/ab90f92)
- stale-while-revalidate — [`a9ec966`](../../commit/a9ec966)
- scoped write invalidation — [`514b8ed`](../../commit/514b8ed)
- scoped invalidation refinements — [`0580994`](../../commit/0580994)
- duplicate post-write refresh removal — [`54e62b0`](../../commit/54e62b0)
- finance tab context stabilization — [`a5b5b1d`](../../commit/a5b5b1d)

### Structural refactors and risk controls

- sync/index extraction `p1-01`…`p1-07` — [`1d4bac3`](../../commit/1d4bac3)
- transaction modal extraction `p2-01`…`p2-04` — [`e39e20c`](../../commit/e39e20c)
- shared math/import cleanup `p3-01`…`p3-02` — [`385bedf`](../../commit/385bedf)
- loan repository split `p4-01`…`p4-03` — [`326b29f`](../../commit/326b29f)
- ESLint repository boundary — [`234b85a`](../../commit/234b85a)
- useCachedQuery inventory — [`fccc8d7`](../../commit/fccc8d7)
- loan repository tests — [`017864a`](../../commit/017864a)
- budget engine tests — [`d0a7673`](../../commit/d0a7673)

## Status rules

- `in-progress`: implementation or review is actively running.
- `to-do`: scoped and ready when selected.
- `blocked`: known issue prevents safe progress.
- `deferred`: intentionally postponed, with a reason.
- `needs-triage`: documented but not yet a committed task contract.
- `completed`: review/acceptance exists and the closing commit is recorded.

The complete historical ledger is [`../refactor-state.md`](../refactor-state.md).
