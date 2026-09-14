# nav-audit — STATE

Long-running overnight session: navigation audit + reachability fix.
This file is the single resume point. A fresh session with zero history
resumes from this file + `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md`
+ the `ux-navigation-audit` and `axe-a11y-check` skills.

## Scope (non-negotiable)

- This initiative is **audit + bounded reachability fixes + axe checks only**.
- It does **NOT** redesign navigation or information architecture. Per
  AGENTS.md rule 6, a redesign needs a decision document + Juan's sign-off
  first. Do not cross that line.
- Accessibility floor (AGENTS.md rule 7): WCAG 2.1 AA, zero axe violations on
  `/`, `/finance`, `/workouts`, `/health`, `/settings/user`,
  `/finance/budget`, `/finance/recurrentes`. Check before AND after any
  UI-touching change — never regress.
- Two deployments: dev `joyous-goldfinch-620` (only target), prod
  `mild-echidna-341` (NEVER, not even read-only).
- Known baseline: 16 pre-existing test failures
  (`docs/tasks/critical-bugfixes-status.md`). Any NEW failure beyond that
  list stops the work.

## Session 1 — Git setup (COMPLETE)

**Date:** 2026-09-14
**Goal:** prepare a clean branch off the merged master; no application or
navigation changes, no audit, no findings doc.

### What was done

1. Confirmed clean working tree on the source branch.
2. `git checkout master` then
   `git merge --ff-only dev-account-seed-and-exploration-2026-09-14`
   → **fast-forward, clean, no synthetic merge commit.**
   - pre-merge master: `4f2ade70f938b9fb74469491f1bc7405ff6ddeaf`
   - post-merge master: `d34f1b6eb838f75c5d474ef742e401361e2f7482`
   - 12 files changed (sync dev-conflict plan, dev-account seed script,
     schema/UI-gap catalog, repo test additions). No conflicts.
3. Moved `ui-unification/nav-audit-2026-09-14` to the merged master and
   checked it out.
   - **NOTE:** this branch already existed at `96451c456470a1f424074b224e0fe2f7ee5c47fc`,
     a *direct ancestor* of the merged master (1 behind, 0 ahead — no unique
     commits). It was advanced to the merged master with
     `git branch -f ui-unification/nav-audit-2026-09-14 master`. Nothing lost.
4. Checked out the branch.

### Verified git state (post-setup)

| Check | Value | Result |
|---|---|---|
| current branch | `ui-unification/nav-audit-2026-09-14` | ✅ exact match |
| resulting HEAD | `d34f1b6eb838f75c5d474ef742e401361e2f7482` | ✅ |
| master | `d34f1b6eb838f75c5d474ef742e401361e2f7482` | ✅ identical |
| based on merged master (`master...HEAD` ahead/behind) | `0 0` | ✅ exactly on merged master |
| working tree | clean | ✅ |
| merge completed | fast-forward, clean | ✅ |

**Merge result:** SUCCESS (fast-forward). Because it was `--ff-only` and
clean, there is **no separate merge commit** — master simply advanced
`4f2ade70` → `d34f1b6e`.

**No application code was modified by Session 1.** No navigation changes,
no route exploration, no findings document. Only git branch/pointer state
changed.

### Verification performed

- `git status` (clean, before and after)
- `git rev-parse` for HEAD / master / branch
- `git rev-list --left-right --count master...HEAD` → `0 0`
- `git merge-base --is-ancestor master <source>` confirmed FF possible pre-merge
- `git branch -a` / `git log --oneline` for relationship checks

## In progress right now

**COMPLETE — initiative finished** (this commit). Nothing in flight.

### Final verification (done at completion)

- Working tree: clean; every change committed per concern (5 commits on
  the branch, see git log).
- Seeded dev account `e2e-dev@recuerdos.local`: intact and usable —
  re-verified live at completion (`/finance` renders real transactions:
  ingresos 23.500,00 €, gastos 7.984,99 €, presupuesto 6.650,00 €,
  today's movements; session verified, no sign-in bounce; theme left as
  found).
