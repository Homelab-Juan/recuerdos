# Investigation: Irregular Payments as Recurring + Shared Provisioning Reserve

- Task: [`finance-sinking-funds-replacement-investigation`](../tasks/finance-sinking-funds-replacement-investigation.md)
- Status: **findings delivered + 3 decisions locked (2026-09-01, §5) — task contract NOT yet authorized**
- Mode: read-only investigation. No app code, schema, migration, or Convex change.
- Date: 2026-09-01; decision update 2026-09-01 (§5, §6, §7)

## Target model under investigation

1. An "irregular payment" (ITV, IBI, seguro coche, …) is a `Recurrente` with a
   non-monthly frequency (year, semi-annual, quarterly — the workbook's `Frec.`
   values `Mes`, `4/año`, `2/año`, `Año`), not a separate entity.
2. A new aggregation layer sums all irregular-frequency recurrings into a
   required total monthly provisioning quota (Excel `Total/mes = N/12`, and
   `O15 = SUM(O3:O14)` across concepts).
3. That quota feeds a shared reserve, drawn from when each irregular payment
   comes due — one reserve for all irregular payments, not a mini-fund each.

## 0. Excel ground truth (verified in `🙊 Presupuesto.xlsx`, 2026-09-01)

- `⚖️ 2026` sheet, column `Frec.` (B): values are exactly `Mes`, `4/año`, `2/año`,
  `Año`. Examples: `Seg. vida 4/año 27.56` (Feb/May/Aug/Nov), `Ibi 2/año`
  (**126.82 Jul + 73.97 Oct — uneven**), `Agua/des 2/año` (80+80), `Basuras Año
  73.24`, `Seguro coche Año 550.84`, `Impuesto Año 20`, `Revisión Año 264`.
  Row 34 is a Revolut cash-out projection summing annual irregulars
  (`=D22+D14+D10+…`) — an account-funding view, not a second expense.
- `Ahorros 💶` sheet: sparse month cells per concept; `N = SUM(B:M)`,
  `O = N/12`; **row 15: `N15 = 2852.79`, `O15 = SUM(O3:O14) = 237.7325`** (the
  total monthly provisioning quota), `N16 = 3000` user-rounded target.
  These are the golden fixtures (already recorded in
  [`finance-excel-parity-plan.md`](finance-excel-parity-plan.md) §8).
- Consequence: the quota layer must reproduce 2852.79 / 237.7325 / 3000.

## 1. Q1 — Does the Recurrente model already support non-monthly frequencies?

**Yes — the entire chain exists end-to-end.** No schema change is needed to
represent yearly / 4-per-year / 2-per-year payments.

| Layer | Evidence | Status |
| --- | --- | --- |
| SQLite | `finance_recurring`: `frequency`, `dayOfMonth`, `dayOfWeek`, `daysOfMonth` (json), `interval`, `monthOfYear` (`lib/db/schema/finance.ts:145-176`; columns added in migration `m0003`) | present |
| Convex | same fields, `frequency: recurringFrequencyValidator` (`convex/schema.ts:515-540`) | present |
| Types | `RecurringFrequency` = `manual \| daily \| weekly \| semiMonthly \| monthly \| intervalMonths \| yearly \| intervalYears` (`lib/types/finance.ts:158-167`) | present |
| Occurrence math | `nextOccurrenceForRecurring` handles `yearly` (`:158-169`) and `intervalYears` (`:171-184`), weekend rules included (`domains/finance/utils/recurrenceTiming.ts`) | present |
| Active months | `deriveActiveMonths`: yearly/intervalYears → `[monthOfYear]`; intervalMonths → stable month set, `[]` when interval ∤ 12 (`domains/finance/utils/deriveActiveMonths.ts:54-96`) | present |
| Occurrences/month | `expectedOccurrencesInMonth` covers all frequencies (`lib/finance/budgetMath.ts:50-103`) | present |
| **Monthly equivalent** | `getMonthlyAmount`: **`yearly → amount/12`, `intervalMonths → amount/interval`, `intervalYears → amount/(interval·12)`** (`lib/finance/budgetMath.ts:18-41`) — exactly the Excel `N/12` mechanic | present |
| Form UI | `RecurringFormModal` offers all frequencies incl. "Cada N meses" and "Anual" + month picker + cadence preview (`domains/finance/components/forms/RecurringFormModal.tsx:42-44,264-268,435-456`) | present |
| i18n | `finance.frequency_yearly` = "Anual"/"Yearly", `frequency_intervalMonths` = "Cada N meses"/"Every N months" (`i18n/es.ts:789-790`, `i18n/en.ts:787-788`) | present |
| List labels | `RecurrentesScreen.getFrequencyLabel` renders yearly/intervalMonths (`domains/finance/screens/RecurrentesScreen.tsx:150-168`) | present |
| Sync | `finance_recurring` in `lib/sync/tableMap.ts`, `convex/sync/strategies.ts`, `applyChanges.ts`; FK-remap tests in `convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts` | present |
| Year projection | `recurringRepository.getYearProjection` builds per-category per-month + annual totals (`lib/repositories/finance/recurringRepository.ts:757-789`) | present, **unwired** |

### Excel `Frec.` → app frequency mapping

| Excel | App `RecurringFrequency` | Example row |
| --- | --- | --- |
| `Mes` | `monthly` | Hipoteca 210.92 |
| `4/año` | `intervalMonths`, `interval: 3` | Seg. vida 27.56 |
| `2/año` | `intervalMonths`, `interval: 6` | IBI 126.82+73.97 |
| `Año` | `yearly` + `monthOfYear` | Seguro coche 550.84 Jul |

