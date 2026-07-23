# Task 16 — End-to-end encryption verification

## Goal
Prove the encryption roundtrip works in a real SQLite + Drizzle +
ConvexSyncProvider chain. The verification is a manual run with a small
test script that exercises the full path locally (no live Convex
deployment required; the verification can mock the network layer).

## Context
Tasks 12–15 each added their own unit tests. This task ties them
together with an integration test that simulates:

1. enqueueing a finance transaction,
2. the resulting `sync_queue.payload` is ciphertext,
3. the queue row is fed into the ConvexSyncProvider push path
   (mocked),
4. a (mocked) round-trip server returns the same ciphertext,
5. the pull path decrypts and yields the original payload,
6. `applyPulledRecords` (or equivalent) ends with local tables
   containing the original payload.

The test uses an **in-memory SQLite** (the existing test harness
already uses one). The mocked network layer holds the ciphertext in a
JS map and returns it verbatim on pull.

## Invariants
- The test never touches the real Convex deployment.
- The test exercises the **actual** encryption module, not a stub.
- If any step introduces a deviation from plaintext-on-plaintext
  invariant, the test fails.

## Steps

**Step 1:** Create `lib/sync/encryptionRoundtrip.test.ts`:

```typescript
import { describe, expect, it, beforeEach, vi } from 'vitest'

// Mock SecureStore so ensureEncryptionKeyForUser works in jsdom/node.
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}))

// Mock Convex client so ConvexSyncProvider push/pull talk to a JS map.
const cloudStore = new Map<string, string>()

vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    mutation: vi.fn(async (fn: any, args: any) => {
      // args.changes[*].payload is the envelope string. Store by recordId.
      for (const c of args.changes) cloudStore.set(c.recordId, c.payload as string)
      return { accepted: args.changes.map((c: any) => c.recordId), rejected: [] }
    }),
    action: vi.fn(async (fn: any, args: any) => {
      const results: Array<{
        tableName: string
        convexId: string
        payload: unknown
        serverTimestamp: number
      }> = []
      for (const [recordId, payload] of cloudStore.entries()) {
        results.push({
          tableName: 'finance_transactions',
          convexId: recordId,
          payload,
          serverTimestamp: Date.now(),
        })
      }
      return { results, cursor: null, hasMore: false }
    }),
    connectionState: vi.fn(() => ({ isWebSocketConnected: true })),
  },
}))

import { enqueueWrite } from './queue'
import { getDb } from '@/lib/db/driver'
import { syncQueue } from '@/lib/db/schema'
import { ensureEncryptionKeyForUser } from './keyStore'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { eq } from 'drizzle-orm'

describe('encryption roundtrip', () => {
  beforeEach(async () => {
    cloudStore.clear()
    const db = await getDb()
    await db.delete(syncQueue)
    await ensureEncryptionKeyForUser('rt-user')
  })

  it('encrypts on enqueue, passes through push, decrypts on pull', async () => {
    const original = {
      name: 'Coffee',
      amount: 350,
      kind: 'expense',
      // ...other fields
    }

    // 1. enqueue (Task 13 path)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_transactions',
      recordId: 'rt-1',
      payload: original,
    })

    // 2. assert disk ciphertext
    const db = await getDb()
    const rows = await db.select().from(syncQueue).where(eq(syncQueue.recordId, 'rt-1')).all()
    expect(rows.length).toBe(1)
    expect(typeof rows[0].payload).toBe('string')
    expect(rows[0].payload as string).not.toContain('Coffee')
    expect((rows[0].payload as string).split('.').length).toBe(3)

    // 3. push via provider (Task 14 path) and assert cloud holds ciphertext
    const provider = new ConvexSyncProvider()
    const changes = rows.map((r) => ({
      tableName: r.tableName,
      recordId: r.recordId,
      operation: r.operation as 'insert' | 'update' | 'delete',
      payload: r.payload as Record<string, unknown>,
      clientId: r.clientId,
      clientTimestamp: r.clientTimestamp,
    }))
    await provider.push(changes)
    expect(cloudStore.get('rt-1')).toContain('.') // ciphertext envelope

    // 4. pull (Task 14 path) and assert the payload decrypts to original
    const pull = await provider.pull(0)
    expect(pull.changes.length).toBe(1)
    expect(pull.changes[0].payload).toEqual(original)
  })
})
```

**Step 2:** Run only the roundtrip test:

```bash
npm run test -- --run lib/sync/encryptionRoundtrip.test.ts
```

Expected: passes.

If it fails with `convexClient` not being mocked properly, double-check
the import paths. The mock must come **before** the import of
`ConvexSyncProvider` — `vi.mock` is hoisted by Vitest so the order in
the source file is fine, but ensure `'@/lib/convex/client'` matches
exactly the import in `ConvexSyncProvider.ts`.

**Step 3:** Verify the standalone crypto tests still pass:

```bash
npm run test -- --run lib/sync/crypto.test.ts lib/sync/keyStore.test.ts
```

**Step 4:** Manual end-to-end against a real Convex dev deployment (only
if running locally):

```bash
npx convex dev --deployment dev &
# Wait for sync
npm run web
# In the UI: sign in, create a transaction, observe sync_queue.payload is
# ciphertext. Then from a second window run:
npx convex run --deployment dev --inline-query '
  return await ctx.db.query("finance_transactions").first()
'
# The returned payload (or its wrapper) should be the envelope.
```

**Step 5:** Commit:

```bash
git add lib/sync/encryptionRoundtrip.test.ts
git commit -m "phase 3: task-16 — encryption roundtrip integration test"
```

## Files to create
- `lib/sync/encryptionRoundtrip.test.ts`

## Acceptance criteria
- The roundtrip test passes: enqueue → matches ciphertext on disk →
  push succeeds → cloud has ciphertext → pull decrypts to the
  original
- The standalone crypto and keyStore tests still pass
- `npx tsc --noEmit` passes

## Notes for agent
- If the `convexClient` mock receives `args.changes[*].payload` as an
  object instead of a string, the test fails. Make sure `enqueueWrite`
  stores strings only — it does. The Convex provider passes the
  payload through unchanged from `enqueueWrite` to `push`, so it must
  be a string.
- If `provider.pull(0)` returns 0 changes, the timestamp drift in the
  test might be the issue. The mock calls `Date.now()` for
  `serverTimestamp`, but the `pull` path picks
  `Math.max(...changes.map(c => c.clientTimestamp))`. As long as the
  `push` happened first, it works.
- A "Note for reviewers" line to add to the audit findings doc: the
  ciphertext format is `iv.ct.tag` base64, version-less. Adding a
  `v1.` prefix is a Phase 4 candidate.
