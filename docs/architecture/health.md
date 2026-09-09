---
domain: health
status: draft
last_reviewed: 2026-09-08
owner: juan
related: [./sync.md, ./fitness.md]
---

# Health

## 1. What it does (3-5 line summary)

Health is the app's body tracker: weight, steps, calories, body measurements, blood pressure / glucose ("constants"), and GLP-1 medication injection cycles with per-day side-effect logging. Setup is tracker-based — the settings screen creates one `health_trackers` row per type (weight, steps, calories, medication, measurement) with goal config, and every reading is a `health_events` row. The steps tracker doubles as the steps-goal store consumed by the workouts screen. Everything renders from local SQLite first; Convex is transport plus a server-side ingestion path for externally-pushed steps/weight/calories.

## 2. Module map

| Path | Responsibility |
|---|---|
| `app/health/_layout.tsx`, `app/health/index.tsx` | Thin route shell (`ProtectedRoute` + error boundary); renders `HealthScreen` from `domains/health`. |
| `domains/health/HealthScreen.tsx` | Swipeable 3-tab container: dashboard, history, settings; always mounts `HealthQuickActionsFab`. |
| `domains/health/HealthDashboardScreen.tsx` | Summary tab: consumes `useHealthDashboard`, renders `HealthDashboardSection` or setup/loading/empty states. |
| `domains/health/HealthHistoryScreen.tsx` | History tab: local setup probe (`trackerRepository.list`), `useHealthTimeline` + `useInjectionCycle`, edit/delete via `eventRepository` directly, `EntryEditModal`/`InjectionDayEditor` editors. |
| `domains/health/HealthSettingsScreen.tsx` | Settings tab: thin wrapper over `useHealthSettings` + `HealthSetupCard`. |
| `domains/health/hooks/useHealthDashboard.ts` | Dashboard orchestrator: `trackerRepository.list` + `getDashboardData` + weight history via `eventRepository.listByTracker`; `deriveSetupState` + `buildDashboard` pure math; `queryRuntime` + `useSwipeableTab` reactivity. |
| `domains/health/hooks/useHealthTimeline.ts` | History data: per-type tracker lookup (`trackers[0]`), `listByTracker` for weight/measurement/medication with 1-year `since` window; builds weight/measurement/health-measurement/injection-cycle lists. |
| `domains/health/hooks/useHealthSettings.ts` | Setup wizard state + `handleSaveSetup` (creates/updates all five tracker types, inserts setup weight event); instant-save `toggleMeasureFieldAndSave` for measurement fields. |
| `domains/health/hooks/useHealthQuickActions.ts` | FAB write path: log weight / injection / side-effects / measurements / blood-pressure / glucose; injection writes also update the medication tracker config; hardcoded 7-day cycle length. |
| `domains/health/hooks/useInjectionCycle.ts` | Loads one cycle day's child effects via `eventRepository.listByParent` for the day editor. |
| `domains/health/components/HealthQuickActionsFab.tsx` | FAB + picker + one `EntryEditModal` per action type; picker visibility of injection actions gated on medication tracker config. |
| `domains/health/components/HealthActionPickerModal.tsx` | Action grid (weight, measurements, BP, glucose, + injection/effects when enabled). No steps entry. |
| `domains/health/components/dashboard/` | `HealthDashboardSection`, `HealthActivityTimelineCard`, `HealthQuickActionsCard` presentational dashboard blocks. |
| `domains/health/components/history/` | `HealthHistoryTabs`, `HistoryList` (+ `build*HistoryItems` row builders), `InjectionCycleCard`. |
| `domains/health/components/editors/` | `EntryEditModal` (multi-mode: weight/measurements/health_measurement/injection/side_effects), `InjectionDayEditor`. |
| `domains/health/components/setup/HealthSetupCard.tsx` | Settings form (weights, calories goal, goal weight, loss rate, medication, measurement fields). |
| `domains/health/constants/healthDefaults.ts` | `DEFAULT_MEDICATIONS`, `DEFAULT_SIDE_EFFECTS`, `DEFAULT_MEASUREMENT_FIELDS`, `INJECTION_SITES`. |
| `domains/health/constants/navItems.ts` | `HEALTH_NAV_ITEMS` tab definitions. |
| `domains/health/types/health.types.ts` | UI-only `HealthQuickAction` (incl. a `steps` variant), `HealthHistoryTab`, `HealthMeasurementType`. |
| `domains/health/healthFormatting.ts`, `domains/health/devLog.ts` | Label formatting + `__DEV__`-only logging (mirrors finance/fitness `devLog` pattern). |
| `lib/db/schema/health.ts` | 3 text-PK tables (`health_trackers`, `health_events`, `health_tracker_items`), all with `userId`, `createdAt`, `updatedAt`, `syncedAt`, `convexId`. |
| `lib/types/health.ts` | Canonical types: `TrackerType` (`weight`/`steps`/`calories`/`medication`/`measurement`), `HealthTracker`, `HealthEvent`, `HealthTrackerItem`, `HealthEventData` union. |
| `lib/repositories/health/trackerRepository.ts` | Tracker CRUD (`list`/`getById`/`create`/`update`/`archive`) + `getDashboardData` aggregate; every write enqueues sync. |
| `lib/repositories/health/eventRepository.ts` | Event reads (`listByTracker`/`listByDay`/`listByParent`/`getById`) + `create`/`update`/`delete`; create resolves `trackerId`/`parentEventId` via `resolveFkField` (Strategy 16-A); every write enqueues sync. |
| `convex/schema.ts` (`health_*`) | Server tables + indexes (`by_user_type`, `by_user_tracker_day`, `by_user_parent_cycleDay`, `by_user_updatedAt`, …); server `trackerId`/`parentEventId`/`parentId` are typed `v.id(...)` refs. |
| `convex/sync/applyChanges.ts` (`health_*` branches) | Per-table insert/update/delete with `payload.userId` ownership checks; same-batch `insertIdMap` FK remap for event `trackerId`/`parentEventId` and item `trackerId`/`parentId`; `updatedAt` forced to server time; deletes covered by the generic post-switch tombstone (`recordDeletion`). |
| `convex/sync/strategies.ts` | Pull scoping: all three health tables are `user`-scoped via `by_user_updatedAt`. |
| `convex/publicIngestion.ts` (`upsertDayEvent`, `ingestHealthPayloadInternal`) | External secret-based ingestion: upserts steps/weight/calories `health_events` per `(userId, trackerId, dayKey)`; sibling of the fitness HealthKit workout endpoint. |
| `convex/shared/trackerUtils.ts` | Server `getTrackerByType` / `ensureTracker` / `ensureTrackerByType` helpers used by ingestion. |
| `convex/migrations.ts` | `backfillUpdatedAt_health_trackers` (only trackers, not events/items). |
| `i18n/en.ts` + `i18n/es.ts` | `health.*`, `medication.*`, `effects.*`, `measurements.*`, `injection_sites.*`, `tabs.health` strings. |