### What is missing to *use* it end-to-end (not to store it)

- **G1 — Budget planning for non-monthly recurrings is inconsistent.**
  `budgetRepository.syncWithRecurrings` sums **only `monthly`** recurrings
  into per-category planned amounts (`budgetRepository.ts:249-254`); a
  non-monthly recurring creates a rule with `amount = recurring.amount` (full
  cycle amount), its frequency, and `monthOfYear` — but the rule schema has
  **no `interval` column** (`financeBudgetRules`, `lib/db/schema/finance.ts:188-205`;
  `convex/schema.ts` `finance_budget_rules`). Downstream in `budgetEngine`:
  - `yearly` rules → full amount only in the due month, 0 otherwise
    (`computePlannedForRule` `budgetEngine.ts:337-345`; same at `:549-562`) —
    lumpy, matches the `⚖️` grid.
  - `intervalMonths` rules → `getMonthlyAmount({…, interval: undefined})`
    `budgetEngine.ts:556-561` divides by **1**, i.e. a 30 € quarterly recurring
    plans 30 € **every month** (360 €/yr vs 120 €/yr actual). Over-planning.
  - Two recurrings sharing a category: the adoption branch updates
    `amount = max(existing, scheduled)` and **overwrites frequency** with the
    last-synced recurring's (`budgetRepository.ts:305-323`) — a mixed
    monthly+yearly category ends up with one wrong rule.
- **G2 — No aggregation/quota layer.** Nothing sums irregular recurrings into a
  required monthly quota (Excel `O15`). `getYearProjection` gives per-category
  annual totals but no cross-category monthly quota.
- **G3 — No annual view UI.** `useRecurringYearGrid`
  (`domains/finance/hooks/useRecurringYearGrid.ts`) wraps `getYearProjection`
  but is consumed by **no screen** (only a source-contract test references it);
  `RecurrentesScreen` is list-only.
- **G4 — No reserve linkage.** Nothing connects an irregular recurring to a
  reserve it draws from when due (see Q2: the draw-down itself doesn't exist
  yet for the emergency fund either).
- **G5 — Uneven multi-amount recurrences can't be represented.** One recurring
  has a scalar `amount`; IBI (126.82 + 73.97) needs either two recurrings or
  an average. Affects the 2852.79 golden total if modeled as one recurring.
  → **Resolved in §5.3**: one parent obligation + linked dated child
  installments (two independent recurrings rejected). Phase A scoping impact
  in §6 (one additive column, no longer "zero schema change").

**Smallest schema change for Q1:** none for the recurring itself. Only if we
want correct budget planning for `intervalMonths` rules: add optional `interval`
to `finance_budget_rules` (local + Convex, widen-migrate-narrow).

## 2. Q2 — How the emergency-fund feature is architected

### Persistence (migration `m0015`, `lib/db/migrations/0015_emergency_fund.sql`)

- `finance_emergency_funds`: `id` (client UUID), `userId`, `name`,
  `targetAmount`, `totalAllocated`, `isActive` + indexes `by_user_active`,
  `by_user_updatedAt`, and the partial unique index
  **`finance_emergency_funds_one_active ON (user_id) WHERE is_active = 1`**.
- `finance_emergency_fund_allocations`: `userId`, `emergencyFundId`,
  `accountId`, `amount` + indexes by fund / account / updatedAt.

### The "singleton" is enforced in three places

1. **SQLite** partial unique index (above) — hard DB constraint.
2. **Repository**: `create()` calls `getActive()` and fails
   `emergency_fund_active_exists` (`emergencyFundRepository.ts:231-232`).
   `getActive()` uses `.get()` (single-row assumption).
3. **Convex server**: `applyChanges` rejects an insert with
   `isActive: true` when another active fund exists
   (`convex/sync/applyChanges.ts:1467-1491`).

Plus UI assumptions: `useWealthManagement` picks
`funds.find(f => f.isActive) ?? null` and exposes a single `emergencyFund`
summary (`domains/finance/hooks/useWealthManagement.ts:75-81,146-159`);
`WealthScreen` renders one emergency card (`WealthScreen.tsx:99,113,233,269`);
`useFundsSource` offers at most one emergency line as a withdrawal source
(`domains/finance/hooks/useFundsSource.ts:65-104`).

### Virtual top-up mechanics (`topUp`, `emergencyFundRepository.ts:262-374`)

- **Source:** savings accounts, own + shared via `share_grants`, live balances
  (`initialBalance + finance_account_balances.movement`), `loadSavingsAccounts:89-128`.
- **Capacity nets other reservations**: available balance minus the fund's own
  allocations **and** goal reservations (`wealthRepository.getGoalReservedByAccount`,
  `wealthRepository.ts:32-55`) — the ADR rule "net other virtual reservations,
  don't subtract the current fund twice" (`ADR-sinking-funds-virtual-reservations.md`).
  **Note: it nets only the *active* fund's allocations (`:140-149`)** — with
  multiple reserves this must net *all* of them or two reserves would claim the
  same balance.
- **Deterministic distribution**: greedy fill, accounts sorted by string
  ascending `accountId`, never exceeding a single account's balance
  (`:294-323`). Overfunding the *target* is allowed; total can't exceed
  selected capacity.
- **Virtual**: writes allocation rows + `totalAllocated` only. No transactions,
  no balance changes, no triggers (per ADR; test
  `emergencyFundRepository.test.ts:337` asserts summaries/balances untouched).
