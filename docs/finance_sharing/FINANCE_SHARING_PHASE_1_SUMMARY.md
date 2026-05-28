# Finance Sharing Phase 1 Summary

## Changes Made
- Added a new finance sharing backend module at `convex/social/grants.ts`.
- Enforced finance-specific grant rules in the backend:
  - auth required
  - owner verification against the finance account owner
  - deny-by-default behavior
  - account-root only sharing
  - self-grant rejection
  - idempotent creation for active grants
  - no duplicate active grants
  - revoked grants excluded from list APIs
- Wired the new module into the checked-in Convex API typings in `convex/_generated/api.d.ts`.
- Saved a repo note in `/memories/repo/finance.md` for the new module location and API typing sync requirement.

## APIs Added
- `createFinanceGrant`
- `listGrantsForFinanceEntity`
- `listGrantsCreatedByUser`

## Tests Added
- `convex/tests/finance.grants.test.ts`
- Coverage includes:
  - create grant
  - duplicate grant
  - self grant rejection
  - unauthorized grant rejection
  - listing grants
  - revoked grants excluded

## Architectural Decisions
- Kept the implementation inside `convex/social/` to follow the existing social-sharing boundary.
- Reused the shared social validators and the finance sharing contract constants to keep the grant root check aligned with the existing access layer.
- Kept grant creation and list behavior read/write bounded and owner-scoped.
- Did not add any frontend work or visibility projection queries in this phase.

## Migration Notes
- No schema migration was required for this phase.
- The existing grant and revocation tables already support the new backend surface.

## Remaining Work for Next Phase
- Add visibility queries for finance sharing.
- Add any read projection or UI wiring needed to consume the new grant APIs.
- Decide whether finance grant read models should expose additional metadata such as revocation history or audit details.