## 3. Data flow

```mermaid
flowchart LR
    Screen[HealthScreen tabs / FAB] --> Hook[useHealthDashboard / useHealthTimeline / useHealthSettings / useHealthQuickActions]
    Hook -->|read via queryRuntime + useSwipeableTab writeCount| Repo[trackerRepository / eventRepository]
    Hook -->|log / setup-save / edit / delete| Repo
    Repo -->|insert/update/delete row| SQLite[(SQLite)]
    Repo -->|enqueueWrite, Strategy 16-A FK resolve on events| Queue[sync_queue]
    Queue --> Engine[SyncEngine.drain]
    Engine -->|applyChanges, insertIdMap FK remap, user-scoped| Convex[(Convex)]
    Convex -->|getChangesSince user scope, server-wins upsert| Engine
    Engine -->|upsert + bumpWriteCount| SQLite
    SQLite -->|writeCount re-render| Hook
    Ingest[External payload → ingestHealthPayloadInternal] -->|ensureTracker + upsertDayEvent| Convex
    Fit[fitness: useActivityDay / useWorkoutDay] -->|read steps + write steps goal| Repo
    Home[home: useHomeData → useActivityOverview] -->|useHealthTimeline| Hook
```

Explain the diagram: writes always land in SQLite first via the repository (e.g. `eventRepository.create` inserts the row with the raw local `trackerId`, then `enqueueWrite` with the FK-resolved payload), so dashboard/history UI re-renders immediately via `useSwipeableTab`/`queryRuntime` without waiting for the network. `SyncEngine.drain()` pushes to `applyChanges`, which enforces `payload.userId` ownership, remaps client-UUID FKs via same-batch `insertIdMap` (plus durable `sync_id_map` on the client), and forces `updatedAt` to server time; deletes hard-delete the row with a generic `recordDeletion` tombstone afterwards. Pull is purely `user`-scoped on `by_user_updatedAt` for all three tables with server-wins upserts. A second server write path exists outside sync: external tools push steps/weight/calories through `ingestHealthPayloadInternal`, which `ensureTracker`s the tracker and upserts one event per day — those rows reach devices only through pull. Conflict behavior is inherited from sync: no field merge, server wins, rejected pushes park as `conflict` after retries.

