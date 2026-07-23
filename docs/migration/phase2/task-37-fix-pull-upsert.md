# Task 22 — Fix pull path: upsert pulled records directly into domain tables

## Goal
Fix `SyncEngine.applyPulledRecords` to upsert pulled records directly into the appropriate domain Drizzle tables instead of just storing them in `sync_queue`. This is the most critical sync fix in Phase 2.

## Context
- Current behavior: `applyPulledRecords` in `SyncEngine.ts` stores pulled records as `'synced'` entries in `sync_queue` — they are never applied to the actual domain tables
- Correct behavior: upsert into the domain table (e.g., `financeTransactions`) with `convexId` mapping, then mark the sync_queue entry as `'synced'`
- The `convexId` column on every domain table stores the Convex `_id` for mapping
- Need a generic upsert mechanism keyed by `tableName` → drizzle table reference
- Tables in Phase 1 use `integer('id').primaryKey({ autoIncrement: true })` + `convexId` text field. Tables from Phase 2 (fitness, health) use `text('id').primaryKey()` directly. The TABLE_MAP needs to handle both patterns.
- Study the existing `convex/sync/index.ts` TABLE_MAP pattern for reference

## Invariants
- **Never overwrite the local `id` column when updating an existing record.** When a pulled record matches an existing row via `convexId`, only update domain fields and `syncedAt`. The local UUID/auto-increment `id` is immutable after creation.
- Tables using `text('id').primaryKey()` (Phase 2 tables) store the client-generated UUID directly as `id`. For these, the `convexId` column is set to the Convex `_id` on insert. When a pulled record arrives, match on `convexId`, not on `id`.
- Tables using `integer('id').primaryKey({ autoIncrement: true })` (Phase 1 tables) have an auto-increment PK. Match on `convexId`.

## Steps

**Step 1:** Create `lib/sync/tableMap.ts` — a registry mapping Convex table names to their Drizzle table references and the column used for upsert matching:

```typescript
import {
  financeAccounts, financeTransactions, financeCategories,
  financeStores, financeLoans, financeRecurring,
  financeMonthlySummaries, financeBudgets, financeBudgetRules,
  financeGoals, financeSavings, financeLoanRatePeriods,
  financeLoanAmortizationEvents,
} from '@/lib/db/schema'
import {
  fitnessRoutines, fitnessExercises, fitnessCalendarAssignments,
  fitnessWorkoutLogs, fitnessExerciseNotes, fitnessWorkouts,
} from '@/lib/db/schema'
import {
  healthTrackers, healthEvents, healthTrackerItems,
} from '@/lib/db/schema'

export interface TableMapping {
  table: any   // The Drizzle table definition
  idColumn: string  // Column name to match on for upsert ('convexId' for most tables)
}

export const TABLE_MAP: Record<string, TableMapping> = {
  finance_accounts:              { table: financeAccounts,              idColumn: 'convexId' },
  finance_transactions:          { table: financeTransactions,          idColumn: 'convexId' },
  finance_categories:            { table: financeCategories,            idColumn: 'convexId' },
  finance_stores:                { table: financeStores,                idColumn: 'convexId' },
  finance_loans:                 { table: financeLoans,                 idColumn: 'convexId' },
  finance_recurring:             { table: financeRecurring,             idColumn: 'convexId' },
  finance_monthly_summaries:     { table: financeMonthlySummaries,     idColumn: 'id' },
  finance_budgets:               { table: financeBudgets,               idColumn: 'convexId' },
  finance_budget_rules:          { table: financeBudgetRules,          idColumn: 'convexId' },
  finance_goals:                 { table: financeGoals,                 idColumn: 'convexId' },
  finance_savings:               { table: financeSavings,               idColumn: 'convexId' },
  finance_loan_rate_periods:     { table: financeLoanRatePeriods,     idColumn: 'convexId' },
  finance_loan_amortization_events: { table: financeLoanAmortizationEvents, idColumn: 'convexId' },
  fitness_routines:              { table: fitnessRoutines,              idColumn: 'convexId' },
  fitness_exercises:             { table: fitnessExercises,             idColumn: 'convexId' },
  fitness_calendar_assignments:  { table: fitnessCalendarAssignments,  idColumn: 'convexId' },
  fitness_workout_logs:          { table: fitnessWorkoutLogs,          idColumn: 'convexId' },
  fitness_exercise_notes:        { table: fitnessExerciseNotes,        idColumn: 'convexId' },
  fitness_workouts:              { table: fitnessWorkouts,              idColumn: 'convexId' },
  health_trackers:               { table: healthTrackers,               idColumn: 'convexId' },
  health_events:                 { table: healthEvents,                 idColumn: 'convexId' },
  health_tracker_items:          { table: healthTrackerItems,          idColumn: 'convexId' },
}
```

**Step 2:** Rewrite `applyPulledRecords` in `SyncEngine.ts`:

```typescript
import { TABLE_MAP } from './tableMap'

private async applyPulledRecords(changes: SyncChange[]): Promise<void> {
  const db = await getDb()

  for (const change of changes) {
    const mapping = TABLE_MAP[change.tableName]
    if (!mapping) {
      console.warn(`[sync] unknown table: ${change.tableName}`)
      continue
    }

    const { table, idColumn } = mapping
    const convexId = change.recordId
    const payload = { ...change.payload } as Record<string, unknown>

    // Strip system fields from the payload that we manage locally
    delete payload._id        // Convex internal ID — stored in convexId
    delete payload._creationTime  // Convex internal timestamp

    const existing = await db
      .select()
      .from(table)
      .where(eq(table[idColumn], convexId))
      .get()

    if (existing) {
      // Update: server wins (last-write-wins).
      // IMPORTANT: Do NOT overwrite the local 'id' column.
      // Only update domain fields and syncedAt.
      const { id, ...domainFields } = payload
      await db
        .update(table)
        .set({ ...domainFields, syncedAt: Date.now() })
        .where(eq(table[idColumn], convexId))
    } else {
      // Insert: use the payload's id if present (client-generated UUID),
      // or let SQLite auto-generate for integer PK tables.
      // Set convexId for future match lookups.
      const insertData = {
        ...payload,
        convexId,
        syncedAt: Date.now(),
      }
      await db.insert(table).values(insertData)
    }
  }
}
```

**Step 3:** Remove the old behavior of writing pulled records into `sync_queue`. The `applyPulledRecords` method should ONLY upsert into domain tables. The sync_queue is for outgoing (push) changes only.

## Files to create
- `lib/sync/tableMap.ts`

## Files to modify
- `lib/sync/SyncEngine.ts` — rewrite `applyPulledRecords`

## Acceptance criteria
- After a pull, domain tables contain the pulled data (not just sync_queue)
- Updating a record that exists locally updates only the domain fields, not the local id
- Inserting a new record sets convexId for future sync mapping
- `npx tsc --noEmit` passes
