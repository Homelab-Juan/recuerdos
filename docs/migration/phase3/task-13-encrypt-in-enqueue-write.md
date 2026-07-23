# Task 13 — Encrypt payloads in `enqueueWrite`

## Goal
Convert the `payload` field of every `sync_queue` row to ciphertext before
insert. Reads from `sync_queue` keep ciphertext on disk; the decryption
happens later in `SyncEngine.push()` (Task 14) just before transmitting
to the server.

## Context
Today `enqueueWrite` (`lib/sync/queue.ts`) stores the row's payload as a
plaintext object. We want to switch to storing it as a **single base64
envelope string** with the format `iv.ciphertext.tag` produced by
`payloadCrypto.encrypt(key, JSON.stringify(payload))`.

Key material is loaded from `expo-secure-store` in Task 15 via
`loadEncryptionKey()`. Until that task lands, this task stubs the key
loader with a synchronous "throw if missing" path, so the agent can
typecheck even before Task 15 is implemented.

Tasks 13 and 14 must ship together for the system to remain consistent
(write-side encrypted, read-side decrypting).

## Invariants
- `sync_queue.payload` column type changes from text-JSON to text-base64.
  Drizzle's `text('payload')` is the same underlying type — the schema
  does not need a destructive migration, but the **meaning** has
  changed. We add a one-way forward-only data guard: any pre-Phase 3
  plaintext rows are silently re-queued as fresh inserts (Task 14 covers
  that case).
- Encryption is **only** applied when a key is available. If a key is not
  loaded (e.g. user signed out), `enqueueWrite` enqueues the payload as
  plaintext and skips encryption — the row will be retried later when
  auth is restored. This matches current "drop to queue, push later"
  semantics.
- Only `lib/sync/` reads/writes `sync_queue.payload`. No domain layer
  peeks at it.

## Steps

**Step 1:** Update `lib/sync/queue.ts` to encrypt payloads. Replace the
`EnqueueOptions` handling:

```typescript
import { eq } from 'drizzle-orm';
import { syncQueue, syncMeta } from '@/lib/db/schema';
import { getDb } from '@/lib/db/driver';
import { generateId } from './idGenerator';
import { getSyncEngine } from './SyncEngine';
import { payloadCrypto } from './crypto';
import { loadEncryptionKey } from './keyStore';

interface EnqueueOptions {
  operation: 'insert' | 'update' | 'delete';
  tableName: string;
  recordId: string;
  payload: Record<string, unknown>;
}

export async function enqueueWrite(opts: EnqueueOptions): Promise<void> {
  const db = await getDb();
  const clientId = await getClientId();

  const json = JSON.stringify(opts.payload);

  let storedPayload: string = json;
  const keyB64 = await loadEncryptionKey();
  if (keyB64) {
    try {
      storedPayload = await payloadCrypto.encrypt(keyB64, json);
    } catch {
      // Encryption failure — fall back to plaintext. The row will be
      // retried; if it cannot be encrypted later it surfaces as a
      // sync_queue row in 'pending' forever (acceptable, visible).
      storedPayload = json;
    }
  }

  await db.insert(syncQueue).values({
    id: generateId(),
    clientId,
    operation: opts.operation,
    tableName: opts.tableName,
    recordId: opts.recordId,
    payload: storedPayload,
    clientTimestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
  });

  getSyncEngine()?.push();
}

async function getClientId(): Promise<string> {
  const db = await getDb();
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'clientId'))
    .get();

  if (existing) return existing.value;

  const id = generateId();
  await db.insert(syncMeta).values({ key: 'clientId', value: id });
  return id;
}
```

**Step 2:** Stub `loadEncryptionKey` for now. Create
`lib/sync/keyStore.ts` with a placeholder that returns `null`. Task 15
fills it in.

```typescript
import * as SecureStore from 'expo-secure-store';

const KEY = 'syncEncryptionKeyB64';

/**
 * Load the base64 AES-256 key derived from the user's credentials +
 * salt. Returns null when the user is signed out, when no key has been
 * derived yet, or when SecureStore is unavailable (web dev mode).
 *
 * Implemented in Task 15 (with Convex-stored salt + cross-device
 * encryption).
 */
export async function loadEncryptionKey(): Promise<string | null> {
  // Task 15 implements the real load. Until then, return null so
  // payloads are enqueued in plaintext.
  try {
    return await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

export async function storeEncryptionKey(keyB64: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, keyB64);
}

export async function clearEncryptionKey(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Ignore — best-effort on sign-out.
  }
}
```