## 4. Dependencies

- **Depends on:** [sync](./sync.md) (every repository write calls `enqueueWrite`; `SyncEngine` push/pull, `sync_id_map` FK resolution, `TABLE_MAP` entries, `user` pull strategies, `applyChanges` ownership checks); app shell (`lib/db` driver + schema, `lib/auth` user id, `lib/queryRuntime` + `writeCounter`/`useSwipeableTab` reactivity, `shared/utils` date/number helpers, `i18n` strings).
- **Depended on by:** [fitness](./fitness.md) (both directions — `useActivityDay` reads health trackers/events for the steps dashboard, `useWorkoutDay.handleSaveStepsGoal` writes the steps goal back through health `trackerRepository`, `useActivityOverview` composes `useHealthTimeline`); home (`useHomeData` → `useActivityOverview` → `useHealthTimeline`); settings restore/status UI (`hasLocalData` probes all three health tables; `useSyncStatus` counts health queue rows).
- **External dependencies:** Convex backend (`applyChanges`/`getChangesSince`, ingestion internal mutation); `expo-secure-store` + `react-native-quick-crypto` transitively via sync's encrypted queue. No on-device HealthKit/Health Connect import was found — device-adjacent data arrives as server-ingested JSON.

## 5. Actual state

- **Done and stable:** local-first tracker/event CRUD through repositories with sync enqueue on every write; Strategy 16-A FK handling on event create (local rows keep raw ids, payloads resolve via `sync_id_map`, same-batch `insertIdMap` server-side); `user`-scoped pull for all three tables; server ownership checks + server-forced `updatedAt`; generic tombstone delete propagation; injection parent/child model (`parentEventId` + `cycleDay`/`cycleLength`) with per-day effects editing; setup wizard creating/configuring all five tracker types; quick-action logging for all event kinds; timeline/dashboard/settings reactivity via `useSwipeableTab` + `queryRuntime`; external steps/weight/calories ingestion with per-day upsert; repository + hook regression tests.
- **Half-done / known tech debt:** two measurement encodings coexist (`measurements` flat body fields vs `health`/`measurement` + `blood_pressure`/`blood_glucose` payloads) with history splitting them into "measurements" vs "constants" tabs; calories goal stored under dual keys (`goalDaily` + `goalDailyCalories`) and steps config under triple legacy keys (`defaultDailyGoalSteps`/`goalDaily`/`monthlyGoalDailySteps` + `monthlyGoals`) with normalization duplicated between health and fitness; dashboard `buildDashboard` hardcodes `monthlyGoalDailySteps = undefined` and leaves most steps aggregates undefined/zero while fitness `useActivityDay` computes the real steps math; timeline `dayStatuses` always carry `effectsCount: 0` (children never fetched); `useInjectionCycle.selectedCycle` carries only `_id` while the history screen spreads richer cycle objects from the timeline.
- **Ghost code (exists but unused, or unclear if used):** `health_tracker_items` has full plumbing (local table, `TABLE_MAP`, sync strategies, `applyChanges` branches with FK remap, sync tests) but no local writer found — only read in `getDashboardData` for medication/side-effect reference lists; `HealthQuickAction` includes a `steps` variant but `HealthActionPickerModal` offers no steps entry and the FAB wires no steps modal; `useHealthDashboard` helpers `monthKeyFromDayKey`/`currentSteps`/`goalForMonth` read as scaffolding for the unimplemented monthly-steps math; `devHealthLog` mount/render probes (`__DEV__` console only, mirrors finance/fitness pattern).

## 6. Open questions / things that don't add up

