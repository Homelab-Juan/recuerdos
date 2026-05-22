# Finance Sharing Phase 2 Summary

## Goal

Wire finance visibility resolution into the finance query layer without changing the existing personal/group/all query behavior.

This phase adds explicit visibility APIs that resolve shared access through the existing social resolver and the finance share contract.

## What Changed

- Added a dedicated visibility module at `convex/finance/visibility.ts`.
- Added public queries:
  - `listVisibleAccounts`
  - `listVisibleTransactions`
  - `listVisibleDashboardData`
- Reused the existing social access resolver via `resolveAccess()`.
- Reused the finance share contract from `convex/finance/shareContract.ts`.
- Kept the existing scope model intact for `personal`, `group`, and `all`.
- Added finance visibility tests in `convex/tests/finance.visibility.test.ts`.
- Updated the checked-in API typing in `convex/_generated/api.d.ts`.
- Re-exported the visibility queries from `convex/finance/index.ts`.

## Architecture

### Explicit visibility layer

The new visibility module does not modify the existing finance read helpers. Instead, it layers shared-access handling on top of the existing scope-aware finance queries.

The new flow is:

1. Load owned finance data with the existing finance read helpers.
2. Load active finance share grants for the requester.
3. Resolve each shared account root through `resolveAccess()`.
4. Use the finance share contract to traverse only the entities that are visible from that root.
5. Merge owned and shared data only after access is approved.

### Access control

- Deny-by-default behavior is preserved.
- Shared data is only included if the grant is active and `resolveAccess()` allows it.
- Revoked grants are excluded before resolution.
- Ownership mismatches are rejected during shared-root loading.

### Bounded traversal and fanout

- Shared grant candidates are read with a bounded query.
- The finance share contract enforces traversal bounds for depth and fanout.
- Shared visible entities are deduplicated before projection.
- The visibility queries stay bounded by the number of grants and the contract limits.

### Owner partitioning

Shared resolution is processed per account owner and per grant root before being merged into the visible result sets.

This keeps ownership boundaries explicit and avoids mixing hidden data from unrelated owners.

## Query Behavior

### `listVisibleAccounts`

- Returns owned accounts for the requested scope.
- Adds shared accounts that pass `resolveAccess()` and match the requested scope.
- Filters out deleted accounts.

### `listVisibleTransactions`

- Returns owned transactions for the requested scope.
- Adds transactions exposed by shared account traversal.
- Applies the same transaction filters used by the current finance transaction query surface.
- Keeps scope filtering explicit instead of hiding it inside the legacy queries.

### `listVisibleDashboardData`

- Produces dashboard aggregates from visible owned and shared finance data.
- Reuses the existing finance aggregation shape.
- Ensures hidden owners do not contribute to summary totals, account balances, or rollups.

## Tests

Added coverage for:

- owner visibility
- granted visibility
- revoked visibility
- multiple owners
- no leakage

The new test file verifies:

- an owner can see their own data
- a grantee can see data from multiple active grants
- revoked grants disappear from visible results
- unrelated owner data stays hidden
- dashboard aggregates do not leak hidden totals

## Notes

- No schema migration was required.
- The existing grant tables and revocation tables already support the new visibility layer.
- The checked-in API typing must stay in sync when new finance visibility queries are added.

## Follow-Up Considerations

- If finance visibility needs paginated results later, the explicit visibility layer is the right place to add it.
- If savings sharing becomes a requirement, the share contract and traversal layer will need a dedicated savings entity branch.
