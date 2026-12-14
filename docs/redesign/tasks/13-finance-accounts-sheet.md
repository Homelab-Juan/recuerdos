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
0. Determine from the code (store.ts and the offline-finance e2e) whether each admin action (create/rename/archive account; category, group and store CRUD) queues offline today. If it queues, keep it queued and show queued state. If it is online-only, disable it offline with an inline explanation. Record the finding in FINDINGS.md. (This Step 0 supersedes the A6 addendum's online-only assertion for this task until the finding is recorded.)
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
- Create account (shared/private, opening balance) and rename work with identical server semantics
  to today — online, and offline exactly as Step 0 determined (queued with queued state shown, or
  disabled offline with an inline explanation); archive behavior unchanged; empty list shows the
  honest empty state. The Step 0 finding is recorded in FINDINGS.md.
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

Then update PROGRESS.md, commit, stop.
