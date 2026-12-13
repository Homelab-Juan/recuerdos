# 14 — Finance Settings (taxonomy)

Binding decisions: D4 (categories/groups/stores CRUD here — this task owns it), D3. Read first:
DECISIONS.md D4, SPEC.md (Finance/Settings), FINDINGS.md §4. Inventory-first task: preserve every
existing taxonomy capability; the move must not drop or repurpose any of them.

## Goal
Routed `/finance/settings` holding only finance-specific configuration: the full taxonomy UI
(categories with edit name/kind, archive/unarchive, delete-archived-unused; groups; stores) moved
verbatim in behavior from `TaxonomySection`, plus any remaining finance-only surfaces the legacy
panel still owned (diagnostics/pending visibility if not already placed by tasks 11–12).

## Likely files
- new `web/src/finance/pages/FinanceSettingsPage.tsx`
- `web/src/finance/FinancePanel.tsx` (TaxonomySection removed; delete the file if nothing remains
  — check first, its sections should all be extracted by now)
- `web/src/App.tsx` (finance outlet: settings route renders this page)
- `web/src/copy/en.ts`; e2e updates (D7)

## Steps
1. Before moving, inventory `TaxonomySection` capabilities line-by-line (category name edit, kind
   expense/income/both, archive, unarchive, delete with archived+unused rule; store create/edit/
   archive as implemented; group CRUD as implemented — FINDINGS §4 notes groups exist in the API,
   verify what the UI actually exposes today and preserve exactly that, no more, no less).
2. Render the section(s) on `/finance/settings` under `h1` "Finance settings" (matching the
   navbar label from task 07): Categories card, Stores card, Groups card if applicable. Keep the
   existing inline edit UX and every testid (`category-item`, `edit-category-name`,
   `edit-category-kind`, `delete-category-btn`, payee/store equivalents) — this is a relocation,
   not a redesign; sheet-ifying taxonomy edits is explicitly out of scope (SPEC principle 4 targets
   create/edit forms on overview pages; settings-page inline editors are the current pattern).
3. "Store" is the user-visible label; identifiers stay `payee` (API/DB unchanged).
4. Place any still-unrouted legacy panel surfaces (diagnostics, pending/failed lists) here or
   confirm tasks 11/12 already placed them visibly — nothing may silently vanish. List what you
   placed where in the PROGRESS note.
5. Remove `TaxonomySection` from `FinancePanel`; if the panel file is now empty of routed
   content, delete it and point the finance outlet purely at pages.

## Acceptance criteria
- Category rename/re-kind/archive/unarchive/delete (409 in-use and revision-conflict behaviors)
  and store CRUD work from Finance Settings exactly as before (same testids, same error surfaces).
- `/finance/settings` contains no household/theme/device content (that's global, task 10) and no
  health content (task 18); FAB does not register "Add transaction" here.
- Legacy `FinancePanel` inline sections are gone; finance e2e green with same-commit updates.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` + `bash web/e2e/run-offline-finance-e2e.sh`
  (taxonomy queued edits/conflicts) — same-commit updates per D7.

## Out of scope
- Taxonomy feature additions (new fields, bulk ops), sheet-ifying taxonomy, API changes.

## Amendment A6 — offline truthfulness (binding)

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Tasks 13 and 14: when offline, administration actions (new, rename, archive, delete, taxonomy CRUD) are disabled with an inline explanation that a connection is required. Never queue them silently.

Acceptance addendum for this task: taxonomy administration is **online-only** — when offline, category/store/group create, edit, archive/unarchive and delete actions are disabled with an inline explanation that a connection is required; nothing is queued silently. (Contrast task 12: transactions/transfers DO queue offline.)

Then update PROGRESS.md, commit, stop.
