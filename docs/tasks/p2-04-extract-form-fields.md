# Task: p2-04 — Extract TransactionFormFields from FinanceTransactionEditorModal

## Status
pending

## Scope
Extract the remaining form fields (amount, date, notes, tags, type selector) from `FinanceTransactionEditorModal.tsx` into `TransactionFormFields.tsx`. After this extraction, the modal should be a thin orchestrator composing `ReceiptSection`, `AccountPickerSection`, `CategoryStorePicker`, and `TransactionFormFields`.

## Preconditions
- p2-03 must be `done`

## Steps
1. Identify remaining form field JSX and state.
2. Create `TransactionFormFields.tsx`.
3. Update the modal to compose all 4 child components.
4. Run tests.

## Verification
- `TransactionFormFields.tsx` exists
- `FinanceTransactionEditorModal.tsx` is <400 lines (down from 832)
- Tests pass

## Done when
- Modal is a thin orchestrator (<400 lines)
- All form logic is in child components
- Tests pass (same baseline)
