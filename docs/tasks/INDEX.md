# Task index — canonical active-work state

Single source of truth for what is active, blocked, open, and done. Read
this file to answer "what should we work on?" — do not infer status from
filenames, git log, or stale task headings. Reconcile against `git log` before
acting; update this index in the same commit as any status change.

Last reconciled: 2026-08-31 (statuses verified against git).
Product backlog order + house rules: [`ROADMAP.md`](ROADMAP.md).
Project workstreams: [`../projects/INDEX.md`](../projects/INDEX.md).
GitHub mirror (one issue per stable task ID): [`../github-tracking.md`](../github-tracking.md).

## in-progress

- [`wealth-emergency-fund-account-breakdown`](wealth-emergency-fund-account-breakdown.md) — account-level emergency-fund allocation detail + goal contributions. Core sheets exist in tree (`5e5e50f7`, `617cc005`, `c853e293`); final review + release-gate verification not yet recorded.

## blocked

- `perf-08` / category visibility — reconcile the `listAll(userId)` API and the stale `useFinanceCategories` contract test before changing category runtime behavior. No security-sensitive change committed. Unblocker: test/API contract reconciliation (see `docs/reviews/bug-category-visibility-review.md`, `perf-08-review.md`).
- [`perf-11-local-first-instant-navigation`](perf-11-local-first-instant-navigation.md) — true route-warming slice failed review (TypeScript errors, failing transaction contracts, duplicated warm-loader, concurrent finance edits mixed in). Slices already shipped: Phase 0/Budget `e315434`, Wealth `32aaee1d`, prewarm contracts `53acbd15`, health `0c5bad32`, fitness `cc8ab8ef`.

## to-do

Ordered by dependency and user value (product order: [`ROADMAP.md`](ROADMAP.md)):

1. [`sync-conflict-protocol`](sync-conflict-protocol.md) — versioned base/local/remote snapshots + optimistic concurrency. Depends on: `perf-10` (done).
2. [`sync-durable-conflicts`](sync-durable-conflicts.md) — durable conflict records + Keep local / Keep remote / Review later. Depends on: 1.
3. [`sync-field-level-merge-ui`](sync-field-level-merge-ui.md) — three-way field merge, prompt only on same-field conflicts. Depends on: 2.
4. `sync-web-persistence` — safe OPFS-backed web SQLite with tested fallback. Depends on: local-first readiness (done).
5. `navigation-device-harness` — native back/gesture/deep-link test coverage.
6. `navigation-error-boundaries` — retry/reset behavior for persistent finance tabs.
7. `test-and-typecheck-cleanup` — no contract yet (create before implementing): fix or update the 15 drifted source-contract tests + 61 pre-existing typecheck errors logged in `../refactor-state.md`.

## deferred

- `perf-00` follow-up evidence — Android 10/API 29, runtime instrumentation, offline/restore/logout validation, full startup matrix. Required before claiming any measured optimization.

## needs-triage

Documented workstreams without a current task contract. Do not implement from
this section without first creating a scoped task:

- `local-ai` — MVP shipped; post-MVP scope undecided. See [`../projects/local-ai/PROGRESS.md`](../projects/local-ai/PROGRESS.md).
- [`usecachedquery-remaining`](usecachedquery-remaining.md) — remaining legacy Convex query inventory (27 matches).
- Recent commit-only work: `2c16abb` (DB init/UI loading), `52090b3` (recurring cache), `85f72c6` (local AI model/runtime). Verify scope before opening follow-ups.

## recently completed

Newest first; everything older is in the [`../refactor-state.md`](../refactor-state.md) ledger.

- `finance-manual-recurring-goal` — manual recurring "Pagos manuales" + goal eligibility. `60f1d554`, `e0987cbe`.
- `finance-calendar-density-redesign` — day summaries + readable day details. `638dedc4` (review PASS).
- `perf-15-health-measurement-write-path` — `e3b82d45` (review PASS_WITH_COMMENTS).
- `perf-14-health-toggle-frame-priority` — `50dc1e8b` (review PASS_WITH_COMMENTS).
- `perf-13-health-settings-instant-toggle` — `8ced7263` (review PASS_WITH_COMMENTS).
- `perf-12-fitness-local-snapshots` — health/fitness/wealth/budget local snapshots. `0c5bad32`, `cc8ab8ef`, `32aaee1d`, `e315434` (reviews PASS_WITH_COMMENTS).
- `global-navigation-redesign` — 5-tab bar + finance chips + Hogar shell. `dfc36c42`.
- `finance-overview-visual-upgrade` — `678227af`.
- `home-tab-redesign` — `7a471dc0`.
- `finance-budget-month-calendar` + `finance-account-monthly-funding` — `baddb1c8` (final review PASS, `reviews/finance-month-planning-final-review-5.md`).
- `perf-10-offline-first-startup` — `d5098eb`.

## Status rules

Use exactly these statuses: `to-do`, `in-progress`, `blocked`, `completed`,
`deferred`, `needs-triage` (vocabulary: [`../CONTROL.md`](../CONTROL.md)).

- `blocked` entries must name the unblocker.
- A task is `completed` only when review passed + commit recorded here.
- One task = one commit; the closing commit hash is recorded here and in
  `../refactor-state.md`.
- New work: create `tasks/<id>.md` first, then add it above.
