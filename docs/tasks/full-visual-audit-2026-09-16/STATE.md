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

- (none — initiative COMPLETE).

### Next (in order)

1. ~~Route discovery.~~ done (`ROUTE_INVENTORY.md`).
2. ~~Modal enumeration.~~ done (`ROUTE_INVENTORY.md` §Modal flows, 35+
   modals, 3-pass plan appended).
3. ~~Pass A.~~ done: 36/36 PNG + `observations/pass-a.md` (duplication
   findings on recurrentes/stores, configuration≡accounts, number
   contradictions root vs /finance; zero console errors).
4. ~~Pass B.~~ done: 32/30 PNG (15 targets ×2 + bonus
   `finance-wealth-goal-type` pair) + `observations/pass-b.md`.
   Quality note: 7 pass-B desktop PNGs need re-capture (6
   mid-animation composites, 1 pre-settle "Cargando") — folded into
   pass C.
5. ~~Pass C.~~ done as C1+C2 (provider timeout on single big run):
   C1 = 7 re-captures + 10 workout PNGs (`observations/pass-c1.md`,
   2 workout modals unreachable on web — documented); C2 = 24 PNGs
   (`observations/pass-c2.md`), sign-out via /auth/signout worked,
   shared session now SIGNED OUT.
6. ~~Findings doc.~~ done: `docs/architecture/FULL_UI_AUDIT_FINDINGS.md`
   (557 lines, 7 sections, 29 tagged findings, 18 option blocks; every
   item grounded in the observation files).
7. ~~Final.~~ done: tree clean (only docs/ produced), this file current,
   deliverables listed below.

### Blocked

- (none)

## Single next action

None — initiative COMPLETE. A human picks options in
`docs/architecture/FULL_UI_AUDIT_FINDINGS.md` §6 (AGENTS.md rule 6);
follow-ups in its §7 (re-run on modern theme, web day-strip limitation,
/social fix, dedup question).

## Deliverables (zip these for external review)

- `docs/architecture/FULL_UI_AUDIT_FINDINGS.md` — the findings doc.
- `docs/tasks/full-visual-audit-2026-09-16/STATE.md` — this file.
- `docs/tasks/full-visual-audit-2026-09-16/ROUTE_INVENTORY.md` — route
  inventory, inbound map, modal inventory, pass plan.
- `docs/tasks/full-visual-audit-2026-09-16/observations/pass-a.md`,
  `pass-b.md`, `pass-c1.md`, `pass-c2.md` — per-target evidence.
- `docs/tasks/full-visual-audit-2026-09-16/screenshots/` — 102 PNGs
  (22 screens + 29 modals × desktop 1280x800 / mobile 390x844; flat,
  named `<route>[-<modal>]-<viewport>.png`).
- `.gitignore` — 2-line exception tracking the screenshots deliverable
  (init commit `109259ad`).

## Common Playwright brief (for passes A–C)

- Read `.opencode/skills/axe-a11y-check/SKILL.md` first (server + login).
- Server: `curl -s -o /dev/null -w %{http_code} http://localhost:8081/` —
  if not 200 start detached `nohup npx expo start --web --port 8081 > /tmp/opencode/expo-web.log 2>&1 &`
  and poll until 200 (~2 min max). `AUTH_DEV_TEST_LOGIN_ENABLED=1` lives on
  the dev Convex deployment, NOT the local server.
- Playwright MCP = one shared session: never clear `.playwright-mcp` storage;
  if "already in use" → kill stale process + remove
  `.playwright-mcp/profile/SingletonLock` ONLY.
- Login: go to http://localhost:8081/; if at `/auth/signin` click the dev
  test-login button (e2e-dev@recuerdos.local) and wait for the return to
  the app (same origin, outside `/auth/*`).
- Viewports: `playwright_browser_resize` 1280x800 (desktop) / 390x844
  (mobile). Do ALL desktop shots first, then ALL mobile shots.
- Each target: navigate (URL is fine; verify reachability once via the
  real nav surface), wait for content, take `browser_snapshot` for
  observations, `browser_take_screenshot` to
  `docs/tasks/full-visual-audit-2026-09-16/screenshots/<name>.png` (relative
  path resolves from workspace root), check `browser_console_messages`
  (errors only).
- Modals: trigger through the UI, screenshot while open, then CLOSE WITHOUT
  SAVING (cancel/backdrop/esc). NEVER submit forms, NEVER delete or modify
  data — seeded data must stay untouched.
