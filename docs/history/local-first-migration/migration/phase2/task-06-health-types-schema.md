# Task 06 — Health domain types + Drizzle schema + migration

## Goal
Create `lib/types/health.ts` and `lib/db/schema/health.ts` for health_trackers, health_events, health_tracker_items, then generate the migration.

## Context
- Health uses a polymorphic event-sourcing pattern: `health_events` has a JSON `data` field that varies by tracker type
- `health_trackers` has a JSON `config` field with tracker-type-specific settings
- Convex schema defines these tables with specific validators in `convex/health/eventUtils.ts`
- Existing frontend types in `domains/health/types/health.types.ts` are minimal (just action/history tab enums)
- The `trackerGoals` table should NOT be migrated in Phase 2 (shared with finance, handled in tasks 12/17)
- Follow the same Drizzle pattern: `text('id').primaryKey()` with client UUIDs

## Invariants
- Domain types never import from `convex/`
- Drizzle tables use `text('id').primaryKey()`
- JSON fields use `text('col', { mode: 'json' })`
- Every table has `userId`, `syncedAt`, `convexId`

## Steps

**Step 1:** Create `lib/types/health.ts`

Define these types using branded IDs from `lib/types/branded.ts`:

```typescript
import type { UserId, TrackerId } from './branded'

export type TrackerType = 'weight' | 'steps' | 'calories' | 'medication' | 'measurement'

export interface HealthTracker {
  id: string
  userId: UserId
  type: TrackerType
  name: string
  enabled: boolean
  sortOrder: number
  config?: Record<string, unknown>
  lastEventAt?: number
  archivedAt?: number
  createdAt: number
  updatedAt: number
}

export interface HealthEvent {
  id: string
  userId: UserId
  trackerId: string
  trackerType: TrackerType
  occurredAt: number
  dayKey: string
  parentEventId?: string
  cycleDay?: number
  cycleLength?: number
  data: HealthEventData
  source?: string
  deletedAt?: number
  createdAt: number
  updatedAt: number
}

export type HealthEventData =
  | WeightEventData
  | StepsEventData
  | CaloriesEventData
  | MeasurementsEventData
  | HealthInjectionEventData
  | HealthMeasurementEventData

export interface WeightEventData { entryType: 'weight'; weight: number; note?: string }
export interface StepsEventData { entryType: 'steps'; steps: number; note?: string }
export interface CaloriesEventData { entryType: 'calories'; calories: number; note?: string }
export interface MeasurementsEventData { entryType: 'measurements'; body_fat?: number; waist?: number; hips?: number; chest?: number; arms?: number; thighs?: number; calves?: number; neck?: number; note?: string }
export interface HealthInjectionEventData { entryType: 'health'; subType: 'injection' | 'injection_day_effects'; payload: Record<string, unknown> }
export interface HealthMeasurementEventData { entryType: 'health'; subType: 'measurement' | 'blood_pressure' | 'blood_glucose'; payload: Record<string, unknown> }

export interface HealthTrackerItem {
  id: string
  userId: UserId
  trackerId: string
  trackerType: TrackerType
  parentId?: string
  name: string
  status: 'active' | 'archived'
  attributes?: Record<string, unknown>
  tags?: string[]
  archivedAt?: number
  deletedAt?: number
  createdAt: number
  updatedAt: number
}
```

**Step 2:** Create `lib/db/schema/health.ts` with 3 tables — all using `text('id').primaryKey()`:

- `healthTrackers` — id (text pk), userId, type (text), name, enabled (boolean), sortOrder (integer), config (JSON), lastEventAt (integer, nullable), archivedAt (integer, nullable), createdAt, updatedAt, syncedAt, convexId
- `healthEvents` — id, userId, trackerId (text), trackerType (text), occurredAt (integer), dayKey (text), parentEventId (text, nullable), cycleDay (integer, nullable), cycleLength (integer, nullable), data (JSON), source (text, nullable), deletedAt (integer, nullable), createdAt, updatedAt, syncedAt, convexId
- `healthTrackerItems` — id, userId, trackerId (text), trackerType (text), parentId (text, nullable), name, status (text), attributes (JSON), tags (JSON, nullable), archivedAt (integer, nullable), deletedAt (integer, nullable), createdAt, updatedAt, syncedAt, convexId

**Step 3:** Update `lib/db/schema/index.ts` — add `export * from './health'`

**Step 4:** Run `npx drizzle-kit generate`

## Files to create
- `lib/types/health.ts`
- `lib/db/schema/health.ts`

## Files to modify
- `lib/db/schema/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- Migration file contains CREATE TABLE for health_trackers, health_events, health_tracker_items
- All 3 tables use TEXT primary keys