- Sync: both tables in `tableMap.ts:91-92`, `strategies.ts:33-34,143-144`,
  `applyChanges.ts:1467-1553`, watermark coverage test.

### Is singleton a hard architectural constraint?

**No.** The tables are already multi-fund (`name`, `isActive`, allocations keyed
per `emergencyFundId`, `list()` returns all funds). Singleton is a *policy*
enforced in the three places above plus UI single-fund assumptions. Generalizing
to N concurrent named reserves ("Fondo de emergencia" + "Gastos anuales") is
moderate work, not a rewrite:

1. Migration `m0017`: drop the partial unique index; optionally add `kind`
   (`emergency | provisioning`) default `emergency` so the UI/withdrawal flows
   can distinguish reserve types without a table rename.
2. Remove the `create()` active-exists guard (or scope it per `kind`).
3. Remove/relax the `applyChanges` rejection + `npx convex codegen`.
   **Multi-device caveat:** older devices keep the local partial index and will
   still reject a second active fund locally → sync divergence until all
   devices update. Acceptable if single-device today; document otherwise.
4. Generalize capacity netting from "the active fund" to "all active reserves"
   (`resolveSelectedAccounts` and `useWealthManagement`).
5. UI: one "reserves" list in `WealthScreen` instead of one card; per-reserve
   top-up sheets; i18n in both languages.
6. `useFundsSource` withdrawal flow: decide which reserves are withdrawable
   (today only `emergency_fund`, first in
   `DEFAULT_WEALTH_ALLOCATION_PRIORITY`, `lib/finance/wealthAllocationPriority.ts:6`).

### Gap the new model must fill: there is no draw-down