- No destructive/mutating exploration occurred: Phase A read-only;
  Phase C/D code + docs only; axe script is read-only (its session
  write-back to `playwright/.auth/user.json` is by design).
- Final reachability: **0 orphans** (6 before Phase C → 0 after; every
  route reached via a real nav element or by design/guard).
- Gates: tsc 0 errors; lint 0 new; vitest 16 baseline failures / 1842
  passed (no new); axe 26/26 PASS both themes (7 guarded floor + 6 new
  routes) — floor not regressed.
- D: CLEAN — the 4 real-data routes PASS in both themes (see Phase D
  section; `/finance/summary` remains an empty-state pass on this
  account).
- Skills: `.opencode/skills/ux-navigation-audit` +
  `.opencode/skills/axe-a11y-check` refreshed on disk with this
  initiative's learnings. NOTE: `.opencode/*` is gitignored by repo
  policy (only `.opencode/agents/` tracked), so the skill updates are
  local-to-machine, not committed.
- Dev web server on :8081 died 6× from outside during the session; each
  time restarted detached (nohup) — no data impact; it is running now.
  If it dies again: `nohup npx expo start --web --port 8081 >
  /tmp/opencode/expo-web.log 2>&1 &`, wait for 200.
- Unresolved (intentionally NOT done, all tracked elsewhere):
  - IA problems 2–3 from the findings doc (configuration≡accounts
    duplicated destination; loans/[id] no not-found state) need
    decisions/own tasks.
  - Web-vs-mobile-web options W1–W4 await Juan's pick (findings doc).
  - SCHEMA_UI_GAPS: 30 gaps untouched (2 of them gain a reachable view
    path via Phase C, noted in the findings doc).
  - `/social` C5 error alert = stale dev Convex deploy (pre-existing,
    dev-account-exploration Task S).
  - Branch `ui-unification/nav-audit-2026-09-14` is NOT merged — merge
    only on explicit human instruction.

## Phase C — orphan-route reachability fix (COMPLETE)

**Orphan count BEFORE C: 6 → AFTER C: 0** (re-proved live, see below).

Implementation (2 subagent passes, orchestrator-verified):
1. `domains/{finance,workouts,health}/constants/navItems.ts`: +2 entries
   each (`/finance/summary`, `/finance/spending-by-hour-store`,
   `/workouts/timeseries`, `/workouts/plan-vs-actual`, `/health/trends`,
   `/health/goal-history`), appended, existing entries untouched.
2. `i18n/es.ts` + `i18n/en.ts`: 4 new short chip-label keys
   (`finance.tab_spending_hour_store`, `workouts.tab_timeseries`,
   `workouts.tab_plan_vs_actual`, `health.tab_goal_history`); 2 labels
   reuse existing title keys. Both languages.
3. `domains/workouts/components/WorkoutSectionChips.tsx` +
   `domains/health/components/HealthSectionChips.tsx` — exact copies of
   `FinanceSectionChips` consuming the previously-ghost
   `WORKOUT_NAV_ITEMS`/`HEALTH_NAV_ITEMS` (ghost status was flagged in
   `docs/architecture/fitness.md:76`, now updated).
4. `app/workouts/_layout.tsx` + `app/health/_layout.tsx`: chip bar above
   `RouteErrorBoundary > Slot` inside `ProtectedRoute` — the same shape
   `FinanceShell.tsx:132-141` uses for finance. Chips persist on every
   route of the domain (incl. the orphan views themselves), matching the
   finance model.
5. New contract tests `WorkoutSectionChips.test.ts` /
   `HealthSectionChips.test.ts` (copies of the finance pattern, 4 tests
   each, passing).

Gates (run by subagent, results verified): tsc 0 errors; lint 0 errors
(+2 pre-existing `app/_layout.tsx` warnings); vitest 16 failed / 1842
passed — the 16 = the exact `critical-bugfixes-status.md` baseline, no
new failures.