- Observation file format (one block per target):

  ```
  ## <name>
  - Data: <what it shows with seeded data / empty / placeholder / error>
  - Reachable via: <nav paths + what I actually used>
  - Desktop (screenshots/<file>): <unclear/cluttered/inconsistent/hard-to-use, 1–4 lines>
  - Mobile (screenshots/<file>): <same + what differs from desktop: hidden/summarized sections, layout changes>
  - Theming: <token/hardcoded-color inconsistency vs theming.md, or "—">
  - Console: <errors, or "—">
  ```

- Final message: counts (screenshots made vs expected), key findings
  (≤10 bullets), anomalies (broken routes, failed logins, un-capturable
  targets and why). STOP and report if login or server fails — do not
  debug beyond one retry.

## Log

- 2026-09-15 — Init: branch + STATE.md + .gitignore exception (`109259ad`).
- 2026-09-15 (resumed) — Fresh session re-verified git vs STATE.md (match:
  only init commit, screenshots empty). `observations/` dir created.
  Proceeding with Step 1 (route discovery subagent, no Playwright).
- 2026-09-15 — Subagent A done: `ROUTE_INVENTORY.md` written (24 routes,
  inbound map, ref-doc shape, theming summary, prior-audit status).
  Human addendum: modals in scope (create transaction / category /
  account / etc., both viewports). Subagent 2 (modal enumeration) next.
- 2026-09-15 — Subagent 2 done: 35+ modals inventoried (triggers, fields,
  chains, exclusions) + 3-pass screenshot plan appended to
  `ROUTE_INVENTORY.md`. Dev server currently DOWN (verified). Pass A
  dispatched next (single subagent at a time — shared Playwright session).
- 2026-09-15 — Pass A interrupted mid-run: 8 desktop PNGs done
  (`root`, `finance`, `finance-budget`, `finance-wealth`,
  `finance-recurrentes`, `root-help-stat`, `finance-recurrentes-recurring-form`,
  `finance-recurrentes-loan-form`); server died with the session.
  Orchestrator restarted server via `setsid nohup …` (survives sessions),
  verified 200. Pass A re-dispatched as continuation from this checkpoint.
- 2026-09-15 — Pass A COMPLETE: 36/36 PNG (18 targets × 2 viewports),
  `observations/pass-a.md` written. Highlights: duplicated rows on
  /finance/recurrentes (×7) and /finance/stores; /finance/configuration
  ≡ /finance/accounts at two URLs; root vs /finance number contradictions;
  budget Configuración "no budgets" while active plan exists; wealth
  all-zero + "TaskF asset" test artifact; mobile modals = near-full-screen
  sheets. Zero console errors. Pass B next.
- 2026-09-15 — Pass B interrupted mid-run: 5 desktop PNGs done
  (`finance-summary`, `finance-spending-by-hour-store`,
  `finance-loans-sample`, `finance-budget-create-budget`,
  `finance-budget-settings`). Server died with the session; orchestrator
  restarted via `setsid nohup …` (200). Pass B re-dispatched as
  continuation (10 desktop modals + all 15 mobile + pass-b.md).
- 2026-09-15 — Pass B interrupted AGAIN (2nd time): all 15 desktop PNGs
  done (incl. bonus `finance-wealth-goal-type-desktop`), 1 mobile done
  (`finance-summary-mobile`); server died again. Orchestrator restarted
  (200). Pass B re-dispatched: 14 mobile shots + pass-b.md only.
- 2026-09-15 — Pass B COMPLETE: 32 pass-B PNG on disk (68 total),
  `observations/pass-b.md` (15 targets). Highlights: /finance/summary is
  NOT empty (4 saved summaries; Sept contradicts /finance MES); loans
  unknown-id → "Cargando…" forever; raw i18n key `common.empty` in
  funding-sources modal; budget pencil-modal unreachable in seeded state
  while implicit plan active; bubble sheet repeats recurring rule ×7;
  wealth top-up "Máx" enabled with 0 capacity. Zero console errors.
  7 desktop PNGs flagged for re-capture (animation composites /
  pre-settle) — folded into pass C.
