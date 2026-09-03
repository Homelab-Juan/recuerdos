# Task Index

Authoritative index of active task contracts. Completed and abandoned task notes
are historical; use `../archive/INDEX.md` only when prior implementation detail
is required.

Last reconciled: 2026-09-02 (statuses verified against git).
Product backlog order + house rules: [`ROADMAP.md`](ROADMAP.md).
Project workstreams: [`../projects/INDEX.md`](../projects/INDEX.md).
GitHub mirror (one issue per stable task ID): [`../archive/github-tracking.md`](../archive/github-tracking.md).

## awaiting-review

- [`wealth-emergency-fund-account-breakdown`](wealth-emergency-fund-account-breakdown.md) — account-level emergency-fund allocation detail + goal contributions. Core sheets in tree (`5e5e50f7`, `617cc005`, `c853e293`); final review + release-gate verification outstanding.

## blocked
- `finance-sinking-funds-cleanup` — blocked: runtime staging authorization for cleanup-owned application paths (or an authorized capability that can stage deleted/modified app files). No cleanup commit is recorded; the replacement investigation delivered its findings (3 decisions locked 2026-09-01), the Phase A1 implementation is committed (`8dc87321` + fix `e998d6dd`; review attempt 1 failed 2026-09-02, attempt-2 re-review 2026-09-02: **PASS**), and the Phase B build is committed (`f0078c85`) and its review passed 2026-09-02 (attempt 1: PASS_WITH_COMMENTS).

## abandoned
- Sinking-funds task records are retained as historical artifacts; replacement: [`finance-sinking-funds-replacement-investigation`](finance-sinking-funds-replacement-investigation.md).
- `finance-sinking-funds-annual-provisions`, `finance-sinking-funds-persistence-integrity`, `finance-sinking-funds-persistence-runtime`, `finance-sinking-funds-persistence-runtime-v2`, `finance-sinking-funds-math-timeline`, `finance-sinking-funds-math-timeline-v2`, `finance-sinking-funds-math-timeline-v3`, and `finance-sinking-funds-wealth-ui` — abandoned by the cleanup; their implementation paths were retired and their records remain historical. Replacement is investigation-only: [`finance-sinking-funds-replacement-investigation`](finance-sinking-funds-replacement-investigation.md).
- `perf-08` / category visibility — reconcile the `listAll(userId)` API and the stale `useFinanceCategories` contract test before changing category runtime behavior. No security-sensitive change committed. Unblocker: test/API contract reconciliation (see `../reviews/bug-category-visibility-review.md`, `perf-08-review.md`).
- [`perf-11-local-first-instant-navigation`](perf-11-local-first-instant-navigation.md) — true route-warming slice failed review (TypeScript errors, failing transaction contracts, duplicated warm-loader, concurrent finance edits mixed in). Slices already shipped: Phase 0/Budget `e315434`, Wealth `32aaee1d`, prewarm contracts `53acbd15`, health `0c5bad32`, fitness `cc8ab8ef`.

## to-do

Ordered by dependency and user value (product order: [`ROADMAP.md`](ROADMAP.md)):

