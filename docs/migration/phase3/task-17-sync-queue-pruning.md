# Task 17 — Sync queue pruning on foreground

## Goal
Add a maintenance task that deletes rows in `sync_queue` where
`status='synced'` and `createdAt` is older than 30 days. The task runs on
`AppState === 'active'` (foregrounding the app).

## Context
`sync_queue` accumulates rows. `enqueueWrite` adds pending rows; the
sync loop flips them to `'synced'`. Successful `'synced'` rows are not
needed by future push or pull cycles — they are bookkeeping leftovers.
A long-running install can accumulate tens of thousands of such rows,
bloating the SQLite file (although the size is bounded by write volume).

Pruning on foreground:
- Runs at most once per session when the app comes to foreground.
- Uses a count-then-delete pattern so the return value reflects the
  number of rows removed.
- Capped at 30 days so as not to interfere with short-lived debugging
  or rows the user has not yet seen synced.

## Invariants
- Pending or conflict rows are never pruned.
- The 30-day window is hard-coded — this is Phase 3 only.
- The pruning call is **idempotent** — running it twice in a row is
  safe.
- Pruning fires only when `getSyncEngine()` is non-null and the user is
  authenticated (no point pruning when signed out — the queue is
  irrelevant without an authed destination).

## Steps

**Step 1:** Create `lib/sync/prune.ts` with a single implementation —
the count-then-delete approach (returns the row count cleanly across
all Drizzle drivers):

```typescript
import { and, eq, lt } from 'drizzle-orm';
import { syncQueue } from '@/lib/db/schema';
import { getDb } from '@/lib/db/driver';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Removes rows where status='synced' AND createdAt is older than 30 days.
 * Returns the number of rows removed.
 *
 * Implementation note: counts first then deletes so the return value
 * is consistent across Drizzle drivers (some don't expose
 * `.run().changes`).
 */
export async function pruneSyncedQueue(): Promise<number> {
  const db = await getDb();
  const cutoff = Date.now() - THIRTY_DAYS_MS;

  const candidates = await db
    .select({ id: syncQueue.id })
    .from(syncQueue)
    .where(
      and(
        eq(syncQueue.status, 'synced'),
        lt(syncQueue.createdAt, cutoff),
      ),
    )
    .all();

  if (candidates.length === 0) return 0;

  await db
    .delete(syncQueue)
    .where(
      and(
        eq(syncQueue.status, 'synced'),
        lt(syncQueue.createdAt, cutoff),
      ),
    )
    .run();

  return candidates.length;
}
```

**Step 2:** Hook the prune into `useSyncEngine`. Task 15 already
added a sole `AppState.addEventListener('change', ...)` that drives
`engine.sync()`. **Compose with that listener rather than adding a
second one** — a second listener would fire both callbacks on every
foreground tick, doubling the work and risking a race in which one
listener's cleanup runs while the other is still mid-flight.

The composition rule: the single foreground callback now is

```typescript
(state) => {
  if (state !== 'active') return;
  void pruneSyncedQueue().catch(() => {});
  void engine.sync();
}
```

Open `lib/sync/useSyncEngine.ts` and replace the listener that Task 15
added (it currently holds a single `engine.sync()` call) with the
combined callback above. Keep `subRef` (introduced in Task 15) as the
handle for the listener — do NOT introduce a new `sub` variable.

Update `lib/sync/useSyncEngine.ts`:

```typescript
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { SyncEngine, setSyncEngine } from './SyncEngine';
import { ConvexSyncProvider } from './providers/ConvexSyncProvider';
import { useAuthState } from '@/lib/auth';
import { ensureEncryptionKeyForUser } from './keyStore';
import { convexClient } from '@/lib/convex/client';
import { pruneSyncedQueue } from './prune';

export function useSyncEngine() {
  const { isLoaded, isAuthenticated, userId } = useAuthState();
  const engineRef = useRef<SyncEngine | null>(null);
  const subRef = useRef<ReturnType<typeof AppState.addEventListener> | null>(null);

  useEffect(() => {
    if (!isLoaded || !isAuthenticated || !userId) return;

    let cancelled = false;

    void (async () => {
      await ensureEncryptionKeyForUser(userId, convexClient);
      if (cancelled) return;

      const provider = new ConvexSyncProvider();
      const engine = new SyncEngine(provider);
      engineRef.current = engine;
      setSyncEngine(engine);
      engine.start(30_000);

      // Single foreground listener composed of prune + sync (Task 17).
      subRef.current = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return;
        // Foreground tick: queue maintenance (prune) + sync.
        // Best-effort — errors swallowed so prune failure cannot block sync.
        void pruneSyncedQueue().catch(() => {});
        void engine.sync();
      });

      // First-time foreground prune at mount.
      void pruneSyncedQueue().catch(() => {});
    })();

    return () => {
      cancelled = true;
      subRef.current?.remove();
      subRef.current = null;
      if (engineRef.current) {
        engineRef.current.stop();
        engineRef.current = null;
      }
    };
  }, [isLoaded, isAuthenticated, userId]);
}
```

