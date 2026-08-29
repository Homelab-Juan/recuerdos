# Finance monthly planning views — implementation design

**Status:** Ready for Builder implementation  
**Tasks:** `finance-budget-month-calendar`, `finance-account-monthly-funding`  
**Date:** 2026-08-29

## Goal

Provide one month-scoped, local-first planned-cash-flow projection consumed by
two finance surfaces:

- Dashboard calendar modal: dated planned items plus a visible undated section.
- Budget account-funding view: monthly requirement, current balance, and transfer needed.

The projection is read-only. It must not create transactions, alter balances,
or call Convex directly.

## Shared normalized model

Place the pure model/calculation in a finance-owned module (recommended:
`domains/finance/utils/monthlyPlanning.ts`, or the equivalent shared finance
utility chosen by Builder). It must not import React, SQLite, Convex, or
repositories.

```ts
export type PlannedItemSource = 'recurring' | 'loan' | 'budgetRule'
export type PlannedItemKind = 'expense' | 'income' | 'transfer'

export type MonthlyPlannedItem = {
  id: string                 // stable source ID + occurrence identity
  sourceId: string           // recurring/loan/rule ID
  source: PlannedItemSource
  kind: PlannedItemKind
  monthKey: string           // YYYY-MM
  dayKey?: string            // YYYY-MM-DD; absent means undated
  amount: number             // positive magnitude
  label: string
  accountId?: string
  categoryId?: string
  pillar: 'income' | 'expense'
  loanId?: string
  recurringId?: string
}

export type MonthlyPlanningModel = {
  monthKey: string
  datedItems: MonthlyPlannedItem[]
  undatedItems: MonthlyPlannedItem[]
  byAccount: Record<string, {
    monthlyRequired: number
    currentBalance: number
    transferNeeded: number
    items: MonthlyPlannedItem[]
  }>
  unallocated: { monthlyRequired: number; items: MonthlyPlannedItem[] }
  totals: { monthlyRequired: number; transferNeeded: number }
}
```

Amounts are normalized to finite positive expense magnitudes and rounded to
cents only at the output boundary. Income and transfers remain available for
calendar source context but are excluded from required-expense totals. The
first funding version does not recommend withdrawals.

## Projection and deduplication

1. Load active visible recurring rows, visible loans, active-budget rules, and
   visible accounts for `(userId, monthKey, activeBudgetId)`.
2. Expand recurring rows using the existing `resolveDayOfMonth` /
   `getDueDatesInMonth` semantics. Preserve day `0` as month-end, clamping, and
   interval/year anchors. If weekend adjustment is represented by the current
   repository API, use that same effective date policy.
3. Emit a recurring item for each occurrence. Rules without a date emit one
   undated budget-rule item; never invent day 1.
4. A loan whose linked recurring exists is represented only by that recurring
   item. Match by `recurring.loanId === loanId` and stable ID candidates where
   local UUID and Convex ID mappings coexist. An orphan legacy loan emits a
   projected installment from the existing loan amortization/payment-day
   calculation. Completed/inactive sources emit nothing.
5. Budget rules linked to a recurring/loan are not emitted as a second cash-flow
   item when their amount is already represented by that source. Standalone
   rules remain items, including rules with no `accountId`.
6. Deduplicate only identical source occurrences, using a key equivalent to
   `source + sourceId + dayKey + accountId`; never deduplicate merely by label,
   amount, or date because two real bills can coincide.
7. Group expense items by account. Items without an account go to
   `unallocated`; they remain included exactly once in the overall requirement.

## Funding calculation

For every visible account, including accounts with no planned items:

```text
monthlyRequired = sum(expense items assigned to account)
transferNeeded = max(0, monthlyRequired - currentBalance)
```

`currentBalance` is the current local account balance returned by
`accountRepository.list(userId)`, not a projected month-end balance. A negative
balance therefore increases the recommendation. Credit and savings accounts
use the same arithmetic in v1, with their account type shown in the UI; any
special credit-limit or savings-target behavior is a later decision.

Overall `monthlyRequired` includes assigned plus unallocated expense items.
Overall `transferNeeded` is the sum of per-account recommendations; unallocated
costs are shown separately and do not receive an invented destination account.

## Data flow

```text
Finance Dashboard / `Mes` modal(monthKey)
  └─ useBudgetCalendar(monthKey, budgetId)
BudgetScreen(selectedMonthKey, activeBudget)
  └─ useBudgetMonthlyFunding(monthKey, budgetId)
       └─ monthlyPlanningRepository/read adapter
            ├─ accountRepository.list(userId)
            ├─ recurringRepository month occurrences
            ├─ loanRepository visible rows / legacy projection
            └─ budgetRuleRepository active-budget rules
                 ↓
          buildMonthlyPlanningModel(...)
                 ↓
          BudgetCalendarView | MonthlyFundingView
```

Prefer a repository-level read adapter if it avoids repeated SQLite reads;
otherwise hooks may load the four sources in parallel and call the pure
builder. Neither screen nor component may import a repository. The hooks use a
user/month/budget-scoped runtime key and invalidate on budgets, budget rules,
recurring, loans, loan rate periods, accounts/balances, categories, and grants.

## View integration

Extend `PresupuestoViewMode` with `funding` only. Add the funding button beside
the existing bubble/list/table controls, subject to the existing responsive
table rule. Reuse BudgetScreen's selected month navigation for the funding view.

The calendar is opened from the Finance Dashboard `Mes` section and rendered
in a modal. The modal owns close behavior and reuses the dashboard's selected
month; it must not create a second conflicting month state. The calendar
component itself remains reusable and read-only.

`BudgetScreen` remains orchestration-only: select mode, pass month/model,
render loading/error/empty states. `BudgetCalendarView` renders seven columns
on wide layouts and a compact chronological list on narrow layouts. Undated
items appear in a separate section. Day selection is read-only in v1.

`MonthlyFundingView` shows total monthly requirement, total transfer needed,
one row per account (including zero rows), current balance, and unallocated
requirements. Labels must explicitly say “current balance” / “saldo actual”.
All strings, accessibility labels, colors, fonts, and spacing follow existing
theme/i18n conventions in both locales.

## Testing strategy

Pure tests must cover: daily/weekly/monthly/semi-monthly/yearly/interval
expansion; month-end in February/leap years; day-31 clamping; inactive and
completed exclusion; linked loan deduplication and orphan fallback; duplicate
occurrence identity; undated rules; unallocated totals; income/transfer
exclusion; zero/low/sufficient/negative balances; accounts with no costs; and
cents rounding.

Hook contract tests must verify local repository usage, anonymous-user behavior,
user/month/budget runtime keys, all invalidation scopes, loading/error states,
and refresh after each source changes. Screen/component contract tests must
verify both modes, selected-month propagation, localized accessibility labels,
theme usage, responsive branches, undated/unallocated sections, and no direct
repository imports. Existing recurring and loan tests should receive boundary
coverage where scheduling helpers are extracted.

## Builder sequencing and guardrails

1. Extract/export pure recurring month occurrence logic without changing its
   current behavior.
2. Add the shared normalized model and pure builder/calculator with tests.
3. Add the local read adapter/hooks and scope tests.
4. Add both views and BudgetScreen integration plus translations.
5. Run focused tests, typecheck, lint, domain-boundary check, and sync check.

Do not edit Convex files for this feature. Preserve unrelated dirty-worktree
changes and stage only task-owned files.
