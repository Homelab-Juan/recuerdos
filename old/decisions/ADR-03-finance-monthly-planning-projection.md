# ADR-03: Shared local-first monthly planning projection

- Status: Accepted for `finance-budget-month-calendar` and `finance-account-monthly-funding`
- Date: 2026-08-29

## Decision

The Finance Dashboard calendar modal and Budget account-funding view consume one pure, month-scoped
normalized planned-item projection built from local repository data. The
projection distinguishes dated and undated items, preserves source identity,
and calculates account funding from current balances.

Budget rules without a payment day remain undated. Loan-linked recurring rows
are canonical; direct loan projection is a fallback only for legacy orphan
loans. Identical source occurrences are deduplicated by source identity and
occurrence, never by display properties.

Funding uses `max(0, monthlyRequired - currentBalance)`. Current balance means
the locally derived balance now, not balance after planned items. Negative
balances increase the recommendation; credit and savings accounts use the same
formula in v1. Unassigned expenses are visible as unallocated and counted once
in the overall requirement. Income and transfers do not reduce required
outgoings.

## Consequences

The two features cannot drift in schedule, loan, or amount semantics. Calendar
display can be audited back to a source item, and funding recommendations are
deterministic and read-only. The shared projection adds coordination and tests,
and month reads must invalidate for every source table that can alter it.

No Convex schema or backend change is required; SQLite remains the source of
truth and Convex remains sync transport/cloud replica.