- 2026-09-15 — Pass C done as C1+C2 (single big run hit a provider
  timeout; split). C1: 17 PNGs (7 re-captures clean + 10 workout);
  `workouts-day-planner` + `workouts-workout-detail` UNREACHABLE on web
  (recorded with actual state). C2: 24/24 PNGs; /social hard error
  (listFriends "multiple paginated queries"); sign-out flow worked.
  **Walk complete: 102 PNGs on disk (0 empty), 4 observation files.**
  Findings-doc subagent next.
- 2026-09-15 — Findings doc done: `docs/architecture/FULL_UI_AUDIT_FINDINGS.md`
  (557 lines; §2 nav map, §3 orphans, §4 29 tagged findings, §5 theming
  cross-check, §6 18 option blocks across 7 view types — no recommendation,
  §7 status/next steps; every finding grounded in observation files, all
  cited screenshots verified on disk).
- 2026-09-15 — **INITIATIVE COMPLETE.** Branch clean (only docs/ + the
  .gitignore exception from init); deliverables listed above. Shared
  Playwright session left SIGNED OUT (re-auth via dev test-login on
  /auth/signin). No code changed, no data changed, prod never touched.

---

## Follow-on (same branch): data-boundary audit + responsive proposal

New task (human, 2026-09-15). Input = `FULL_UI_AUDIT_FINDINGS.md` (treated
as input, not decisions). Deliver ONE decision doc
`docs/architecture/UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` in rule-6
shape (current state, options with trade-offs, NO recommendation; no code
changes):

1. **Boundary audit** — violations of the mandated
   `app/routes → domains → hooks → repositories → SQLite` contract:
   UI components holding persistence logic, hooks bypassing repositories,
   repositories importing from `convex/`, anywhere the local-first /
   sync-behind-an-interface contract is broken.
2. **Per-view responsive proposals** — for every view catalogued in the
   findings doc: concretely what a NativeWind-v5-token-driven desktop
   rendition vs. a mobile summary rendition would look like, tied to
   `docs/architecture/cross-cutting/theming.md`, not ad hoc per view.

Method: orchestrator keeps context minimal — one subagent per audit,
sequentially (ONE AT A TIME); each writes its full report to
`/tmp/opencode/` and returns a short summary; the doc is written by the
orchestrator from those reports; this file is updated after every step.

### Follow-on status

- In progress: (none — follow-on COMPLETE).
- Next: none. Human picks per `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md`
  §10 (B1–B4, per-view-type §6 options, R1–R3).
- Blocked: (none).

### Follow-on deliverables

- `docs/architecture/UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` — the
  decision doc (rule-6 shape; no recommendation).
- Subagent reports (working artifacts, outside the repo):
  `/tmp/opencode/boundary-audit-report.md`,
  `/tmp/opencode/responsive-proposals-report.md`.

### Follow-on log

- 2026-09-15 — Follow-on init: same branch `ui-unification/full-visual-audit-2026-09-16`
  (follow-on; previous initiative complete, tree clean at `659a1ece`);
  STATE.md updated; boundary-audit subagent next.
- 2026-09-15 — Subagent 1 (data-boundary audit) done: report at
  `/tmp/opencode/boundary-audit-report.md`. Layers located
  (`lib/repositories`, `lib/db`, `lib/sync`, `lib/convex`); verdicts —
  class 1: 4 real violations (+1 gray); class 2: 1 real (+4 gray
  sync-internal); class 3: 1 type-only; class 4: 0 real, 6 gray
  (un-synced social / credentials / `useViewer`). Local-first core intact.
- 2026-09-15 — Subagent 2 (responsive proposals) done: report at
  `/tmp/opencode/responsive-proposals-report.md` (~6.8k words): token
  vocabulary + doc-drift correction (`theming.md` §3.9 partially stale);
  all 22 screens (desktop 1280×800 + mobile 390×844 summary, theming fit,
  §6 mapping each); 10 modal groups; §8 cross-cutting flags (bubble
  palette, health teal, YearGrid zebra, `onPrimary ?? '#fff'`, `warning`
  gap, `SwipeableTabs` `#8b6b45`, shadow one-offs, ~25 `isModern`).
- 2026-09-15 — Decision doc written:
  `docs/architecture/UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md`
  (10 sections: contract + layer locations; audit current state; B1–B4
  options; rendition current state + token vocabulary; 22 screens; 10
  modal groups; cross-cutting flags; R1–R3 sequencing options; status /
  human picks). No code changes; no Playwright; no data touched.
- 2026-09-15 — **FOLLOW-ON COMPLETE.** Tree clean (only the doc + this
  file); deliverables listed above.
