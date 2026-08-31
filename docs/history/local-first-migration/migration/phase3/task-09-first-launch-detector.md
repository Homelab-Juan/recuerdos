# Task 09 — First-launch detector

## Goal
When an authenticated user opens the app on a new device (or after a
"clear data" action), detect the "first launch for this user" state and
trigger a full pull before the main UI becomes interactive. Detection is
based on the combination of:

- `userId !== null` (we have an authenticated user) AND
- `sync_meta.restoreState` is missing OR `'pending'`

The detector returns a stable enum (`'idle' | 'pending' | 'done' | 'failed'`)
and provides `markDone()` / `markFailed()` mutators.

## Context
- `sync_meta` is the existing key-value store in SQLite (see
  `lib/db/schema/sync.ts`). Keys already in use: `'lastPulledAt'`,
  `'clientId'`, `'activeBudgetId'`.
- "First launch for an authenticated user" is a per-user concept, not a
  per-device concept. The simplest signal is the absence of a successful
  pull timestamp; we additionally store a `restoreState` marker so the
  screen UI can show progress and retry on failure.

## Invariants
- The detector reads only `sync_meta` and uses the SQLite driver — the
  same primitives `SyncEngine` uses (`syncMeta`, `getDb`, `eq`).
- The `restoreState` key values are an exhaustive union. Any other string
  is treated as `'idle'` (defensive).
- Writes to `sync_meta.key = 'restoreState'` are owned by this module.
  No other module may write to that key.

## Steps

**Step 1:** Create `lib/sync/restoreState.ts`:

```typescript
import { eq } from 'drizzle-orm'
import { syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'

export type RestoreState = 'idle' | 'pending' | 'done' | 'failed'

const KEY = 'restoreState'

/**
 * Reads the current restore state. Returns 'idle' when the row is
 * missing (typical first-launch state) and defensively maps any
 * unrecognized string to 'idle'.
 */
export async function getRestoreState(): Promise<RestoreState> {
  const db = await getDb()
  const row = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, KEY))
    .get()
  if (!row) return 'idle'
  const value = row.value
  if (value === 'pending' || value === 'done' || value === 'failed') {
    return value
  }
  return 'idle'
}

/**
 * True when a full restore should run: we have a user but no 'done'
 * marker. The caller is responsible for having already checked
 * `userId !== null` through `useAuthState`.
 */
export async function needsRestore(): Promise<boolean> {
  const state = await getRestoreState()
  return state === 'idle' || state === 'pending' || state === 'failed'
}

async function setState(state: RestoreState): Promise<void> {
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, KEY))
    .get()
  if (existing) {
    await db.update(syncMeta).set({ value: state }).where(eq(syncMeta.key, KEY))
  } else {
    await db.insert(syncMeta).values({ key: KEY, value: state })
  }
}

export async function markRestorePending(): Promise<void> {
  await setState('pending')
}

export async function markRestoreDone(): Promise<void> {
  await setState('done')
}

export async function markRestoreFailed(): Promise<void> {
  await setState('failed')
}
```

**Step 2:** Add exports to `lib/sync/index.ts`:

```typescript
export {
  getRestoreState,
  needsRestore,
  markRestorePending,
  markRestoreDone,
  markRestoreFailed,
} from './restoreState'
export type { RestoreState } from './restoreState'
```

**Step 3:** Ensure the `sync_state` migration (if any) already covers
`sync_meta`. The existing `sync_meta` table is a free-form key-value store
so no schema migration is needed for this task. Verify:

```bash
rg -n "sync_meta|sqliteTable\\(\\s*['\\\"]sync_meta['\\\"]" lib/db/schema lib/db/migrate.ts
```

Expected: a single `sqliteTable("sync_meta", { … })` definition.

**Step 4:** Add a small unit test for the detector. Create
`lib/sync/restoreState.test.ts`:

```typescript
import { describe, expect, it, beforeEach } from 'vitest'
import { getRestoreState, markRestoreDone, markRestoreFailed, markRestorePending, needsRestore } from './restoreState'
import { getDb } from '@/lib/db/driver'
import { syncMeta } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

describe('restoreState', () => {
  beforeEach(async () => {
    const db = await getDb()
    await db.delete(syncMeta).where(eq(syncMeta.key, 'restoreState'))
  })

  it('starts as idle', async () => {
    expect(await getRestoreState()).toBe('idle')
    expect(await needsRestore()).toBe(true)
  })

  it('transitions idle → pending → done', async () => {
    await markRestorePending()
    expect(await getRestoreState()).toBe('pending')
    await markRestoreDone()
    expect(await getRestoreState()).toBe('done')
    expect(await needsRestore()).toBe(false)
  })

  it('"failed" still counts as "needs restore"', async () => {
    await markRestorePending()
    await markRestoreFailed()
    expect(await getRestoreState()).toBe('failed')
    expect(await needsRestore()).toBe(true)
  })
})
```

**Step 5:** Run only this test file:

```bash
npm run test -- --run lib/sync/restoreState.test.ts
```

Expected: 3 passing tests.

**Step 6:** Typecheck + lint:

```bash
npx tsc --noEmit
npm run lint
```

**Step 7:** Commit:

```bash
git add lib/sync/restoreState.ts lib/sync/restoreState.test.ts lib/sync/index.ts
git commit -m "phase 3: task-09 — first-launch detector via sync_meta.restoreState"
```

## Files to create
- `lib/sync/restoreState.ts`
- `lib/sync/restoreState.test.ts`

## Files to modify
- `lib/sync/index.ts` — re-export the new helpers

## Acceptance criteria
- `getRestoreState()` returns `'idle'` on a fresh SQLite DB
- `markRestorePending` then `getRestoreState` returns `'pending'`
- `markRestoreDone` then `needsRestore` returns `false`
- `markRestoreFailed` then `needsRestore` returns `true` (so retry works)
- The 3 new tests pass
- `npx tsc --noEmit` passes
- `npm run lint` passes

## Notes for agent
- The same key is reused for repeatable restore attempts. After a failed
  restore the state is `'failed'` and `needsRestore()` returns true,
  which is the correct behaviour for the Retry button in Task 10.
- Do not run a network operation from this file. The detector only
  inspects SQLite. The actual full pull runs from `useSyncEngine` (updated
  in Task 11).
