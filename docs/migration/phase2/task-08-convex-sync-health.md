# Task 08 — Expand Convex sync endpoints for health tables

## Goal
Add `health_trackers`, `health_events`, `health_tracker_items` to `convex/sync/index.ts`.

## Context
- Same pattern as Task 03 — add the 3 health table names to TABLE_MAP, TABLES, and add case blocks in `applyChanges`

## Steps

**Step 1:** Add to `TABLE_MAP`:
```typescript
health_trackers: "health_trackers",
health_events: "health_events",
health_tracker_items: "health_tracker_items",
```

**Step 2:** Add to `TABLES` array.

**Step 3:** Add case blocks in `applyChanges` switch for each health table. Follow the exact same pattern as the finance cases.

## Files to modify
- `convex/sync/index.ts`

## Acceptance criteria
- `npx convex codegen` passes
- Health data created locally syncs to Convex
