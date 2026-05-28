# Finance Sharing Phase 3 Summary

## Goal

Add first-class `shared` support to the finance scope system without breaking the existing `personal`, `group`, and `all` modes.

This phase makes shared access a real scope value in the provider, persistence layer, and finance query path, while keeping the current query behavior intact for the existing scopes.

## What Changed

- Extended `FinanceScope` to include `shared`.
- Updated `FinanceScopeProvider` to load, store, normalize, and expose `shared`.
- Added a pure scope utility module for persistence/query-param normalization.
- Updated finance scope query params to preserve backwards compatibility.
- Taught the finance read helpers to return shared-only data when `scope=shared`.
- Updated the finance visibility queries to support `shared` as a first-class read scope.
- Added regression tests for shared visibility and scope persistence.

## Scope Semantics

- `personal`: owned finance data only.
- `group`: group finance data.
- `all`: existing combined behavior.
- `shared`: only externally shared finance data.

## Compatibility Notes

- Existing stored scope values remain valid.
- Older persisted values for `personal`, `group`, and `all` still normalize correctly.
- `groupId` is preserved in stored state for compatibility, but it is not sent with `shared` query params.
- No UI redesign was introduced.
- Existing personal/group/all query behavior was preserved.
- Savings sharing is not introduced by this phase; shared scope currently returns no savings rows unless the share contract gains that entity branch later.

## Migration Notes

- No schema migration was required.
- No data backfill was required.
- No MMKV key migration was required.
- The rollout is additive: the new scope value can be read safely even if older clients still only know about the previous three scopes.
- Checked-in API typing should stay in sync with the new `shared` query signatures.

## Tests

Covered:

- shared scope persistence normalization
- backwards compatibility for stored scope state
- shared-only visibility results
- no leakage into shared dashboard aggregates

## Follow-Up Considerations

- If shared savings become a product requirement, the finance share contract will need a savings branch.
- If the shared scope should become user-selectable in the UI, the current provider and query plumbing already support it.
