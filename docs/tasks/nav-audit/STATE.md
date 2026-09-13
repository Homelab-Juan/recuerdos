# Nav audit + reachability fix — State (overnight, 2026-09-14)

Branch: `ui-unification/nav-audit-2026-09-14` (off `master` @ `b6938ce9`).
NEVER merged, NEVER pushed. Read-only audit + one narrow, mechanical, safe fix.

## Mandate (from the orchestrator brief)
- A: full navigation audit (read-only, no writes/submissions) via the shared Playwright
  MCP session — every route in `app/`, desktop + mobile-width screenshots, inbound-link
  catalog, orphan flag. → `docs/tasks/nav-audit/AUDIT_NOTES.md` + `screenshots/`.
- B: `docs/architecture/NAVIGATION_IA_FINDINGS.md` (same shape as `DECISION_OPTIONS.md`):
  nav map, every orphan (confirm/refute against the ui-unification views), concrete IA
  problems, 2–4 real web-vs-mobile-web options (trade-offs only, NO recommendation).
- C: for any route confirmed unreachable, add a nav entry following the EXISTING pattern
  (no new pattern). Re-run reachability, confirm zero orphans, full gate set.
- Out of scope: nav restructuring, what-info-where, web-detail/mobile-summary split, any
  visual/layout change beyond the minimal nav-entry additions.

## Hard constraints (AGENTS.md)
- Rule 6: IA redesign needs a decision doc + Juan sign-off → tonight we PRODUCE the
  options doc (B), we do NOT implement a redesign. C is only mechanical nav-entry adds.
- Rule 8: Playwright MCP is ONE shared authenticated session. Never clear its
  storage/profile. If "already in use": kill stale proc + remove
  `.playwright-mcp/profile/SingletonLock` only. Leave theme/auth EXACTLY as found.
- Rule 9: never target prod `mild-echidna-341`; dev is `joyous-goldfinch-620`.
- Rule 7 a11y floor: zero axe violations on `/`, `/finance`, `/workouts`, `/health`,
  `/settings/user`, `/finance/budget`, `/finance/recurrentes` before AND after; new routes
  must also reach zero.
- Baseline regression gate: 16 pre-existing vitest failures
  (`docs/tasks/critical-bugfixes-status.md`); any NEW failure stops the task.

## Route inventory (from `app/`, 24 routes) — code-level reachability (verified 2026-09-14)
Nav bars:
- Bottom `GlobalTabBar`/`GLOBAL_TAB_ITEMS` (globalTabItems.ts:9-14): `/`, `/finance`,
  `/workouts`, `/health`, `/hogar` (hidden on /auth, /settings, /social).
- Header right (Header.tsx): `HeaderSocialButton`→`/social` (:49), `HeaderUserButton`
  avatar→`/settings/user` (:18), `HeaderHomeTitle`→`/`.
- Finance `FinanceSectionChips`/`FINANCE_NAV_ITEMS` (navItems.ts:1-7): `/finance`,
  `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/configuration`.
In-context `router.push` links (existing pattern for detail routes):
- `/finance/accounts` ← OverviewScreen.tsx:121 "Ver cuentas".
- `/finance/categories`, `/finance/stores` ← CategoriesStoresBar.tsx:19/38.
- `/finance/loans/[id]` ← loan rows.

REACHABLE: `/`, `/finance`, `/workouts`, `/health`, `/hogar`, `/finance/budget`,
`/finance/wealth`, `/finance/recurrentes`, `/finance/configuration`, `/finance/accounts`,
`/finance/categories`, `/finance/stores`, `/finance/loans/[id]`, `/social`, `/settings/user`.

ORPHANED (no nav or in-app link; only in `routeTitles.ts` + own route file — verified by
grep: no `router.push`/`navigate`/`Link`/`href` anywhere):
1. `/finance/summary` (ui-unif task 07, web view)
2. `/workouts/timeseries` (task 08)
3. `/health/trends` (task 09)
4. `/health/goal-history` (task 10)
5. `/workouts/plan-vs-actual` (task 11)
6. `/finance/spending-by-hour-store` (task 12)
All 6 are thin un-gated route→view wrappers (render on web + native).

AUTH/OAUTH (intentionally not in nav, not orphans): `/auth/signin`, `/auth/signout`,
`/oauth/callback`.

## Plan for C (narrow + safe + existing pattern)
Add a WEB-ONLY in-context link from each domain's primary screen to its orphaned detail
views, mirroring the existing `router.push` pattern used for `/finance/accounts` &
`/finance/categories` (Chip + `accessibilityRole="button"` + i18n es/en), gated with
`Platform.OS === 'web'` (existing pattern, e.g. ModelManagementSection.tsx:30) so the
web-exclusive views stay "no native nav entry". 2 links each on finance/workouts/health
main screens. i18n keys in BOTH `i18n/es.ts` + `i18n/en.ts`. Verify: re-run reachability
(zero orphans), axe on all 7 floor routes + 6 new (cupcake+modern), tsc/lint/vitest baseline.

## Progress log
- [x] git status clean; read OVERVIEW, DECISION_OPTIONS, ui-unif README, critical-bugfixes
      baseline, NAVIGATION_ACCESSIBILITY_PLAN, axe-check-dev-login-handoff, axe-check.mjs,
      NAVIGATION_STRUCTURE_MAP, Header, GlobalTabBar, FinanceShell, tabRoutes, navItems,
      globalTabItems, 6 orphan route files.
- [x] branch created; `docs/tasks/nav-audit/` + `screenshots/` dirs created.
- [ ] NEXT: write STATE.md (this file) + two skills, commit.
- [ ] A: live Playwright MCP audit — every route desktop+mobile screenshots + AUDIT_NOTES.
- [ ] B: NAVIGATION_IA_FINDINGS.md.
- [ ] C: add web-only nav entries for 6 orphans; re-verify; full gate set.
- [ ] REPORT: doc paths, orphan count before/after, screenshot location, 2 skills, MCP
      theme/auth state left exactly as found.

## Next action (single, concrete)
Write the two skills (`.opencode/skills/ux-navigation-audit/SKILL.md`,
`.opencode/skills/axe-a11y-check/SKILL.md`), then `git add` + commit the setup
(STATE.md + skills + dirs) as one commit, then start Phase A (live MCP audit).
