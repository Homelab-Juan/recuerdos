# Wealth Tasks

This is the execution checklist for the Wealth initiative. Each task should
update [`PROGRESS.md`](PROGRESS.md), add tests, and record important deviations
in [`STATUS.md`](STATUS.md).

## W-01: Accounting Model and Transfer Impacts

Define pure domain types and calculations for account buckets and transfer
effects.

Acceptance criteria:

- Source and destination account types produce deterministic effects.
- Same-bucket savings and investment transfers produce no net contribution.
- Savings-to-investment produces a negative savings effect and positive
  investment effect of equal magnitude.
- Checking-to-wealth and wealth-to-checking effects are represented.
- Credit-account behavior is explicitly covered rather than inferred.
- Pure unit tests cover every source/destination combination.

## W-02: Allocation Domain Model and Default Splitter

Define allocation lines independently from ordinary transaction categories.

Acceptance criteria:

- Savings supports fixed, goal, and free allocation lines.
- Investments support fixed, goal, asset, and free allocation lines.
- One transfer can contain multiple lines.
- Allocation amounts sum exactly to the transfer amount.
- Default savings allocation fills fixed remainder, then the preferred active
  goal, then free savings.
- Default allocation is editable and never prevents a user-defined split.
- Pure tests cover zero remaining fixed amount, no active goal, multiple goals,
  and transfer amounts smaller/larger than planned amounts.

## W-03: Transfer Form Normalization

Update the transaction editor and form hook to represent transfers correctly.

Acceptance criteria:

- Category is not rendered for transfers.
- Changing a transaction kind to transfer clears category state.
- Transfer create and update payloads never carry `categoryId`.
- Source and destination account types are available to the form.
- Same-bucket transfers skip wealth allocation by default.
- Net wealth-changing transfers open the allocation step.
- Existing transfers with stale categories are normalized when edited.

## W-04: Local Persistence and Repository Writes

Persist the new wealth entities and normalized allocation data in SQLite.

Acceptance criteria:

- New tables/columns follow the local-first schema conventions.
- Repositories are storage-agnostic and never import from `convex/`.
- Every write enqueues sync data.
- Transaction triggers maintain account balances and budget denormalizations.
- Updates and deletes remove or replace stale allocation data correctly.
- Repository tests cover create, update, delete, and retry-safe writes.

## W-05: Convex Schema and Legacy Mutation Parity

Make Convex storage and legacy mutation paths understand the new model during
the migration period.

Acceptance criteria:

- Validators cover all new fields and allocation line variants.
- Ownership and access checks cover goals, groups, assets, and allocations.
- Legacy transaction create/update paths strip transfer categories.
- Legacy paths derive or persist the same source/destination effects.
- Convex integration tests cover authorization and normalization.
- `npx convex codegen` is run after the Convex changes.

## W-06: Sync Table Mapping and Pull/Push Support

Connect all new local-first entities to the sync engine.

Acceptance criteria:

- New tables are present in the sync table map and strategy.
- Push strips local-only fields before Convex writes.
- Pull upserts all new entities and preserves relationships.
- Foreign-key remapping works for same-batch and cross-batch inserts.
- Update/delete behavior is compatible with the selected timestamp strategy.
- `npm run check-sync` passes.

## W-07: Historical Data Migration

Migrate existing categories, pillars, goal rules, allocations, and transfers
without losing history.

Acceptance criteria:

- Existing transfer categories are ignored or normalized safely.
- Destination-only pillar classifications are corrected where source data is
  available.
- Same-bucket historical transfers are not counted as new wealth.
- Existing goals and goal allocations remain connected.
- Existing category-based savings/investment budget rules have a documented
  mapping to the new model.
- The migration is rerunnable and has validation queries/tests.
- The migration is run against dev before any production rollout.

## W-08: Savings Goal Management

Build the dedicated savings-goal management flow and progress details.

Acceptance criteria:

- Goals can be created, edited, activated, deactivated, and viewed.
- Goal form fields are fully i18n'd.
- Goal details show current, target, remaining, percentage, pace, date, and
  status where available.
- Goals can be selected during transfer allocation.
- Savings and investment goals remain distinguishable by pillar.
- Screens use hooks and repositories, not direct database or Convex access.

## W-09: Investment Groups and Assets

Build the generic investment hierarchy and asset management flow.

Acceptance criteria:

- Users can create nested groups and investment assets.
- Asset types include ETF, index fund, stock, bond, cryptocurrency,
  cash-like, and other.
- Assets support optional symbol and provider/broker metadata.
- Assets can be selected during investment transfer allocation.
- Initial implementation tracks contributions only.
- No market-price or investment-advice behavior is introduced.

## W-10: Transfer Allocation UI

Build the review/edit step for allocation lines in the transaction flow.

Acceptance criteria:

- The user sees the calculated default breakdown before confirmation.
- Lines can be added, removed, and edited within valid constraints.
- Savings goals and investment assets are selectable.
- The total and remaining amount are always visible.
- Save is disabled or rejected when the allocation is invalid.
- Same-bucket transfers do not show an unnecessary allocation step.
- The flow works for create and edit scenarios.

## W-11: Wealth View

Build the dedicated Wealth screen with savings and investment drill-down.

Acceptance criteria:

- Savings and investments have clear top-level sections or tabs.
- Savings supports fixed, goals, free, and future nested groups.
- Investments supports nested groups and assets.
- Goal progress and asset contribution totals are visible.
- Relevant transactions can be opened from details.
- The layout works on desktop and mobile.
- Theme tokens and domain barrels are respected.

## W-12: Budget Integration

Replace category-based savings/investment rows in the budget experience with
wealth allocation rows.

Acceptance criteria:

- Fixed rows show R/P.
- Goal rows show R/P and open progress details.
- Investment asset rows show R/P where planned.
- Free rows remain separate from fixed rows and normally have no planned value.
- Bubble and list drill-downs use consistent values.
- Budget totals do not double-count cross-bucket transfers.
- Existing income and expense category behavior remains unchanged.

## W-13: i18n and Accessibility Pass

Finish user-facing language and interaction semantics.

Acceptance criteria:

- Every new user-facing string exists in `i18n/es.ts` and `i18n/en.ts`.
- Stored data uses stable codes, not translated display labels.
- Screen readers receive meaningful labels for allocation rows and totals.
- Goal, asset, fixed, and free terminology is consistent in both locales.
- Empty, loading, validation, and error states are localized.

## W-14: Full Validation and Rollout

Validate the completed feature and prepare a safe release.

Acceptance criteria:

- Focused unit and integration tests pass.
- `npx tsc --noEmit` passes.
- `npm run test` passes or known baseline failures are documented.
- `npm run lint` and `npm run check-domains` pass.
- `npm run check-sync` passes.
- Dev migration and multi-device sync are verified.
- Production migration and rollback/runbook steps are documented before
  rollout.

## Follow-up tasks (after W-14)

Canonical task state: [`../../tasks/INDEX.md`](../../tasks/INDEX.md) — the
wealth workstream's open slices are mirrored there; do not duplicate task
definitions here.

- [`../../tasks/wealth-emergency-fund-account-breakdown.md`](../../tasks/wealth-emergency-fund-account-breakdown.md) — account-level emergency-fund allocation detail + goal contributions. Current active task (awaiting-review).