[FLAG] 1. `nextInjectionInDays` looks inverted (most serious): `dayDiff(a, b)` returns `a − b` in days, but `buildDashboard` calls `dayDiff(injectionEvent.dayKey, todayKey)` — for a past injection that is negative, so `intervalDays − (negative)` is always ≥ 7 and `Math.max(0, …)` never counts down. Should the arguments be swapped? — Confirmed and worse than stated: the args are inverted (`dayDiff` returns a−b per `useHealthDashboard.ts:25-29`, so a past injection yields a negative diff and `7 − negative ≥ 7`), but it never even fires because `injectionEvent` is found only in `todayEvents` (`useHealthDashboard.ts:242-245`), so the diff is always 0 and the card shows exactly 7 on injection days and undefined otherwise — plus `intervalDays` is hardcoded to 7 (`useHealthDashboard.ts:230`) ignoring the event's `cycleLength`.
[RESOLVED] 2. Who writes `health_tracker_items`? No `insert`/`update` on `healthTrackerItems` was found outside schema/sync/tests; `getDashboardData` only reads it. Is the table server-seeded, a leftover from a removed medications-catalog feature, or should quick actions be creating items? — Leftover catalog plumbing, not server-seeded: zero inserts/updates on `healthTrackerItems` exist outside schema/sync/tests (the only read is `trackerRepository.ts:238-257`, so `referenceData` is always empty), and the Phase-2E audit already recorded "no local producer" as defensive-only remap coverage (`old/history/local-first-audit/fixes/06-phase2e-fixes.md:126-127,419-420`), with FK-remap tests in `convex/tests/sync.healthFkRemap.test.ts`.
[RESOLVED] 3. Injection cycle length has three defaults: `useHealthQuickActions` hardcodes 7 (`INJECTION_CYCLE_LENGTH`), history edits preserve `existing?.cycleLength ?? 28`, and `useHealthTimeline` falls back to `event.cycleLength ?? 7`. Which is canonical, and what happens to a cycle created via quick actions (7) when edited via history (28)? — No 7→28 flip on edit: history preserves `existing?.cycleLength` and `?? 28` fires only when it is null (`HealthHistoryScreen.tsx:427-428,488`), so a quick-actions cycle (`INJECTION_CYCLE_LENGTH = 7`, `useHealthQuickActions.ts:8,126`) keeps 7; the 28s only diverge for legacy null rows (timeline renders `?? 7` at `useHealthTimeline.ts:176` vs editor `?? 28`), and the server `INJECTION_CYCLE_LENGTH = 28` (`convex/shared/constants.ts:13`) is unreferenced — de-facto canonical is 7.
[RESOLVED] 4. `getDashboardData.latestWeight` takes the last element of `todayEvents` filtered by type — but that query has no `ORDER BY`, so "last" is in SQLite row order, not time order. Is this actually the latest weight, and why only today's (the dashboard hook separately fetches the latest via `listByTracker limit 1`, so which one does the UI show)? — `latestWeight` is unreliable but dead: the `todayEvents` query has no ORDER BY (`trackerRepository.ts:207-214`) so "last of today" (`trackerRepository.ts:232-233`) is storage order, yet `buildDashboard` never reads it — `useHealthDashboard.ts:354-355` passes only `dashboardData.todayEvents`, and the displayed `currentWeight` comes from the `listByTracker` desc-`occurredAt` path (`useHealthDashboard.ts:344,352`).
[RESOLVED] 5. `getDashboardData.activeCycleDay` is the latest `medication` event with null parent — any injection, however old, with no day/window check. Combined with Q1, does the dashboard ever show "no active cycle" correctly? — Neither path implements expiry: `getDashboardData.activeCycleDay` takes the newest null-parent medication event regardless of age (`trackerRepository.ts:218-230`) but `buildDashboard` ignores it (`useHealthDashboard.ts:355`), while the live `loadActiveCycleDay` clamps elapsed into [1, cycleLength] (`useHealthQuickActions.ts:59-69`) so it never returns null once any injection exists — the dashboard shows a countdown only on injection days (see Q1), quick-actions never shows "no active cycle".
[FLAG] 6. `useHealthTimeline` uses `trackers[0]` per type. If two trackers of the same type ever exist (setup re-run race, cross-device duplicate), the rest are silently ignored. Is `(userId, type)` uniqueness enforced anywhere? — Not enforced anywhere: no unique constraint locally (`lib/db/schema/health.ts:3-17`) and `by_user_type` is a non-unique index (`convex/schema.ts:358-362`); solo setup re-runs are safe (find-then-create/update, `useHealthSettings.ts:194-195`), but a cross-device offline-setup race can create duplicate same-type trackers whose events then split across ids while every reader takes `trackers[0]` (`useHealthTimeline.ts:93-95`, deterministic only by `sortOrder` per `trackerRepository.ts:59-63`) and silently ignores the rest.
[STILL OPEN] 7. `HealthHistoryScreen` gates the entire history behind `isConfigured = Boolean(weightTracker)`. A steps-only or medication-only user can never reach history — intentional? — Mechanics confirmed but intent unknowable from code: the `Boolean(weightTracker)` gate is triplicated (`HealthHistoryScreen.tsx:60`; `useHealthDashboard.ts:110`; `useHealthSettings.ts:91`) while setup always creates steps/calories/medication/measurement trackers even without weight (`useHealthSettings.ts:215-294`), so no comment, test, or commit message states whether blocking history for steps-/medication-only users is deliberate.
[RESOLVED] 8. `listByParent` orders by `asc(healthEvents.cycleDay ?? 999)` — a JS `??` on a Drizzle column object, not a SQL coalesce. Does this order by anything at all, and does the day editor depend on that order? — It orders by `cycle_day ASC`: `healthEvents.cycleDay` is a Drizzle column object (always truthy), so `?? 999` is a no-op and `asc(column)` is emitted (`eventRepository.ts:79`) — nulls sort first in SQLite, but both consumers `.find()` by `cycleDay` (`useInjectionCycle.ts:47`; `HealthHistoryScreen.tsx:507`), so the order is cosmetic and the editor does not depend on it.
[RESOLVED] 9. `useHealthTimeline` injection `dayStatuses` never fetch children (`effectsCount: 0` always), yet the history screen deletes/edits children per day via separate `listByParent` calls. Do the cycle day dots under-report logged side effects? — Yes: `dayStatuses` hardcode `effectsCount: 0` (`useHealthTimeline.ts:180-184`), which deadens the danger-styling branches in `InjectionCycleCard.tsx:78-100`, while the underlying children are intact and load correctly in the editors via separate `listByParent` calls (`HealthHistoryScreen.tsx:287,506`; `useInjectionCycle.ts:44`) — display-only gap, no data loss.
[FLAG] 10. Server `ensureTracker` (used by ingestion) patches `name`/`enabled`/`config` on an existing tracker. Can an external ingestion call overwrite or disable a user's locally-configured tracker (e.g. flip `enabled`), and does that change fan back down via pull correctly? — Yes for weight/calories, no for steps: `ensureTracker` unconditionally patches `name`/`enabled`/`config` (`convex/shared/trackerUtils.ts:31-39`), and ingestion calls it with fixed `{unit}` configs for weight and calories (`convex/publicIngestion.ts:372,386`), wiping locally-configured `goalWeight`/`desiredLossRate` and `goalDaily` (`useHealthSettings.ts:253-257,319-328`) on every external push — only steps is guarded by an exists-check (`convex/publicIngestion.ts:374-384`); the clobber does fan down via pull since `updatedAt` is bumped.
[FLAG] 11. `trackerRepository.create` sets `convexId = recordId` at insert and mappers drop `convexId` (return local `id` only) — consistent, unlike fitness. But `update`/`archive` enqueue with `recordId: existing.convexId ?? existing.id` while the payload carries the local `id`. After round-trip, does the update address the right server row on the originating device? — Correct only after round-trip: `create` seeds `convexId = recordId` (`trackerRepository.ts:95`), the push write-back patches `convex_id` to the real `_id` (`lib/sync/SyncEngine.ts:439-469`) so later updates address the right row, and the local-id payload is harmless (`applyChanges` strips `id`/`convexId`, `convex/sync/applyChanges.ts:726`) — but a pre-push update carries the client UUID as `recordId`, the update branch does a direct `get(recordId)` with no `insertIdMap` fallback (`convex/sync/applyChanges.ts:717-731`), so it is rejected and parks as `conflict` after 3 retries (`SyncEngine.ts:389-413`); `handleSaveSetup`'s create-then-update of the weight tracker in one save (`useHealthSettings.ts:202-206,325-328`) is exactly that shape (health mappers return the local id per `trackerRepository.ts:9-23`, unlike fitness's `convexId ?? id` at `workoutRepository.ts:18`, but both enqueue `recordId` identically).
[RESOLVED] 12. `convex/migrations.ts` backfills `updatedAt` for `health_trackers` but not `health_events`/`health_tracker_items`. Do pre-migration event/item rows without `updatedAt` fall outside the `by_user_updatedAt` pull window forever (same pattern flagged in fitness Q15)? — No: `updatedAt` is required on `health_events` and `health_tracker_items` (`convex/schema.ts:941,962`) and set on every write path (`eventRepository.ts:98-126`; `convex/publicIngestion.ts:275-297`; server-forced on insert at `convex/sync/applyChanges.ts:774,832`) — only `health_trackers.updatedAt` is optional (`convex/schema.ts:356`), so it alone needed the backfill (`convex/migrations.ts:89,102`).
[RESOLVED] 13. Doc-layout mismatch (not code, carried from sync/finance audits): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (whose domain links point at `./finance.md` etc., paths that only resolve inside `docs/architecture/`). The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision. — Stale premises: the kickoff now references the correct `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (`docs/tasks/audit-architecture-kickoff.md:5,20,25`), `docs/OVERVIEW.md:12-17` links `./architecture/*.md` which resolve correctly from `docs/`, and `docs/architecture/` holds all six domain docs — no layout decision remains, matching the hogar/social resolutions.

## 7. Features

### Core
- Set current weight to initialize tracking — `HealthSettingsScreen` + `HealthSetupCard`
- Set goal weight and weekly loss-rate target — `HealthSettingsScreen` + `HealthSetupCard`
- Select GLP-1 medication or opt out (`none`) to enable/disable injection UI — `HealthSettingsScreen` + `HealthSetupCard`
- View current weight with change delta and start-to-goal progress bar — `HealthDashboardSection`
- View weight-trend chart with All / Last-30-days range switch — `HealthDashboardSection`
- View goal stats (distance-to-goal, next-injection countdown, estimated goal date) — `HealthDashboardSection`
- Quick-log weight with date and optional note — `HealthQuickActionsFab` + `EntryEditModal` (weight)
- Quick-log GLP-1 injection with dose, site, and date — `HealthQuickActionsFab` + `EntryEditModal` (injection)
- Quick-log side effects with severity for the current cycle day — `HealthQuickActionsFab` + `EntryEditModal` (side_effects)
- Browse history by Weights / Measurements / Constants / Injections tabs — `HealthHistoryScreen` + `HealthHistoryTabs`
- Browse injection cycles with per-day reached status — `HealthHistoryScreen` + `InjectionCycleCard`
- Create/update per-cycle-day side-effects log with notes and date — `HealthHistoryScreen` + `InjectionDayEditor`

### Secondary/edge
- Set daily calorie goal — `HealthSettingsScreen` + `HealthSetupCard`
- Select which body-measurement fields to track with instant save — `HealthSetupCard` via `useHealthSettings.toggleMeasureFieldAndSave`
- View daily/weekly calorie budget (today total, remaining today/week) — `HealthDashboardSection`
- Quick-log body measurements for enabled fields with date and note — `HealthQuickActionsFab` + `EntryEditModal` (measurements)
- Quick-log blood pressure (systolic/diastolic) with date + time and note — `HealthQuickActionsFab` + `EntryEditModal` (health_measurement)
- Quick-log blood glucose with date + time and note — `HealthQuickActionsFab` + `EntryEditModal` (health_measurement)
- Get prompted to log an injection when logging side effects with no active cycle — `HealthQuickActionsFab`
- Edit weight entry date, value, and note — `HealthHistoryScreen` + `EntryEditModal` (weight)
- Delete weight entry with confirmation — `HealthHistoryScreen` + `HistoryList`
- Edit body-measurements entry date, values, and note — `HealthHistoryScreen` + `EntryEditModal` (measurements)
- Delete body-measurements entry with confirmation — `HealthHistoryScreen` + `HistoryList`
- Edit blood-pressure/glucose entry datetime, values, and note — `HealthHistoryScreen` + `EntryEditModal` (health_measurement)
- Delete blood-pressure/glucose entry with confirmation — `HealthHistoryScreen` + `HistoryList`
- Edit injection date, dose, and site — `HealthHistoryScreen` + `EntryEditModal` (injection)
- Delete whole injection cycle with all child day-effects — `HealthHistoryScreen` + `InjectionCycleCard`
- Delete single cycle-day side-effects entry — `HealthHistoryScreen` + `InjectionDayEditor`
- Jump to Settings tab from dashboard/history empty states via Edit setup — `HealthDashboardScreen` / `HealthHistoryScreen`