1. [`sync-conflict-protocol`](sync-conflict-protocol.md) — versioned base/local/remote snapshots + optimistic concurrency. Depends on: `perf-10` (done).
2. [`sync-durable-conflicts`](sync-durable-conflicts.md) — durable conflict records + Keep local / Keep remote / Review later. Depends on: 1.
3. [`sync-field-level-merge-ui`](sync-field-level-merge-ui.md) — three-way field merge, prompt only on same-field conflicts. Depends on: 2.
4. `sync-web-persistence` — safe OPFS-backed web SQLite with tested fallback. Depends on local-first readiness (done).
5. `navigation-device-harness` — native back/gesture/deep-link test coverage.
6. `navigation-error-boundaries` — retry/reset behavior for persistent finance tabs.
7. `test-and-typecheck-cleanup` — no contract yet (create before implementing): fix or update the 15 drifted source-contract tests + 61 pre-existing typecheck errors logged in `../archive/refactor-state.md`.
8. [`finance-sinking-funds-replacement-investigation`](finance-sinking-funds-replacement-investigation.md) — findings delivered (report §5): 3 decisions locked 2026-09-01 (A1 scope, SMOOTHED goal-pace, pro-rata attribution); report committed to git. Implementation: `finance-sinking-funds-replacement-phase-a1` (done 2026-09-02, review attempt 2 PASS — see recently completed), item 9 Phase B (done 2026-09-02, review attempt 1 PASS_WITH_COMMENTS — see recently completed).
9. [`finance-sinking-funds-replacement-phase-b`](finance-sinking-funds-replacement-phase-b.md) — **done 2026-09-02** (build `f0078c85`; review attempt 1 2026-09-02: **PASS_WITH_COMMENTS**, 0 major / 4 minor — `../reviews/finance-sinking-funds-replacement-phase-b-review.md`; follow-up 2026-09-02 closed all 4 minors; see recently completed) (open questions resolved as locked in the contract: (1) emergency-withdrawal flow stays Phase C, (2) truthful caps + purpose tags stay Phase C accordingly, (3) A1 review attempt 2 PASS is the confirmation to start): multi-reserve generalization of `finance_emergency_funds` (`m0018`: drop `one_active` partial index + `kind` column `emergency | provisioning`), per-kind singleton locally + in `applyChanges`, all-reserves capacity netting (risk #1), tied-reserve policy in `useFundsSource` (provisioning never a withdrawal source), reserves-list UI with the "Gastos anuales" target wired to A1's `sumMonthlyQuotas`/`quotaForTarget` (2852.79 / 3000 → 250.00 / 237.7325), 8 test files rewritten (67 tests). Due-date drawdown, emergency-withdrawal UX, purpose tags, truthful caps, BNPL, and the G1 interval fix stay excluded (Phase C, not authorized). Depends on: `finance-sinking-funds-replacement-phase-a1` (done 2026-09-02, review attempt 2 PASS).

## in-progress

Finance parity workstream (Excel workbook parity):

8. [`finance-excel-parity-plan`](finance-excel-parity-plan.md) — Master plan & architectural specification for Excel workbook parity.
10. [`finance-actuarial-emergency-runway`](finance-actuarial-emergency-runway.md) — Actuarial emergency runway calculus (3/6/12 mo) & net savings capacity.
11. [`finance-weekly-installment-agenda`](finance-weekly-installment-agenda.md) — Weekly BNPL, loan & installment payment agenda with weekly subtotals.
12. [`finance-life-sphere-cost-centers`](finance-life-sphere-cost-centers.md) — Life-sphere cost-center categorization & aggregate totalizers.
Sinking-funds replacement workstream (wealth):

13. [`finance-sinking-funds-replacement-phase-c`](finance-sinking-funds-replacement-phase-c.md) — contract drafted 2026-09-02, **NOT authorized** (authorization is a separate explicit user decision resolving the contract's 4 open questions, then build + independent review — same rhythm as B): due-date drawdown (`drawDown` op, plan book only), partial drawdown, catch-up + one-tap top-up, cycle reset, emergency-withdrawal UX with coverage-impact panel (consumes A1's `redistributeAfterWithdrawal`), distinct ledger `purpose` tags (`m0019` additive `reserveId`/`recurringId`), truthful caps `available = totalAllocated − withdrawn`; ADR-05 records the derived-ledger decisions. Depends on: Phase A1 (done, review PASS) + Phase B (done, review PASS 0/0).

## deferred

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
  [`../archive/refactor-state.md`](../archive/refactor-state.md) ledger and
  archived review evidence.

- `finance-sinking-funds-replacement-phase-b` — multi-reserve generalization: `finance_emergency_funds` gained the `kind` column (`m0018`, `one_active` partial index dropped), per-kind singleton enforced locally and in `applyChanges` (server-side tested), all-reserves capacity netting (two reserves never claim the same balance), tied-reserve policy in `useFundsSource` (provisioning never a withdrawal source), reserves-list UI with the "Gastos anuales" fundable target wired to A1 (2852.79 / 3000 → 250.00 / 237.7325). `f0078c85` (2026-09-02; review attempt 1 2026-09-02: PASS_WITH_COMMENTS — `../reviews/finance-sinking-funds-replacement-phase-b-review.md`; follow-up 2026-09-02 closed all 4 minors — heroQuota pace unification proven fail-before/pass-after, `m0018` re-run tolerance in both drivers, `{kind}` i18n comment; tsc 61 same set, 1616 passed / 13 failed ⊆ the documented set). Baseline held: 61 tsc errors identical pre/post, +16 tests all passing, the 4 sanctioned WealthScreen failures resolved. Phase C not authorized.
- `finance-sinking-funds-replacement-phase-a1` — annual provisioning: canonical `goalPace` core, additive `finance_recurring` split widening (`m0017` + Convex codegen + FK-remap tests), pure `installmentGroups`/`annualProvisioning` model with the 2852.79 / 237.7325 / 3000 golden fixtures (real IBI 126.82 + 73.97 split), read-only provisioning UI. `8dc87321` + attempt-2 fix `e998d6dd` (2026-09-02; review attempt 1 failed 2026-09-02, attempt-2 re-review 2026-09-02: PASS — `../reviews/finance-sinking-funds-replacement-phase-a1-review.md`). Baseline held: 17 stable failures / 61 tsc errors identical pre/post.
- `finance-sinking-funds-persistence-integrity` — durable sinking-fund and monthly-funding persistence, repository operations, migration integrity, and sync mappings. (2026-09-01, review PASS_WITH_COMMENTS — `../archive/reviews/finance-sinking-funds-persistence-integrity-review-4.md`; implementation `0aac2fb9`.)
- `finance-sinking-funds-cleanup` — coordination is blocked pending runtime staging authorization; no cleanup commit is recorded. Replacement investigation remains the only authorized follow-up.
- `global-navigation-redesign` — 5-tab bar + finance chips + Hogar shell. `dfc36c42` (2026-08-31).
- `finance-overview-visual-upgrade` — `678227af` (2026-08-30).
- `home-tab-redesign` — `7a471dc0` (2026-08-30).
- `finance-manual-recurring-goal` — manual recurring "Pagos manuales" + goal eligibility. `60f1d554`, `e0987cbe` (2026-08-30).

## Status rules

Use exactly these statuses: `to-do`, `in-progress`, `awaiting-review`,
`blocked`, `completed`, `deferred`, `needs-triage` (vocabulary + metadata
  convention: [`../archive/CONTROL.md`](../archive/CONTROL.md)).

- `blocked` entries must name the unblocker.
- `awaiting-review` entries: build done, review pending or active.
- A task is `completed` only when review passed + commit recorded here and in
  `../archive/refactor-state.md`.
- New task notes are optional; create them when they provide useful context.