> **Composition note.** This block is what `useSyncEngine.ts` should
> contain AFTER both Task 15 and Task 17 are applied. If Task 15 was
> already committed, replace its `useSyncEngine.ts` body in-place with
> the version above — do not stack two AppState listeners and do not
> introduce a separate `sub` variable.

**Step 3:** Export `pruneSyncedQueue` from `lib/sync/index.ts`:

```typescript
export { pruneSyncedQueue } from './prune';
```

**Step 4:** Typecheck:

```bash
npx tsc --noEmit
```

**Step 5:** Add a unit test that verifies the prune SQL. Use an
in-memory SQLite harness — the project already has one (`test-setup.ts`):

```typescript
// lib/sync/prune.test.ts
import { describe, expect, it, beforeEach, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}))

const ensureSyncSalt = vi.fn(async () => 'AAECAwQFBgcICQoLDA0ODw==')

vi.mock('@/convex/_generated/api', () => ({
  api: {
    users: { ensureSyncSalt },
  },
}))

vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    mutation: vi.fn(async (fn: any) =>
      fn === ensureSyncSalt ? ensureSyncSalt() : null
    ),
    query: vi.fn(async () => null),
  },
}))

import { pruneSyncedQueue } from './prune'
import { getDb } from '@/lib/db/driver'
import { syncQueue } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

describe('pruneSyncedQueue', () => {
  beforeEach(async () => {
    const db = await getDb()
    await db.delete(syncQueue)
    ensureSyncSalt.mockClear()
  })

  it('removes synced rows older than 30 days', async () => {
    const db = await getDb()
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    const fresh = Date.now()

    await db.insert(syncQueue).values({
      id: 'r-old',
      clientId: 'c1',
      operation: 'insert',
      tableName: 'finance_accounts',
      recordId: 'a1',
      payload: '{}',
      clientTimestamp: old,
      status: 'synced',
      retryCount: 0,
      createdAt: old,
    })
    await db.insert(syncQueue).values({
      id: 'r-old-pending',
      clientId: 'c1',
      operation: 'insert',
      tableName: 'finance_accounts',
      recordId: 'a2',
      // 32 zero bytes — valid AES-256 key (mocked by Convex test salt
      // and an empty SecureStore). Pre-encrypt payload would also work.
      payload: '{}',
      clientTimestamp: old,
      status: 'pending',
      retryCount: 0,
      createdAt: old,
    })
    await db.insert(syncQueue).values({
      id: 'r-new',
      clientId: 'c1',
      operation: 'insert',
      tableName: 'finance_accounts',
      recordId: 'a3',
      payload: '{}',
      clientTimestamp: fresh,
      status: 'synced',
      retryCount: 0,
      createdAt: fresh,
    })

    const removed = await pruneSyncedQueue()
    expect(removed).toBe(1)

    const remaining = await db.select().from(syncQueue).all()
    const ids = remaining.map(r => r.id)
    expect(ids).not.toContain('r-old')
    expect(ids).toContain('r-old-pending') // pending preserved
    expect(ids).toContain('r-new') // fresh synced preserved
  })
})
```

**Step 6:** Run:

```bash
npm run test -- --run lib/sync/prune.test.ts
```

Expected: passes.

**Step 7:** Commit:

```bash
git add lib/sync/prune.ts lib/sync/prune.test.ts lib/sync/useSyncEngine.ts lib/sync/index.ts
git commit -m "phase 3: task-17 — sync_queue pruning on AppState foreground"
```

## Files to create
- `lib/sync/prune.ts`
- `lib/sync/prune.test.ts`

## Files to modify
- `lib/sync/useSyncEngine.ts` — foreground listener calls
  `pruneSyncedQueue()` alongside `engine.sync()`
- `lib/sync/index.ts` — re-export

## Acceptance criteria
- `pruneSyncedQueue()` removes only `status='synced'` rows older than
  30 days, leaving pending/conflict rows untouched
- `pruneSyncedQueue()` returns the number of rows removed
  (count-then-delete approach, consistent across Drizzle drivers)
- Pruning is invoked once on mount and on every `AppState === 'active'`
  transition
- Pruning errors are swallowed silently (best-effort)
- `npx tsc --noEmit` passes
- 1 unit test passes

## Notes for agent
- The "30 days" window is hard-coded per the spec. If a future task
  makes it configurable, store the value in `sync_meta` under
  `prunePolicy.retentionMs`.
- The prune runs as a separate effect from any pending push. The
  prune does not block `engine.sync()`.
- If the schema uses `bigint` for `createdAt`, ensure the comparison is
  numeric (Drizzle TS types — `lt(syncQueue.createdAt, cutoff)` should
  work).
- Do NOT remove the prune call from `useRestore` — keep a single
  foreground-prune hook in `useSyncEngine` only. Centralising the
  trigger avoids race conditions.
- The single source of truth for the prune implementation is the
  count-then-delete pattern shown in Step 1. Do NOT introduce
  alternate implementations or `.run().changes` reading — Drizzle
  drivers differ on whether `run()` returns a row-count summary, and
  the count-then-delete pattern works consistently across all of
  them.