Live re-proof (orchestrator, shared MCP session, seeded account, theme
Cupcake, 0 console errors on every page):
- `/finance`: chip row now 7 entries; clicked "Resumen mensual" →
  `/finance/summary` and "Hora y tienda" →
  `/finance/spending-by-hour-store`.
- `/workouts`: new chip row "Entreno/Series/Plan vs real"; clicked
  "Series" → `/workouts/timeseries`, "Plan vs real" →
  `/workouts/plan-vs-actual`.
- `/health`: new chip row "Resumen/Tendencias de salud/Metas de pasos";
  clicked "Tendencias de salud" → `/health/trends`, "Metas de pasos" →
  `/health/goal-history` (rendered with real data: 12 step samples, 3
  goal changes).
- Chip bars persist on the orphan routes themselves with correct
  `pressed`/aria-current state; verified at desktop 1280×800 and mobile
  390×844 (screenshots `postfix-*` in
  `docs/tasks/nav-audit/screenshots/`).
- Dev server had died again before the walk; restarted detached
  (nohup) — same workaround, no data impact.
- **axe gate (with Phase D below): 26/26 runs PASS** (see Phase D).

## Phase D — real-data axe sweep (COMPLETE)

`node scripts/axe-check.mjs <route> <theme>` — WCAG 2.1 A/AA — 26 runs,
sequential, seeded account `e2e-dev@recuerdos.local`, dev server reused:

- **7 guarded floor routes × 2 themes (14 runs): all PASS** — no
  floor regression from the chip-bar change (`/`, `/finance`,
  `/workouts`, `/health`, `/settings/user`, `/finance/budget`,
  `/finance/recurrentes`).
- **6 newly-reachable routes × 2 themes (12 runs): all PASS** — the
  26/26 total means zero axe violations anywhere in the sweep.
- **Phase D's 4 routes, both themes, real seeded data:**
  | route | cupcake | modern | data state |
  |---|---|---|---|
  | `/finance/summary` | PASS | PASS | **EMPTY** (no monthly summaries this month) — the empty-state caveat from Phase A still applies; this pass does not prove a with-data pass for this route |
  | `/workouts/timeseries` | PASS | PASS | real data (imported-workout table) |
  | `/health/trends` | PASS | PASS | real data (steps/weight/calories/measurement/injection series) |
  | `/finance/spending-by-hour-store` | PASS | PASS | real data (hourly/store tables, 21/33 with hour, 14/33 with store) |
- **Verdict: D is CLEAN** — no real-data violation surfaced in either
  theme; nothing to flag. (`/workouts/plan-vs-actual` and
  `/health/goal-history` also PASS; plan-vs-actual renders its EMPTY
  state on this account, goal-history renders real data.)
- Raw verbatim output for all 26 runs: `docs/tasks/nav-audit/AXE_SWEEP.md`
  (appendix) + per-run logs in `/tmp/opencode/axe-sweep/`. Orchestrator
  spot-checked raw logs against the table.

## Done (this session, before this section)

Phase 0, Phase A, Phase B complete (see sections below).

## History

**Session 2 (the actual audit) started 2026-09-14.** Branch
`ui-unification/nav-audit-2026-09-14` @ `87f23b13` (1 ahead of master
`d34f1b6e` — the STATE.md commit; nothing else). Working tree clean at
resume.

Phase 0 (resume + pre-audit verification) in flight:

- Read: this STATE.md, `AGENTS.md`, `DECISION_OPTIONS.md` (findings-doc
  shape), `SCHEMA_UI_GAPS.md` (30 gaps: 3 finance / 9 fitness / 18 health),
  `NAVIGATION_ACCESSIBILITY_PLAN.md`, `NAVIGATION_STRUCTURE_MAP.md`,
  `ui-unification/README.md` + ADR 0004, `dev-account-exploration/STATE.md`,
  both skills, `scripts/axe-check.mjs`.
