# Recuerdos — Frontend Rebuild Plan (ground-up, v2)

Status: **proposed** — Step 1 of the orchestrator kickoff. No code touched.
Supersedes: `docs/architecture/FRONTEND_REDESIGN_PLAN.md` (v1, reuse-based
framing — historical reference only; its D1–D5 do not carry forward).

Scope rule (hard line): everything above the local-first storage engine is
open to rebuild — all screens, navigation, components, design system,
theming, and all data-access hooks/queries between UI and SQLite. Fixed
floor, not open under any framing: SQLite/Drizzle table schema,
migrations, `SyncProvider` + watermark reactive sync, Convex as transport.
Any screen need that implies a table/column/sync change is an
**authorization question** (§7), not a silent workaround.

Tooling decisions that stand (not UI-shape): NativeWind v5 for styling;
dev only (`joyous-goldfinch-620`), never prod.

## 1. Real DB schema inventory (source of truth for what screens can show)

Read directly from `lib/db/schema/*.ts`. 35 tables total.

### 1.1 Finance — 24 tables (`lib/db/schema/finance.ts`)

Primary entities (user-owned, synced):

| Table | Key columns | What it actually is |
|---|---|---|
| `finance_accounts` | name, type, currency, initial/currentBalance, parentAccountId, credit fields (limit, paymentDay, resetDay, installmentMonths, interestRate, closingTime, timezone) | cash/bank/credit/investment accounts; self-referencing hierarchy |
| `finance_transactions` | accountId, name, amount, categoryId, kind, toAccountId, loanId, savingId, recurringId, storeId, splitGroupId/splitStatus/isSplit, pillar, goalAllocations (json), participants/tags (json), receiptPath, occurredAt, dayKey, transactionTime, source, excludeFromBudget, cycleAttributionStatus | the central fact table; ~25 columns incl. transfer/loan/split/saving edges |
| `finance_categories` | name, parentIds (json) + parentId, color, icon, monthlyBudget, isSystem | hierarchical categories with per-category budget |
| `finance_stores` | name | merchant directory |
| `finance_loans` | name, startDate, termMonths, paymentDay, rateType, initialRate, current/firstInstallment, remainingPrincipal, originalPrincipal, totalPaid, import fields, weekendRule, review fields, accountId, categoryId | amortizing loans incl. imported-loan support |
| `finance_recurring` | accountId, categoryId, name, amount, kind, frequency, dayOfMonth/dayOfWeek/daysOfMonth (json)/interval/monthOfYear, hour, cycle fields, creditAccountId, budgetRuleId, loanId, weekendRule, activateFromDayKey, parentRecurringId, installmentPercent, isActive | scheduled templates incl. installment splits |
| `finance_budgets` | name | budget containers |
| `finance_budget_rules` | categoryId, budgetId, pillar, kind, amount, frequency, goalId, monthKey, monthOfYear, isActive | the actual budget lines (pillar/kind/frequency matrix) |
| `finance_goals` | name, pillar, categoryId, purpose, recurringId, targetAmount, startDayKey, estimatedGoalDayKey, userMonthlyPace, isActive | savings goals with pace tracking |
| `finance_emergency_funds` | kind, name, targetAmount, totalAllocated, isActive | emergency + sinking funds |
| `finance_emergency_fund_allocations` | emergencyFundId, accountId, amount | where the fund money physically sits |
| `finance_wealth_allocations` | transactionId, pillar, purpose, amount, goalId, assetId, reserveId, recurringId, order | per-transaction wealth split ledger |
| `finance_investment_groups` / `finance_investment_assets` | name, parentGroupId / assetType, symbol, provider, parentGroupId, isActive | investment hierarchy |
| `finance_savings` | name, targetAmount, targetDate, totalSaved | simple savings pots |
| `finance_loan_rate_periods` | loanId, startDate, rate, origin | rate history (variable-rate loans) |
| `finance_loan_amortization_events` | loanId, dayKey, amount, type, strategy, fee (json), principal/feeTransactionIds | amortization ledger linked back to transactions |
| `finance_loan_balance_adjustments` | loanId, dayKey, bankBalance, reason | bank-reconciliation corrections |
| `finance_split_items` | transactionId, order, amount, categoryId, savingId, note | split-transaction line items |
| `finance_notifications` | kind, loanId, dayKey, readAt, dismissedAt | loan notifications inbox |
| `user_preferences` | key, value | generic KV prefs |
| `share_grants` | ownerId, granteeId, domain, resourceType, resourceId | cross-user sharing grants |

