# Finance Sharing Phase 5 Summary

## Goal

Add finance sharing management UI so account owners can review active grants, add grantees, and revoke access from the finance domain layer.

## What Changed

- Added `ShareAccountModal` as the finance-owned sharing management modal.
- Added a finance-domain sharing hook for loading grants, validating grantee ids, creating grants, and revoking grants.
- Wired the accounts screen to open the sharing modal per account.
- Reused `SharedEditorModal`, `EmptyState`, `Input`, `Button`, `ThemedCard`, and `IconButton` instead of introducing a new modal system.
- Added finance sharing labels and error strings to i18n.
- Added focused structural tests for the modal and export wiring.

## UI Behavior

- Lists active grants for the selected account.
- Validates a grantee user id before submit.
- Shows loading state while grants load and while grant mutations are in flight.
- Surfaces validation and mutation errors inline.
- Shows an empty state when an account has no active grants.
- Lets the owner revoke individual grants directly from the list.

## Architecture Notes

- Finance sharing UI stays inside `domains/finance`.
- The screen only manages modal visibility and the selected account.
- Social remains the backend grant system and does not own the finance UI.

## Tests

Covered:

- modal shell wiring
- finance sharing hook usage
- component export wiring

## Follow-Up Considerations

- If future sharing uses friend or nickname lookup, the modal can swap the grantee input for a richer selector without changing the grant contract.
- If grant history or inactive grants need to be shown, the current hook path already isolates the account-level query.
