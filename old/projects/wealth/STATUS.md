# Wealth Status

Authoritative status for the Wealth view initiative. Update this file when a
product decision changes or a phase is completed. Detailed design lives in
[`DESIGN.md`](DESIGN.md); implementation progress lives in
[`PROGRESS.md`](PROGRESS.md).

## Overall Status

**Phase:** Investment hierarchy complete; transfer allocation integration in progress.

**Last updated:** 2026-08-18

**Current production behavior:** Savings and investment allocation persistence
and editor integration exist, but sync, withdrawal semantics, and budget
drill-through remain under repair. Income and expense categories retain their
existing behavior.

**Current active task:** `wealth-emergency-fund-account-breakdown` —
canonical state in [`../../tasks/INDEX.md`](../../tasks/INDEX.md); task
contract in
[`../../tasks/wealth-emergency-fund-account-breakdown.md`](../../tasks/wealth-emergency-fund-account-breakdown.md).

## Decisions Locked In

- Savings and investments are wealth pillars, not user categories.
- The transfer category field is hidden and stale category IDs are cleared.
- Transfer effects are derived from both source and destination account types.
- A transfer can contain multiple allocation lines.
- Savings allocation defaults to fixed monthly remainder, then an active goal,
  then free savings.
- Users review and may edit the suggested allocation before saving.
- Fixed, goal, asset, and free allocations remain distinct.
- Savings-to-savings transfers have no net savings effect.
- Investment-to-investment transfers have no net investment effect.
- Savings-to-investment transfers decrease savings and increase investments by
  the same amount.
- Savings goals are first-class objects with progress details.
- Investments support a generic, recursively groupable asset hierarchy.
- Initial investment tracking records contributions, not market valuation.
- The Wealth view is a dedicated screen inside the finance domain
  (`/finance/wealth`), not a top-level domain, and owns detailed goal and asset
  management.
- The budget screen keeps the monthly R/P summary and drill-down integration.
- Free contributions are shown separately and do not inflate planned fixed
  amounts.

## Scope Boundaries

### Included

- Transfer normalization and source/destination wealth impacts.
- Editable fixed/goal/free/asset allocation flow.
- Savings goal management and progress.
- Generic investment asset and group management.
- Wealth navigation and drill-down.
- Budget integration with R/P values.
- Local-first persistence, synchronization, migration, and tests.

### Not Included in V1

- Live prices or portfolio valuation.
- Profit/loss calculations.
- Broker synchronization.
- Tax-lot accounting.
- Investment recommendations or financial advice.

## Current Blockers / Risks

- The current transaction model has one optional `pillar`; cross-bucket
  transfers need two-sided effects.
- Savings/investment budget rules currently require `categoryId`.
- Existing goal allocation data is tied to budget-rule IDs and must be mapped
  to the new wealth allocation model.
- Legacy Convex mutations remain in the repository and must be kept compatible
  during the local-first migration.
- Historical transfers may contain category IDs or destination-only pillar
  classifications.
- W-01 and W-02 use category-free branded-independent domain values. The legacy
  goal-rule allocator remains unchanged until persistence migration is ready.
- W-03 hides and clears transfer categories in the editor and omits stale
  category IDs from both local create and update payloads.
- W-04 adds local allocation, investment-group, and investment-asset tables;
  legacy goals and budget rules remain intact for migration compatibility.
- W-05/W-06 add Convex validators, sync strategies, pull indexes, and legacy
  transaction parity. `npx convex codegen` completed successfully after the
  Convex changes.
- W-07 adds `runNormalizeWealthTransfers`, an idempotent dev-runnable migration
  that clears only stale transfer category IDs. No production migration has
  been run; historical allocation reconstruction remains deferred until the
  source data is validated.
- W-08 and W-11 provide the first dedicated local-first Wealth screen with goal
  progress and contribution-only asset management. W-09 now includes nested
  group creation, full local CRUD, localized asset types, and provider metadata.
- W-10 now supplies account-bucket-aware allocation state, editable goal/asset/free lines, validation, and local replacement persistence for create and edit. Same-bucket transfers skip the allocation step. W-12 now derives savings/investment budget rows from persisted wealth allocations while leaving income/expense category behavior intact.
- Review follow-up: W-10/W-11/W-12 remain in progress until allocation FK sync, goal identity, fixed-first defaults, historical fallback, and drill-through are verified end to end.
- Allocation sync now resolves local UUID foreign keys in repositories and
  `applyChanges`; an integration test covers transaction, goal, asset, and
  nested-group remapping.
- Budget realization preserves legacy category-derived values for transactions
  without allocation rows and uses allocation rows for migrated transactions.
- Remaining Wealth gaps are withdrawal allocation semantics, complete edit flows
  for every Wealth entity, and a final production-scale sync verification.
- W-14 validation on 2026-08-18 did not clear the release gate. `npm run lint`, domain checks, sync checks, focused Wealth tests, and Convex codegen passed. Typecheck still reports pre-existing Drizzle/repository errors. The full test run has five known baseline failures: transaction-time cycle close, LoanDetailScreen contract, and three recurring-status source contracts. No production migration or deployment was run.

## Phase Gates

1. **Design gate:** complete. Decisions are recorded in `DESIGN.md`.
2. **Accounting gate:** source/destination impact rules and allocation math
   must have pure tests before UI work.
3. **Persistence gate:** SQLite, repository, sync, and Convex schema changes
   must round-trip before migration is enabled.
4. **UX gate:** transfer allocation, goal management, and asset management must
   work on mobile and web with all user-facing text i18n'd.
5. **Migration gate:** historical data migration must be reversible or safely
   rerunnable and validated before narrowing old fields.
6. **Release gate:** typecheck, tests, lint, domain checks, sync checks, and
   Convex codegen must pass for the completed scope.
