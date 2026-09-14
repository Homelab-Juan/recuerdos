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
4. Write `docs/architecture/FULL_UI_AUDIT_FINDINGS.md` in the same shape as
   `docs/architecture/cross-cutting/NAVIGATION_IA_FINDINGS.md` (current state,
   real options with trade-offs, NO recommendation). Cover: complete
   navigation map, cross-view inconsistencies vs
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

## Status

### Done

- [x] 2026-09-15 — Branch created off clean master (`8ed7d21c`);
  STATE.md initialized; `.gitignore` exception added for the screenshots
  deliverable (committed `???` — see git log).

### In progress

- Step 1 — Route discovery (subagent, no Playwright): authoritative route
  list from `app/` file routing + nav-surface constants + ghost-constant
  check; plus doc-shape recon (NAVIGATION_IA_FINDINGS.md sections,
  theming.md, AUDIT_NOTES.md status). **Not started.**

### Next (in order)

1. Route discovery → record route list in this file.
2. Dev server up + login verified (subagent with Playwright).
3. Screenshot pass A (subagent): routes 1..N/2, both viewports + per-route
   findings (real-data content, reachability, observations).
4. Screenshot pass B (subagent): remaining routes, same.
   (Split size decided after step 1; same session continues.)
5. Findings doc (subagent): `docs/architecture/FULL_UI_AUDIT_FINDINGS.md`
   from the per-route reports + recon of the reference doc's shape.
6. Final: tree clean, this file current, list every produced file.

### Blocked

- (none)

## Single next action

Dispatch subagent 1 (explore, NO Playwright): enumerate every route from
`app/` file structure (skip `_layout`/`+html`; include dynamic `[id]` with a
note of the real id to use), map every nav surface
(`components/layout/globalTabItems.ts`, `domains/{finance,workouts,health}/constants/navItems.ts`,
`components/layout/Header.tsx`, in-context `router.push`/`<Link>`), confirm
ghost-constant consumers, and report back: (a) the flat route list with
one-line purpose each, (b) inbound-link map, (c) the section structure of
`docs/architecture/cross-cutting/NAVIGATION_IA_FINDINGS.md` (verbatim
section headers only), (d) 5-bullet summary of `theming.md` tokens/variants,
(e) whether `docs/tasks/ui-unification/AUDIT_NOTES.md` exists and how many
routes it covers.

## Log

- 2026-09-15 — Init: branch + STATE.md + .gitignore exception (`109259ad`).
- 2026-09-15 (resumed) — Fresh session re-verified git vs STATE.md (match:
  only init commit, screenshots empty). `observations/` dir created.
  Proceeding with Step 1 (route discovery subagent, no Playwright).
