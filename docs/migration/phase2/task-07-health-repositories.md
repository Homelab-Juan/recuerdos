# Task 07 — Health repositories

## Goal
Create `lib/repositories/health/trackerRepository.ts` and `eventRepository.ts` with CRUD + dashboard query support.

## Context
- No denormalized aggregates in health — writes go directly to SQLite + sync_queue
- Dashboard queries need multi-tracker joins (e.g., weight + steps + injection cycle state for a given day)
- The `useHealthDashboard` hook currently calls 3 Convex queries (`getSetupState`, `getDashboard`, `getReferenceData`) and 5 mutations
- Study `transactionRepository.ts` for the exact CRUD pattern
- Use `text('id').primaryKey()` pattern matching the schema from Task 06

## Invariants
- Repositories never import from `convex/`
- All writes go through repository → `enqueueWrite`
- `getDashboardData` must be a SINGLE method, not N separate hook calls

## Steps

**Step 1:** Create `lib/repositories/health/trackerRepository.ts`

Methods:
- `list(userId, opts?)` — list trackers, optionally filtered by `enabled` or `type`
- `getById(id)` — get single tracker
- `create(data)` — generate UUID, insert, enqueue
- `update(id, patch)` — patch, enqueue
- `archive(id)` — set archivedAt + updatedAt, enqueue

**Step 2:** Create `lib/repositories/health/eventRepository.ts`

Methods:
- `listByTracker(userId, trackerId, opts?)` — events for a tracker with date range and limit
- `listByDay(userId, dayKey)` — all events for a day (used by dashboard)
- `listByParent(userId, parentEventId)` — child events (injection cycle days)
- `getById(id)` — single event
- `create(data)` — insert, enqueue
- `update(id, patch)` — patch, enqueue
- `softDelete(id)` — set deletedAt + updatedAt, enqueue

**Step 3:** Create dashboard query method (can live in `trackerRepository.ts`):

```typescript
async function getDashboardData(userId: UserId, dayKey: string): Promise<{
  trackers: HealthTracker[]
  todayEvents: HealthEvent[]
  activeCycleDay: HealthEvent | null
  latestWeight: HealthEvent | null
  stepsGoal: number | null
  referenceData: {
    medications: string[]
    sideEffects: string[]
  }
}>
```

This should make at most 4 DB queries:
1. `SELECT * FROM health_trackers WHERE user_id = ? AND enabled = 1`
2. `SELECT * FROM health_events WHERE user_id = ? AND day_key = ? AND deleted_at IS NULL`
3. `SELECT * FROM health_events WHERE user_id = ? AND parent_event_id IS NULL AND tracker_type = 'medication' ORDER BY occurred_at DESC LIMIT 1` (latest injection cycle)
4. `SELECT * FROM health_tracker_items WHERE user_id = ? AND status = 'active'` (reference data)

**Step 4:** Update `lib/repositories/index.ts`

## Files to create
- `lib/repositories/health/trackerRepository.ts`
- `lib/repositories/health/eventRepository.ts`

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- No Convex imports in repository files
- `getDashboardData` makes at most 4 DB queries
