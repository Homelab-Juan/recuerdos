# Task 06 — Migrate health history `refData` read off Convex

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/health/HealthHistoryScreen.tsx`, `domains/health/constants.ts` (or new file)  
**Files created:** none  
**Done when:** `HealthHistoryScreen` no longer calls `useCachedQuery(api["health/dashboard"].getReferenceData, {})`.

## Problem

`domains/health/HealthHistoryScreen.tsx` reads reference data from Convex:

```ts
const refData = useCachedQuery(api["health/dashboard"].getReferenceData, {});
```

This data (medications, side effects, measurement fields) is essentially static configuration. It should be local constants or seeded into SQLite, not fetched from the cloud.

## Invariants

- Health history must work offline.
- Reference data must not require a network round-trip.
- The UI must show the same options as before.

## Steps

### Step 1 — Identify reference data usage

In `HealthHistoryScreen.tsx`:

```ts
const sideEffectOptions = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
const medicationOptions = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
const measurementOptions = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];
```

### Step 2 — Move reference data to local constants

If not already present, ensure `domains/health/constants.ts` exports:

```ts
export const DEFAULT_MEDICATIONS = ['mounjaro', 'ozempic', 'wegovy', 'zepbound', 'semaglutide', 'tirzepatide', 'none'] as const;
export const DEFAULT_SIDE_EFFECTS = ['nausea', 'headache', 'fatigue', 'injection_site_pain'] as const; // adjust to actual values
export const DEFAULT_MEASUREMENT_FIELDS = ['chest', 'waist', 'hips', 'biceps'] as const; // adjust to actual values
```

### Step 3 — Replace the Convex read

In `HealthHistoryScreen.tsx`, replace:

```ts
const refData = useCachedQuery(api["health/dashboard"].getReferenceData, {});
```

with direct use of constants:

```ts
const sideEffectOptions = DEFAULT_SIDE_EFFECTS;
const medicationOptions = DEFAULT_MEDICATIONS;
const measurementOptions = DEFAULT_MEASUREMENT_FIELDS;
```

Remove the `useCachedQuery` import and the `api` import if no longer needed.

## Acceptance criteria

1. `HealthHistoryScreen.tsx` no longer imports `useCachedQuery` or `api` for `refData`.
2. `npx tsc --noEmit` passes.
3. Health history screen still shows medication, side effect, and measurement field options correctly.

## Notes for agent

- If the reference data is user-configurable in Convex, consider storing it in `sync_meta` or a local config table instead.
- For now, hard-coding is acceptable because the values are stable app defaults.
