# Task: p2-02 — Extract AccountPickerSection from FinanceTransactionEditorModal

## Status
pending

## Scope
Extract the account picker logic (account picker state, to-account picker for transfers, account form modal trigger) from `FinanceTransactionEditorModal.tsx` into `AccountPickerSection.tsx`.

## Preconditions
- p2-01 must be `done`

## Steps
1. Identify account picker state and JSX in the modal.
2. Create `AccountPickerSection.tsx` as a child component.
3. Update the modal to use the new component.
4. Run tests.

## Verification
- `AccountPickerSection.tsx` exists
- Modal file is shorter
- Tests pass

## Done when
- Account picker logic is isolated
- Tests pass (same baseline)
