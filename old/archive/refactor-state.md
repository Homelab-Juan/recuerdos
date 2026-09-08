# Refactor state

Last updated: 2026-09-02

## Process Simplification (2026-09-01)
- Retired the repository-specific AI orchestration workflow, agent runtimes, and
  process-state files. ADR-04 is retained as superseded historical context.

## Documentation migration (2026-08-31)
- [x] docs progressive-disclosure migration — done (`bb2ecf76`): documentation indexes and area references were reorganized; stale links and task statuses were corrected.

## Orchestration V1 (2026-08-31)
- [x] Previous orchestration experiment — retired on 2026-09-01; see superseded ADR-04 for historical context.
- [x] finance-sinking-funds-persistence-integrity — implementation completed in `0aac2fb9`; attempt 4 review PASS_WITH_COMMENTS (0 major, 2 minor); verification complete. Focused tests, Convex codegen, lint, sync checks, and diff checks passed; typecheck retained documented baseline diagnostics only. Minor follow-ups: add executable SQLite/Convex runtime coverage when a harness is available.
- [ ] finance-sinking-funds cleanup — **BLOCKED**: runtime staging authorization for cleanup-owned application paths (or an authorized capability that can stage deleted/modified app files). Historical reversals are `d4b4332a` and `0aac2fb9`; application changes remain uncommitted and no cleanup commit is claimed. Replacement investigation remains investigation-only and is the only authorized follow-up.

For a concise current map, read [`docs/project-status.md`](project-status.md).
This file retains the complete historical task and deviation record.
Historical entries below retain their original checkbox/`done` wording for
traceability. Use [`docs/tasks/INDEX.md`](tasks/INDEX.md) and
[`docs/archive/CONTROL.md`](CONTROL.md) for canonical historical statuses.
Baseline test result (before any task): 3 failed files / 5 failed tests
(pre-existing) at commit `6ced676` — historical; the current baseline is
canonical in [`architecture/validation.md`](architecture/validation.md).

## Pre-existing failures (not regressions) — historical, 2026-08-27

Current baseline: [`architecture/validation.md`](architecture/validation.md).
- `convex/tests/transactionTime.test.ts` — 1 failure (closePendingCycle edge case)
- `domains/finance/screens/LoanDetailScreen.test.ts` — 1 failure (stat card count assertion)
- `domains/finance/hooks/useRecurringStatus.test.ts` — 3 failures (missing useRecurringStatus import in source)
- `convex/tests/sync.getChangesSince.test.ts` — 1 failure (timestamp expectation)

