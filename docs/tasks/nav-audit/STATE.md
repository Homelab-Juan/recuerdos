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

**Phase B — findings + options doc** (next step after this commit):
write `docs/architecture/NAVIGATION_IA_FINDINGS.md` in the shape of
`DECISION_OPTIONS.md` (current nav map, all orphans, 14-view
confirm/refute, concrete IA problems, 2–4 real web-vs-mobile-web
options, trade-offs only, NO recommendation). Cross-reference
`SCHEMA_UI_GAPS.md` (30 gaps) for nav/reachability overlap — none of the
30 gaps are navigation problems (all are "field has no UI path to
set/view" data-path gaps, e.g. `finance_transactions.tags`); verify each
and record the overlap analysis in the doc without duplicating issues.
After B: Phase C (minimal nav-entry additions for the 6 orphans ONLY,
follow existing patterns, re-prove zero orphans, full gate set), Phase D
(4 routes × 2 themes with real data), skills, final verification.

## Done (this session, before this section)

Phase 0 + Phase A complete (see below).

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

## Next (Session 2 — the actual audit)

**Exact next step:** perform the **full navigation audit + reachability
fixes + axe checks** described in the continuation prompt:

1. Load the `ux-navigation-audit` skill; walk **every route** in the app
   through the shared Playwright MCP session (desktop + mobile-width
   viewports), screenshot each, catalog how it is reached (which nav
   element or "not reachable"), and flag orphaned routes.
2. Produce the findings document (the audit catalog) — this is the
   first thing Session 2 creates.
3. For each bounded, in-scope reachability gap that is a clear bug
   (not a redesign), apply a minimal fix following existing patterns
   (no nav/IA redesign; no new abstractions; reuse existing components,
   tokens via `useTheme()`, i18n in both `i18n/es.ts` and `i18n/en.ts`).
4. Run the `axe-a11y-check` skill against the accessibility-floor routes
   before and after any UI-touching fix; zero regressions.
5. Run the full test suite; diff against the known 16-failure baseline.
   Any NEW failure stops the work.
6. Commit per concern; update this file after every completed step.

### Rules for Session 2 (restate the hard gates)

- Do NOT redesign navigation/IA (rule 6 — needs decision doc + sign-off).
- Do NOT target prod (rule 9).
- Do NOT weaken validation/ownership/typing/persistence (rule 10).
- Any schema/migration that could touch real data = propose + stop (rule 4).
- Every change cites the finding driving it; flag out-of-scope edits, don't do them (rule 5).
- Accessibility floor must not regress (rule 7).

## Blocked

Nothing.

## Single next action (concrete)

Resume Session 2: `skill ux-navigation-audit`, then walk route `/` first
through the shared Playwright MCP session at the dev target, screenshot,
and record its reachability in the findings document.