`totalAllocated` is only ever increased (`topUp:326`) or replaced (`update:399`).
Real withdrawals (transactions carrying `purpose: 'emergency_fund'` lines in
`finance_wealth_allocations`) are **never reconciled** against the fund: the
withdrawal cap in `useFundsSource.ts:66` is `totalAllocated` untouched by prior
draws. The user's model requires *drawing from the reserve when each irregular
payment comes due* — that needs a new operation (e.g. `release`/`drawDown` that
reduces a fund's allocations when a linked recurring is paid) or a derived
`available = totalAllocated − withdrawn` computed from allocation lines.

This gap, the multi-reserve generalization, and the withdrawal semantics are
governed by the locked decisions in §5.2 (tied funds, emergency withdrawal,
quota redistribution) and implemented in §6 Phases B/C. Note the
`cycleStatus`/`cycleStartDayKey`/`cycleEndDayKey` columns on
`finance_recurring` (`lib/db/schema/finance.ts:160-162`) are **owned by the
billing-cycle (credit-card statement) mechanic**
(`lib/repositories/finance/billingCycleRepository.ts`,
`lib/repositories/finance/triggers.ts:636+`) and must NOT be overloaded as
provisioning-cycle state.

## 3. Q3 — The aggregation layer

### What it reads

- `finance_recurring` rows: `isActive`, `kind ∈ {income, expense}` (exclude
  `billing_cycle`), non-monthly frequency (`yearly`, `intervalYears`,
  `intervalMonths` with `interval > 1`). Loan-linked recurrings are monthly
  anyway; `getYearProjection` already skips `loanId` rows (`:773`).
- Per recurring: `amount`, `frequency`, `interval`, `monthOfYear`, `createdAt`.
- No transactions, no balances — pure planning input (matches ADR: planning is
  SQLite-first, deterministic, never creates bank movements).

### Where it lives (recommended)

- **Pure math** in `lib/finance/` (no UI/SQLite/Convex imports — house rule):
  new `goalPace.ts` (consolidated pace core, §5.1) + `annualProvisioning.ts`:
  - `quotaForObligation(o, state, today)` — composes the shared goal-pace
    `planMonthlyContribution` core (§5.1); steady state ≡ `getMonthlyAmount`
    `N/12`, post-withdrawal it degrades into the redistribution catch-up
    (§5.2);
  - `sumMonthlyQuotas(obligations, state, today)` — the Excel `O15`
    (237.7325, steady state);
  - `redistributeAfterWithdrawal(...)` — pure recomputation after an emergency
    withdrawal (§5.2);
  - `irregularYearPlan(recurrings, year, today)` — per-month due amounts
    (the `⚖️` grid, split-aware via child installments, §5.3) via
    `expectedOccurrencesInMonth`.
  - **Locked (§5.1): SMOOTHED** — `N/12`-equivalent every month in steady
    state, computed by the existing goal-pace mechanism, not a parallel
    formula. Per-year lumpy (`computePlannedForRule` style, full amount only in
    the due month) stays confined to budget rules (G1), never to the quota.
- **Data access:** `recurringRepository.list()` already loads own + shared
  recurrings; add a thin `listIrregular(userId)` filter or reuse `list`.
- **Hook:** `useAnnualProvisioning` following the query-runtime pattern
  (scope `finance_recurring` + `share_grants`), or wire the dormant
  `useRecurringYearGrid` into `RecurrentesScreen` as an annual view (G3).
- **Presentation:** a "Gastos anuales" card (hero quota 237.73, per-concept
  rows, next-due) on `WealthScreen` or `OverviewScreen`, per the abandoned
  design's dashboard layout (`finance-sinking-funds-annual-provisions.md` §5).
- **Double-count guard:** if the quota is also surfaced inside the budget,
  it must not stack on top of the lumpy budget rules the same recurrings
  already create (G1) — pick one home per category.

### Golden fixtures

2852.79 annual, 237.7325 unrounded monthly quota, 3000 user target (workbook
row 15/16; recorded in `finance-excel-parity-plan.md` §8).

## 4. Q4 — Risks, edge cases, affected tests

### Affected tests (generalizing emergency fund → multiple reserves)

| File | Exposure |
| --- | --- |
| `lib/repositories/finance/emergencyFundRepository.test.ts` (22) | `"rejects creating a second active fund"` (line 218), `"allows creating a new fund after the previous one was deactivated"` (224), `"releases the active slot"` (386) encode the singleton — must be rewritten to the multi-reserve contract |
| `domains/finance/hooks/useWealthManagement.test.ts` (7) | snapshot assumes one active fund |
| `domains/finance/screens/WealthScreen.test.ts` (14) | single emergency card rendering |
| `domains/finance/components/wealth/EmergencyFundDetailSheet.test.ts` (2) | fund detail contract |
| `domains/finance/hooks/useFundsSource.test.ts` (10) | withdrawal source includes the active emergency fund |
| `lib/finance/wealthAllocationPriority.test.ts`, `lib/finance/wealthAccounting.test.ts` | `emergency_fund` purpose lines / default priority order |
| `convex/tests/sync.watermarkCoverage.test.ts` | references emergency tables |
| `lib/repositories/finance/budgetRepository.test.ts`, `budgetEngine.test.ts`, `budgetEngineRepository.test.ts` | if G1 non-monthly rule semantics change |
| `domains/finance/utils/recurrenceTiming.test.ts`, `deriveActiveMonths.test.ts` | should be untouched (math already correct) |
| `domains/finance/hooks/transactionInvalidationScopes.test.ts` | source-contract for `useRecurringYearGrid` if it gets wired to a screen |

**Baseline caution** (`docs/architecture/validation.md`): 1557 passed / 19
pre-existing failures (2026-08-30) + 61 pre-existing tsc errors, plus the
cleanup-orphaned `lib/db/migrations/runtime.test.ts` failure (references removed
`m0016`). New stable failures outside that set are regressions.

### Risks / edge cases

1. **Double-reservation across reserves** — capacity netting must move from
   "active fund only" to "all active reserves + goal reservations" or two
   reserves can claim the same balance.
2. **Cross-device divergence** — old devices keep the local partial unique
   index and the `applyChanges` rejection; a second reserve created on a new
   device is rejected locally by the old one.
3. **No draw-down reconciliation** (Q2 gap) — the whole point of the new model;
   without it the reserve is a plan, not a controlled cash pool, and the
   withdrawal cap overstates availability after draws.
4. **Uneven recurrences (IBI 126.82/73.97)** — scalar `amount` can't model two
   values; two recurrings keep the 2852.79 golden total; one recurring must
   average (and the total drifts). → **Resolved in §5.3** (parent obligation +
   dated child installments); the two-recurring stopgap is rejected even
   though it preserves the sum.
5. **Rounding** — 237.7325 is unrounded; app money is float `real` with 0.0001
   epsilon comparisons. Define display rounding (Excel shows 2 decimals) and
   keep stored quotas unrounded.
6. **Interval ∤ 12** (5, 7, 11 months) — `deriveActiveMonths` returns `[]`
   (no stable month set); quota math is still fine (`amount/interval`), but any
   budget-rule `activeMonths` derivation degrades. Excel only uses 1/3/6/12.
7. **Budget double counting** — quota card + lumpy category rules for the same
   recurrings (G1/G2); pick one home per category or mark rules `one_month`-style.
8. **Orphaned `m0016` tables** on devices that ran the abandoned sinking-fund
   migration (`finance_sinking_funds`, `finance_sinking_fund_funding`) —
   deliberately ignored by the cleanup (recorded as a review minor); a future
   migration could drop them if desired.
9. **Shared accounts** — reserves draw from shared savings via grants
   (`loadSavingsAccounts`), but funds themselves aren't grant-sharable; a
   grantee sees balances, not the reserve. Draw-down from a shared account must
   keep the ownership checks already in the repository.
10. **`kind` semantics for withdrawal** — **Resolved in §5.2**: the
    provisioning reserve is tied (released only via due-date drawdowns) with a
    distinct emergency-withdrawal flow that previews the coverage impact; the
    emergency reserve stays first in the default withdrawal priority.

## 5. Resolved decisions (locked 2026-09-01)

User decisions captured 2026-09-01, each investigated against the codebase
before locking. These close the earlier open-decision framings: §3 (smoothed
vs per-year quota mode), §4 risk #10 (withdrawal `kind` semantics), and G5
(uneven splits).

### 5.1 Quota mode: SMOOTHED, computed by the existing goal-pace mechanism

**Decision.** The monthly quota of every irregular/annual recurring is
**SMOOTHED** — `N/12`-equivalent every month in steady state, never a lump in
the due month. This was never actually in question for the purpose the
feature serves (avoiding the lump-sum hit in the due month); the §3 "open
decision" framing is removed and the choice is locked.

**Mechanism check: the goal-pace feature already exists (investigated, not
assumed).** "How much do I need to save this month to reach X by date Y" is
implemented, live, and tested in the codebase — it is **not** a planned
feature, so annual-provisioning has **no sequencing dependency** on any
other task landing first:

- `planMonthlyContribution(goal, savedSoFar, today)`
  (`lib/repositories/finance/budgetEngine.ts:192-253`): with a deadline,
  `plannedMonthly = monthsLeft > 0 ? (target − savedSoFar) / monthsLeft :
  remaining` (past-deadline catch-up = entire remainder); a user-set
  `userMonthlyPace` overrides the deadline math verbatim; status
  `on_track/behind/ahead` at ±5% of the linear-prorated
  `expectedByToday = target·(monthsElapsed/totalMonths)`.
- Live callers (3 domain hooks + 2 engine sites): `useWealthManagement.ts:133`,
  `useBudgetPillarViewData.ts:171`, `useTransferAllocation.ts:61`,
  `budgetEngine.ts:355,571` (goal-rule planning).
- **Two mirrored copies**: `convex/finance/goalMath.ts:61-127` is
  algorithmically identical (same branches, formulas, ±5% tolerances; only the
  Convex `Id` typing differs) with its own test suite
  (`convex/tests/finance.goalMath.test.ts:75-172`); the lib copy is tested at
  `budgetEngine.test.ts:440-478`. Contrast `getMonthlyAmount`:
  `convex/finance/budgetMath.ts` is already a one-line re-export shim of
  `lib/finance/budgetMath.ts` — the single-source pattern `goalMath` has not
  yet followed.
- Persisted goal inputs: `finance_goals.targetAmount/startDayKey/
  estimatedGoalDayKey/userMonthlyPace` (`lib/db/schema/finance.ts:207-224`).

**Exact composition (one shared computation, two consumers).**

1. **Consolidation refactor (zero behavior change):** move the pace core
   (`GoalInputs/GoalComputation/GoalStatus`, `parseDayKey`, `monthsBetween`,
   the three classifiers, `planMonthlyContribution`) into new
   `lib/finance/goalPace.ts`; `budgetEngine.ts` re-exports it (hooks and
   tests unchanged); `convex/finance/goalMath.ts` becomes a re-export shim
   exactly like `convex/finance/budgetMath.ts`, keeping
   `validateGoalAllocations`/`GoalAllocation` convex-local. Both existing
   suites then exercise the same code.
2. **New `lib/finance/annualProvisioning.ts`** (pure) composes on top:
   - `quotaForObligation(o, state, today)` :=
     `planMonthlyContribution({targetAmount: A_o, startDayKey:
     cycleStart(o), estimatedGoalDayKey: nextDue(o), userMonthlyPace:
     o.userQuotaOverride?}, reservedFor(o), today).plannedMonthly`
   - `sumMonthlyQuotas(obligations, state, today)` = Σ → the Excel `O15`
     hero (237.7325 in steady state).
   - `redistributeAfterWithdrawal(...)` (§5.2) — the same function over
     post-withdrawal state. No second parallel implementation of the pace
     math exists or may be created.

**Steady-state identity (why this *is* A/12, not a new formula).** For a full
12-month cycle (due → next due) with on-pace savings:
`(A − A/12·m) / (12 − m) = A/12` for every elapsed month m — the pace math
reproduces `getMonthlyAmount`'s `N/12` (`budgetMath.ts:18-41`) exactly, so
the golden 2852.79 / 237.7325 hold in steady state (same identity for
k-per-year: per-occurrence `I` accumulated over `12/k` months at `kI/12 =
A/12`). Deviations from flat `A/12` occur only in two intentional cases:
(a) the **first cycle** of an obligation created mid-year — pace to the
*first* due date (e.g. A/10, front-loaded by design; a flat `A/12` is still
available via the existing `userMonthlyPace` override, which then shows a
"behind" status until caught up); (b) **post-withdrawal redistribution**
(§5.2). Lumpy planning (full amount only in the due month) remains the
budget-rule behavior (G1) and is never the provisioning quota.

### 5.2 Tied funds, emergency withdrawal, and shortfall redistribution

**Decision.** Money in the provisioning reserve ("Gastos anuales") is
**TIED by default**: normally released only by a drawdown tied to the linked
recurring actually coming due. An **emergency manual withdrawal** outside
that flow is supported. When it happens, the system does NOT simply reduce
`totalAllocated` and move on — it **recomputes and redistributes** the
required monthly quota across the remaining months of the current
provisioning cycle(s) so the shortfall is recovered before the real due
dates arrive.

**What "cycle" means for redistribution: per obligation, not per year
globally.** The guarantee this model exists for is *per-due-date coverage*:
when IBI comes due, its money is in the pool. A global annual cycle
("spread the shortfall over the months left in the year") does not deliver
it. Worked example (steady state, two obligations due in July — Seguro
coche 550.84 on Jul 1, IBI 126.82 on Jul 15; flat quota 677.66/12 =
56.47/mo; pool at end of May = 10 months of quota = 564.72):

- Emergency withdrawal W = 400 in May → pool 164.72.
- **Global 7-month spread** (June–Dec deposits 56.47 + 400/7 ≈ 113.61):
   pool at Jul 1 = 164.72 + 113.61 = 278.33 < 550.84 → the insurance is
   **272.51 short on its due date** even though total deposits went up — and
  the model gives no signal about *which* obligation is at risk.
- **Per-obligation redistribution**: the withdrawal is attributed pro-rata
  and each obligation re-paces to *its own* next due date, so the UI can say
  exactly "Seguro (Jul 1): add X by Jun 30" and "IBI (Jul 15): pace rises to
  Y for the remaining months" — or flag that it can't be recovered in time
  (§ below).

So: **cycle(o) = now → o's next due date** (the same `monthsLeft` the shared
pace math uses, §5.1). The global year remains a *reporting* view only: the
"Gastos anuales" card hero is Σ of the per-obligation quotas.