Derived/engine-owned (UI reads, never writes directly):

| Table | Notes |
|---|---|
| `finance_account_balances` | per-account movement cache |
| `finance_monthly_summaries` | per-month income/expense/credit/net + json blobs (categoryTotals, accountMovements, loanPayments, savingContributions, recurringTransactions) |

Data-access layer today: ~24 repositories under
`lib/repositories/finance/` + ~60 hooks under `domains/finance/hooks/`
(the largest hook surface in the app by far — a prime rewrite target,
§5.1).

### 1.2 Fitness — 6 tables (`lib/db/schema/fitness.ts`)

| Table | Key columns |
|---|---|
| `fitness_routines` | name, exercises (json snapshot) |
| `fitness_exercises` | routineId, name, sets, reps, order, trackSides, notes |
| `fitness_calendar_assignments` | dayKey, routineId — unique `(userId, dayKey)`: one routine per day |
| `fitness_workout_logs` | exerciseId, dayKey, setNumber, reps, weight, side |
| `fitness_exercise_notes` | exerciseId, dayKey, notes |
| `fitness_workouts` | externalId, dayKey, startedAt/endedAt/durationSeconds, name, healthKitData (json), userMeta (json), source — imported workouts |

Repositories: `routineRepository`, `workoutRepository`. Note: the
`domains/routines` UI is a thin wrapper over these same fitness tables —
there is no separate routines storage.

### 1.3 Health — 3 tables (`lib/db/schema/health.ts`)

| Table | Key columns |
|---|---|
| `health_trackers` | type, name, enabled, sortOrder, config (json), lastEventAt, archivedAt — unique `(userId, type)` |
| `health_events` | trackerId, trackerType, occurredAt, dayKey, parentEventId, cycleDay/cycleLength, data (json), source |
| `health_tracker_items` | trackerId, trackerType, parentId, name, status, attributes/tags (json), archivedAt |

Repositories: `trackerRepository`, `eventRepository`, `stepsGoal`.

### 1.4 Sync engine — 4 tables, OFF LIMITS (`lib/db/schema/sync.ts`)

`sync_queue`, `sync_meta`, `sync_logs`, `sync_id_map`. The full synced
table list also lives in `lib/sync/tableMap.ts`. No screen reads these
except settings/sync-status (reads `sync_logs` read-only) — that stays.

### 1.5 Domains with NO tables (design from absence)

- **Hogar**: zero tables, screen is an `EmptyState` placeholder
  (`domains/hogar/HogarScreen.tsx`). Any real hogar feature = new schema
  → authorization question (§7 Q1).
- **Activity** (`domains/activity`): derived-only — joins workout-day +
  health-timeline data per day. No storage of its own; rebuild as a
  read-model over fitness+health.
- **Social**: server-authoritative identity graph by design — no SQLite
  tables, no repositories, no `TABLE_MAP` entries (see
  `docs/architecture/social.md` §6 Q7). Rebuild UI against Convex
  queries directly; do not "fix" it into the local-first path.
- **Home** (`app/index.tsx` + `useHomeData`): aggregation-only landing;
  no storage of its own.

## 2. Screen-by-screen rebuild plan

Hook verdicts use three labels: **KEEP** (exposes what the screen needs),
**REWRITE** (forces awkward shape / over-fetches / duplicates another
hook), **DROP** (nothing uses it after rebuild). Per-screen hook audits
happen inside each implementation task file — verdicts below are the
starting hypothesis from the schema, not the audit itself. Finance's ~60
hooks are expected to collapse to roughly one query-hook per screen plus
shared form/mutation hooks.

Conventions applying to every screen: `useTheme()` tokens only, no
hardcoded colors; user strings in `i18n/es.ts` + `i18n/en.ts`; WCAG 2.1
AA + zero axe violations on `/`, `/finance`, `/workouts`, `/health`,
`/settings/user`, `/finance/budget`, `/finance/recurrentes` before and
after; desktop = detailed view, mobile = useful/summarized view (judged
per screen below from data volume/cardinality).

