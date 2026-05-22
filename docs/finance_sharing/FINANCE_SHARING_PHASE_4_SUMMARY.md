# Finance Sharing Phase 4 Summary

## Goal

Add frontend hooks for finance sharing so screens and future feature work can read visible accounts and grant data through the finance hook layer instead of calling Convex queries directly.

## What Changed

- Added `useVisibleAccounts` as the scope-aware account reader for finance screens.
- Added `useSharedAccounts` for shared-only account reads.
- Added `useGrantsForAccount` for per-account grant lookup.
- Added `useMyIssuedGrants` for the current user’s issued grants.
- Kept `useAccounts` as a compatibility alias that now forwards to `useVisibleAccounts`.
- Updated finance screen hooks to use the new visible-account hook path.
- Exported the new sharing hooks from the finance hook barrel.
- Added focused structural tests for the new hook module and exports.

## Scope Semantics

- `useVisibleAccounts`: current finance scope, including shared scope support through the visibility query.
- `useSharedAccounts`: shared-only account list.
- `useGrantsForAccount`: grants for a single finance account root.
- `useMyIssuedGrants`: grants created by the current user.

## Compatibility Notes

- Existing finance screens continue to use hook-based access only.
- The legacy `useAccounts` name remains available for callers that have not moved yet.
- No Convex schema or migration work was needed for this phase.

## Tests

Covered:

- hook barrel exports for finance sharing
- legacy `useAccounts` alias wiring
- sharing hook module query references

## Follow-Up Considerations

- If the UI needs grant management screens, the new hooks already provide the required data access layer.
- If callers should distinguish shared-only accounts from current-scope visible accounts, the hook split is now in place.
