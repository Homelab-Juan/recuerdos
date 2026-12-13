# 12 — Finance Transactions page + Add sheet (incl. Transfer)

Binding decisions: D4 (Transfer segment — this task owns it), D6a, D8 (Drawer sheet, task 09),
D3. Read first: DECISIONS.md D4/D6/D8, SPEC.md (Finance/Transactions), FINDINGS.md §4/§10.

## Goal
Replace the inline transaction forms with the routed Transactions page (filters + table) and the
Add/Edit sheet: Expense | Income | Transfer segments, large Amount, Account, Date, optional
Category/Store, Cancel/Save footer. Nothing from `TransferSection` is dropped (D4).

## Likely files
- new `web/src/finance/pages/FinanceTransactionsPage.tsx`
- new `web/src/finance/AddTransactionSheet.tsx` (create + edit + transfer modes)
- `web/src/finance/FinancePanel.tsx` (inline create/edit + TransferSection removed)
- summary page Add-button/FAB wiring upgrade (from task 11 interim navigation)
- `web/src/copy/en.ts`; `web/e2e/finance.spec.ts`, `web/e2e/offline-finance.spec.ts` (D7)

## Steps
1. Page: `h1` "Transactions"; filters row — period presets (+Custom dates reusing task 11's
   selector), account, category, store selects (existing collection data; "All …" defaults);
   table columns Date, Store, Category, Account, Amount (right-aligned, tabular-nums). Row shows
   pending badge while queued; conflict/failed rows keep their existing resolution UI (move it
   with the row, unchanged semantics). Empty state: honest "No transactions…" + Add action.
   Preserve testids: `txn-item`, `txn-pending-badge`, `transactions-empty`.
2. Sheet (task 09 primitive): segment control Expense|Income|Transfer (`t()` labels).
   - Expense/Income: Amount (large), Account, Date (default today local), Category (optional,
     kind-filtered), Store (optional). Save → existing create action/outbox path, same validation.
   - Transfer: Amount, From account, To account, Date → existing `createTransfer` path incl.
     shared/private visibility rules exactly as `TransferSection` today.
   - Edit mode (row click): same sheet prefilled for income/expense (amount/account/date/
     category/store) saving via the existing revision-carrying update path; transfer legs are
     not made editable here if the API/outbox doesn't support it today — match current behavior
     (inline edit never edited transfers).
   - Footer: Cancel (discards local form state only) / Save (`create-transaction-btn` testid on
     save; editor save keeps `txn-edit-save` semantics). Opening the sheet moves focus to Amount;
     closing returns focus to the trigger (task 09 contract).
3. List treatment (D4 + DESIGN.md §4/ADR 0010): both-legs-visible transfers get a distinct
   treatment (e.g. "Transfer" chip + counterparty account); single-leg rows render as plain
   income/expense with **no** transfer badge/counterpart — the finance e2e privacy assertions
   must still pass verbatim.
4. Wire the FAB (task 08) and page/summary "Add transaction" buttons to open the sheet (shared
   open state via a small finance sheets context or page-local state + FAB registration per page).
   Register on finance summary/transactions/accounts; not on finance settings.
5. Remove the inline create form, inline edit form and `TransferSection` from `FinancePanel`
   (their routes now render this page). Update e2e same-commit: flows open the sheet first
   (testids `txn-amount`, `txn-account-select` now live inside the sheet).

## Acceptance criteria
- Create income/expense/transfer from the sheet, online and offline (queued exactly once), edit
  with revision conflict → existing conflict UI; all existing behaviors preserved.
- Transfer privacy: two-principal e2e assertions pass; no "Transfer" marker leaks to single-leg
  viewers.
- No inline transaction/transfer forms remain; FAB opens the sheet on finance pages.
- Mobile: bottom sheet, filters wrap/stack, table remains usable at 390px (no tiny horizontal
  scroll traps; Amount stays right-aligned where the column shows).

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` + `bash web/e2e/run-offline-finance-e2e.sh`
  (sheet-driven offline create/edit/transfer/conflict) — same-commit spec updates per D7.

## Out of scope
- Accounts page/sheet (13), taxonomy (14), API/outbox changes, new validation rules.

## Amendments A6 + A7 — offline parity, privacy invariant (binding)

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Task 12: the new Add sheet and Transactions list must keep full parity with today's inline form: create, edit, void and transfer, each with the existing offline queue behavior. Show queued, pending and failed-sync states using the existing runtime status. Never invent a status. Void must remain reachable (row action and detail sheet).

**A7. Privacy invariant (tasks 11, 12).** Read `SECURITY_AND_PRIVACY.md` (transfer projection) before task 12. The UI renders exactly what the API returns for the signed-in viewer and never infers hidden data client-side. Account pickers list only accounts the viewer can access. A shared-to-private transfer viewed by the other member shows only the shared-side leg. Task 12 acceptance includes a test of this using existing fixtures where possible. Keep the current copy semantics for balances: "Shared" and "Your private accounts" (private means private to the viewer).

Acceptance addendum for this task (this is a `strong`-tier task, D10): (1) full parity with today's inline form — create, edit, **void (reachable from the row action and from the detail sheet)**, and transfer, each with the existing durable offline queue + idempotent replay; queued/pending/failed-sync states shown only from existing runtime status, never invented; (2) before implementing, read `SECURITY_AND_PRIVACY.md` transfer projection; the UI renders exactly what the API returns for the signed-in viewer and never infers hidden data client-side; account pickers (create/edit/transfer From-To) list only accounts the viewer can access; (3) a shared-to-private transfer viewed by the other member shows only the shared-side leg — include a test of this using existing fixtures where possible (the two-principal finance e2e privacy assertions are the floor, not the ceiling).

Then update PROGRESS.md, commit, stop.
