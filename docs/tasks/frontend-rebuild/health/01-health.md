# Health batch — health-home collapse + history-timeline + trends/goal-history + tracker-form

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.4, §5.1, §6.3. Module
map + data flow: `docs/architecture/health.md`. Auth (binding): Q4
modern-only; Q6 compute-in-hook (NO new derived table / trigger / column /
migration); per-entity write-counter invalidation preserved (kickoff condition
2 — a collapse of N hooks into 1 keeps narrow `useWriteCount`/`useSwipeableTab`
scopes per entity, never a full-screen refetch on a single-entity write).
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Scope rule: everything above SQLite is open; the 3 health tables,
`trackerRepository`/`eventRepository`/`stepsGoal`, sync engine, and the pure
domain modules (`trends.ts`, `stepsGoalHistory.ts`, `healthFormatting.ts` +
their tests) are BELOW the line — adapter-only, never rewrite the math. No
Convex / sync changes.

## Current health hooks (8 exports in 7 files)

| Hook | Role | Consumer(s) |
|---|---|---|
| `health/hooks/useHealthDashboard` | dashboard orchestrator: enabled trackers + recent events + medication/injection state (`queryRuntime` + `useSwipeableTab`) | `HealthDashboardScreen` |
| `health/hooks/useHealthTimeline` (file) | history timeline: weight / measurement / health-measurement / injection cycles; file also exports `useHealthHistorySetup` + `useHealthHistoryMutations` | `HealthHistoryScreen`, `useActivityOverview` (activity → home) |
| `health/hooks/useHealthQuickActions` | quick-add FAB: action picker + injection cycle-day context + entry save | `HealthQuickActionsFab` (not in barrel `index.ts`) |
| `health/hooks/useHealthTrends` | per-tracker-type trends projection over `buildHealthTrends` (`useWriteCount('health_events')` + SWR) | `HealthTrendsView` (`/health/trends`) |
| `health/hooks/useStepsGoalHistory` | steps-goal history + actual steps over `buildStepsGoalHistory` | `StepsGoalHistoryView` (`/health/goal-history`) |
| `health/hooks/useHealthSettings` | tracker config: medications, measurement fields, cycle params (mutates `health_trackers.config`) | `HealthSettingsScreen` |
| `health/hooks/useInjectionCycle` | injection-cycle editor context (selected cycle day + side effects) | `HealthHistoryScreen` |

## Hook verdicts (binding, plan §2.4) + resolution

- **Health home** `useHealthDashboard` + `useHealthQuickActions` → **REWRITE**
  into one `useHealthHome()` query-hook; quick-add becomes the form/mutation
  context on it (picker state + save-entry).
- **History timeline** `useHealthTimeline` (+ `useHealthHistorySetup` /
  `useHealthHistoryMutations`) + `useInjectionCycle` → **REWRITE** into
  `useHealthTimeline(trackerId, range)`; setup/mutations fold into the home +
  timeline hooks; the cycle-day editor becomes a mutation on the timeline
  hook.
- **Trends** `useHealthTrends` → **KEEP** pending per-screen audit (narrow:
  single `useWriteCount('health_events')` + pure `buildHealthTrends`).
- **Goal history** `useStepsGoalHistory` → **KEEP** pending per-screen audit.
- **Settings** `useHealthSettings` (+ cycle params from `useInjectionCycle`)
  → **REWRITE** into per-tracker form hooks over `trackerRepository` /
  `eventRepository`.

Final health surface: `useHealthHome()` (home tab + quick-add),
`useHealthTimeline(trackerId, range)` (history tab), `useHealthTrends`
(KEEP), `useStepsGoalHistory` (KEEP) = 4 screen/entity hooks + 1 tracker-form
hook. Plan §5.1 "Health 7 → 4" is the rough target.

## Tests that gate this (must not become NEW failures)

- `useHealthDashboard.test.ts`, `useHealthSettings.test.ts`,
  `useHealthTimeline.test.ts` (runtime: shape + invalidation semantics) —
  re-point assertions at the new hook names/contracts, never weaken.
- `HealthHistoryScreen.test.ts` (screen wiring after the timeline collapse).
- Pure math untouched: `trends.test.ts`, `stepsGoalHistory.test.ts`,
  `healthFormatting.test.ts`.
- `HealthSectionChips.test.ts`, `EntryEditModal.test.ts`,
  `HealthSheetsWidth.test.ts` — if screen wiring changes.
- Baseline: 15 failed / same 10 files (see Gates). No new failing file.

## Sub-batches (each independently shippable, gate after each)

### A — health-home `useHealthHome()` collapse
1. `useHealthHome()`: enabled trackers (sortOrder) + recent events + quick-add
   context; keep the narrow `useSwipeableTab` scopes per entity — never a
   full-screen refetch on a single entry write.
2. Fold `useHealthQuickActions` in (picker state + `handleSaveEntry`
   mutation); `HealthQuickActionsFab` consumes the home hook; add the export
   to the `health/hooks/index.ts` barrel.
3. `HealthDashboardScreen` becomes a thin consumer.

### B — history `useHealthTimeline(trackerId, range)` + cycle editor
1. REWRITE `useHealthTimeline` as the history query-hook: weight / measurement
   / health-measurement / injection-cycles over the selected tracker + range;
   `useHealthHistorySetup` / `useHealthHistoryMutations` fold into the home +
   timeline hooks.
2. `useInjectionCycle` becomes the cycle-day editor on the timeline hook;
   `EntryEditModal` / `InjectionDayEditor` consume the mutation callbacks.
3. Wire `/health/trends` + `/health/goal-history` reachable from the health
   home (resolves the 2 confirmed orphans, NAVIGATION_IA_FINDINGS §2; the
   final sweep re-audits).

### C — tracker-form hooks
`useHealthSettings` → per-tracker form hooks: tracker config mutations
(medications, measurement fields, cycle params) over `trackerRepository` +
`eventRepository`; `HealthSettingsScreen` becomes a thin consumer.

### D — desktop/mobile renditions + final axe
Per §2.4 table: Home — desktop trackers sidebar + timeline / mobile tracker
chips + timeline; Trends — desktop multi-chart grid / mobile one tracker at a
time; Goal history — same both; Settings — same both. All color via
`useTheme()` tokens; new user strings in `i18n/es.ts` + `i18n/en.ts`.

## Gates (after EACH sub-batch)
First, once: `node scripts/rebuild-gate.mjs health --capture` — baseline MUST
equal the fitness baseline: 15 failed / same 10 files (`fitness/baseline.txt`).
Then after EACH sub-batch: `node scripts/rebuild-gate.mjs health --axe`:
tsc 0; lint 0 errors (2 pre-existing warnings OK); vitest — no new failure vs
`health/baseline.txt`; axe 7 routes × modern/modern-dark = 14 runs, 0
violations.

## Deviations from plan (recorded here as they arise)

(none yet)