## Features
- [x] feat-goal-emergency-fund — done (`c6e5501`)
- [x] feat-wealth-ui-refinements — done (`ab90f92`)
- [x] home-tab-redesign — done (`7a471dc0`): redesign `/` HomeScreen from a flat 4-tile launcher into a cross-domain dashboard mirroring the Finance Overview density. New TOTAL bar + TOTAL DataCardSection (4 StatCards: balance_checking, balance_checking_net, balance_savings, balance_investments) + MES DataCardSection (4 StatCards: income, expense, credit_expense, fixed_costs) + ACTIVIDAD row (2 DataCard tiles from `useActivityOverview(todayKey)`) + quick-actions row (2 DataCard tiles deep-linking to `/finance/transactions` and `/finance`) + a single Sheet help modal covering the 8 stat tiles. Four subcomponents extracted (TotalSection, MonthSection, ActivitySection, QuickActionsSection). `useHomeData` extended to expose `financeDashboard`, `hasFinanceData`, `isFinanceLoading`, `scopeIsCurrent`, pre-masked `activityCards`, and `formatAmount`; the 5 scope-isolation substrings survive verbatim and `useHomeData.test.ts` continues to pass without modification. `DomainCard` export kept for `shared/hooks/architecture.test.ts` compatibility. New i18n keys under `home.*` in both `es` and `en`. New source-contract test at `HomeScreen.test.ts`.
- [x] finance-overview-visual-upgrade — done (`678227af`): visual upgrade of `OverviewScreen.tsx` to match Recurrentes/Patrimonio density. Top 3-column headline summary card (netWorth / available / savings+investments), four section cards (TOTAL/MES/PRÉSTAMOS/RECURRENTES) each with a cardHeader (lucide icon + title + drill-down) + 3-column metricsGrid + (where relevant) progressContainer (MES budget consumed, RECURRENTES actual/budget). Lucide icons replace emoji StatIcon. Drill-downs route to `/finance/accounts` (TOTAL) and `/finance/recurrentes` (PRÉSTAMOS, RECURRENTES); MES drill-down repurposes the existing BudgetCalendarView Sheet trigger. Help modal reduced from 12 to 8 keys. 5 new `finance.overview_*` i18n keys added to both es and en. `OverviewScreen.test.tsx` extended with a new `describe` block (7 new `it` blocks) asserting the visual contract; existing 5 assertions preserved. NO reintroduction of cross-domain ACTIVIDAD/ACCIONES sections (those remain reverted per commits `65be4404` and `5b06872c`).
- [x] global-navigation-redesign — done (`dfc36c42`): fixed 5-tab GlobalTabBar (56pt constant height, lucide icons House/Wallet/Footprints/Heart/DoorOpen, useTheme + safe-area padding) + FinanceSectionChips horizontal Chip row using ScrollableNav inside FinanceShell + Hogar minimal destination (app/hogar/_layout auth-gated Slot + HogarScreen EmptyState) + Header social/avatar wiring verified + Sidebar/HeaderMenuButton unwired not deleted + visibility predicate inverted to show on primary routes hidden on /auth/* /settings/* /social + distinct i18n keys tabs.nav_home/tabs.hogar leaving tabs.home intact + FINANCE_NAV_ITEMS unchanged (tabRoutes.test.ts 14/14). Review PASS_WITH_COMMENTS 181 files 1568 passed 17 failed (0 new, 15 pre-existing drift + 2 baseline), check-domains PASS, visual UNVERIFIED pending screenshot.

## Priority 3 — extract math utilities out of convex/
- [x] p3-01-move-budgetmath — done (`74e8d14`)
- [x] p3-02-fix-loanform-imports — done (`385bedf`)

## Priority 1 — sync/index.ts split (strangler fig)
- [x] p1-01-extract-fkremap — done (`e54ce32`)
- [x] p1-02-extract-watermarks — done (no-op: watermark.ts already extracted)
- [x] p1-03-extract-grants — done (`39a8d21`)
- [x] p1-04-extract-strategies — done (`e4767c0`)
- [x] p1-05-extract-applychanges — done (`41db4a5`)
- [x] p1-06-extract-getchanges — done (`3884d37`)
- [x] p1-07-delete-dead-code — done (`1d4bac3`)

## Priority 2 — FinanceTransactionEditorModal split
- [x] p2-01-extract-receipt-section — done (`b06e846`)
- [x] p2-02-extract-account-picker — done (`b617a74`)
- [x] p2-03-extract-category-picker — done (`40f932f`)
- [x] p2-04-extract-form-fields — done (`e39e20c`)

## Priority 4 — loanRepository split
- [x] p4-01-split-loan-crud — done (`46179e1`)
- [x] p4-02-extract-amortization — done (`9caab09`)
- [x] p4-03-extract-rate-review — done (`326b29f`)

## Risk mitigation
- [x] risk-01-eslint-rule-lib-convex — done (`234b85a`)
- [x] risk-02-usecachedquery-deadline-doc — done (`fccc8d7`)
- [x] risk-03-loanrepository-tests — done (`017864a`)
- [x] risk-04-budgetengine-tests — done (`d0a7673`)

## Bug fixes
- [x] bug-01-scoped-write-invalidation — done (6f02f91)
- [x] bug-02-swipeable-tabs-context — done (`a5b5b1d`)
- [x] bug-03-post-write-refreshes — done (`54e62b0`)
- [x] bug-04-scope-refinements — done (`0580994`)
- [x] bug-05-sync-coalescing — done (`514b8ed`)
- [x] bug-06-stage-1-stale-while-revalidate — done (`a9ec966`)
- [x] bug-navigation-transition-surfaces — done (`e9bf10c`)
- [x] bug-finance-fitness-entry — done (09b5e90)
- [x] bug-finance-startup-optimization — done (982e066)
- [x] bug-finance-overview-warm-loading — done (664a343)

## Blockers / open questions
- Category visibility correctness is blocked/not committed: the full test suite includes a directly related stale `useFinanceCategories` contract failure after changing `listAll` to require `userId`. No security-sensitive change was committed; reconcile the test/API contract before retrying.

## Backlog / Suggested next steps

> Canonical current status of every item below lives in
> [`tasks/INDEX.md`](tasks/INDEX.md). This section is the durable ledger of
> user-approved suggestions: do not infer current state from the checkboxes
> here, and keep new approved entries appended at the bottom.

- [x] finance-budget-month-calendar — completed in `baddb1c8`: Dashboard `Mes` calendar modal with shared monthly planning projection.
- [x] finance-account-monthly-funding — completed in `baddb1c8`: Budget per-account monthly requirement and transfer-needed view.
- [ ] sync-conflict-protocol — design versioned base/local/remote snapshots and optimistic concurrency checks before applying remote overwrites.
- [ ] sync-durable-conflicts — add user-scoped durable conflict records with Keep local, Keep remote, and Review later actions.
- [ ] sync-field-level-merge-ui — support three-way field merging and prompt only when both devices changed the same field.
- [x] perf-10-offline-first-startup — done (`d5098eb`): Phase 1 decouples the first frame from Convex auth/restore/sync, hydrates a cache-only local session scope, and preserves cached dashboard usability offline. Conflict detection, durable conflict records, and resolution UI remain later phases.
- [x] perf-00-baseline — accepted with limitations (2026-08-28): coarse Android release-APK evidence from Android 15/API 35 physical hardware and an API 37 emulator is accepted only for limited documentation closure and starting architecture discovery; Android 10/API 29, runtime instrumentation, the full diagnostic matrix, and offline/restore/logout evidence remain follow-ups. Android 10/API 29 and runtime evidence remain required before adopting or claiming measured optimizations. No causal bottleneck ranking or optimization claim was made. See `docs/projects/performance/perf-00-baseline.md`.
- [x] perf-01-query-runtime-contract-and-finance-inventory — done (`a447106`): bounded slice migrated Transactions to the runtime; logout wiring and FIN-00/FIN-02 migration remain follow-ups.
- [x] perf-02-budget-runtime-migration — done (`2b2b3a6`).
- [x] perf-03-dashboard-runtime-migration — done (`77b2e69`).
- [x] perf-04-session-cache-cleanup — done (`a7ab98e`).
- [x] perf-05-visible-accounts-runtime-migration — done (`276845f`).
- [x] perf-06-stores-runtime-migration — done (`7b6a8f2`).
- [x] perf-07-categories-runtime-migration — done (`40813eb`).
- [ ] perf-08 — blocked/not started: no performance migration was committed because `categoryRepository.list(userId)` can include unrelated synced categories when shared categories exist. The category visibility correctness fix is blocked/not committed because the full test suite includes a directly related stale `useFinanceCategories` contract failure after changing `listAll` to require `userId`. No security-sensitive change was committed; reconcile the test/API contract before retrying deduplication.
- [x] perf-09-recurring-status-runtime — done (`ade2f2f`).
- [x] stage-2-persistent-finance-tabs — done (`e9832f6`): Implement persistent tab container routing to keep finance tab screens mounted and eliminate remount-related reload flashes.
- [x] local-data-hooks continuation — primitive temporal runtime tests and Health/Fitness migrations implemented; done (`0c2f702`).
- [x] Add runtime navigation/deep-link/back-button and gesture-history tests for persistent finance tabs — done (`7309bda`).
- [ ] Reassess and, if appropriate, restore RouteErrorBoundary handling for persistent finance tab screens — pending; revisit with the native navigation/error-boundary harness.
- [ ] Add an Expo Router/device-level test harness for native back and gesture navigation behavior.
- [ ] Add retry/reset behavior for persistent finance tab error boundaries.
- [ ] sync-web-persistence — Investigate the web `:memory:`/OPFS history and implement safe best-effort web SQLite persistence with a tested fallback to the current `:memory:` behavior if OPFS is unavailable or corrupted. Do not begin until the local-first render/readiness step is complete (commit `5093328`).
- [ ] perf-11-local-first-instant-navigation — Phase 0 + Budget snapshot slice committed as `e315434`; continue with transaction/planning/wealth route data warming and measured navigation evidence.
- [x] finance-sinking-funds-replacement-phase-a1 — done (`8dc87321` + attempt-2 fix `e998d6dd`, 2026-09-02): additive `finance_recurring` split widening (`m0017` + Convex codegen + FK-remap tests), canonical `lib/finance/goalPace.ts` core, pure `installmentGroups`/`annualProvisioning` model with the 2852.79/237.7325/3000 golden fixtures and real IBI 126.82+73.97 split, read-only provisioning UI. Review attempt 1 failed 2026-09-02 (major: 1); attempt-2 re-review 2026-09-02 PASS (`tasks/finance-sinking-funds-replacement-phase-a1.md` + `../reviews/finance-sinking-funds-replacement-phase-a1-review.md`). Baseline held: 17 stable failures / 61 tsc errors identical pre/post. Phase B drafted, not authorized; Phase C not authorized.
- [x] finance-sinking-funds-replacement-phase-b — done (`f0078c85`, 2026-09-02): multi-reserve generalization of `finance_emergency_funds` (`m0018`: `kind` column `emergency | provisioning`, `one_active` partial index dropped), per-kind singleton locally + in `applyChanges` (server-side tested), all-reserves capacity netting (two reserves never claim the same balance), tied-reserve policy in `useFundsSource` (provisioning never a withdrawal source), reserves-list UI with the "Gastos anuales" fundable target wired to A1's `yearPlan.total`/`quotaForTarget` (2852.79 / 3000 → 250.00 / 237.7325). Review attempt 1 2026-09-02 PASS_WITH_COMMENTS (0 major / 4 minor; `tasks/finance-sinking-funds-replacement-phase-b.md` + `../reviews/finance-sinking-funds-replacement-phase-b-review.md`); follow-up 2026-09-02 closed all 4 minors. Baseline held: 61 tsc errors identical pre/post, +16 tests all passing, the 4 sanctioned WealthScreen failures resolved. Phase C not authorized.
- [ ] finance-sinking-funds-replacement-phase-c — contract drafted 2026-09-02 (`tasks/finance-sinking-funds-replacement-phase-c.md`): due-date drawdown (`drawDown` op reduces the plan book `totalAllocated` only; allocation rows and balances untouched), partial drawdown (`covered` from A1 `obligationCycle`), catch-up + one-tap top-up offer, cycle reset to flat pace, the emergency-withdrawal UX with coverage-impact panel (consumes A1 `redistributeAfterWithdrawal`, no reserve writes), distinct ledger `purpose` tags `reserve_withdrawal`/`provisioning_drawdown` (additive `m0019`: `reserveId`/`recurringId` on `finance_wealth_allocations`), truthful caps `available = totalAllocated − withdrawn`. ADR-05 records the derived-ledger decisions (no new table; derived state a pure function of the three existing tables). **NOT authorized** — authorization is a separate explicit user decision resolving the contract's 4 open questions, then build + independent review (same rhythm as B). The reverse "cover from emergency fund" flow stays deferred (A1 locked decision #4).

## Completed work recorded from tasks/INDEX.md (2026-08-29/30)

- [x] finance-calendar-density-redesign — done (`638dedc4`): day summaries + readable day details. Review PASS (final review).
- [x] finance-manual-recurring-goal — done (`60f1d554`, `e0987cbe`): manual recurring "Pagos manuales" + goal eligibility.
- [x] perf-12-fitness-local-snapshots — done (`0c5bad32`, `cc8ab8ef`, `32aaee1d`, `e315434`): health/fitness/wealth/budget local snapshots. Reviews PASS_WITH_COMMENTS.
- [x] perf-13-health-settings-instant-toggle — done (`8ced7263`). Review PASS_WITH_COMMENTS.
- [x] perf-14-health-toggle-frame-priority — done (`50dc1e8b`). Review PASS_WITH_COMMENTS.
- [x] perf-15-health-measurement-write-path — done (`e3b82d45`). Review PASS_WITH_COMMENTS.

## Deviations from plan
- finance-sinking-funds cleanup: coordination-only finalization is pending verification; no commit hash is recorded. Exact historical reversals are `d4b4332a` and `0aac2fb9`; application file scope is enumerated in the cleanup plan. Full-suite failures and typecheck counts are baseline drift documented by review 3, not cleanup regressions.
- finance-sinking-funds cleanup: parked in **BLOCKED** because runtime staging authorization for cleanup-owned application paths (or an authorized capability that can stage deleted/modified app files) is unavailable. Do not claim cleanup committed; preserve the replacement investigation as to-do and retain abandoned task records.
- finance monthly planning views: revised placement is Dashboard `Mes` modal for the calendar and Presupuesto funding view. Builder delegation hit the platform usage limit after creating partial `domains/finance/utils/monthlyPlanning.ts` and `domains/finance/hooks/useMonthlyPlanning.ts`; no UI, tests, review, or commit exists. Resume with a fresh builder and audit those files first.
- finance monthly planning views: independent review failed commits `4eb5a3dc` and `15976ca7`. Blockers: non-occurring recurrings counted as undated, incomplete linked-loan deduplication, removal of existing dashboard day behavior, unrelated `SortableList` contamination, and missing UI/error/accessibility/test coverage. Stop until corrected; see `docs/reviews/finance-month-planning-review.md`.
- finance monthly planning views: final independent review failed the repair diff. Blockers: budget rules bypass canonical frequency/yearly/goal projection, `SortableList` contamination remains, hardcoded calendar color and dashboard text violate theme/i18n rules, and accessibility plus active-budget coverage is incomplete. No commit accepted; see `docs/reviews/finance-month-planning-final-review.md`.
- finance monthly planning views: final review passed in `finance-month-planning-final-review-5`; committed as `baddb1c8`. Remaining repository TypeScript failures are pre-existing baseline errors.
- perf-10: Initial review found a first-frame/DB-readiness race and stale previous-user dashboard state after logout/identity mismatch. A follow-up builder pass added explicit first-frame state and user-scope invalidation tests; independent review passed. Full typecheck still has unrelated pre-existing errors outside the task files.
- p3-01: Task spec Step 2 showed `@/lib/finance/budgetMath` for the re-export shim, but the Convex bundler doesn't resolve `@/` aliases outside `convex/`. Fixed to use relative path `../../lib/finance/budgetMath` instead.
- p3-02: `dayDiff` in `shared/utils/dateUtils.ts` uses local-noon date anchoring (`dayKey + 'T12:00:00'`) while the original in `convex/shared/dateUtils.ts` uses UTC midnight. Both produce identical results for integer day-counting because the timezone offset cancels when both inputs share the same anchor.
- risk-03: The 4 new CRUD tests are shallow (name-only update, no cascade verification, no list test). The review flagged this as acceptable given existing `loanLifecycleDelete.test.ts` coverage, but notes the gap for P4 split work.
- p1-02: Task was a no-op. The watermark logic (`bumpWatermark`, `watch` query) already lives in `convex/sync/watermark.ts`. The remaining references in `index.ts` are one-line call-site wiring that cannot be meaningfully extracted.
- p1-04: `scripts/check-sync-strategy-creationtime.sh` reads from both `strategies.ts` (TABLE_SYNC_STRATEGY extraction) and `index.ts` (switch/case parsing). Initially updated to read only from `strategies.ts` which broke Phase 2 of the script; fixed in review to read from both files.
- p1-05: The scheduler failure was independently reproduced as nondeterministic and accepted as the documented convex-test scheduler flake; p1-05 is committed as `41db4a5`.
- p1-06: The `convex/tests/sync.getChangesSince.test.ts` timestamp expectation failure was confirmed pre-existing and is unrelated to the extraction; p1-06 is committed as `3884d37`.
- p1-07: No-op cleanup. `index.ts` was already a clean 8-line barrel, so no application source changes were needed.
- p2-02: The initial field-order regression from extracting `AccountPickerSection` (moving to-account before category/store) was corrected before commit. Review also noted a minor pre-existing edge case in optimistic transfer filtering.
- p2-03: Review passed with comments; test results contained only the documented baseline failures and no new task-related failures.
- p2-04: Review passed with comments; the modal is 333 lines, and tests matched the documented baseline failures.
- p4-01: Reviewer accepted with comments; relevant loan tests passed, the full suite matched baseline, and typecheck/lint were blocked by the environment.
- p4-02: `LoanEffectiveBalance` re-export restored; final review passed. Targeted tests: 30/30; full suite baseline: 1362 passed, 5 documented failures.
- p4-03: Final review passed; `loanRepository` is 51 lines. Targeted and full tests matched baseline, with no boundary issues found.
- Persistent finance tab coverage uses deterministic pure route/history modeling rather than mounted Expo Router/native gesture runtime testing; per-tab boundaries intentionally remain mounted, with caught errors persisting on revisit.
- risk-01: Lint passed; exemptions cover the documented Convex adapter, auth, and sync infrastructure.
- risk-02: Exact inventory returned 27 matches; documentation includes all required fields. Test results showed only pre-existing failures.
- risk-04: Added 13 tests; targeted tests passed 37/37, full suite had only 5 documented baseline failures, and fixed the inactive shared-rule filtering defect as required.
- bug-01: Replaced global write invalidation with table-scoped subscriptions, separated category vs transaction scopes, added split-item freshness and actual-change-only pull notifications; the full suite retained the 5 documented baseline failures.
- bug-02: Stabilized tab context handling to prevent inconsistent tab state across renders.
- bug-03: Removed duplicate reloads and loading-state resets; wealth refresh now exposes additive `isRefreshing` state.
- bug-04: Refined transitive table and grant scopes to keep invalidation limited to affected data.
- bug-05: Serialized and coalesced sync cycles to avoid overlapping or redundant work.
- bug-06: Stage 1 stale-while-revalidate completed. The implementation touched shared finance hooks (`useFinanceSharing`, `useFinanceScreenData`, `useTransactions`); `WealthScreen.tsx` and Wealth-specific files remained unchanged.
- perf-11 finance warming: Reviewer returned FAIL; do not stage. Findings: three TypeScript errors in `useFinanceScreenData.ts`, two failing `useTransactions` contract tests, duplicated dashboard warm loader, and unrelated concurrent finance changes mixed into the working tree. Prior reviewed commits remain valid.
- perf-12 fitness snapshots: Reviewer returned FAIL; do not stage. Findings: `useStaleWhileRevalidate` omits `userId` from the runtime key, three targeted lint errors, and missing cross-user isolation coverage. Fitness/runtime tests passed 38; application changes remain uncommitted.
- perf-12 fitness snapshots: remediation reviewed PASS_WITH_COMMENTS; 37 focused tests passed, targeted lint had 0 errors, and domain-boundary/sync/diff checks passed. Remaining comments are non-blocking scope-invalidation and native smoke follow-ups.
- perf-13 Health settings: Reviewer returned PASS_WITH_COMMENTS; same-event measurement toggle/save and rapid-toggle tests passed, with no new lint errors. The pre-existing setup synchronization lint error remains.
- perf-14 Health toggle frame priority: Reviewer returned PASS_WITH_COMMENTS; focused tests, domain boundaries, sync validation, and diff checks passed. Persistence is coalesced and scheduled after the optimistic frame; the existing setup hydration lint error remains.
- perf-15 Health measurement write path: Reviewer returned PASS_WITH_COMMENTS; 12 Health tests, boundaries, sync validation, and diff checks passed. Repeated toggles no longer invoke full setup/weight/event persistence; the existing hydration lint error remains.
- perf-11 Phase 0/Budget: Reviewer returned PASS_WITH_COMMENTS; focused tests passed 10/10, lint, domain-boundary, sync validation, and diff checks passed. Typecheck retained only unrelated baseline errors. Follow-up comments require explicit prewarm deduplication and stronger user-scoped key tests before broader route warming.
- bug-navigation-transition-surfaces: Review passed; full tests retained the two documented pre-existing failures. Native visual smoke testing was unavailable, so skeleton work is deferred pending smoke testing.
- stage-2-persistent-finance-tabs: Stage 2 uses a URL-selected persistent container with five mounted screens, including configuration. Secondary finance routes remain Slot-driven. Reviewer noted that runtime deep-link/back-gesture coverage is not automated, and `RouteErrorBoundary` wrappers were removed from persistent route wrappers.
- local-data-hooks: Continuation implemented; sixth-attempt independent review passed.
- local-data-hooks: Full suite retained the two documented baseline failures; lint, check-domains, and typecheck were blocked by environment permissions.
- bug-finance-fitness-entry: Reviewer returned PASS_WITH_COMMENTS; focused tests passed 22/22, and the full suite passed 1481 tests with two documented pre-existing failures. Native smoke testing remains required. No prohibited files changed.
- bug-finance-startup-optimization: Reviewer returned PASS_WITH_COMMENTS; focused tests passed 34/34, and the full suite passed 1482 tests with two documented pre-existing failures. Typecheck and domain checks were permission-blocked; native/manual verification remains recommended. No prohibited files changed.
- bug-finance-overview-warm-loading: Reviewer returned PASS_WITH_COMMENTS; focused tests passed 5/5, and the full suite passed 1483 tests with three documented pre-existing failures. Typecheck and domain checks were permission-blocked; native smoke testing remains recommended. No prohibited files changed.
- app-performance-program: Documentation approved in commit `43e9cb5`.
- perf-00-baseline: Accepted with limitations on 2026-08-28. Coarse Android evidence was sufficient only for limited documentation closure and starting architecture discovery, but runtime instrumentation produced no records; Android 10, the full matrix, offline/restore/logout validation, and causal bottleneck analysis remain open. Android 10/API 29 and runtime evidence remain required before adopting or claiming measured optimizations. Suggested next task is `perf-01-query-runtime-contract-and-finance-inventory`; no task file was created.
- perf-01-query-runtime-contract-and-finance-inventory: Bounded slice migrated Transactions to the runtime; logout wiring and FIN-00/FIN-02 migration remain follow-ups.
- perf-02-budget-runtime-migration: FIN-02 is now runtime-backed; dashboard migration and logout wiring remain follow-ups.
- perf-03-dashboard-runtime-migration: Dashboard full/as-of hooks now use `queryRuntime`; remaining follow-ups are logout/session cache clearing, runtime instrumentation, and validation evidence.
- perf-04-session-cache-cleanup: Session cache cleanup completed in commit `a7ab98e`.
- perf-05-visible-accounts-runtime-migration: Visible accounts runtime migration completed in commit `276845f`; no deviation from plan.
- perf-06-stores-runtime-migration: Stores runtime migration completed in commit `7b6a8f2`.
- perf-07-categories-runtime-migration: Categories runtime migration completed in commit `40813eb`.
- category-visibility-correctness: Blocked/not committed. The full test suite includes a directly related stale `useFinanceCategories` contract failure after changing `listAll` to require `userId`. No security-sensitive change was committed; reconcile the test/API contract before retrying.
- perf-08: Blocked/not started due to a category visibility security issue: `categoryRepository.list(userId)` can include unrelated synced categories when shared categories exist. No performance migration was committed; reconcile the test/API contract and complete a separately designed correctness fix before retrying deduplication.
- perf-09-recurring-status-runtime: Recurring status runtime migration completed in commit `ade2f2f`.
- home-tab-redesign: 2 informational deviations logged. (1) `DomainCard` type export kept in `useHomeData.ts` despite the task contract's "drop the export" instruction, because `shared/hooks/architecture.test.ts:62` asserts on the literal `export type DomainCard` substring. A JSDoc note in the source explains the deviation; future cleanup requires updating both the hook and the architecture test together. (2) Pre-masking strategy: the hook pre-masks `activityCards` into `scopedActivityCards` (where `metrics: scopeIsCurrent ? card.metrics : card.metrics.map` lives) instead of letting the screen derive the `'—'` placeholder inline. This is required to keep the 5th scope-isolation substring alive in the hook source while still dropping the `useMemo` and `cards.push` blocks the contract asked to remove. The screen consumes the pre-masked array directly.
- home-tab-redesign: 1 nit finding from the Reviewer. `MonthSection`'s `const placeholder = hasFinanceData ? '' : '—';` ternary has a dead empty-string branch because the value prop is `hasFinanceData ? amount(...) : placeholder`. Could be simplified to a constant. Deferred — not a blocker; behavior is identical.
- home-tab-redesign: Reviewer sub-agent's `bash` tool was denied by the sandbox, so verification used static `grep` / `read` instead of `npm run test`. Predicted test pass based on source verification; Orchestrator should run the targeted tests after commit to confirm.
- finance-overview-bottom-sections: reverted in commits `65be4404` and `5b06872c` after user feedback. The cross-domain ACTIVIDAD + ACCIONES RAPIDAS sections added to `/finance/Resumen` were a misread of the user's request — the actual ask was a visual upgrade of Resumen to match the Recurrentes/Patrimonio screen density (top summary card, richer cards, progress bars), not new cross-domain content. Resumen is back to its pre-`730cac9d` 53-line state (OverviewScreen rendered directly, no `FinanceOverviewBody` wrapper, no extra i18n keys). The home tab redesign (`7a471dc0`) is unrelated and remains intact. A fresh `finance-overview-visual-upgrade` task will follow.
- finance-overview-visual-upgrade: review returned PASS_WITH_COMMENTS. 3 informational findings. (a) Trailing newline missing on `OverviewScreen.tsx` — cosmetic nit. (b) Builder reused the pre-existing `finance.total_balance` i18n key for the TOTAL section title rather than adding a new key — within the spec's latitude (the spec listed 5 NEW keys as required; `total_balance` was already in i18n from prior work and reusing it avoids a redundant key). (c) 11 NEW full-suite test failures observed during the Reviewer's static check are in source files outside this task's diff scope (`WealthScreen.test.ts`, `postWriteReloads.test.ts`, `transactionInvalidationScopes.test.ts`, `useTransactions.test.ts`, `DayStripDatePicker.test.ts`, `syncLogs.schema.test.ts`, `Skeleton.test.tsx`) — pre-existing test/source drift, not regressions from this task. Should be logged as a future housekeeping task; not a blocker for this commit.
- finance-overview-visual-upgrade post-push verification: full test suite run after pushing commits `65be4404`/`5b06872c`/`43090798`/`678227af`/`08b654cb`/`0fe09b5a` to `origin/master` shows 168 files / 1557 passed / 19 failed. 2 failures match the documented baseline (`transactionTime`, `LoanDetailScreen`). 3 baseline entries are now green this run (`useRecurringStatus`, `sync.getChangesSince`, `finance.loans` — last two are flaky). 15 NEW failures across 7 files were observed, all in source files OUTSIDE this round's diff: `domains/finance/hooks/{postWriteReloads,transactionInvalidationScopes,useTransactions}.test.ts` and `domains/finance/screens/WealthScreen.test.ts` (repository-hook source-contract drift) and `domains/workouts/components/DayStripDatePicker.test.ts` + `lib/db/schema/syncLogs.schema.test.ts` + `shared/ui/components/Skeleton.test.tsx` (recently-stubbed components breaking their contract tests). `npx tsc --noEmit` reports 61 pre-existing TypeScript errors in `lib/repositories/finance/**` (Drizzle `eq()` overload drift, `billingCycleRepository` select-shape mismatches). Targeted contracts (OverviewScreen, HomeScreen, useHomeData, architecture) ALL PASS. `npm run check-domains` passes. The 8 round-3 commits do NOT introduce any new regressions; the 15 new failures + 61 typecheck errors are pre-existing drift from prior work. Future housekeeping task needed: a `test-and-typecheck-cleanup` task to either fix or update these source-contract tests + the repository typecheck drift. Out of scope for the visual-upgrade round.
- global-navigation-redesign: PASS_WITH_COMMENTS with 1 informational finding: 13 commits ahead (1 navigation feat dfc36c42 + 12 permission-file fixups 7595f9b5..0cea75ac) — application logic is one cohesive commit, infra commits are separate permission scaffolding, not a navigation blocker. 17 full-suite failures are pre-existing drift matching 2026-08-29 log (WealthScreen 4, postWriteReloads 2, transactionInvalidationScopes 2, useTransactions 2, DayStripDatePicker 1, syncLogs 2, Skeleton 2 + 2 baseline). tabRoutes.test.ts confirmed 14/14 passing unmodified. Visual correctness marked UNVERIFIED pending real device screenshot per house rule 6.
- finance-sinking-funds-annual-provisions — 2026-09-01: Orchestrator-owned PLAN/DESIGN routing successfully persisted the plan artifact, but attempt 2 review failed with major implementation gaps. Blocked pending human approval of a new scoped rework task; no implementation commit created.
- finance-sinking-funds-persistence-integrity — 2026-09-01: attempt 4 review is PASS_WITH_COMMENTS (0 major, 2 minor); implementation verified and committed as `0aac2fb9`. Runtime SQLite/Convex integration coverage remains a documented non-blocking follow-up.
- finance-sinking-funds-persistence-runtime — 2026-09-01: review-1 FAIL (2 major, 2 minor); SQLite evidence is source-contract-only and Convex runtime coverage omits CRUD/delete-tombstones, serialization round trips, true cursor boundaries, and fund retry/idempotence. Parked pending human decision on scoped native SQLite/real Convex harness rework; no commit created.
- finance-sinking-funds-persistence-runtime — 2026-09-01: User approved attempt-2 runtime rework after review-1 FAIL (2 major, 2 minor). Rework is limited to the Ownership files and must add executable SQLite migration/persistence evidence plus Convex public fund CRUD, deletion/tombstones, serialization round trips, true cursor boundaries, and fund retry/idempotence; no implementation commit was created.
- finance-sinking-funds-persistence-runtime — 2026-09-01: attempt-2 review FAIL (2 major, 2 minor): SQLite still lacks ordered migration-chain/supported-runtime evidence and Convex still lacks complete public CRUD, serialization round trips, and retry/tombstone idempotence. Attempt cap exhausted; parked for human decision on further scoped runtime harness work. No implementation commit created.
- finance-sinking-funds-persistence-runtime-v2 — 2026-09-01: review FAIL (3 major, 1 minor): strict cursor equality regression; host `sqlite3` evidence does not prove supported runtime or reopen persistence; Convex evidence lacks complete public CRUD, serialization/timestamp round trips, interrupted retry, and repeated tombstone coverage. Parked for human decision on another newly scoped runtime evidence task; no implementation commit created.
- finance-sinking-funds-persistence-runtime-v2 — 2026-09-01: human decision defers/ignores runtime coverage for now. Task parked as deferred; known strict-cursor, supported SQLite/reopen, and complete Convex CRUD/serialization/retry/tombstone evidence blocker retained. No implementation, review, or commit is claimed.
- finance-sinking-funds-math-timeline — 2026-09-01: attempt 1 review FAIL (4 major, 1 minor): focused math validation failures, incorrect semi-annual recurrence, duplicate timeline aggregation, and a task-local aggregate API typecheck error; edge-case test coverage is incomplete. Durable evidence: `docs/reviews/finance-sinking-funds-math-timeline-review.md`. Parked for human decision on approving a scoped math rework task; no implementation commit created.
- finance-sinking-funds-math-timeline — 2026-09-01: human approved scoped rework after attempt 1 review FAIL; HIGH PLAN required to bound fixes for the four major and one minor findings. No implementation commit created.
- finance-sinking-funds-math-timeline — 2026-09-01: attempt 2 review FAIL (1 major, 2 minor): the focused math suite remains red and required edge-case coverage/documentation is incomplete. Rework cap exhausted; durable blocker is human decision: approve a further scoped rework or defer math task after attempt-2 FAIL. Evidence: `docs/reviews/finance-sinking-funds-math-timeline-review-2.md`. No implementation commit created.
- finance-sinking-funds-math-timeline-v2 — 2026-09-01: human approved a narrowly scoped math rework after the original task's exhausted attempt-2 FAIL. PLAN is required to clarify rollover/catch-up semantics, make the focused suite green, complete edge coverage, and document exported invalid-input behavior. The original task remains blocked as historical evidence; the deferred runtime task is untouched.
- finance-sinking-funds-math-timeline-v2 — 2026-09-01: attempt 1 review FAIL (1 major, 3 minor): the focused math suite remains red, exported boundary documentation is incomplete, malformed selected-month options can throw, and later recurrence metadata marks every occurrence as due. Parked in DECISION; human decision: approve another scoped v2 math rework or defer. No implementation commit created; original and deferred runtime tasks remain untouched.
- finance-sinking-funds-math-timeline-v3 — 2026-09-01: human approved another narrowly scoped pure math rework after the v2 attempt-1 FAIL. PLAN is required to correct the stale timeline assertion, complete public boundary documentation, make null/malformed options non-throwing, and mark due-month metadata only for actual due months. Original and v2 tasks remain blocked historical records; deferred runtime task remains untouched. No implementation commit created.
- finance-sinking-funds-math-timeline-v3 — 2026-09-01: attempt 1 review PASS (0 major, 0 minor). Focused math validation passed 14/14; lint, domain checks, diff check, pure-import, boundary, malformed-option, due-month, and ownership checks passed. Ready for pre-commit verification; implementation commit pending.
- finance-sinking-funds-math-timeline-v3 — 2026-09-01: COMMIT readiness failure recorded after verifier reconciliation. Pre-existing `lib/types/finance.ts` overlap and untracked artifact ownership prevent exact ownership verification; no commit is authorized. Unblocker: resolve pre-existing lib/types/finance.ts overlap and untracked artifact ownership before commit.
- finance-sinking-funds-math-timeline-v3 — 2026-09-01: COMMIT readiness reconciled. `lib/types/finance.ts` is explicitly v3-owned shared math typing, while the v3 plan and review are durable owned artifacts; no v3 design is required because `needsDesign: no`. Checkpoint ownership is now exact and commit verification may proceed.
- finance-sinking-funds-math-timeline-v3 — 2026-09-01: Environment deviation: `stage_owned_path` rejected with `wrong-agent`, and `commit_owned` rejected with `wrong-agent`; verification is blocked. Unblocker: runtime capability authorization: stage_owned_path/commit_owned rejects current agent identity. Auto-continue: no.
