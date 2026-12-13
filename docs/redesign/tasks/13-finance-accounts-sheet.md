# 13 — Finance Accounts page + account sheet

Binding decisions: D4 (accounts adjacency), D8 (sheet), D3. Read first: DECISIONS.md D3/D4/D8,
SPEC.md (Finance/Accounts), FINDINGS.md §4.

## Goal
Routed `/finance/accounts`: account list with rename + archive actions, balance and Shared/Private
+ type chips; "New account" (and the Summary card's dashed button) opens the account sheet (name,
type, visibility, opening balance). The inline create form is removed.

## Likely files
- new `web/src/finance/pages/FinanceAccountsPage.tsx`
- new `web/src/finance/AccountSheet.tsx` (create + rename modes)
- `web/src/finance/FinancePanel.tsx` (`AccountsSection` removed)
- summary page "New account"/"Manage" wiring; finance sheets context if task 12 created one
- `web/src/copy/en.ts`; finance e2e spec updates (D7)

## Steps
1. Page: `h1` "Accounts"; list rows (name, chips: visibility Shared/Private as text + type chip
   e.g. Savings when applicable, balance tabular-nums, archived state if shown today); actions
   per row: Rename, Archive (with the existing confirm/feedback semantics — do not silently change
   archive behavior or its revision handling). Preserve testids `account-list`, `account-item`,
   `accounts-empty`.
2. Account sheet (task 09 primitive): create mode = Name, Type, Visibility, Opening balance
   (existing fields/rules from the inline form; `account-visibility` testid preserved) + Save
   (`create-account-btn`); rename mode = Name only (type/visibility/opening balance are not
   editable through the existing API path — do not invent edits the server rejects differently
   than today). Cancel discards local state.
3. Summary page: "New account" dashed button and "Manage" → open sheet / navigate to this page
   respectively (replace task 11's interim navigation for New account).
4. FAB primary action on this page = "New account" (opens sheet) — register via task 08 mechanism
   (overrides the finance Add-transaction registration while on this route).
5. Remove `AccountsSection` inline create form from `FinancePanel`; same-commit e2e updates
   (account creation now flows through the sheet).

## Acceptance criteria
- Create account (shared/private, opening balance) and rename work online + offline-queued with
  identical server semantics; archive behavior unchanged; empty list shows the honest empty state.
- Chips are text (never color alone) and never leak another member's private accounts (two-user
  finance e2e privacy assertions pass).
- No inline account form remains; summary "New account" opens the sheet.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` (+ offline script if account creation is
  exercised offline there — run it if your change touches that path, same-commit updates per D7).

## Out of scope
- Taxonomy (14), transaction sheet changes (12), account API changes, delete-account features
  (none exist today — do not invent).

## Amendment A6 — offline truthfulness (binding)

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Tasks 13 and 14: when offline, administration actions (new, rename, archive, delete, taxonomy CRUD) are disabled with an inline explanation that a connection is required. Never queue them silently.

Acceptance addendum for this task: account administration is **online-only** — when offline, New account (button + sheet Save), Rename and Archive are disabled with an inline explanation that a connection is required; nothing is queued silently and no failure surfaces later as a mystery conflict. (Contrast task 12: transactions/transfers DO queue offline.)

Then update PROGRESS.md, commit, stop.
