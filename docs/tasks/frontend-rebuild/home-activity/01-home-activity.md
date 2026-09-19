# Home + activity batch — pure composition over the domain query-hooks

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.1, §1.5, §6.5.
Module map: `domains/activity` + `domains/home` — DERIVED-ONLY domains (plan
§1.5): no tables, no repositories, no `enqueueWrite`/`TABLE_MAP` entries.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Scope rule: home + activity FETCH NOTHING themselves. They compose the
per-domain screen query-hooks that landed in the fitness / health / finance
batches. No new storage of any kind; no Convex; no repositories. Depends on
fitness (done), health, and finance core (dashboard read) being in place.

## Current home/activity hooks (2)

| Hook | Role | Consumer(s) |
|---|---|---|
| `home/hooks/useHomeData` | aggregator: `useActivityOverview(todayKey)` + direct `dashboardRepository.getDashboardAsOf` call (8-table `useWriteCount`, scope-isolation masking) | `HomeScreen` (`app/index.tsx`) |
| `activity/hooks/useActivityOverview` | derived-only: composes `useWorkoutDay` + `useHealthTimeline` into today's exercise + health cards | `useHomeData` |

Also relevant (not a hook): `domains/activity/screens/WorkoutsRoutinesScreen.tsx`
— the fitness desktop two-column shell, landed in the fitness batch; do not
re-touch it beyond the signature adjustments the health timeline rewrite
forces.

## Hook verdicts (binding, plan §2.1/§1.5) + resolution

- **`useHomeData`** → **REWRITE** as a thin aggregator OVER the per-domain
  screen queries: finance position (net for month) from
  `useFinanceDashboard(monthKey)` (finance core slice 1), today's routine +
  workout status via `useActivityOverview`, latest health signals from the
  health home hook, pending loan notifications from the finance notifications
  read. Drop the direct `dashboardRepository.getDashboardAsOf` call and the
  8-table `useWriteCount` — no independent fetching logic (plan §2.1 "no
  independent fetching logic"). Keep the scope-isolation masking (never expose
  a previous user's data during auth changes).
- **`useActivityOverview`** → **KEEP shape** (derived-only composition); adjust
  its call signatures to the post-fitness `useWorkoutDay` and post-health
  `useHealthTimeline` contracts.
- The `DomainCard` type stays exported verbatim — `shared/hooks/
  architecture.test.ts` pins the contract (the hook file documents it).

Desktop: multi-column summary dashboard. Mobile: stacked today-cards, each
deep-linking to its domain (`href` preserved from the current cards).

## Tests that gate this (must not become NEW failures)

- `HomeScreen.test.ts` (screen wiring over the aggregator).
- `useHomeData.test.ts` — re-point at the thin-aggregator contract (domain
  query-hooks mocked, no direct repository call); the `DomainCard` type +
  scope-isolation masking semantics preserved.
- `shared/hooks/architecture.test.ts` — `DomainCard` contract (must stay
  green).
- Baseline: 15 failed / same 10 files (see Gates). No new failing file.

## Sub-batches (each independently shippable, gate after each)

### A — `useHomeData` thin aggregator ✅ done (`a30619fb`)
Compose over `useActivityOverview` + `useFinanceDashboard(monthKey)` + health
home + loan notifications; delete the direct `dashboardRepository` import +
the 8-table `useWriteCount`; keep the scope-isolation masking + the
`formatAmount`/`DomainCard` contract.

### B — `useActivityOverview` signature alignment + renditions + final axe ✅ done (`a6a8d151`)
Align to the new `useWorkoutDay` / `useHealthTimeline` signatures; keep the
two today-cards (exercise + health) with their `href` deep links. Desktop
multi-column summary dashboard / mobile stacked today-cards. All color via
`useTheme()` tokens; new user strings in `i18n/es.ts` + `i18n/en.ts`.
Shipped: `useHomeData` exposes `healthSignal` (derived from the health home
projection: today's injection → next-injection countdown → latest
weight/steps entry → "no entry today", scope-masked to '—'); `HomeScreen`
renders `HealthSignalLine` (→ `/health`) + `LoanNotificationsLine`
(→ `/finance/loans`, only when unread alerts exist) in both renditions, and
the month-net total in `MonthSection`. Final gate green: tsc 0; lint 0
errors (2 pre-existing warnings); vitest 9 failed / 1982 passed (1991) = 6
baseline files, 0 new; axe 14/14 runs, 0 violations.

## Gates (after EACH sub-batch)
First, once: `node scripts/rebuild-gate.mjs home-activity --capture` —
baseline MUST equal the current 15 failed / 10 files (foundation + fitness
identical).
Then after EACH sub-batch: `node scripts/rebuild-gate.mjs home-activity
--axe`: tsc 0; lint 0 errors (2 pre-existing warnings OK); vitest — no new
failure vs `home-activity/baseline.txt`; axe 7 routes × modern/modern-dark =
14 runs, 0 violations.

## Deviations from plan (recorded here as they arise)

- **`WorkoutsRoutinesScreen` lives in `domains/activity/screens/`**: it is the
  fitness two-column shell (fitness batch sub-batch D) and is NOT part of
  home/activity's product surface — excluded from this batch's scope except
  signature adjustments forced by the health timeline rewrite.
- **Forced test-contract update (`HomeScreen.test.ts`, sub-batch B)**: added a
  source-contract assertion pinning the new cross-domain renditions
  (`HealthSignalLine`, `LoanNotificationsLine`, `netMonthly`, `healthSignal`,
  `router.push('/finance/loans')`). Reason: B adds health/loan/month-net
  lines to `HomeScreen`, and the screen-wiring test pins composition via
  source assertions, so it must cover the new lines.
- **`useActivityOverview` needed no code change (sub-batch B)**: its existing
  calls `useWorkoutDay(selectedDayKey, false)` and `useHealthTimeline(null,
  { days: 60 })` already match the post-fitness/post-health contracts, so B
  touched only the consumer side (`useHomeData` `healthSignal` derivation +
  `HomeScreen` renditions + `i18n` keys).
- **Stale baseline prose**: the "15 failed / 10 files" figure in this file's
  Tests/Gates sections predates the finance tightening. The captured
  `home-activity/baseline.txt` holds 6 failing files (gate reports 9 failed
  tests in them); the gate's file-level comparison against that file is
  authoritative — 0 new at the final gate.