- Route universe from `app/` (24 route files, minus `_layout`/`+html`):
  `/`, `/auth/signin`, `/auth/signout`, `/oauth/callback`, `/finance`,
  `/finance/accounts`, `/finance/budget`, `/finance/categories`,
  `/finance/configuration`, `/finance/loans/[id]`, `/finance/recurrentes`,
  `/finance/spending-by-hour-store`, `/finance/stores`, `/finance/summary`,
  `/finance/wealth`, `/health`, `/health/goal-history`, `/health/trends`,
  `/hogar`, `/settings/user`, `/social`, `/workouts`,
  `/workouts/plan-vs-actual`, `/workouts/timeseries`.
- Nav constants read: `globalTabItems.ts` (5 bottom tabs: `/`, `/finance`,
  `/workouts`, `/health`, `/hogar`), `finance/navItems.ts` (5 chips:
  `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`,
  `/finance/configuration`), `Header.tsx` (social + avatar →
  `/settings/user`), `routeTitles.ts` (23 title entries),
  `workouts/navItems.ts` (1: `/workouts`), `health/navItems.ts` (1:
  `/health`), `navigationDestinations.ts` (`/settings/user` only).
- Code-level orphan evidence (grep of all 6 ui-unification view routes):
  the only references are `routeTitles.ts`, `routeTitles.test.ts`, their own
  `app/` files, and docs. The ui-unification a11y checklists say verbatim
  "no tab/nav entry added — GlobalTabBar and … nav items are untouched".
  → Strong prior that `/finance/summary`, `/finance/spending-by-hour-store`,
  `/workouts/timeseries`, `/workouts/plan-vs-actual`, `/health/trends`,
  `/health/goal-history` are orphaned; confirmed live in Phase A below.
- Dev server died twice mid-audit (external); restarted detached via
  `nohup npx expo start --web --port 8081 > /tmp/opencode/expo-web.log`
  each time. No data impact.

## Phase A — full navigation audit (COMPLETE)

Method per `ux-navigation-audit` skill: every route walked through the
shared Playwright MCP session (dev web :8081, seeded account
`e2e-dev@recuerdos.local`, theme Cupcake as found, never cleared),
desktop 1280×800 + mobile 390×844, screenshots + inbound-link catalog.
**Scope is responsive WEB / mobile-web, NOT native iOS/Android** (stated
in the notes). READ-ONLY: no writes, no form submits, no settings
changes; theme/auth left exactly as found.

- **Routes discovered: 24** route files (see list in Phase 0 above).
- **Routes audited: 23** — 22 visually (44 screenshots, both viewport
  classes each) + `/auth/signout` code-audited ON PURPOSE (rendering it
  calls `signOut()` in a useEffect — `SignOutScreen.tsx:12-17` — would
  log the shared session out). `/auth/signin` visited; it redirects
  authenticated users to `/` by design (recorded, not screenshotted).
- **Screenshots: 44** in `docs/tasks/nav-audit/screenshots/`
  (`<route>-{desktop,mobile}.png`).
- **Notes: `docs/tasks/nav-audit/AUDIT_NOTES.md`** (per-route table with
  reach + content, orphan list w/ code-level proof, 14-task cross-check,
  IA problems, data caveats).

### Reachability result (BEFORE any fix)

- **Orphaned: 6** — `/finance/summary`, `/finance/spending-by-hour-store`,
  `/workouts/timeseries`, `/workouts/plan-vs-actual`, `/health/trends`,
  `/health/goal-history`. Code proof: zero `router.push/navigate/replace`,
  zero `<Link>`/`href` to them (only `routeTitles` + own route files +
  docs). All 6 are the ui-unification web-only views; the 14 task files
  cross-checked — 12 of them point at these 6 orphans; tasks 13
  (`/finance/budget`) and 14 (same 3 orphan views) do not add orphans.
- **Reachable: 17** app routes (all proven by clicking the real nav
  element) + 3 programmatic/guard routes (`/auth/signin` guard,
  `/auth/signout` action, `/oauth/callback` native target).