**Redistribution computation (pure, testable).** The pool holds fungible
money; per-obligation "reserved" amounts are a planning fiction, *derived*
(not stored) by deterministic replay of the reserve ledger — each top-up,
emergency withdrawal, and due-date drawdown attributed pro-rata by current
reservation share (`w_o = reserved(o) / Σ reserved`) — so `reservedFor(o)`
and the new quotas are a pure function of existing ledger tables
(`finance_emergency_fund_allocations` + `finance_wealth_allocations` lines
carrying the new `purpose` tags, § below). **No new table in v1** (matches
the parity plan's "never store derived totals as the sole authority"). After
an emergency withdrawal W:

`newQuota(o) = planMonthlyContribution({target: A_o, deadline: nextDue(o)}, reserved(o) − w_o·W, today).plannedMonthly`

and the hero becomes `Σ newQuota(o)`. v1 does **not** cross-net surplus from
over-covered obligations into other shortfalls: each obligation paces
independently and surplus is surfaced as "extra buffer" — keeps the
per-obligation guarantee and the UI honest.

**What if there isn't enough time left in the cycle to recover.** The pace
function already defines the degenerate case: `monthsLeft = 0` →
`plannedMonthly = remaining` (the whole remainder falls due *this* month —
the same catch-up semantics goals use past their deadline,
`goalMath.ts:114-116`). Consequences, documented:

- If a shortfall can't be recovered by monthly quotas before the due date
  (due this month, or the implied monthly amount is implausibly high), the
  obligation enters an explicit **catch-up state**: the UI flags the due
  date as under-covered and offers (a) a one-tap **top-up** (the existing
  `topUp` mechanic, §2) to close the gap before the due date, or (b)
  acceptance of a **partial drawdown** at the due date — the payment stays an
  ordinary transaction; the reserve is reduced only by the amount actually
  covered; the remainder is paid from the account directly.
- The shortfall is **not carried into the next cycle**: after the due date
  passes, that obligation's cycle resets to flat pace for the *next* due
  date; the unrecovered shortfall is a closed, user-acknowledged gap.
- Any top-up before the due date simply re-runs the same pure function over
  the new state; the function is stateless, so there is no drift.

**Two reserves, two purposes — nudge AND distinct flow.** The user has both
"Fondo de emergencia" (untied buffer, exists exactly for unexpected needs)
and "Gastos anuales" (tied money with dated missions). Decision: **nudge the
user toward the emergency fund first, and make an emergency withdrawal from
the provisioning reserve visually and flow-distinct** — not a hard block:

- The withdrawal-source flow (multi-reserve generalization of
  `useFundsSource.ts:65-104`) keeps `emergency_fund` first in
  `DEFAULT_WEALTH_ALLOCATION_PRIORITY` (`lib/finance/wealthAllocationPriority.ts:6`)
  and presents it as the suggested source when money is needed outside the
  plan.
- A withdrawal from the **provisioning** reserve is entered only through a
  dedicated "emergency withdrawal" entry point (never an auto-priority
  source) and shows a **coverage-impact panel** before confirmation: which
  obligations' coverage drops (IBI Jul 15 · 126.82 €, Seguro coche Jul 1 ·
  550.84 €, …) and the hero quota before/after (237.73 € → X for N months) —
  the computed `redistributeAfterWithdrawal` result, in semantic warning
  styling, unlike the plain emergency-fund sheet.
