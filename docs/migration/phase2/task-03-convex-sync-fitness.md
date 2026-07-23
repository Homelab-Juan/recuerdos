# Task 03 — Expand Convex sync endpoints for fitness tables

## Goal
Add all 6 fitness table names to `convex/sync/index.ts` so `applyChanges` handles them and `getChangesSince` returns them.

## Context
- Study the existing `convex/sync/index.ts` pattern for `finance_transactions`, `finance_accounts`, `finance_categories`
- Each table needs a case in `applyChanges` that validates ownership via `userId` field
- Each table is added to `getChangesSince` loop (which already iterates `TABLES` generically)

## Invariants
- Ownership check: `payload.userId === userId` on insert, fetch doc and check on update/delete
- `applyChanges` must reject operations for tables it doesn't know about

## Steps

**Step 1:** Expand `TABLE_MAP` and `TABLES` constants:
```typescript
const TABLE_MAP = {
  finance_transactions: "finance_transactions",
  finance_accounts: "finance_accounts",
  finance_categories: "finance_categories",
  fitness_routines: "fitness_routines",
  fitness_exercises: "fitness_exercises",
  fitness_calendar_assignments: "fitness_calendar_assignments",
  fitness_workout_logs: "fitness_workout_logs",
  fitness_exercise_notes: "fitness_exercise_notes",
  fitness_workouts: "fitness_workouts",
} as const;
```

**Step 2:** In `applyChanges` switch, add a case block for each fitness table. Follow the exact same pattern as the existing finance cases (insert validates payload.userId, update/delete fetches doc and validates doc.userId).

**Step 3:** `getChangesSince` already iterates `TABLES` generically — just adding the table name to the `TABLES` array is sufficient since all tables have `userId` and the query uses `doc.userId !== userId` filter.

## Files to modify
- `convex/sync/index.ts` — expand TABLE_MAP, TABLES, applyChanges switch

## Acceptance criteria
- `npx convex codegen` passes (re-regenerates API types)
- A new `fitness_routines` insert via the app appears in `getChangesSince` results
- Ownership validation works (rejects if userId doesn't match)
- All 6 fitness table names are present in both TABLE_MAP and TABLES
