---
status: draft
last_reviewed: 2026-09-11
owner: juan
related: [OVERVIEW.md, architecture/sync.md, architecture/finance.md, architecture/fitness.md, architecture/health.md]
---

# Data inventory — UI-unification Phase 0 (read-only)

Grounding for what a genuinely useful **global / monthly summary view** could
show, in real numbers. This is data shape only: **no UI, no mockups, no schema
change, no app code, no libraries**. Every number below is a real query result,
not an estimate.

## 0. Scope and method

- **Deployment queried:** Convex **dev** `joyous-goldfinch-620`
  (`.env.local`). **Prod was not queried** — per the repo rule "never target
  production unless explicitly requested." Prod counts will differ; re-run the
  commands below against prod only with explicit sign-off.
- **Method:** `npx convex run --inline-query '<js>'`. Inline queries are
  sandboxed read-only (no network, no writes) and run **cross-user with no auth
  check** — the same diagnostic pattern as `convex/sync/detectDuplicates.ts`.
  Nothing was inserted, patched, or deleted.
- **Coverage:** all **33 tables** in `convex/sync/strategies.ts`'s `TABLE_MAP`.
- **Snapshot date:** 2026-09-11 (see `docs/architecture/cross-cutting/theming.md`
  / navigation docs for the same-day state).
- **Sample caveat (read before using any distribution):** the dev dataset has
  **3 users**, and only **one** (`k17ed9…`) owns substantive finance / fitness /
  health rows; a second user owns 1 category, 1 preference and appears in
  sharing/deletions; the third has none of the 33 tables. Several values are
  visibly **seed/test data** (category names `Test`, `test 4`; a 7-value steps
  series repeated three times). Treat every field distribution as a **shape
  signal for a tiny sample**, not a representative statistic. The honest
  takeaway is "these are the fields that carry data and look trendable", not
  "94% of users do X".

Reproduce with, e.g.:

```bash
npx convex run --inline-query 'return await ctx.db.query("finance_transactions").take(200);'
npx convex run --inline-query 'const u = await ctx.db.query("users").collect(); return u.length;'
```

## 1. Table-level summary (all 33 `TABLE_MAP` tables)

`users` = distinct owners with ≥1 row in the dev snapshot (`—` = no owner
column / owned via parent). "Activity range" uses the most meaningful time
field per table.

| Table | Rows | Users | Activity range (dev) | Notes |
| --- | ---: | ---: | --- | --- |
| `finance_transactions` | 20 | 1 | `2026-07-22` … `2026-09-05` (`dayKey`); one old row `2024-12-01` | the only real ledger |
| `finance_accounts` | 5 | 1 | created `2026-07-22` … `2026-08-17` | 4 types; 1 credit |
| `finance_categories` | 13 | 2 | created `2026-07-22` … `2026-08-30` | 12 for user 1 |
| `finance_stores` | 1 | 1 | `2026-08-27` | trivial |
| `finance_recurring` | 5 | 1 | created `2026-07-22` … `2026-08-30` | |
| `finance_loans` | 1 | 1 | created `2026-08-04` (start `2024-11-21`) | 1 mortgage |
| `finance_loan_rate_periods` | 1 | 1 | `2026-08-04` | |
| `finance_loan_amortization_events` | 0 | — | — | unused |
| `finance_loan_balance_adjustments` | 0 | — | — | unused |
| `finance_budgets` | 1 | 1 | `2026-07-31` | |
| `finance_budget_rules` | 5 | 1 | created `2026-07-22` … `2026-08-30` | |
| `finance_goals` | 0 | — | — | unused |
| `finance_savings` | 0 | — | — | unused (superseded by goals) |
| `finance_monthly_summaries` | 4 | 1 | `2024-12`, `2026-07` … `2026-09` | server-computed |
| `finance_split_items` | 4 | 1 | `2026-07-28` | 2 split transactions |
| `finance_investment_groups` | 0 | — | — | unused |
| `finance_investment_assets` | 0 | — | — | unused |
| `finance_wealth_allocations` | 0 | — | — | unused |
| `finance_emergency_funds` | 2 | 1 | created `2026-08-27` … `2026-09-04` | emergency + provisioning |
| `finance_emergency_fund_allocations` | 3 | 1 | `2026-08-29` … `2026-09-04` | |
| `finance_notifications` | 0 | — | — | unused |
| `fitness_routines` | 3 | 1 | updated `2026-05-25` … `2026-06-28` | |
| `fitness_exercises` | 6 | — | updated `2026-05-25` … `2026-07-23` | via routines (2) |
| `fitness_calendar_assignments` | 17 | 1 | `2025-03-15` … `2026-07-24` | plans |
| `fitness_workout_logs` | 16 | 1 | `2026-02-23` … `2026-03-25` | sets/reps |
| `fitness_exercise_notes` | 5 | 1 | `2026-02-23` … `2026-03-02` | |
| `fitness_workouts` | 7 | 1 | `2026-03-05` … `2026-03-24` | Apple Watch imports |
| `health_trackers` | 5 | 1 | last event `2026-04-03` … `2026-04-28`; updated to `2026-09-10` | 1 of each type |
| `health_events` | 34 | 1 | `2026-04-03` … `2026-07-22` | typed union |
| `health_tracker_items` | 0 | — | — | unused |
| `user_preferences` | 5 | 2 | updated `2026-07-31` … `2026-08-30` | 4 distinct keys |
| `share_grants` | 27 | 2 | created `2026-05-25` … `2026-07-31` | finance only |
| `sync_deletions` | 49 | 2 | deleted `2026-07-23` … `2026-09-04` | tombstones, 14 tables |