### 2.1 Home — `app/index.tsx` (aggregation landing)

- Shows: cross-domain today-view — finance position (net for month),
  today's routine + workout status, latest health signals, pending loan
  notifications. All derived; reads `finance_monthly_summaries`,
  `finance_notifications` (unread), `fitness_calendar_assignments` +
  `fitness_workout_logs` for today, `health_events` latest per tracker.
- Hook: `useHomeData` → **REWRITE** as a thin aggregator over the
  per-domain screen queries below (no independent fetching logic).
- Desktop: multi-column summary dashboard. Mobile: stacked today-cards,
  each deep-linking to its domain.

### 2.2 Finance

Current routes: `index` (dashboard), `summary`, `accounts`, `budget`,
`categories`, `stores`, `recurrentes`, `loans/[id]`, `wealth`,
`configuration`, `spending-by-hour-store`.

| Screen | Shows (from schema) | Data source | Hook verdict | Desktop / mobile |
|---|---|---|---|---|
| Dashboard (`index`) | month income/expense/net, top categories, account balances, upcoming recurrings, unread loan notifications | `finance_monthly_summaries`, `finance_accounts` + `finance_account_balances`, `finance_recurring` (active, next due), `finance_notifications` | `useFinanceDashboard`, `useDashboardData`, `useFinanceOverview` → **REWRITE** into one `useFinanceDashboard(monthKey)` | Desktop: full grid (stats + charts + lists). Mobile: balance hero + month stats + shortcuts |
| Summary (`summary`) | month detail incl. credit-vs-cash split, category totals, loan payments, saving contributions | `finance_monthly_summaries` row + drill-down to `finance_transactions` | `useMonthlySummary(s)`, `useFinanceScreenData` → **REWRITE** into `useMonthDetail(monthKey)` reading the summary row first, transactions only on drill-down | Desktop: full breakdown tables. Mobile: totals + expandable sections |
| Transactions (part of `index` today — promote to first-class query) | paginated ledger w/ filters (account, category, store, day range, splits) | `finance_transactions` + joins to categories/stores/accounts, `finance_split_items` on expand | `usePaginatedTransactions`, `useTransactions`, `useTransactionsScreenData` → **REWRITE** into one paginated `useTransactionLedger(filters)` | Desktop: dense table w/ inline filters. Mobile: list + bottom-sheet filters, newest-first |
| Accounts (`accounts`) | account list w/ current balances, hierarchy (parentAccountId), credit terms | `finance_accounts` + `finance_account_balances` | `useAccounts`, `useAccountForm` → **REWRITE** (form hook **KEEP** pattern, new impl) | Desktop: table incl. credit columns. Mobile: card list, detail sheet |
| Budget (`budget`) | pillar/kind/frequency rule matrix + actual-vs-planned per rule | `finance_budget_rules` + `finance_budgets`, actuals from `finance_transactions` (excludeFromBudget=0) | `useBudgetScreenData`, `useBudgetTree`, `useBudgetPillarViewData`, `useBudgetYearGrid`, + ~10 more budget hooks → **REWRITE** into `useBudgetView(budgetId, monthKey)` + one form hook | Desktop: matrix/year-grid (needs width). Mobile: pillar list → rule detail |
| Categories (`categories`) | hierarchy (parentIds), colors/icons, per-category monthlyBudget vs actual | `finance_categories` + transaction aggregates | `useFinanceCategories`, `useCategoryForm` → **REWRITE** | Desktop: tree table. Mobile: flat list w/ search |
| Stores (`stores`) | merchant list + spend per store | `finance_stores` + transaction aggregates | `useStores`, `useStoreForm`, `useSpendingByHourStore` → **REWRITE** (hour-analysis becomes a section of store detail, not a route) | Both: list → detail w/ stats |
| Recurrings (`recurrentes`) | active templates, next-due forecast, installment-split chains (parentRecurringId), loan-linked | `finance_recurring` | `useRecurringStatus`, `useRecurringForm`, `useRecurringYearGrid`, `useSyncBudgetWithRecurrings` → **REWRITE** into `useRecurringsView()` + form hook | Desktop: calendar/year-grid forecast. Mobile: upcoming list |
| Loan detail (`loans/[id]`) | schedule, rate periods, amortization events, balance adjustments, notifications, linked transactions | `finance_loans` + `finance_loan_rate_periods` + `finance_loan_amortization_events` + `finance_loan_balance_adjustments` + `finance_notifications` + `finance_transactions` (loanId) | `useLoanDetail`, `useLoanForm`, `useLoanBalanceAdjustment`, `useRateReviewForm`, `useAmortizationForm`, `useLoanNotifications` → **REWRITE** into `useLoanDetail(loanId)` + focused mutation hooks | Desktop: full ledger (schedule + events + adjustments side by side). Mobile: status hero + tabs |
| Wealth (`wealth`) | pillars, goals w/ pace, emergency/sinking funds + allocations, investments, savings pots | `finance_wealth_allocations`, `finance_goals`, `finance_emergency_funds` + allocations, `finance_investment_groups/assets`, `finance_savings` | `useWealthManagement`, `useFinanceGoals`, `useGoalForm`, `useWealthAllocationPriority`, `useEmergencyWithdrawal`, `useAnnualProvisioning` → **REWRITE** into `useWealthOverview()` + per-entity hooks | Desktop: pillar dashboard. Mobile: goals-first, funds second |
| Configuration (`configuration`) | prefs, sharing grants, setup status | `user_preferences`, `share_grants` | `useFinanceSetupStatus`, `useFinanceSharing`, share-modal hooks → **REWRITE** slim; sharing UI consolidates the four share-modal hooks into one | Same both form factors |
| `spending-by-hour-store` route | Fold into store detail (§ table above). Route **removed** in rebuild; keep redirect or drop per nav plan. | — | **DROP** as route | — |

