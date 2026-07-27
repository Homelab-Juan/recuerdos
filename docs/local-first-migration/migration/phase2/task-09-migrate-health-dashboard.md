# Task 09 — Migrate `useHealthDashboard` + `useHealthSettings`

## Goal
Replace Convex calls in `useHealthDashboard.ts` and `useHealthSettings.ts` with repository calls. Public API unchanged.

## Context
- `useHealthDashboard` (~150 lines) calls: `getSetupState`, `getDashboard`, `getReferenceData` queries + 5 mutations
- `useHealthSettings` (~112 lines) calls: `getSetupState`, `getReferenceData` queries + `saveSetup` mutation
- Setup state (isConfigured, medication settings, goals) is stored across trackers + events + tracker_items — the `getDashboardData` method from Task 07 handles the reads
- Mutations map to `eventRepository.create()` with the appropriate `data` JSON payload matching the HealthEventData union type

## Invariants
- Screens never import repositories directly
- Hook public API must be identical

## Steps

**Step 1:** Read both files fully to understand their exact return shapes and all Convex calls they make.

**Step 2:** Rewrite `useHealthDashboard.ts`:
- `getSetupState` → call `trackerRepository.list(userId, { enabled: true })` and derive `isConfigured`, `medication` type, goals from the returned tracker configs
- `getDashboard` → `trackerRepository.getDashboardData(userId, dayKey)` (returns todayEvents, trackers, activeCycleDay, latestWeight, etc.)
- `getReferenceData` → derived from `healthTrackerItems` via the dashboard query
- Mutations: `logWeight` → `eventRepository.create({ trackerType:'weight', data:{entryType:'weight', weight, note}, ... })`. Similarly for `logInjection`, `logInjectionDayEffects`, `logMeasurements`, `createHealthMeasurement`
- `useConvexMutation` → replace all with repository calls in useCallbacks

**Step 3:** Rewrite `useHealthSettings.ts`:
- `getSetupState` + `getReferenceData` → `trackerRepository.list(userId)` + dashboard query
- `saveSetup` → sequence of `trackerRepository.create`/`update` calls to configure trackers + `healthTrackerItems`

## Files to modify
- `domains/health/hooks/useHealthDashboard.ts`
- `domains/health/hooks/useHealthSettings.ts`

## Acceptance criteria
- Health dashboard renders all data correctly from local SQLite
- Weight, injection, measurements logs write to SQLite + sync_queue
- `npx tsc --noEmit` passes