- **New IA finds for the findings doc**: (a) duplicated destination
  `/finance/configuration` ≡ `/finance/accounts` (ConfigurationScreen is
  a 1-line alias of AccountsScreen; route file renders null; shell
  persistent-tab model renders the screen) — two URLs, two inbound
  entries, same content; (b) `/finance/loans/[id]` shows "Cargando…"
  forever for unknown ids (no not-found state) and is not exercisable
  while the account has no loans; (c) `/social` renders the fixed C5
  error alert because the dev Convex deployment still runs stale
  `listFriends` double-pagination code (pre-existing, flagged in
  dev-account-exploration STATE; not a nav issue); (d) `/hogar`
  placeholder, `/auth/signin` guard-bounce — recorded, intentional.
- **Empty-state caveat for Task D**: `/finance/summary` renders its
  EMPTY state on this seeded account (no monthly summaries for the
  displayed month) even though the account has transactions — an axe
  pass there is an empty-state pass, not a with-data pass. The other
  three D routes (`/workouts/timeseries`, `/health/trends`,
  `/finance/spending-by-hour-store`) render real data.
- **No audit blockers.** No route crashed; only console errors are
  `/social`'s known backend bug.

### Blockers
- None. Expo dev server died twice from outside; restarted detached
  (nohup). If it dies again: `nohup npx expo start --web --port 8081 >
  /tmp/opencode/expo-web.log 2>&1 &` then wait for 200 on :8081.

## Phase B — findings + options doc (COMPLETE)

Written `docs/architecture/NAVIGATION_IA_FINDINGS.md` (in the shape of
`DECISION_OPTIONS.md`, trade-offs only, NO recommendation, nothing
implemented). Sections: (1) current nav map — 6 surfaces + 24-route
reachability table; (2) the 6 orphans w/ code+live proof; (3) cross-check
vs the 14 ui-unification task files (12 point at the 6 orphans; task 13
`/finance/budget` REFUTED; task 14 fixes 3 orphan routes); (4) IA problems
(6, tagged bounded/decision/recorded — incl. configuration≡accounts
duplicated destination, loans/[id] no not-found state); (5)
SCHEMA_UI_GAPS cross-reference; (6) options W1–W4 for web vs mobile-web
(trade-offs only); (7) status/next steps (sign-off per rule 6; Phase C
separate).

**SCHEMA_UI_GAPS overlap result (verified in code):** of the 30 gaps,
exactly TWO have a navigation/reachability dimension —
`fitness_workouts.healthKitData.heartRateData` and
`fitness_workouts.healthKitData.activeEnergyData` — because the orphaned
`/workouts/timeseries` view is the ONLY UI rendering those fields
(verified: `WorkoutTimeSeriesView.tsx` renders avg/max HR from
heartRateData, energy columns from activeEnergyData). They are
cross-referenced, not duplicated. The other 28 gaps are refuted as
navigation problems (pure missing-field/form-control gaps inside
reachable screens).

Verification: nav constants re-checked against current code — **no
drift** between AUDIT_NOTES.md and the code on this branch.

## Next (remaining phases)

1. **Phase C** — DONE (section above).
2. **Phase D** — DONE (section above; 26/26 PASS).
3. **Skills** — DONE (refreshed on disk; gitignored by repo policy).
4. **Final verification + REPORT** — DONE (section above; report
   delivered to the human).

### Rules (restate the hard gates)

- Do NOT redesign navigation/IA (rule 6 — needs decision doc + sign-off).
- Do NOT target prod (rule 9).
- Do NOT weaken validation/ownership/typing/persistence (rule 10).
- Any schema/migration that could touch real data = propose + stop (rule 4).
- Every change cites the finding driving it; flag out-of-scope edits, don't do them (rule 5).
- Accessibility floor must not regress (rule 7).
- ONE subagent at a time (orchestrator decision, 2026-09-14).

## Blocked

Nothing.

## Single next action (concrete)

None — initiative COMPLETE. A fresh session resumes here: if Juan picks a
`NAVIGATION_IA_FINDINGS.md` option (W1–W4) or asks for the tracked
follow-ups, start from this file + the findings doc. To merge, the human
must say so explicitly; then `git merge --ff-only` or a real merge commit
of `ui-unification/nav-audit-2026-09-14` into `master`.