Empty-on-dev tables: **`finance_goals`, `finance_savings`,
`finance_investment_groups`, `finance_investment_assets`,
`finance_wealth_allocations`, `finance_notifications`,
`finance_loan_amortization_events`, `finance_loan_balance_adjustments`,
`health_tracker_items`** (9 of 33). The investment/wealth and financial-goal
feature areas have no real data yet.

## 2. Finance — field shapes

### `finance_transactions` (20 rows, 1 user)

- **`kind`:** expense 10, initial_balance 5, income 4, transfer 1.
- **`source`:** auto 8 (recurring/loan-generated), initial_balance 5, manual 1,
  **absent on 6** (older/imported rows).
- **Amounts (absolute):** expense n=10, 5 … 210.92, sum 451.80; income n=4,
  450 … 3100, sum 7100; initial_balance n=5, 50 … 500, sum 1400; transfer n=1,
  100. Median expense ~50 → long tail is driven by the 3100 salary.
- **Optional-field usage:** `categoryId` 12/20 · `name` 13/20 ·
  `recurringId` 8/20 · `loanId` 2/20 · `transactionTime` (`HH:mm`) 3/20 ·
  `isSplit` 1/20 · `storeId` 1/20 · `pillar` 1/20 · `toAccountId` 1/20.
- **Schema-present but 0 usage in dev:** `tags`, `receiptPath`,
  `externalRef`, `participants`, `splitGroupId`, `excludeFromBudget`,
  `creditCardPaymentCreditAccountId`, `loanAmortizationEventId`,
  `savingId`, `cycleAttributionStatus`.
- **Activity:** ~7–8 tx/month (2026-07 = 8, 2026-08 = 7, 2026-09 = 4 partial
  month); one `2024-12-01` loan row. `dayKey`/`occurredAt` both populated 20/20.

### `finance_accounts` (5 rows, 1 user)

- **`type`:** checking 2, credit 1, savings 1, investment 1. **`currency`** EUR
  5/5. **`timezone`** `Europe/Madrid` 5/5.
- Credit-only fields on exactly 1 row: `creditLimit` 3100, `resetDay` 26,
  `closingTime` `23:59`, `paymentDay`, `installmentMonths`, `interestRate`.
  `parentAccountId` set on the credit card (child of a checking account).
- `initialBalance` / `currentBalance` are **0 on all 5** in dev — balances are
  not meaningful here.

### `finance_categories` (13 rows, 2 users)

- Per user: 12 (user 1), 1 (user 2); median 6.5, max 12.
- **Hierarchy:** `parentIds` present on 4/13, always length 1 → a shallow
  two-level tree (e.g. `Calderon` → `Alquiler`/`Comunidad`/`Hipoteca`;
  `Qoyllor` → `Mounjaro`). `parentId` (legacy) unused; `isSystem` unused.
- `color` 9/13 (8 distinct hexes, mostly the pillar palette); `icon` and
  `monthlyBudget` unused. Names are user content (incl. duplicates `Test` ×2).

### `finance_recurring` (5) & `finance_budget_rules` (5)

- Recurring `kind`: expense 3, income 2; `frequency`: monthly 4, manual 1;
  `isActive` true 5/5; `loanId` 1/5; `weekendRule` 1/5. Billing-cycle fields
  (`cycleStatus`, `cycleStartDayKey`, …), installment and `parentRecurringId`
  all unused.
