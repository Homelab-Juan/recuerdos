# Task 07 — Extend `useSyncStatus` with `queueAge` and `lastPulledAt`

## Goal
Add two new derived fields to the `useSyncStatus` hook:

- `queueAge: number | null` — milliseconds since the **oldest pending**
  `sync_queue` row was enqueued. Detects a stuck queue.
- `lastPulledAt: number | null` — read from `sync_meta` key `'lastPulledAt'`.

Both are read in a single batch, refreshed on a 5-second interval (the
existing cadence) **plus** when `SyncEngine.isSyncing` flips false → true
or true → false.

## Context
The current `useSyncStatus` polls SQLite every 5 s for `pending`,
`conflict`, and the most recent `synced` row. The `lastSyncedAt` field is
derived from `sync_queue.createdAt`, which conflates "real sync completion"
with "queue row written long ago". `lastPulledAt` exists as a `sync_meta`
value (written by `SyncEngine.pull()` after each page) but no hook reads
it.

After this task, a stuck queue surfaces visually:
- `queueAge > 60_000` → "sync taking longer than expected"
- `queueAge === null` (no pending rows) → no warning
- `lastPulledAt === null` + user is signed in → "first sync pending"

## Invariants
- The existing `pendingCount`, `conflictCount`, and `lastSyncedAt` fields
  keep their semantics. We add new fields alongside; no rename.
- `useSyncStatus` still returns an object — components that destructure
  existing keys are not affected.
- Polling cadence stays at 5 s for the SQLite-backed fields. The
  `isSyncing` subscription fires additional refreshes.

## Steps

**Step 1:** Edit `domains/settings/hooks/useSyncStatus.ts`. Replace its
imports with:

```typescript
import { useState, useEffect, useCallback, useRef } from 'react'
import { getDb } from '@/lib/db/driver'
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { eq, asc, desc } from 'drizzle-orm'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
```

**Step 2:** Extend the exported `SyncStatus` interface:

```typescript
export interface SyncStatus {
  pendingCount: number
  conflictCount: number
  lastSyncedAt: number | null
  /**
   * Milliseconds since the oldest `pending` row was enqueued, or
   * `null` when no rows are pending. Useful to detect a stuck queue:
   * `queueAge > 60_000` typically warrants a "sync taking longer than
   * expected" message.
   */
  queueAge: number | null
  /**
   * Wall-clock milliseconds of the last completed pull (from
   * `sync_meta.lastPulledAt`), or `null` if no successful pull has
   * happened on this device.
   */
  lastPulledAt: number | null
}
```

**Step 3:** Replace the hook body. The new refresh reads `lastPulledAt`
from `sync_meta` and computes `queueAge` from the oldest `pending` row
(sorted `asc`):

```typescript
export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
    queueAge: null,
    lastPulledAt: null,
  })
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const db = await getDb()
      const now = Date.now()

      const pending = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'pending'))
        .all()

      const conflict = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'conflict'))
        .all()

      const lastSynced = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'synced'))
        .orderBy(desc(syncQueue.createdAt))
        .limit(1)
        .all()

      // Read the oldest pending row to compute queue age.
      let queueAge: number | null = null
      if (pending.length > 0) {
        const oldestRows = await db
          .select()
          .from(syncQueue)
          .where(eq(syncQueue.status, 'pending'))
          .orderBy(asc(syncQueue.clientTimestamp))
          .limit(1)
          .all()
        if (oldestRows.length > 0) {
          queueAge = Math.max(0, now - oldestRows[0].clientTimestamp)
        }
      }

      // Read sync_meta.lastPulledAt.
      const metaRow = await db
        .select()
        .from(syncMeta)
        .where(eq(syncMeta.key, 'lastPulledAt'))
        .get()
      const lastPulledAt = metaRow ? parseInt(metaRow.value, 10) || null : null

      setStatus({
        pendingCount: pending.length,
        conflictCount: conflict.length,
        lastSyncedAt: lastSynced.length > 0 ? lastSynced[0].createdAt : null,
        queueAge,
        lastPulledAt,
      })
    } catch {
      // DB not ready yet — silently ignore (initial mount race)
    }
  }, [])

  useEffect(() => {
    refresh()
    timerRef.current = setInterval(refresh, 5000)

    // Refresh once when SyncEngine.isSyncing flips — gives immediate
    // feedback at the moment work starts/ends.
    const engine = getSyncEngine()
    let unsub: (() => void) | null = null
    let lastValue: boolean | undefined
    if (engine) {
      lastValue = engine.isSyncing
      unsub = engine.subscribeIsSyncing(() => {
        if (engine.isSyncing !== lastValue) {
          lastValue = engine.isSyncing
          void refresh()
        }
      })
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      unsub?.()
    }
  }, [refresh])

  return status
}
```

The guard `if (engine.isSyncing !== lastValue)` prevents duplicate
refreshes — but in practice `subscribeIsSyncing` only fires on transitions,
so the comparison is mostly defensive.

**Step 4:** Typecheck:

```bash
npx tsc --noEmit
```

Expected: zero errors.

**Step 5:** Commit:

```bash
git add domains/settings/hooks/useSyncStatus.ts
git commit -m "phase 3: task-07 — useSyncStatus: queueAge + lastPulledAt"
```

## Files to create
None.

## Files to modify
- `domains/settings/hooks/useSyncStatus.ts`

## Acceptance criteria
- `useSyncStatus` returns `{ pendingCount, conflictCount, lastSyncedAt,
  queueAge, lastPulledAt }`
- With zero pending rows, `queueAge === null`
- With one pending row enqueued N ms ago, `queueAge === N` ± 5 s
- `lastPulledAt === null` on a fresh install; after the first `engine.sync()`
  completes a pull, it becomes the timestamp from `sync_meta`
- The hook re-refreshes within one frame after `engine.isSyncing` flips

## Notes for agent
- Sorting by `clientTimestamp` is correct. `sync_queue` rows are inserted
  by `enqueueWrite` with `clientTimestamp: Date.now()` so the oldest
  pending row has the smallest value.
- Do not write to `sync_meta` from inside this hook. The hook is read-only.
- If `syncQueue.clientTimestamp` is nullable in the schema (use
  `coalesce(...)` if needed), fall back to `createdAt`. Verify with:
  `rg "clientTimestamp" lib/db/schema/sync.ts`.
