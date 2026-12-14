# 02 — Domain registry, hand-rolled router, redirects

Binding decisions: D1 (router), D3 (registry labels in dictionary), D8 (anchors + aria-current).
Read first: DECISIONS.md D1/D3/D8, SPEC.md (Routes and registry, Shell), FINDINGS.md §3, §6.
No page splits yet: existing panels render behind the new routes with identical behavior.

## Goal
Introduce the single typed registry (domains → ordered sections with label, Phosphor icon, route,
accent token) and the History-API router (`useRoute()`, `navigate()`, `AppLink`) with redirects,
popstate/scroll/focus management, replacing the `view` state in `App.tsx` — behavior unchanged.

## Likely files
- new `web/src/shell/registry.ts`, `web/src/shell/router.ts`, `web/src/shell/router.test.ts`
- `web/src/copy/en.ts` (registry labels via `t()` keys)
- `web/src/App.tsx` (route-driven outlet; `/invite/*` pre-match preserved; last-domain hint)
- e2e specs only if a selector breaks (D7)

## Steps
1. Registry: typed `DomainKey`, domains `finance`/`health` (+ global settings as a non-domain
   entry or separate constant — your call, keep it one source), each with accent token reference
   and ordered sections: finance summary/transactions/accounts/settings, health
   summary/trends/measurements/settings, global `/settings`. Labels only via dictionary keys (D3);
   icons are Phosphor components (match mockups: SquaresFour/Home-style grid for Summary,
   arrows/list for Transactions, Wallet/Card for Accounts, Gear for settings, TrendChart line for
   Trends, List/Ruler for Measurements — pick sensible Phosphor names, outline weight).
2. Router module: parse `location.pathname`; exact-match against registry routes + redirect map
   (`/` → last-used domain summary via extended last-mode hint else `/finance/summary`;
   `/finance` → `/finance/summary`; `/health` → `/health/summary`; unknown → `/finance/summary`,
   using `replaceState` so Back is not trapped). `/invite/:token` and `?invite=` are matched
   **before** registry logic and untouched.
3. `navigate(path)` pushes state; listen to `popstate`; `AppLink` renders a real `<a href>` with
   `aria-current="page"` on the active route (D8 — no Mantine Tabs). Every route change: reset
   scroll, move focus to the page `<h1 tabindex={-1}>`, announce the page label via a polite
   aria-live region (one persistent region in the shell).
4. Wire `App.tsx`: `Mode` (login/invite/poc) stays above the router (FINDINGS §6). Authenticated
   registry routes render today's surfaces mapped as: `/finance/*` → FinancePanel (mounted as
   today), `/health/*` → HealthPanel, `/settings` → current mixed settings stack (split in task
   10). Extend the last-mode hint with last domain (non-secret, cleared exactly where
   `clearScope()` clears today). Keep single-bundle (no lazy chunks — FINDINGS §6 SW caveat).
5. Unit tests for: route matching, redirect map incl. unknown/`/`, popstate handling, invite
   pre-match not being swallowed, last-domain default. Mock `window.history`/location minimally.

## Acceptance criteria
- Deep links work: fresh load on `/finance/transactions`, `/health/trends`, `/settings` renders
  the corresponding current surface; `/`, `/finance`, unknown paths redirect as specified.
- Browser Back/Forward navigate correctly; focus lands on the page heading; aria-live announces.
- `/invite/:token` flow unchanged (auth e2e proves it); offline restore hints unchanged in meaning.
- Registry is the only place routes/labels/icons are enumerated; shell components in later tasks
  consume it (no parallel route lists).

## Gates
- Fast: typecheck, lint, Vitest (incl. new router tests).
- E2E (relevant): `bash web/e2e/run-auth-e2e.sh` + `bash web/e2e/run-finance-e2e.sh` — same-commit
  spec updates if the removed `view` state changed any selector/path (D7). Navigation helpers in
  specs should start using real URLs where natural.

## Out of scope
- New shell chrome (topbar/navbar/tab bar — tasks 05–08), page splits (11+), providers (03/04),
  react-router or any new dependency (D1), param routes (D1: details are sheets).

Then update PROGRESS.md, commit, stop.
