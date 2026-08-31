# Wealth View

## Status

Design decisions recorded on 2026-08-17.

This document describes the agreed product model for savings, investments, and
transfers between account types. It is the source of truth for the future
Wealth view and for the related transaction and budget changes.

## Product Direction

Savings and investments are wealth-management concepts, not expense/income
categories. They should be represented as first-class financial data and
shown in a dedicated Wealth view.

The existing budget screen remains useful for monthly planning and R/P
tracking, but detailed management of savings goals and investment assets
belongs in the Wealth view.

## Decisions

### No Savings or Investment Categories

Savings and investments must not require user-created categories.

The application may display localized labels such as `Savings` and
`Investments`, but these are presentation labels derived from the financial
pillar or account type. They are not persisted as category records and should
not appear in the category picker.

The existing category-tree components may be reused visually, but the data
behind savings and investments must not depend on `finance_categories`.

### Account Buckets

Account types define four high-level buckets:

- `checking`: ordinary operating money
- `savings`: savings accounts and savings balances
- `investment`: investment accounts and investment balances
- `credit`: credit accounts

The source and destination account buckets both matter when calculating a
transfer's financial effect. The destination alone is not sufficient.

### Transfer Categories

The category field must be hidden when creating or editing a transfer.

Transfer writes must clear any stale category ID, including categories left on
old transfers or selected before changing the transaction kind.

Transfers into savings or investment accounts receive their wealth
classification from the account buckets and allocation data, not from a
category.

### Transfer Allocation

A transfer into savings or investments can be split into multiple allocation
lines. The user should be able to review and edit the breakdown before saving.

Savings allocation purposes are:

- Fixed monthly contribution
- Goal contribution
- Free/extra savings

Investment allocation purposes are:

- Fixed monthly contribution
- Goal contribution
- Investment asset contribution
- Free/extra investment

One transfer may contain several lines. For example, a 700 EUR transfer can
become:

```text
Fixed monthly contribution     300 EUR
Emergency fund goal            200 EUR
Free savings                   200 EUR
                                -----
Total                          700 EUR
```

An investment transfer can similarly be split between fixed investment,
specific assets, goals, and free investment money.

The allocation lines must sum to the transfer amount. The user must be able
to change the suggested values before confirming.

### Default Savings Allocation

When moving money into savings, the app should suggest an allocation in this
order:

1. Fill the remaining fixed monthly contribution for the current month.
2. Fill an active goal contribution.
3. Assign the remaining amount to free savings.

The allocation remains editable. The user is explicitly shown the breakdown
because users commonly move the entire amount at once rather than making
separate transfers for each purpose.

If multiple active goals are available, the initial default should prefer the
active goal with the nearest deadline. If no suitable goal contribution is
available, the remaining amount becomes free savings.

The exact default calculation must never prevent the user from assigning the
whole transfer to a different goal or purpose.

### Default Investment Allocation

Investment transfers use the same editable allocation step. The default can
fill the remaining fixed investment amount first, then use the user's active
goal or selected investment asset, and assign any remainder to free
investment.

The final investment default priority and the interaction for selecting an
asset must be kept consistent with the savings allocation flow. The user must
always be able to edit the suggested split.

### Fixed, Goal, and Free Are Different

These purposes must remain distinct:

- **Fixed:** a planned recurring monthly contribution.
- **Goal:** money assigned toward a target with progress and a deadline or
  expected pace.
- **Free:** an intentional but unplanned contribution.

Free money must not be silently folded into the fixed amount. Otherwise an
extra contribution makes the fixed monthly plan appear overfunded and hides
the distinction between planned and discretionary behavior.

### Savings-to-Savings and Investment-to-Investment Transfers

Moving money between accounts in the same wealth bucket is an internal
reallocation and does not create new savings or investment contributions.

Examples:

- Savings -> savings: no net savings contribution.
- Investment -> investment: no net investment contribution.

These transfers should not require a savings/investment allocation prompt by
default. They should still update account balances correctly.

Future work may offer an optional reallocation flow for moving money between
goals or assets, but ordinary same-bucket transfers must not inflate wealth
totals.

### Cross-Bucket Transfers

The transfer's effects are derived from both its source and destination:

| Source | Destination | Budget effect |
| --- | --- | --- |
| Checking | Savings | Savings contribution |
| Checking | Investment | Investment contribution |
| Savings | Checking | Savings withdrawal |
| Investment | Checking | Investment withdrawal |
| Savings | Investment | Savings decreases and investments increase |
| Investment | Savings | Investments decrease and savings increase |
| Savings | Savings | No net savings effect |
| Investment | Investment | No net investment effect |

The confirmed decision is that a savings-to-investment transfer always records
both sides accurately:

```text
Savings:     -700 EUR
Investments: +700 EUR
```

It must not be possible to classify that movement as new wealth in both
pillars or as investment money without reducing savings.

The current single `pillar` field may not be sufficient to represent a
cross-bucket transfer. The implementation should derive or persist source and
destination impacts so both pillars are reflected in budget and Wealth views.

## Savings Model

Savings should support a hierarchy or grouping model similar to the existing
income/expense drill-down, without using expense categories.

The savings area should include:

- Fixed monthly savings
- Savings goals
- Free savings
- Optional nested savings groups as the product evolves

Goals are first-class objects managed from a dedicated goal-management view,
not merely category names. A goal can have:

- Name
- Target amount
- Start date
- Optional target date
- Optional monthly pace
- Active/inactive state
- Savings or investment pillar

Goal details should show:

- Current value
- Target value
- Remaining value
- Completion percentage
- Expected monthly contribution
- Expected completion date, when available
- On-track, behind, or ahead status

