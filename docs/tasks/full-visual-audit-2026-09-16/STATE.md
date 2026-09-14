# Full Visual & Navigation Audit — 2026-09-16

Initiative: full-app visual & navigation audit. **Screenshots + findings
only. No code changes, no implementation.**

Branch: `ui-unification/full-visual-audit-2026-09-16` (off `master`).

## Mission (from the human)

1. Re-walk EVERY route fresh (do NOT trust `docs/tasks/ui-unification/AUDIT_NOTES.md`
   as complete) using the shared Playwright MCP session (dev test login
   `e2e-dev@recuerdos.local`, real Chrome, isolated profile — never touch the
   personal profile, never change auth setup, never target prod).
2. Screenshot every route at desktop **1280x800** and mobile **390x844**,
   saved FLAT to `docs/tasks/full-visual-audit-2026-09-16/screenshots/`
   named `<route>-<desktop|mobile>.png`
   (root = `root`, slashes → dashes, e.g. `/finance/budget` → `finance-budget`).
3. Per route log: what it shows with the seeded account's real data (or
   empty state), every navigation path that leads to it, and specific things
   that seem unclear / cluttered / inconsistent / hard to use.
   **Observation, not redesign** — describe, don't fix.
4. **Also screenshot the key modals** (human addendum 2026-09-15): create
   transaction, add category, add account, and every other primary
   create/edit modal reachable from the walked screens — desktop + mobile.
   Named `<route>-<modal>-<desktop|mobile>.png` (e.g.
   `finance-new-transaction-desktop.png`).
5. Write `docs/architecture/FULL_UI_AUDIT_FINDINGS.md` in the same shape as
   `docs/architecture/NAVIGATION_IA_FINDINGS.md` (NOTE: ref doc is at
   `docs/architecture/`, NOT `cross-cutting/` — corrected from prior draft)
   (current state, real options with trade-offs, NO recommendation). Cover:
   complete navigation map, cross-view inconsistencies vs
   `docs/architecture/cross-cutting/theming.md`, and options for
   "desktop shows full detail, mobile shows only the useful summary"
   per view type — grounded in what was actually seen.

## Constraints (AGENTS.md)

- Rule 6: decision doc, no recommendation baked in.
- Rule 8: Playwright MCP = one shared authenticated session; never clear
  storage/profile; if "already in use" → kill stale process + remove
  `.playwright-mcp/profile/SingletonLock` ONLY.
- Rule 9: never target prod (`mild-echidna-341`); dev only.
- No code changes: only `.gitignore` screenshot exception (tracking the
  deliverable) + the new docs/ files below.
- Subagents: ONE AT A TIME (shared Playwright session; parallel runs fail).
- Dev server may die; restart detached:
  `nohup npx expo start --web --port 8081 > /tmp/opencode/expo-web.log 2>&1 &`
  then poll `curl -s -o /dev/null -w %{http_code} http://localhost:8081/` until 200.

## Screenshot naming convention

`<route>-<viewport>.png` — route: strip leading `/` and `index`/root → `root`,
slashes → `-` (e.g. `/settings/user` → `settings-user`, `/finance` →
`finance`); viewport: `desktop` (1280x800) / `mobile` (390x844).
Dynamic `[id]` routes: walk with a real id from seeded data, name it
`<route>-<id-slug>` if the view differs from the default.
Modals: `<route>-<modal-slug>-<viewport>.png` (e.g. `finance-new-transaction-desktop.png`).

## Status

### Done

- [x] 2026-09-15 — Branch created off clean master (`8ed7d21c`);
  STATE.md initialized; `.gitignore` exception added for the screenshots
  deliverable (`109259ad`).
- [x] 2026-09-15 — Step 1 route discovery (subagent A, no Playwright):
  24 route files, inbound-link map, ghost-constant check (none), orphans
  (`/auth/signout` zero inbound; `/oauth/callback` by design), ref-doc
  shape, theming summary, prior-audit status. Full report persisted to
  `ROUTE_INVENTORY.md`. Corrections found: ref doc is
  `docs/architecture/NAVIGATION_IA_FINDINGS.md` (not `cross-cutting/`);
  prior audit is `docs/tasks/nav-audit/AUDIT_NOTES.md` (not
  `ui-unification/`).
- [x] 2026-09-15 — Modal flows added to scope (human addendum): primary
  create/edit modals per screen, both viewports, named
  `<route>-<modal>-<viewport>.png`.

### In progress

- Step 2 — Modal-flow enumeration (subagent, no Playwright): which modals
  exist per screen, their trigger and purpose; to extend
  `ROUTE_INVENTORY.md` with a modal table. **In flight.**

### Next (in order)

1. ~~Route discovery → record route list.~~ done (`ROUTE_INVENTORY.md`).
2. Modal enumeration → append modal table to `ROUTE_INVENTORY.md`.
3. Screenshot pass A (subagent, Playwright): dev server up + login
   verified first; then finance routes 1–12 + their modals, both
   viewports + per-route findings file `observations/pass-a.md`.
4. Screenshot pass B (subagent, Playwright): routes 13–22 + modals;
   `/auth/signin` LAST (sign out via `/auth/signout`, screenshot signin,
   leave session signed out — dev test login can re-auth); log-only
   `/auth/signout` + `/oauth/callback`; file `observations/pass-b.md`.
5. Findings doc (subagent): `docs/architecture/FULL_UI_AUDIT_FINDINGS.md`
   from the per-route reports + recon of the reference doc's shape
   (recorded in `ROUTE_INVENTORY.md`).
6. Final: tree clean, this file current, list every produced file.

### Blocked

- (none)

## Single next action

Dispatch subagent 2 (explore, NO Playwright): enumerate every primary
create/edit modal per screen (transaction, category, account, store,
budget, asset, recurring/loan, workout, health record, settings) — trigger
(button label + screen), purpose, key fields — from source; report a table
so the orchestrator can append it to `ROUTE_INVENTORY.md` before the
screenshot passes.

## Log

- 2026-09-15 — Init: branch + STATE.md + .gitignore exception (`109259ad`).
- 2026-09-15 (resumed) — Fresh session re-verified git vs STATE.md (match:
  only init commit, screenshots empty). `observations/` dir created.
  Proceeding with Step 1 (route discovery subagent, no Playwright).
- 2026-09-15 — Subagent A done: `ROUTE_INVENTORY.md` written (24 routes,
  inbound map, ref-doc shape, theming summary, prior-audit status).
  Human addendum: modals in scope (create transaction / category /
  account / etc., both viewports). Subagent 2 (modal enumeration) next.