- The ledger keeps the two flows distinct: `purpose: 'provisioning_drawdown'`
  + obligation id (neutral/green, "Released for IBI ✓") vs
  `purpose: 'reserve_withdrawal'` + reason (amber, "Emergency withdrawal —
  quota adjusted"); history renders them differently, so the audit trail
  shows which money left through which door.
- Optional v1.1, reverse direction: when an obligation is under-covered near
  its due date, offer a one-tap **"cover from emergency fund"** transfer
  (updates both reserves; the emergency fund's own pacing/runway absorbs the
  hit).
- Rationale: raiding the tied reserve for the untied fund's purpose has a
  measurable cost (quota inflation, § above). The UI makes that cost visible
  and suggests the correct instrument, but never blocks — local-first, and
  the emergency may exceed what the emergency fund holds.

### 5.3 Uneven split payments: one parent obligation + dated child installments; one shared installment-group *model*, split storage

**Decision.** An obligation paid in uneven installments (IBI: 60% in one
month, 40% in another, from a single annual obligation) is modeled as
**one parent obligation with linked child installments** — each child:
percentage split + due date → actual amount — so the total annual figure,
the parent-child relationship, and each installment's actual amount are all
queryable together. **Two independent unrelated recurrings are rejected**
(loses the total and the relationship; averaging loses the real amounts and
drifts from the `⚖️` grid).

**Storage for the annual side.** Widen `finance_recurring` with nullable
`parentRecurringId` + `installmentPercent` (additive migration + Convex
validator + codegen + FK-remap tests — the pattern already proven by
`convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts`): the parent
row is the obligation (total 200.79, no occurrences of its own); the children
are the dated, amount-carrying installments (yearly / intervalMonths with
`monthOfYear` / `daysOfMonth`, actual amount = `parent.amount ×
installmentPercent`, percents must sum to 100). This reuses the entire
existing recurring sync / occurrence / budget pipeline — **no new table** on
the annual side.

**The BNPL shape flag (explicit).** This "obligation split into dated
installments with amounts" shape is the **same shape** the planned
BNPL/weekly-installment-agenda feature needs
(`finance-weekly-installment-agenda`; `finance-excel-parity-plan.md` §2.5,
§7, §9: PayPal Pay-in-3/4, Klarna, dental/vet financing — dated,
amount-carrying installments with number/count). Precedents checked in the
codebase:

- **Loans** (`finance_loans`, `lib/db/schema/finance.ts:109-143`): parent +
  one linked monthly recurring + amortization-derived schedule
  (`termMonths − installmentsAlreadyPaid`, day-of-month recurrence,
  cron-written installment transactions,
  `convex/finance/autoRecurring.ts:183+`). There are **no per-installment
  child rows**; the loan engine is the authority. BNPL (dated fixed amounts,
  no amortization) cannot ride on that engine.
- **Parent/child entities already in use**: `finance_investment_groups` →
  `finance_investment_assets` (`lib/db/schema/finance.ts:282-307`) and
  `finance_split_items` with `splitGroupId`/`isSplitChild` on transaction
  lines (`finance.ts:363-376`).
- **The parity plan already contracts BNPL storage**: flat
  `finance_installment_obligations` (per-installment rows: description/
  provider, amount, due date, installment number/count, account, category,
  status, links) — the agenda task's "normalize source records" +
  dedup-precedence engine is its existing contract.

**Recommendation (clear): build the installment-group concept ONCE as a
shared *model + math* layer; keep storage split by lifecycle.**

- New `lib/finance/installmentGroups.ts` (pure): a normalized
  `InstallmentGroup {groupId, kind: 'annual_split' | 'bnpl' | 'loan', name,
  total, installments: [{dueDayKey, amount, number, count, status,
  sourceRef}]}` + one adapter per storage shape + the shared group math:
  `groupTotal`, `groupRemaining`, `nextDue`, `countdown` ("Cuota 2 de 4"),
  `dueInWeek` (the agenda's weekly input), and the provisioning `quota`
  routed through `goalPace` (§5.1).
- Storage stays three natural shapes: recurring-split (parent/child rows),
  `finance_installment_obligations` (as the parity plan contracts), loans
  (engine-derived; the agenda links optionally by `loanId`).

**Tradeoffs — shared storage table now vs duplicated logic later.**

- *One shared storage table now*: one migration / one sync strategy / one
  FK-remap test pair; both features through one repository. Cost: BNPL
  installments and recurring splits have **divergent write lifecycles**
  (user-entered dated amounts + provider metadata + per-installment paid
  status + partial payments, no frequency — vs frequency-driven
  auto-occurring rows tied to reserves and budget rules), forcing
  kind-discriminated nullable columns and one repository serving two CRUD
  flows; and it would **contradict the parity plan's already-contracted
  `finance_installment_obligations`** — unifying storage now requires
  rewriting that task contract (a separate user decision; not made this
  session).
- *Split storage + shared model (recommended)*: each slice ships with its
  natural lifecycle; the logic that actually rots (totals, countdowns, due
  dates, weekly input, pacing) is written once in `installmentGroups.ts`;
  the agenda's source normalization is *already contracted* by the agenda
  task, so the adapter cost is not new scope. Two small stable tables that
  never drift into each other's semantics, versus one kind-discriminated
  table paid for in complexity now.
- Feasibility: both options are feasible (the codebase runs two parent/child
  pairs today and the sync FK-remap pattern is proven). The recommendation
  matches existing patterns (`budgetMath` single-source shim,
  `investment_groups`, split items) without breaking an existing task
  contract.

**Phase A scoping consequence (explicit answer to "does #3 need to happen
before Phase A can be scoped accurately?") — YES, and it is now resolved.**
Phase A as previously written ("zero schema change", "one recurring = one
amount") can no longer be scoped that way: the golden 2852.79 and the `⚖️`
grid require the real uneven IBI amounts (126.82 / 73.97), which a scalar
recurring cannot hold. Revised Phase A (**A1, recommended**) includes the
`parentRecurringId`/`installmentPercent` widening and split-aware quota /
occurrence math (§6). The alternative (**A2**: Phase A ships scalar-only;
golden becomes 2652.00 with uneven IBI a documented gap until the group
slice) is **not recommended** because the user's own workbook contains the
uneven IBI. The installment-group investigation (this §5.3) is complete; no
separate investigation task is needed before the Phase A contract is
written.

### 5.4 Still needing user input before a task contract can be authorized

1. Confirm **A1** (Phase A includes the one-column `finance_recurring`
   widening + Convex validator/codegen) vs A2 — A1 recommended.
2. Confirm **pro-rata attribution** (`w_o` by reservation share) as the
   default withdrawal-attribution rule — the nearest-due-first alternative
   was considered and rejected for v1 (it concentrates recovery on the
   obligation least able to absorb it; pro-rata keeps every obligation's
   pace meaningful and the math a pure function of the ledger).
3. Include the optional **"cover from emergency fund"** reverse flow
   (§5.2) in v1.1 or defer it.
4. Flag only, no action requested: a single shared *storage* table for
   annual-split + BNPL installments would require rewriting the parity
   plan's `finance_installment_obligations` contract — not recommended.

## 6. Recommended implementation approach (revised 2026-09-01; for approval, not yet authorized)

- **Phase A — aggregation layer (revised: one additive column, no longer
  "zero schema change").**
  1. Consolidation refactor: extract `lib/finance/goalPace.ts` from the
     duplicated `planMonthlyContribution`; `budgetEngine.ts` re-exports;
     `convex/finance/goalMath.ts` becomes a shim (the `budgetMath` pattern);
     both existing suites green, zero behavior change (§5.1).
  2. `finance_recurring` widening: nullable `parentRecurringId` +
     `installmentPercent` (local + Convex, codegen, FK-remap tests);
     parent/child split validation (percents sum to 100) (§5.3, option A1).
  3. Pure math: `lib/finance/annualProvisioning.ts` (smoothed quota via
     `goalPace`, `sumMonthlyQuotas`, `redistributeAfterWithdrawal`,
     catch-up/partial-drawdown state; golden 2852.79 / 237.7325 / 3000
     **including uneven IBI**) + `lib/finance/installmentGroups.ts`
     (normalized model + annual-split adapter + group total / next-due /
     countdown).
  4. `recurringRepository.listIrregular` (split-aware); `useAnnualProvisioning`
     hook; "Gastos anuales" card (hero quota, per-concept rows with the
     installment split, next-due) and an annual view in
     `RecurrentesScreen` wiring the dormant `useRecurringYearGrid` (G3).
     Ships the Excel `Total/mes` parity read-only, including uneven splits.
- **Phase B — generalize the reserve + tied-funds policy.**
  Migration `m0017` (drop partial unique index, add `kind` default
  `emergency`), remove both invariant enforcements (+ codegen; multi-device
  caveat per §2), generalize capacity netting to all active reserves,
  multi-reserve UI in `WealthScreen`, i18n es+en; **plus** the
  tied-by-default policy for `kind='provisioning'` (not an auto-priority
  withdrawal source), the dedicated **emergency-withdrawal flow** with the
  coverage-impact panel (computed redistribution, §5.2), the distinct ledger
  `purpose` tags (`reserve_withdrawal` vs `provisioning_drawdown`), and
  withdrawal caps that stay truthful across draws. Keep the emergency
  fund's exact behavior when it is the only reserve (existing tests
  rewritten, not deleted).
- **Phase C — due-date draw-down + cycle lifecycle.**
  When an irregular recurring is paid, offer a one-tap draw from the
  provisioning reserve: the payment stays an ordinary transaction; the
  reserve allocation is reduced (new `drawDown`/`release` op; allocation-line
  reconciliation keeps `available` truthful); **partial drawdown** for
  under-covered obligations; **catch-up state** (flag, one-tap top-up
  offer, §5.2); cycle reset to flat pace after each due date; optional
  v1.1 "cover from emergency fund" reverse flow. Optional
  auto-suggestion in the recurring "mark paid" flow; never auto-post.
- **Explicit non-authorization:** nothing here authorizes schema, migration,
  Convex, or UI changes. Any implementation requires a separately approved
  task contract after review of these findings.

## 7. Source index (evidence links)

- Schema: `lib/db/schema/finance.ts:145-264` (recurring :145-176, budget rules :188-205, goals :207-224, emergency funds :226-264), `lib/db/schema/finance.ts:109-143` (`finance_loans`), `:282-307` (`finance_investment_groups`/`assets`), `:363-376` (`finance_split_items`), `lib/db/migrations/0015_emergency_fund.sql`, `convex/schema.ts:515-540,826-855`
- Goal pace (§5.1): `lib/repositories/finance/budgetEngine.ts:123-253` (lib copy), `convex/finance/goalMath.ts:1-127` (mirrored copy), `convex/finance/budgetMath.ts` (shim pattern to follow), `budgetEngine.test.ts:440-478`, `convex/tests/finance.goalMath.test.ts:75-172`, callers `useWealthManagement.ts:133`, `useBudgetPillarViewData.ts:171`, `useTransferAllocation.ts:61`, `budgetEngine.ts:355,571`
- Emergency fund: `lib/repositories/finance/emergencyFundRepository.ts`, `domains/finance/hooks/useWealthManagement.ts`, `useFundsSource.ts:65-104` (withdrawal sources, cap at :66), `WealthScreen.tsx`, `EmergencyFundTopUpSheet.tsx`, `EmergencyFundDetailSheet.tsx`, `lib/finance/wealthAllocationPriority.ts:6` (default priority, emergency first)
- Recurring math: `domains/finance/utils/recurrenceTiming.ts`, `deriveActiveMonths.ts`, `lib/finance/budgetMath.ts:18-103`; `finance_recurring.cycleStatus/cycleStartDayKey/cycleEndDayKey` owned by the billing-cycle mechanic — `lib/repositories/finance/billingCycleRepository.ts`, `lib/repositories/finance/triggers.ts:636+`
- Budget: `lib/repositories/finance/budgetEngine.ts:323-375,549-562`, `budgetRepository.ts:235-330`
- Loan installments (§5.3): `convex/finance/autoRecurring.ts:183+` (cron-written installments, prorated first), `lib/repositories/finance/loanMath.ts`, `loanCrud.ts`, `convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts` (FK-remap pattern)
- Sync: `lib/sync/tableMap.ts:91-92`, `convex/sync/strategies.ts`, `convex/sync/applyChanges.ts:1467-1553`
- BNPL agenda contract (§5.3): `docs/tasks/finance-weekly-installment-agenda.md` (scope :24-31, normalization :66-70), `finance-excel-parity-plan.md` §2.5 :144-156, §7 :311-333 (`finance_installment_obligations` :321-323), §8 :386-391, §9 :411-430 (Phase 3 at :424-425)
- History: `ADR-sinking-funds-virtual-reservations.md`, `docs/designs/finance-sinking-funds-*.md` (abandoned), `docs/reviews/finance-sinking-funds-cleanup-review-1.md`, `finance-excel-parity-plan.md`