The existing goal math and goal allocation concepts should be reused where
they match this model.

## Investment Model

Investments should support an extensible hierarchy rather than a fixed list of
special-case fields. Users may organize investments into nested groups and
assets.

The asset type list should include at least:

- ETF
- Index fund
- Individual stock
- Bond
- Cryptocurrency
- Cash-like asset
- Other

An investment asset may have:

- Name
- Asset type
- Optional ticker or symbol
- Optional provider, broker, or platform
- Optional parent group
- Active/inactive state

The first version should track contributed money and allocations. It should
not require market-price integrations, live quotes, profit/loss calculations,
or investment advice. Those can be added later without changing the basic
allocation model.

## Wealth View

A dedicated Wealth view is expected to become the detailed home for these
features.

The conceptual structure is:

```text
Wealth
├── Savings
│   ├── Fixed monthly
│   ├── Goals
│   │   ├── Emergency fund
│   │   └── Vacation
│   └── Free savings
└── Investments
    ├── ETFs
    │   └── Global index ETF
    ├── Stocks
    │   └── Example stock
    ├── Crypto
    │   └── Example cryptocurrency
    └── Free investments
```

The hierarchy is conceptual. Exact navigation and grouping controls may be
refined during implementation.

The Wealth view should provide:

- Savings and investment pillar summaries.
- Drill-down into nested groups, goals, and assets.
- Goal progress and status.
- Investment asset contribution totals.
- Account-level balances where useful.
- Links back to the relevant transactions.
- Creation and editing of goals and investment assets in dedicated flows.

## Budget View Integration

The budget screen remains the monthly planning surface. Savings and
investments should appear as wealth allocation rows rather than category
rows.

Savings drill-down should show:

- Fixed monthly amount with R/P.
- Goal rows with R/P and progress details when opened.
- Free savings as a separate realized or extra-allocation row.

Investment drill-down should show:

- Fixed investment amount with R/P.
- Investment asset rows.
- Goal rows when an investment contribution is assigned to a goal.
- Free investment as a separate realized or extra-allocation row.

Free rows should normally have no planned amount. They should not inflate the
planned fixed amount. They may display realized money as an extra or
discretionary allocation.

The existing bubble/list drill-down interaction is the preferred interaction
pattern for the budget integration. Detailed goal and asset management belongs
in the Wealth view.

## Summary and Leftover Semantics

The budget summary must distinguish planned wealth contributions from free
contributions.

Planned fixed savings and investments remain planned allocations. Free
transfers are not planned, but once they occur they reduce available account
cash and should be reflected in realized wealth totals.

The UI should avoid presenting free contributions as an overfunded fixed rule.
If both gross leftover and leftover after wealth contributions are useful,
they should have separate labels rather than changing the meaning of the
existing leftover field silently.

## Data and Architecture Implications

The local-first architecture remains authoritative:

```text
Screen -> domain hook -> repository -> SQLite -> SyncEngine -> Convex replica
```

Repositories must not import from `convex/`. New wealth entities require local
SQLite schema, repositories, sync table mappings, Convex schema/functions, and
pull/push handling as appropriate.

Likely first-class data concepts are:

- Savings goals, using or extending the existing goals model.
- Investment assets and optional asset groups.
- Transfer allocation lines.
- Source/destination bucket impacts or equivalent derived transfer effects.

Savings/investment budget rules must no longer depend on a required
`finance_categories` record. Existing category-based rules need an explicit
migration strategy before the schema is narrowed.

Any change to Convex files requires `npx convex codegen`. Sync changes must be
validated against the local-first sync rules and the `_creationTime` strategy
checks before release.

## Transaction UX Requirements

The transaction editor must:

- Hide category for transfers.
- Clear category state when changing an existing form to transfer.
- Clear category on transfer writes, including edits of old data.
- Show the destination account for transfers.
- Detect source and destination account buckets.
- Open the allocation step only when the transfer creates a net wealth
  contribution or withdrawal that needs allocation.
- Allow the user to edit the suggested allocation before saving.
- Ensure allocation totals equal the transfer amount.

Ordinary income and expense transactions continue to use categories.

## Migration and Compatibility

Existing transactions and budget data must not be discarded.

Migration should account for:

- Existing savings/investment transfers that have category IDs.
- Existing `pillar` values that were derived only from destinations.
- Existing goal rules that require category IDs.
- Existing goal allocations.
- Existing same-bucket transfers that may have been counted incorrectly.

Old category values on transfers should be normalized away or ignored by the
new transfer presentation. Historical transactions should remain visible and
their account balances must remain correct.

The migration should be designed as a widen, migrate, validate, and narrow
sequence where schema changes are breaking.

## Testing Requirements

Tests should cover:

- Transfer category hidden and cleared.
- Destination/source bucket classification.
- Checking-to-savings contribution.
- Checking-to-investment contribution.
- Savings-to-checking withdrawal.
- Investment-to-checking withdrawal.
- Savings-to-savings no-op for net savings.
- Investment-to-investment no-op for net investment.
- Savings-to-investment negative savings plus positive investment effect.
- Default fixed/goal/free allocation calculation.
- Editable allocation totals and validation.
- Multiple allocation lines in one transfer.
- Goal progress and status.
- Nested savings and investment drill-down.
- R/P values for fixed, goal, asset, and free rows.
- Migration of historical transfers and rules.

## Explicit Non-Goals for the First Version

- Live market prices.
- Portfolio valuation based on market performance.
- Investment recommendations.
- Tax-lot accounting.
- Broker synchronization.
- Automatic financial advice.
- Treating savings or investments as ordinary categories.
