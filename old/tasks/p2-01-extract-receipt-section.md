# Task: p2-01 — Extract ReceiptSection from FinanceTransactionEditorModal

## Status
pending

## Scope
Extract the receipt extraction UI (image picker, receipt processing, suggestion display) from `domains/finance/components/transactions/FinanceTransactionEditorModal.tsx` into a new `domains/finance/components/transactions/ReceiptSection.tsx` component.

## Preconditions
- p3-01 and p3-02 must be `done` (P3 before P2 per spec)

## Steps
1. Read `FinanceTransactionEditorModal.tsx` and identify receipt-related state, callbacks, and JSX (lines ~124-180 approximately).
2. Create `ReceiptSection.tsx` as a child component accepting props for receipt state, onPick, onResolved callbacks.
3. Update `FinanceTransactionEditorModal.tsx` to import and render `ReceiptSection`.
4. Run `npm run test` to verify no regressions.

## Verification
- `ReceiptSection.tsx` exists in `domains/finance/components/transactions/`
- `FinanceTransactionEditorModal.tsx` imports `ReceiptSection`
- Receipt-related code is removed from the modal file
- Tests pass (same baseline)

## Done when
- Receipt logic is in its own component
- Modal file is shorter by ~60-80 lines
- Tests pass
