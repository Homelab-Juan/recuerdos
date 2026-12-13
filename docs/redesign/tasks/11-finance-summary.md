# 11 — Finance Summary page

Binding decisions: D6a (provider consumption), D3, D8. Read first: DECISIONS.md D3/D6/D8,
SPEC.md (Finance/Summary), FINDINGS.md §4. Full gate set at this task (D7).

## Goal
Extract the summary card into a routed `/finance/summary` page built from provider data: title +
period presets, primary Add transaction, four stat cards, Accounts card, Recent transactions card,
and the server-totals footer. The legacy panel keeps the not-yet-extracted sections for their
routes until tasks 12–14 replace them.

## Likely files
- new `web/src/finance/pages/FinanceSummaryPage.tsx` (+ `PeriodSelector` if shared with 12)
- `web/src/finance/FinancePanel.tsx` (summary card removed; route switch for summary)
- `web/src/App.tsx` (finance outlet routing)
- `web/src/copy/en.ts`, finance e2e spec updates (D7)

## Steps
1. Data: consume the finance provider (task 03) + existing summary fetch (`FinanceSummary` fields
   per FINDINGS §4: total/shared/private balances, income, expense, net, recentTransactions).
   Keep the existing unavailable/stale semantics and `summary-meta` footer data.
2. Period: presets This month (current default: month-start→today), Last 30 days (today−29→today),
   Custom (from/to date inputs) — same `from/to` fetch params as today. `h1` "Summary" + period
   subline (e.g. "1 – 13 December 2026" via existing date formatting, `t()` labels, tabular-nums).
3. Four stat cards (tokens, radius 14): Total balance (+ "Shared X · Private Y" subline — text,
   not color alone), Income, Expenses, Net ("This period" / "Income minus expenses" sublines).
   Preserve testids `summary-total`, `summary-shared`, `summary-private`, `summary-unavailable`.
4. Accounts card: account rows (name, Shared/Private + type chips as text badges, balance),
   "Manage" link → `/finance/accounts`, dashed "New account" button → `/finance/accounts`
   (account sheet arrives in task 13; interim navigation is documented here, not hidden).
5. Recent transactions card: latest `recentTransactions` (cap 5) as compact rows
   (date/store/category/account/amount, transfer treatment per DESIGN §4), "View all" →
   `/finance/transactions`; empty state per mockup ("No transactions in this period" + Add button).
6. Footer: `t()` "Server totals for \<period\> · last synchronized \<time\>" (existing
   `summary-meta` testid). "Add transaction" primary button: navigates to
   `/finance/transactions` for now (sheet in task 12) and registers the FAB primary action
   (task 08) with the same interim behavior. Conflict/pending surfaces stay reachable (they live
   outside this page until 12/14 place them — do not drop them).

## Acceptance criteria
- `/finance/summary` matches SPEC layout at 1280px and 390px (cards stack per responsive rules);
  all four stat values equal the API summary for the selected period; presets change the fetch.
- Empty period shows the honest empty states (no invented rows); unavailable-summary state intact.
- Other finance routes still work via the legacy panel; finance e2e green with same-commit updates.

## Gates
- **Full gate set (D7):** typecheck, lint, Vitest, `go vet ./...`, `go test ./...`,
  `make docs-check`, all four e2e scripts. Record outcomes in PROGRESS.md note.

## Out of scope
- Transactions page/sheet (12), Accounts page/sheet (13), taxonomy move (14), data-layer changes.

## Amendments A6 + A7 — offline truthfulness, balance copy (binding)

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Task 11: keep the "server totals ... last synchronized" footer truthful, and show a stale indicator when offline.

**A7. Privacy invariant (tasks 11, 12).** Read `SECURITY_AND_PRIVACY.md` (transfer projection) before task 12. The UI renders exactly what the API returns for the signed-in viewer and never infers hidden data client-side. Account pickers list only accounts the viewer can access. A shared-to-private transfer viewed by the other member shows only the shared-side leg. Task 12 acceptance includes a test of this using existing fixtures where possible. Keep the current copy semantics for balances: "Shared" and "Your private accounts" (private means private to the viewer).

Acceptance addendum for this task: (1) footer stays truthful — server totals labeled with period + last-synchronized time, plus a visible stale indicator when offline/unavailable (never present stale server totals as current); (2) balance split copy reads **"Shared"** and **"Your private accounts"** (supersedes the "Private" wording in Steps above — private means private to the viewer); (3) render exactly what the API returns for the viewer — no client-side inference of hidden accounts/balances.

Then update PROGRESS.md, commit, stop.
