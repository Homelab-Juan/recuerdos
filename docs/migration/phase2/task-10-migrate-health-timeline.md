# Task 10 — Migrate `useHealthTimeline` + `useInjectionCycle`

## Goal
Replace Convex calls in these two simpler health hooks with repository calls. Public API unchanged.

## Context
- `useHealthTimeline` (~33 lines) — fetches weightHistory, measurementHistory, healthMeasurementHistory, injectionCycles based on an `enabled` flag
- `useInjectionCycle` (~25 lines) — fetches a single injection cycle by ID
- Both are simple data-fetching hooks that return shaped arrays

## Steps

**Step 1:** Read both files to understand their exact return shapes.

**Step 2:** Rewrite `useHealthTimeline.ts`:
- `weightHistory` → `eventRepository.listByTracker(userId, weightTrackerId, { limit: 365 })` filtered by `data.entryType === 'weight'`
- `measurementHistory` → similarly for the measurement tracker
- `injectionCycles` → `eventRepository.listByTracker(userId, medicationTrackerId)` filtered by `data.entryType === 'health' && data.subType === 'injection'`
- `healthMeasurementHistory` → events filtered by `data.entryType === 'health' && (data.subType === 'measurement' || data.subType === 'blood_pressure' || data.subType === 'blood_glucose')`

**Step 3:** Rewrite `useInjectionCycle.ts`:
- Fetch parent event: `eventRepository.getById(cycleEventId)`
- Fetch child cycle days: `eventRepository.listByParent(userId, cycleEventId)`
- Compute `selectedCycleDay` from the child events

## Files to modify
- `domains/health/hooks/useHealthTimeline.ts`
- `domains/health/hooks/useInjectionCycle.ts`

## Acceptance criteria
- Health history screen loads data from local SQLite
- Injection cycle card shows correct day states
- `npx tsc --noEmit` passes