### 2.3 Fitness & routines — `app/workouts/*`

Current routes: `index` (day view), `plan-vs-actual`, `timeseries`.
Routines UI (`domains/routines`, no route of its own) merges here —
it edits the same `fitness_routines`/`fitness_exercises` tables.

| Screen | Shows (from schema) | Data source | Hook verdict | Desktop / mobile |
|---|---|---|---|---|
| Workout day (`index`) | assigned routine for day (1/day uniqueness), exercises + sets/reps/weight logs, notes, sides | `fitness_calendar_assignments` + `fitness_routines`/`fitness_exercises` + `fitness_workout_logs` + `fitness_exercise_notes` | `useWorkoutDay`, `useWorkoutDetail`, `useActivityDay` → **REWRITE** into one `useWorkoutDay(dayKey)`; `useRoutines` → **REWRITE** as routine-library management hook | Desktop: day column + library side panel. Mobile: day-first, log sets inline |
| Plan vs actual (`plan-vs-actual`) | assigned vs logged volume heatmap over date range | assignments + logs aggregated | `usePlanVsActualHeatmap` → **KEEP** (narrow, serves the view) | Desktop: full heatmap. Mobile: week-strip + summary |
| Timeseries (`timeseries`) | per-exercise weight/reps progression; imported workouts overlay | `fitness_workout_logs` + `fitness_workouts` | `useWorkoutTimeSeries`, `useWorkoutList` → **REWRITE** into one `useExerciseProgress(exerciseId)` | Desktop: multi-series charts. Mobile: one exercise at a time |
| Routine library (merged, no new route) | CRUD routines + exercises | `fitness_routines`, `fitness_exercises` | current `useRoutines` → **REWRITE** | Desktop: side panel. Mobile: separate tab/section |

### 2.4 Health — `app/health/*`

Current routes: `index` (dashboard+timeline), `trends`, `goal-history`.

| Screen | Shows (from schema) | Data source | Hook verdict | Desktop / mobile |
|---|---|---|---|---|
| Health home (`index`) | enabled trackers (sortOrder), recent events timeline, quick-add | `health_trackers` + `health_events` (latest N per tracker) + `health_tracker_items` | `useHealthDashboard`, `useHealthTimeline`, `useHealthQuickActions` → **REWRITE** into `useHealthHome()` + `useHealthTimeline(trackerId, range)` | Desktop: trackers sidebar + timeline. Mobile: tracker chips + timeline |
| Trends (`trends`) | per-tracker aggregates over range (weight/measurement series, injection cycles) | `health_events` by trackerType/dayKey | `useHealthTrends` → **KEEP** pending per-screen audit | Desktop: multi-chart grid. Mobile: one tracker at a time |
| Goal history (`goal-history`) | steps-goal changes over time | stepsGoal store | `useStepsGoalHistory` → **KEEP** pending audit | Same both |
| Settings (`useHealthSettings`, `useInjectionCycle`) | tracker config, cycle params | `health_trackers.config` | → **REWRITE** into tracker-form hooks | Same both |

