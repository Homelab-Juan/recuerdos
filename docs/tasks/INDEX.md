# Task index — canonical active-work state

Single source of truth for what is active, blocked, open, and done. Read
this file to answer "what should we work on?" — do not infer status from
filenames, git log, or stale task headings. Reconcile against `git log` before
acting; update this index in the same commit as any status change.

Last reconciled: 2026-09-01 (statuses verified against git).
Product backlog order + house rules: [`ROADMAP.md`](ROADMAP.md).
Project workstreams: [`../projects/INDEX.md`](../projects/INDEX.md).
GitHub mirror (one issue per stable task ID): [`../github-tracking.md`](../github-tracking.md).

## awaiting-review

- [`wealth-emergency-fund-account-breakdown`](wealth-emergency-fund-account-breakdown.md) — account-level emergency-fund allocation detail + goal contributions. Core sheets in tree (`5e5e50f7`, `617cc005`, `c853e293`); final review + release-gate verification outstanding.

## blocked
- [`finance-sinking-funds-math-timeline-v3`](finance-sinking-funds-math-timeline-v3.md) — review PASS; blocked before staging/commit. Unblocker: runtime capability authorization: stage_owned_path/commit_owned rejects current agent identity
- [`finance-sinking-funds-math-timeline`](finance-sinking-funds-math-timeline.md) — attempt 2 review failed after the exhausted rework cap. Unblocker: human decision: approve a further scoped rework or defer math task after attempt-2 FAIL
- [`finance-sinking-funds-math-timeline-v2`](finance-sinking-funds-math-timeline-v2.md) — attempt 1 review failed with 1 major and 3 minor findings. Unblocker: human decision: approve another scoped v2 math rework or defer
- [`finance-sinking-funds-persistence-runtime`](finance-sinking-funds-persistence-runtime.md) — attempt 2 review failed with two major runtime-harness findings; attempt cap exhausted. Unblocker: human decision on further scoped runtime harness work.
- [`finance-sinking-funds-annual-provisions`](finance-sinking-funds-annual-provisions.md) — attempt 2 review failed: Wealth actions are non-functional, quota/recurrence/coverage semantics are incomplete, and required tests/duplicate constraints are missing. Human approval of a new scoped rework task is required.
- `perf-08` / category visibility — reconcile the `listAll(userId)` API and the stale `useFinanceCategories` contract test before changing category runtime behavior. No security-sensitive change committed. Unblocker: test/API contract reconciliation (see `../reviews/bug-category-visibility-review.md`, `perf-08-review.md`).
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

## in-progress

Finance parity workstream (Excel workbook parity):

8. [`finance-excel-parity-plan`](finance-excel-parity-plan.md) — Master plan & architectural specification for Excel workbook parity.
9. [`finance-sinking-funds-annual-provisions`](finance-sinking-funds-annual-provisions.md) — Annual sinking funds calendar & monthly provisioning quotas (blocked; see blocked section).
10. [`finance-actuarial-emergency-runway`](finance-actuarial-emergency-runway.md) — Actuarial emergency runway calculus (3/6/12 mo) & net savings capacity.
11. [`finance-weekly-installment-agenda`](finance-weekly-installment-agenda.md) — Weekly BNPL, loan & installment payment agenda with weekly subtotals.
12. [`finance-life-sphere-cost-centers`](finance-life-sphere-cost-centers.md) — Life-sphere cost-center categorization & aggregate totalizers.

Infrastructure — orchestration V1 (design approved 2026-08-31, ADR-04;
docs-only until the loop task):

8. `agent-contracts-v1` — rewrite the five agent files as thin adapters (charter pointer + permissions + `model:`); add `builder-low`, `builder-strong`, `reviewer-strong`; fix C1–C4; re-mirror `.github/agents/`. Depends on: `orchestration-substrate` (done).
9. `orchestration-dry-run` — end-to-end run on one small `[c]` task + deliberate kills mid-BUILD/post-review (R1/R2/R4 evidence in `../refactor-state.md`). Depends on: 9.

## deferred

- [`finance-sinking-funds-persistence-runtime-v2`](finance-sinking-funds-persistence-runtime-v2.md) — human decision defers/ignores runtime coverage for now; retain the known strict-cursor, supported SQLite/reopen, and complete Convex CRUD/serialization/retry/tombstone evidence blocker until a future explicitly scoped task is authorized.
- `perf-00` follow-up evidence — Android 10/API 29, runtime instrumentation, offline/restore/logout validation, full startup matrix. Required before claiming any measured optimization.
- `finance-rolling-payroll-cashflow-investigation` — Excel "Mes actual" rolling multi-cycle cash-flow (Sobra → Queda, payroll cycle boundaries vs calendar months). Deferred pending unified budgetMath/budgetEngine/recurringRepository month-boundary chokepoint architecture.

## needs-triage

Documented workstreams without a current task contract. Do not implement from
this section without first creating a scoped task:

- `local-ai` — MVP shipped; post-MVP scope undecided. See [`../projects/local-ai/PROGRESS.md`](../projects/local-ai/PROGRESS.md).
- [`usecachedquery-remaining`](usecachedquery-remaining.md) — remaining legacy Convex query inventory (27 matches).
- Recent commit-only work: `2c16abb` (DB init/UI loading), `52090b3` (recurring cache), `85f72c6` (local AI model/runtime). Verify scope before opening follow-ups.

## recently completed

Newest first; keep at most ~5 entries here — older completed work lives in the
[`../refactor-state.md`](../refactor-state.md) ledger (Features + Backlog
sections) and [`../reviews/INDEX.md`](../reviews/INDEX.md).

- `orchestration-substrate` — durable orchestration substrate: `docs/orchestration/` (CONTRACTS.md, model-policy.md, state.json, plans/), INDEX routing, ADR-04, V1 task queue. docs-only. (2026-08-31, review PASS_WITH_COMMENTS — `../reviews/orchestration-substrate-review.md`; closing commit is the one introducing `docs/orchestration/`, locate via `git log -1 -- docs/orchestration/`).
- `finance-sinking-funds-persistence-integrity` — durable sinking-fund and monthly-funding persistence, repository operations, migration integrity, and sync mappings. (2026-09-01, review PASS_WITH_COMMENTS — `../reviews/finance-sinking-funds-persistence-integrity-review-4.md`; implementation `0aac2fb9`.)
- `orchestrator-loop` — persistent OpenCode orchestration loop, canonical startup/recovery, state-machine dispatch, and capability-backed commit flow. (2026-09-01, review PASS — implementation `09b212a6`, lifecycle reconciliation `869b9fb2`.)
- `global-navigation-redesign` — 5-tab bar + finance chips + Hogar shell. `dfc36c42` (2026-08-31).
- `finance-overview-visual-upgrade` — `678227af` (2026-08-30).
- `home-tab-redesign` — `7a471dc0` (2026-08-30).
- `finance-manual-recurring-goal` — manual recurring "Pagos manuales" + goal eligibility. `60f1d554`, `e0987cbe` (2026-08-30).

## Status rules

Use exactly these statuses: `to-do`, `in-progress`, `awaiting-review`,
`blocked`, `completed`, `deferred`, `needs-triage` (vocabulary + metadata
convention: [`../CONTROL.md`](../CONTROL.md)).

- `blocked` entries must name the unblocker.
- `awaiting-review` entries: build done, review pending or active.
- A task is `completed` only when review passed + commit recorded here and in
  `../refactor-state.md`.
- One task = one commit; the closing commit hash is recorded here.
- New work: create `tasks/<id>.md` first, then add it above.
