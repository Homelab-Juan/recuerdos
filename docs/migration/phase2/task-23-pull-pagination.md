# Task 23 — Pull pagination for initial sync + progress indicator

## Goal
Implement paginated pull in `getChangesSince` (Convex) and `SyncEngine.pull()` so the initial sync of large datasets doesn't time out or overwhelm the device. Use a **per-table sequential pagination** approach where one table is fully paginated before moving to the next.

## Context
- Current `getChangesSince` collects ALL rows from all tables in a single query — this can exceed Convex function limits or device memory
- Convex supports `ctx.db.query().paginate()` with `continueCursor` and `numItems` for cursor-based pagination
- The cursor must encode which table is currently being paginated AND the position within it — not a flat cursor shared across tables
- The `SyncProvider.pull()` interface must be updated to support cursors
- A progress callback lets the UI show a simple "Syncing..." indicator

## Steps

**Step 1:** Update `convex/sync/index.ts` `getChangesSince` to accept a cursor and use per-table pagination:

```typescript
export const getChangesSince = query({
  args: {
    since: v.number(),
    cursor: v.optional(v.string()),   // JSON: { tableName: string; continueCursor: string | null }
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, { since, cursor, batchSize = 200 }) => {
    const userId = await requireAuth(ctx)
    const results: Array<{...}> = []
    const parsedCursor = cursor ? JSON.parse(cursor) : null
    let currentTableIndex = parsedCursor?.tableIndex ?? 0
    let continueCursor: string | null = parsedCursor?.continueCursor ?? null

    while (currentTableIndex < TABLES.length) {
      const tableName = TABLES[currentTableIndex]

      const page = await ctx.db
        .query(tableName)
        .filter(q => q.gt(q.field('_creationTime'), since))
        .order('desc')
        .paginate({ numItems: batchSize, cursor: continueCursor ?? null })

      for (const doc of page.page) {
        if (doc.userId !== userId) continue
        results.push({
          tableName,
          recordId: doc._id,
          convexId: doc._id,
          payload: { ...doc },
          serverTimestamp: Date.now(),
        })
      }

      if (page.isDone) {
        // Move to next table
        currentTableIndex++
        continueCursor = null
      } else {
        // Return partial results for this table
        const nextCursor = JSON.stringify({
          tableIndex: currentTableIndex,
          continueCursor: page.continueCursor,
        })
        return { results, cursor: nextCursor, hasMore: true }
      }
    }

    return { results, cursor: null, hasMore: false }
  },
})
```

**Step 2:** Update `SyncProvider.ts` pull interface:

```typescript
export interface PullResult {
  changes: SyncChange[]
  timestamp: number
  cursor: string | null
  hasMore: boolean
}

export interface SyncProvider {
  push(changes: SyncChange[]): Promise<SyncResult>
  pull(since: number, cursor?: string): Promise<PullResult>
  // ...
}
```

**Step 3:** Update `lib/sync/providers/ConvexSyncProvider.ts` — implement the cursor-aware pull:

```typescript
async pull(since: number, cursor?: string): Promise<PullResult> {
  const result = await convexClient.query(api['sync/index'].getChangesSince, {
    since,
    cursor: cursor ?? null,
    batchSize: 200,
  })
  const changes: SyncChange[] = result.results.map((r) => ({
    tableName: r.tableName,
    recordId: r.convexId,
    operation: 'insert' as const,
    payload: r.payload,
    clientId: '',
    clientTimestamp: r.serverTimestamp,
  }))
  const timestamp = changes.length > 0
    ? Math.max(...changes.map((c) => c.clientTimestamp))
    : Date.now()
  return { changes, timestamp, cursor: result.cursor, hasMore: result.hasMore }
}
```

**Step 4:** Update `SyncEngine.pull()` to loop until `hasMore === false`:

```typescript
private async pull(): Promise<void> {
  const db = await getDb()
  const meta = await db.select().from(syncMeta).where(eq(syncMeta.key, 'lastPulledAt')).get()
  const since = meta ? parseInt(meta.value, 10) : 0

  let cursor: string | null = null
  let hasMore = true

  while (hasMore) {
    const result = await this.provider.pull(since, cursor)
    if (result.changes.length > 0) {
      await this.applyPulledRecords(result.changes)
    }
    cursor = result.cursor
    hasMore = result.hasMore

    // Update lastPulledAt incrementally (important: after EACH page,
    // so partial syncs don't re-pull everything)
    await db.insert(syncMeta)
      .values({ key: 'lastPulledAt', value: String(result.timestamp) })
      .onConflictDoUpdate({
        target: syncMeta.key,
        set: { value: String(result.timestamp) },
      })

    // Yield to UI thread between pages
    if (hasMore) await new Promise(r => setTimeout(r, 50))
  }
}
```

**Step 5:** Add progress callback to SyncEngine:
```typescript
class SyncEngine {
  private onProgress?: (info: { pulled: number; stage: string }) => void

  setProgressCallback(cb: typeof this.onProgress) { this.onProgress = cb }

  private async pull(): Promise<void> {
    // ...inside the while loop...
    this.onProgress?.({ pulled: totalPulled, stage: 'pulling' })
  }
}
```

## Files to modify
- `convex/sync/index.ts` — add cursor/batchSize, per-table pagination
- `lib/sync/SyncProvider.ts` — update pull interface with cursor
- `lib/sync/providers/ConvexSyncProvider.ts` — implement cursor-aware pull
- `lib/sync/SyncEngine.ts` — add pagination loop + progress callback

## Acceptance criteria
- Initial sync with 1000+ records pulls in batches of 200, one table at a time
- Cursor properly encodes which table is being paginated
- Partial sync (app interrupted mid-pull) resumes correctly via `lastPulledAt`
- `npx tsc --noEmit` passes