- Budget rules: `kind` fixed 5/5; `pillar` income 2 / expense 3; `amount`
  5/5 (44.13 … 3100); `frequency` monthly 4 / manual 1; all `isActive`.

### `finance_monthly_summaries` (4 rows, 1 user)

- `monthKey`: `2024-12`, `2026-07`, `2026-08`, `2026-09`.
- Numeric range: `income` 0 … 3550, `expense` 0 … 265.05, `netBalance`
  −34.62 … 3492.87.
- Nested arrays: `categoryTotals` 1–4 entries, `recurringTransactions` 1–3,
  `loanPayments` 0–1, **`savingContributions` and `accountMovements` always
  empty** (0) in dev.
- This table is the existing monthly aggregation — a multi-month view can read
  it directly rather than re-aggregating `finance_transactions`.

### Loans, savings, emergency funds, splits

- **`finance_loans`** (1): `rateType` fixed, `termMonths` 360,
  `originalPrincipal` = `remainingPrincipal` = 52000 (nothing amortized in dev
  beyond a 34.62 first installment), `hasProrating` true, `totalPaid` 245.54.
- **`finance_loan_rate_periods`** (1): `origin` agreed, `rate` 2.7,
  `startDate` `2024-11-21`.
- **`finance_emergency_funds`** (2): `targetAmount` 6000 / 1000,
  `totalAllocated` 400 / 100, one `kind:"provisioning"`, one unspecified
  (defaults to emergency). **`finance_emergency_fund_allocations`** (3):
  amounts 100/400/400 against 2 funds, 1 account.
- **`finance_split_items`** (4): two transactions × two 25.00 legs
  (`order` 0/1), each leg categorized.

## 3. Fitness — field shapes

### `fitness_workouts` (7, Apple Watch import via `public_ingestion`)

- `name`: Pilates 2, Entrenamiento de Fuerza Tradicional 2, Yoga 2, Juegos de
  Fitness 1. `durationSeconds` 1200 … 3498 (median ~2198).
- **`healthKitData`** populated 7/7 with **`heartRateData` 20–58 samples** and
  **`activeEnergyData` 21–59 samples** per workout; also `avgHeartRate`
  (76.5 … 115.3), `maxHeartRate` (104 … 157), `minHeartRate`, `intensity`,
  `temperature`, `humidity`, `activeEnergyBurnedKJ`. `userMeta` has `url` and
  `lugar` on exactly 1 row. This is the richest per-record time-series data in
  the whole snapshot.
- Dates: `2026-03-05` … `2026-03-24`; `source` `public_ingestion` 7/7.

### Plans, logs, notes

- **`fitness_calendar_assignments`** (17): `dayKey` `2025-03-15` … `2026-07-24`
  across 3 routines (13/2/2). This is the longest-running activity stream.
- **`fitness_workout_logs`** (16): 5 days (`2026-02-23` … `2026-03-25`), 2
  exercises; `reps` 0 … 50, `weight` 1 … 39, `setNumber` 1–3, `side`
  left/right on 10/16.
- **`fitness_exercises`** (6 across 2 routines): `sets` 3 on all, `reps` 10 on
  all, `trackSides` on 4/6.
- **`fitness_exercise_notes`** (5): free text on 3 days — very low volume.
- Note the **dates do not overlap**: planned assignments run to 2026-07, but
  logged sets stop 2026-03 and watch workouts stop 2026-03. Any "plan vs actual"
  view is thin in dev.

## 4. Health — field shapes

### `health_trackers` (5 — one of each type)

- `type`: weight, steps, calories, medication, measurement; `enabled` 4/5
  (one disabled); `sortOrder` 0–4.
- **`config` shapes** (the per-tracker goal model):
  - weight `{desiredLossRate:0.5, goalWeight:80, unit:"kg"}`
  - steps `{defaultDailyGoalSteps:10000, unit:"steps", monthlyGoals:{"2026-05":{goal:6000, updatedAt:…}, "2026-06":{goal:7000, updatedAt:…}}}`
  - calories `{goalDaily:2400, goalDailyCalories:2400, unit:"cal"}`
  - measurement `{fields:["body_fat","arms","waist","calves","hips","chest","neck","thighs"]}`
  - medication `{intervalDays:7, selectedMedication:"none"}`
  - Note `monthlyGoals` is a **history of goal changes** — trendable.

