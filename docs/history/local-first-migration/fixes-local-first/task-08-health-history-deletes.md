# Task 08 — Migrate health history deletes to `eventRepository`

**Spec section:** Local-First Architecture Spec §4, §8  
**Files modified:** `domains/health/HealthHistoryScreen.tsx`, `lib/repositories/health/eventRepository.ts`  
**Files created:** none  
**Done when:** All health history delete flows call `eventRepository.delete` instead of Convex mutations.

## Problem

`HealthHistoryScreen.tsx` uses Convex mutations for deletes:

```ts
const deleteHistoryEntry = useConvexMutation(api["health/utils"].deleteHistoryEntry);
const deleteHealthMeasurement = useConvexMutation(api["health/measurements"].deleteHealthMeasurement);
const deleteInjectionDayEffects = useConvexMutation(api["health/medication"].deleteInjectionDayEffects);
```

These should be replaced with `eventRepository.delete` (or `softDelete` if soft deletes are still in use; see Task 05).

## Invariants

- All health event deletes go through `eventRepository`.
- The repository enqueues a sync push.
- UI refreshes after delete.

## Steps

### Step 1 — Decide hard vs soft delete

If Task 05 (clean up soft-delete remnants) is already done, use `eventRepository.delete` (hard delete). Otherwise, use `eventRepository.softDelete` and schedule Task 05 to remove it later.

### Step 2 — Replace mutations in HealthHistoryScreen

Replace:

```ts
void deleteHistoryEntry({ eventId: item.eventId as Id<'health_events'> });
```

with:

```ts
void eventRepository.delete(item.eventId);
```

Similarly for `deleteHealthMeasurement` and `deleteInjectionDayEffects`.

### Step 3 — Remove Convex imports

Remove `useConvexMutation` and `api` imports if no longer needed.

## Acceptance criteria

1. `HealthHistoryScreen.tsx` no longer uses Convex mutations for deletes.
2. `eventRepository.delete` (or `softDelete`) is used for all delete flows.
3. `npx tsc --noEmit` passes.
4. Health history deletes work offline and sync when online.

## Notes for agent

- Coordinate with Task 05. If doing this before Task 05, keep using `softDelete` and update the call sites later.
- The `eventId` in local SQLite is a string (text PK), not a Convex `Id<'health_events'>`. Remove the `as Id<'health_events'>` casts.