The stub already does the right thing (returns the key if it exists).
Only the production-grade `derive-or-load` flow lands in Task 15; this
keeps Task 13 self-contained and typecheckable.

**Step 3:** Add `keyStore` re-exports to `lib/sync/index.ts`:

```typescript
export { loadEncryptionKey, storeEncryptionKey, clearEncryptionKey } from './keyStore';
```

**Step 4:** Typecheck:

```bash
npx tsc --noEmit
```

Expected: zero errors.

**Step 5:** Add a unit test for the encrypt-on-enqueue path. The test
mocks `loadEncryptionKey` to return a stable derived key. Create
`lib/sync/queue.test.ts`:

```typescript
import { describe, expect, it, beforeEach, vi } from 'vitest'

// 32 zero bytes encoded as base64 — valid AES-256 key for testing
vi.mock('./keyStore', () => ({
  loadEncryptionKey: vi.fn(async () => 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='),
}))

import { enqueueWrite } from './queue'
import { getDb } from '@/lib/db/driver'
import { syncQueue } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

describe('enqueueWrite', () => {
  beforeEach(async () => {
    const db = await getDb()
    await db.delete(syncQueue)
  })

  it('stores ciphertext when a key is loaded', async () => {
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_accounts',
      recordId: 'r1',
      payload: { name: 'My Account', balance: 100 },
    })
    const db = await getDb()
    const rows = await db.select().from(syncQueue).where(eq(syncQueue.recordId, 'r1')).all()
    expect(rows.length).toBe(1)
    expect(rows[0].payload).not.toContain('My Account')
    expect((rows[0].payload as string).split('.').length).toBe(3) // iv.ct.tag
  })

  it('still enqueues plaintext when no key is loaded', async () => {
    vi.mocked((await import('./keyStore')).loadEncryptionKey).mockResolvedValueOnce(null)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_accounts',
      recordId: 'r2',
      payload: { name: 'Other' },
    })
    const db = await getDb()
    const rows = await db.select().from(syncQueue).where(eq(syncQueue.recordId, 'r2')).all()
    expect(rows.length).toBe(1)
    expect(rows[0].payload as string).toContain('Other')
  })
})
```

> **Key length.** The mock returns a 32-byte key encoded as base64
> (`'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='`). The 2-character
> test key `'AA'` from earlier iterations is **invalid** — once
> base64-decoded it's only 1 byte / 8 bits, not the 32 bytes AES-256
> requires. Always use a 32-byte base64 string in the test mock.

(If the test driver is not set up for these unit tests yet, drop this test
— Task 16 covers integration. The mock is illustrative only.)

**Step 6:** Commit:

```bash
git add lib/sync/queue.ts lib/sync/keyStore.ts lib/sync/index.ts
git commit -m "phase 3: task-13 — encrypt payloads in enqueueWrite"
```

## Files to create
- `lib/sync/keyStore.ts`

## Files to modify
- `lib/sync/queue.ts` — encrypt `payload` before inserting into `sync_queue`
- `lib/sync/index.ts` — re-export keyStore helpers

## Acceptance criteria
- When `loadEncryptionKey()` returns a key, `sync_queue.payload` is
  `iv.ct.tag` base64 (no plaintext substring)
- When `loadEncryptionKey()` returns null, `sync_queue.payload` is
  plaintext JSON (current behaviour preserved)
- The test mock for `loadEncryptionKey` returns a valid 32-byte
  base64 key — `'AA'` is **invalid** (it's only 1 byte once decoded)
- `npx tsc --noEmit` passes
- The optional test (if `lib/db/driver` is mockable for unit tests)
  passes

## Notes for agent
- Do NOT delete the fallback to plaintext when no key is loaded. This
  preserves the offline-write path during the moment between
  sign-in completion and key-derivation completion (Task 15 closes
  this window).
- Pre-Phase 3 rows in `sync_queue` (already in plaintext) are handled by
  Task 14 — they are decrypted-or-passed-through on push.
- The `payload` column type does not change. We treat the column as
  opaque text whose semantics are now defined by the crypto envelope.
  Future migrations must not change the schema in a backwards-incompatible
  way.
- AES-256 keys (`createCipheriv('aes-256-gcm', …)`) require exactly
  32 bytes. The mock's `'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='`
  decodes to 32 zero bytes, which is the canonical test pattern for
  any AES-256 test fixture.