### 2.5 Hogar — `app/hogar/index.tsx`

Today: `EmptyState` only, zero tables. The rebuild does NOT design a
hogar product — that needs a product decision + new schema (→ §7 Q1).
Rebuild scope: give it the standard screen shell (nav, header, empty
state) so it stops looking broken, nothing more.

### 2.6 Social — `app/social/index.tsx`

Server-authoritative (Convex queries, no SQLite). Rebuild the hub UI
against existing Convex queries; `useSocialHub`, `useFriends` →
**KEEP** pending audit. Identity/auth flows (`app/auth/*`,
`app/oauth/callback`) are out of rebuild scope except visual alignment
via tokens.

### 2.7 Settings — `app/settings/user.tsx`

User prefs + sync status (read-only `sync_logs`) + export/restore.
Hooks (`useUserSettings`, `useSyncStatus`, `useDatabaseExport`,
`useRestore`, `useSyncLogsExport`) → **KEEP** pending audit; visual
rebuild only. Sync internals untouched.

## 3. Navigation & information architecture

Starting reference: `docs/architecture/NAVIGATION_IA_FINDINGS.md`,
`docs/architecture/cross-cutting/navigation.md`,
`SHARED NAVIGATION MAP`. Re-derive, don't adopt: the current tab/route
structure grew around existing screens (incl. the
`spending-by-hour-store` one-off route §2.2 proposes removing).

- Bottom tabs (mobile) / sidebar (web): Home, Finance, Workouts,
  Health, Social — hogar stays as a placeholder entry until Q1 is
  decided; settings via avatar/gear as today.
- Finance sub-nav: dashboard, transactions, budget, recurrings, loans
  (list — new; today only `loans/[id]` detail exists), wealth, more
  (accounts, categories, stores, configuration). A loans **list** screen
  is new UI over an existing table — no schema change.
- Shared primitives kept: `useUrlTab`, `tabState`, section chips —
  **REWRITE** visuals, keep URL-tab contract so deep links survive.
- Every route reachable from nav (orphan audit from
  NAVIGATION_IA_FINDINGS applies to the new map, not the old one).

## 4. Token / theme architecture

Stands from v1 (tooling, not UI-shape): NativeWind v5 + `useTheme()`.
Current pieces (`shared/ui/theme/`): `tokens.ts`, `themes.ts`,
`modernTokens.ts`, `victorianTokens.ts`, `bubbleTokens.ts`,
`ThemeProvider`, plus the v5 token bridge work already landed.

Rebuild requirements:

1. **Single token contract**: `tokens.ts` defines every semantic slot
   (surface, text, accent, status, chart palette…); themes are pure
   value-sets implementing it. No component reads a theme file directly
   — only the contract via `useTheme()`.
2. **Modern default + real dark mode**: both shipped and axe-clean on
   every gate route, in both themes, from the first domain batch.
3. **Future-skin ready**: "Victorian reimagined" (or any theme) lands
   later as a new value-set for the same contract — no component
   rewrites. `victorianTokens.ts`/`bubbleTokens.ts` become reference
   palettes, not parallel systems; consolidate or explicitly keep one
   extra skin during the rebuild (decision per §7 Q4).
4. **Chart/form/status color discipline**: loan states, pillar colors
   (`pillarColors.ts`), budget status, health trends all draw from
   contract slots so dark mode and future skins inherit correctness.

## 5. Data-access hook architecture (the "above storage" rewrite)

Hooks are not a contract. Target shape after rebuild:

- **One query-hook per screen** (named `use<Screen>Data`), reading
  repositories (which stay — they own persistence and are below the
  rebuild line), never Convex, never SQL in components.