### `health_events` (34, 1 user)

- **`trackerType` × `data.entryType`:** steps:steps 21, weight:weight 5,
  measurement:measurements 3, medication:health 3, measurement:health 2.
- **`data` union:** 13 distinct payloads across `weight` / `steps` /
  `measurements` / `health/injection` / `health/measurement` (and legacy
  `injection` / `side_effects` subtypes are defined in schema).
- **Values:** weight 95,95,95,97,94 (4 distinct); steps 21 samples but only
  **7 distinct values repeated 3×** (`2197,10386,9369,4158,6458,13816,7903`) —
  clearly seeded; measurements use `body_fat`/`hips`/`waist`.
- `note` and `sourceDetail` are 0/34. `source`: `google_fit` 21, manual 11,
  setup 2. `parentEventId`/`cycleDay` unused; `cycleLength` on 3/34.
- Dates: `2026-04-03` … `2026-07-22`; 32 of 34 events are in 2026-04.
- **`health_tracker_items` is empty** — measurements are stored as events, not
  items, in dev.

## 5. Cross-domain / sync tables

- **`user_preferences`** (5, 2 users): keys `activeBudgetId` ×2,
  `wealthAllocationPriority:savings`,
  `wealthAllocationGoals:savings`, `fundingSourcePreferences:v1`. Values are
  JSON-ish strings (priority order array, funding-source order object).
- **`share_grants`** (27, 2 users, `domain:"finance"` only):
  `resourceType` account 17, budget 8, category 2. Bilateral (both users appear
  as owner and grantee).
- **`sync_deletions`** (49, 2 users): `tableName` share_grants 11,
  finance_split_items 9, fitness_exercises 4, finance_recurring 4,
  finance_categories 3, finance_transactions 3, finance_loan_rate_periods 3,
  finance_loans 3, fitness_calendar_assignments 2, finance_budgets 2,
  finance_goals 2, finance_budget_rules 1, health_events 1,
  finance_emergency_fund_allocations 1. `deletedAt` `2026-07-23` …
  `2026-09-04`.

## 6. Observations for a summary view (one-liners, no mockups)

These are the **"web could show something native can't"** candidates found while
looking at real shape. One line each; no design proposed.

1. **Per-workout time series is unused today:** `fitness_workouts.healthKitData`
   stores 20–58 HR points and 21–59 energy points per workout (7 workouts, 4
   activity types) — enough for multi-workout HR/energy curves and cross-type
   trends on a wide screen.
2. **`finance_monthly_summaries` is already a monthly dataset** (4 months of
   income/expense/net + `categoryTotals` + `loanPayments` +
   `recurringTransactions` + `savingContributions`) — a multi-month view can
   render it directly with no new aggregation.
3. **Time-of-day and store dimensions exist but are barely populated:**
   `transactionTime` 3/20, `storeId` 1/20 — a spending-by-hour/store view is
   *possible* from schema but the dev data cannot demonstrate it.
4. **Health goal history is stored:** `health_trackers.config.monthlyGoals`
   (steps) holds per-month goal changes with timestamps — a "goal over time"
   chart is feasible.
5. **Two independent activity streams for training:** planned
   `fitness_calendar_assignments` (2025-03 → 2026-07) and actual
   `fitness_workout_logs` (2026-02 → 2026-03) — a plan-vs-actual year heatmap
   fits web, though the dev overlap is thin.
6. **`health_events` is a typed union of 13 payload shapes** (weight, steps,
   calories, measurements, injections, legacy BP/glucose) — a combined health
   trend dashboard is data-supported; steps values in dev are seeded/repeated.
7. **Sharing is finance-only and bilateral** (27 grants, account/budget/
   category) — a "shared access" matrix is feasible but is a permissions view,
   not summary content.
8. **Rich finance fields are dormant:** `tags`, `receiptPath`, `externalRef`,
   `participants`, `goalAllocations` are schema-present with **0 rows used** —
   no trend view can be built from them yet.
9. **9 of 33 tables are empty on dev**, including all investment/wealth and
   financial-goal tables — a "wealth summary" would render empty states until
   that data exists.

## 7. Method notes / honesty

- Counts and distributions are from the **dev** deployment only; they are
  reproducible with the inline-query command above.
- No production data was read. If prod has materially more history, this
  document should be re-run against prod with explicit approval before being
  used to prioritise a summary view.
- No PII (names, emails, raw user/record ids) is reproduced here; every figure
  is an aggregate.
