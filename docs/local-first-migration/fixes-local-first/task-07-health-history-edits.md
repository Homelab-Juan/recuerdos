# Task 07 — Migrate health history edits to `eventRepository`

**Spec section:** Local-First Architecture Spec §4, §8  
**Files modified:** `domains/health/HealthHistoryScreen.tsx`, `lib/repositories/health/eventRepository.ts`  
**Files created:** none  
**Done when:** All health history edit flows call `eventRepository.update` instead of Convex mutations.

## Problem

`HealthHistoryScreen.tsx` uses Convex mutations for edits:

```ts
const updateWeightEntry = useConvexMutation(api["health/weight"].updateWeightEntry);
const updateMeasurementEntry = useConvexMutation(api["health/measurements"].updateHealthMeasurementEntry);
const updateHealthMeasurement = useConvexMutation(api["health/measurements"].updateHealthMeasurement);
const updateInjectionEntry = useConvexMutation(api["health/medication"].updateInjectionEntry);
const updateSideEffectsEntry = useConvexMutation(api["health/sideEffects"].updateSideEffectsEntry);
const updateEntryDayKey = useConvexMutation(api["health/utils"].updateEntryDayKey);
```

These should be replaced with `eventRepository.update` calls.

## Invariants

- All health event writes go through `eventRepository`.
- `eventRepository.update` enqueues a sync push.
- UI refreshes after edit via local state or `refreshKey`.

## Steps

### Step 1 — Verify `eventRepository.update` supports all needed shapes

Check `lib/repositories/health/eventRepository.ts`. Ensure `update` accepts a partial `HealthEvent` and enqueues `operation: 'update'`.

### Step 2 — Replace mutations in HealthHistoryScreen

For each edit flow, replace the Convex mutation with `eventRepository.update`:

- Weight edit: `eventRepository.update(eventId, { data: { entryType: 'weight', weight, note } })`.
- Measurement edit: `eventRepository.update(eventId, { data: { entryType: 'measurements', ...values, note } })`.
- Health measurement edit: `eventRepository.update(eventId, { data: { entryType: 'health', subType: type, payload: { values, unit, note } } })`.
- Injection edit: `eventRepository.update(eventId, { data: { entryType: 'health', subType: 'injection', payload: { medication, doseMg, site } } })`.
- Side effects edit: `eventRepository.update(eventId, { data: { entryType: 'health', subType: 'injection_day_effects', payload: { sideEffects, notes } } })`.
- Day key change: `eventRepository.update(eventId, { dayKey })`.

### Step 3 — Handle day key changes

The `updateEntryDayKey` mutation changes the event's `dayKey`. This can be done with `eventRepository.update(eventId, { dayKey })`.

### Step 4 — Refresh local state

After each edit, call the local reload function or rely on `refreshKey` to re-read from SQLite.

## Acceptance criteria

1. `HealthHistoryScreen.tsx` no longer imports `useConvexMutation` or `api` for health mutations.
2. `eventRepository.update` is used for all edit flows.
3. `npx tsc --noEmit` passes.
4. Health history edits work offline and sync when online.

## Notes for agent

- The `HealthEvent` data shape is flexible (JSON `data` field). Preserve the exact shape the Convex backend expects.
- If `eventRepository.update` does not exist or is incomplete, extend it first.
- Consider adding helper methods to `eventRepository` for common edit types (e.g., `updateWeightEvent`, `updateMeasurementEvent`).