- **Shared read primitives kept**: `useStaleWhileRevalidate`,
  `useWriteCount`/watermark refresh, `useCachedQuery` — these are the
  reactive-sync plumbing adapters, not UI shape. Keep and reuse.
- **Form/mutation hooks** per entity (account, transaction, loan,
  routine, tracker…), built on repositories + write-counter
  invalidation. Current form hooks are reference implementations.
- **Derived-only domains** (activity, home) compose screen queries;
  they fetch nothing themselves (§2.1, §1.5).
- Blast-radius rule per change: caller → hook → repository → SQLite →
  triggers/derived (`finance_account_balances`,
  `finance_monthly_summaries`) → related repositories → tests.
  A green write proves nothing about derived state — verify balances
  and summaries explicitly (existing `postPull`, `triggers` behavior
  is engine, not UI).

### 5.1 Expected hook churn (honest estimate)

Finance ~60 hooks → ~12 screen/entity hooks (dashboard, ledger,
month-detail, accounts, budget, recurrings, loan-detail, wealth,
categories, stores, goals/forms, sharing). Workouts 7 → 3.
Health 7 → 4. The DROP list is produced by the per-screen audits
during implementation, not asserted here.

## 6. Build order (domain by domain, independently shippable)

1. **Foundation**: token contract + theme provider + screen shell
   (Screen/Header/nav/error boundary/skeleton/empty-state) + hook
   conventions + per-batch gate harness (tsc, lint, vitest w/ live
   baseline, axe both themes). No domain UI yet.
2. **Fitness + routines** (smallest schema: 6 tables, 7 hooks, no
   derived tables, no money-math) — proves the pattern end to end.
3. **Health** (3 tables, JSON-event shapes are the interesting bit).
4. **Finance core**: dashboard → ledger → month-detail → accounts →
   recurrings → budget → categories/stores → loans (list new + detail)
   → wealth → configuration. Biggest batch; split into 2–3 shippable
   slices in the task files.
5. **Home + activity** (pure composition once domains land).
6. **Social + settings** (visual rebuild over kept queries).
7. **Hogar shell** (§2.5) + nav orphan audit + final axe sweep.

Each batch: `docs/tasks/frontend-rebuild/<domain>/NN-task.md` task
files, `STATE.md` current after every step, gates after every task,
independent-review pass before the next domain. New failures vs the
live baseline stop the line (per `docs/tasks/critical-bugfixes-status.md`
convention).

## 7. Schema/sync boundary bumps — authorization questions

These are decisions for Juan, not workarounds. Nothing below is approved
by writing it here.

- **Q1 — Hogar**: zero tables. Any real feature (lists, inventory,
  chores…) needs new tables + sync transport. Product decision first;
  rebuild ships the shell only.
- **Q2 — Loans list**: proposing a list screen over existing
  `finance_loans` — UI-only, no approval needed (stated for the record).
- **Q3 — `spending-by-hour-store` removal**: route-level only; table
  untouched. Confirm drop vs redirect.
- **Q4 — Extra theme skins**: keep `victorianTokens`/`bubbleTokens` as
  second skins during rebuild, or consolidate to modern-only + contract?
  No schema impact; visual-scope decision.
- **Q5 — Known gap backlog**: `docs/architecture/SCHEMA_UI_GAPS.md` and
  `DATA_INVENTORY.md` list fields the current UI never surfaces
  (e.g. transaction `participants`, `receiptPath`, loan `weekendRule`
  review fields). Surfacing them is UI-only and in scope; any *new*
  capture/storage need they reveal comes back here as a new question.
- **Q6 — Derived-table pressure**: if a redesigned screen needs an
  aggregate that `finance_monthly_summaries` doesn't carry, the answer
  is compute-in-hook over repository reads, NOT a new derived table or
  trigger — unless explicitly authorized.

## 8. What this plan explicitly does NOT do

- No table/column/migration/sync change (see §7 for the question list).
- No Convex backend behavior change (social queries, sync strategies,
  auth).
- No prod targeting, ever.
- No grandfathering: fin-v1, shared-kit, rendition proposals, and the
  v1 redesign doc are reference material, not constraints. If a landed
  component earns its place in the new system (e.g. Screen shell,
  Skeleton, EmptyState patterns), it is re-adopted deliberately, not
  inherited.
