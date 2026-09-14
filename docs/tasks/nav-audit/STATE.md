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

**Phase C — orphan-route reachability fix** (next step after this
commit): add ONE minimal nav entry per orphan route (2 finance chips,
2 workouts chips, 2 health chips), following the existing navItems
patterns exactly; i18n labels in BOTH `i18n/es.ts` + `i18n/en.ts`; no
restructuring, no IA change, no SCHEMA_UI_GAPS work. Then: re-run
reachability (live, via the shared Playwright MCP session) to prove
ZERO orphans remain; record before (6) / after (0); run the full gate
set (tsc, lint, vitest vs the 16-failure baseline, axe on all 7 guarded
routes × 2 themes + all 6 newly-reachable routes × 2 themes). No gate
may be weakened; pre-existing gate failures must be proven pre-existing
against the baseline, not fixed.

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

1. **Phase C** — the 6 minimal nav entries + re-prove zero orphans (live)
   + full gates (tsc, lint, vitest vs 16-failure baseline, axe: 7 guarded
   routes × 2 themes + 6 newly-reachable routes × 2 themes).
2. **Phase D** — `node scripts/axe-check.mjs` on `/finance/summary`,
   `/workouts/timeseries`, `/health/trends`,
   `/finance/spending-by-hour-store`, BOTH themes, with the seeded real
   data; record exact results; violations flagged, NOT fixed.
3. **Skills** — verify/refresh `.opencode/skills/ux-navigation-audit` +
   `.opencode/skills/axe-a11y-check` with what this initiative learned
   (orphan confirmation = code grep + live walk; server-died restart;
   empty-state vs real-data caveat).
4. **Final verification + REPORT** — tree only intended changes; seeded
   account intact; reachability 0 orphans; all gates run; D results;
   STATE.md complete; one commit per concern; report with merge commit,
   branch, doc path, orphan counts before/after, screenshot location,
   D results, skills, gates, no out-of-scope IA implemented.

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

Launch the Phase C subagent: minimal nav-entry additions for the 6 orphans
(2 finance + 2 workouts + 2 health chips, i18n es+en), run tsc/lint/vitest
gates, report results. Orchestrator then re-proves reachability live via
Playwright MCP and commits.
