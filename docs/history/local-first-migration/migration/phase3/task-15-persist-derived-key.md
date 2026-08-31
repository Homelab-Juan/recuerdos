# Task 15 — Persist derived encryption key + load on auth

## Goal
Implement the full encryption-key lifecycle with **cross-device
encryption**:

- On first sign-in, generate a random 16-byte salt in Convex and store
  it on the user document (`users.syncEncryptionSalt`).
- Derive an AES-256 key from `(convexUserId, convexSalt)` via
  PBKDF2-SHA256 (100 000 iterations) and cache the derived key in
  `expo-secure-store`.
- On every subsequent session, fetch the salt from Convex (cheap
  query, runs once at mount), re-derive (or use the cached SecureStore
  value), and proceed.
- On sign-out, clear the cached key from SecureStore. The salt stays
  on Convex so the next sign-in derives the same key.

Because salt is stored **in Convex, bound to the user record**, all
devices for the same user derive the **identical** key — restoring on
a new device decrypts legacy ciphertext (Block C).

## Context

> **Security model (Phase 3):** this is encryption-at-rest, **not**
> end-to-end encryption. The passphrase is the Convex `userId` (a
> stable identifier, not a user-known secret). Protection level: cloud
> storage exposure, DB dumps, casual server access. Does **NOT**
> protect against an attacker who has both the Convex `userId` AND
> read access to the salt field. **E2E encryption with a user-supplied
> passphrase is a Phase 4+ candidate** — see the *Known limitations*
> section.

- `expo-secure-store` is already a project dep (used by `mmkv.ts` and
  the sync engine tests).
- `convex/users.ts` already has the `users` table and a `getViewer`
  query. Today, no migration is needed for the new field — `users` is
  already a Convex-managed document collection (Convex Auth creates the
  doc on first OAuth round-trip). The new field is optional and
  populated lazily.
- `convex-test` and the existing test driver both support mocking the
  Convex client's `mutation`/`query`.

## Invariants
- `expo-secure-store` key namespace for sync use only:
  - `syncEncryptionKeyB64`
- The salt is stored **only on Convex**, never in local SQLite
  (`sync_meta`). A fresh install on a new device hits Convex once
  during key derivation. No migration needed.
- The derived key only changes if the **Convex salt** changes. Salt
  rotation is out of scope for Phase 3 but the query path
  (`getSyncSalt` → `ensureSyncSalt`) already enables it.
- `clearEncryptionKey()` removes only the cached SecureStore value.
  The Convex salt remains — by design, so the next sign-in derives
  the same key.
- The Convex client passed to `ensureEncryptionKeyForUser` must be the
  same instance the auth flow uses. Use the shared `convexClient`
  from `@/lib/convex/client`.

## Steps

**Step 1:** Edit `convex/users.ts` to add the salt field, mutation,
and query. Three additions:

```typescript
// At the top of convex/users.ts, alongside the existing imports:
import { ConvexError, v } from "convex/values";

// Add to the existing `users` table schema by re-declaring a thin
// typed accessor. Convex allows fields to be added lazily — the
// existing table keeps working; existing rows simply lack the field
// until they hit `ensureSyncSalt`.
//
// New query: returns the authenticated user's salt (or null).
export const getSyncSalt = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    return (user as { syncEncryptionSalt?: string }).syncEncryptionSalt ?? null;
  },
});

// New mutation: get-or-create the salt for the authenticated user.
export const ensureSyncSalt = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError({ code: "not_found" });

    const existing = (user as { syncEncryptionSalt?: string }).syncEncryptionSalt;
    if (existing) return existing as string;

    // Convex runs Node 20+: `crypto` is the global WebCrypto API.
    // `crypto.getRandomValues` is available globally in the Convex
    // backend runtime. `Buffer` is also global.
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const salt = Buffer.from(bytes).toString("base64");

    await ctx.db.patch(userId, { syncEncryptionSalt: salt });
    return salt;
  },
});
```

> **Do NOT use `@convex-dev/auth/server`'s `crypto` import.** Compare
> with Task 12 (which uses `react-native-quick-crypto` on the client
> device). The Convex backend Node runtime has the global `crypto`
> (WebCrypto API) — `crypto.getRandomValues` is the right call here.

**Step 2:** Replace `lib/sync/keyStore.ts` with the full lifecycle. The
new keyStore fetches the salt from Convex; it no longer reads/writes
`sync_meta` for salt:

```typescript
import * as SecureStore from 'expo-secure-store';
import { payloadCrypto } from './crypto';
import { convexClient } from '@/lib/convex/client';
import { api } from '@/convex/_generated/api';
import type { ConvexReactClient } from 'convex/react';

const SECURE_KEY = 'syncEncryptionKeyB64';

let inMemoryKey: string | null = null;
let inMemoryUserId: string | null = null;

/**
 * Convenience wrapper that uses the shared Convex client.
 * `useSyncEngine` calls this directly.
 */
export async function ensureEncryptionKeyForUser(
  userId: string,
  convex?: ConvexReactClient,
): Promise<string> {
  const client = convex ?? convexClient;

  // If the cached key belongs to the same user, reuse it.
  if (inMemoryKey && inMemoryUserId === userId) {
    return inMemoryKey;
  }

  // Always fetch fresh salt from Convex first; SecureStore only stores
  // the derived key, not the salt.
  const salt = await client.mutation(api['users'].ensureSyncSalt, {});

  const existing = await SecureStore.getItemAsync(SECURE_KEY).catch(() => null);
  if (existing && inMemoryUserId === userId) {
    inMemoryKey = existing;
    return existing;
  }

  const derived = await payloadCrypto.deriveKey(userId, salt);
  await SecureStore.setItemAsync(SECURE_KEY, derived).catch(() => {
    // best-effort — failure here just means the next mount re-derives
  });
  inMemoryKey = derived;
  inMemoryUserId = userId;
  return derived;
}

/**
 * Returns the in-memory cached key, falling back to SecureStore read.
 * Returns null when the user is signed out or no key has ever been
 * derived.
 */
export async function loadEncryptionKey(): Promise<string | null> {
  if (inMemoryKey) return inMemoryKey;
  try {
    const k = await SecureStore.getItemAsync(SECURE_KEY);
    inMemoryKey = k ?? null;
    return inMemoryKey;
  } catch {
    return null;
  }
}

export async function clearEncryptionKey(): Promise<void> {
  inMemoryKey = null;
  inMemoryUserId = null;
  try {
    await SecureStore.deleteItemAsync(SECURE_KEY);
  } catch {
    // best-effort cleanup
  }
}
```

Notes:
- The salt is fetched from Convex on **every** call. The cost is one
  small query; we keep no local copy.
- `SecureStore.deleteItemAsync` happens on sign-out. The Convex salt
  stays — that's the cross-device contract.
- The function accepts an optional `ConvexReactClient` so tests can
  inject a mock. The default is the shared `convexClient`.

**Step 3:** Update `lib/sync/useSyncEngine.ts` to pass `convexClient`
and call `ensureEncryptionKeyForUser`:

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

      subRef.current = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return;
        void pruneSyncedQueue().catch(() => {});
        void engine.sync();
      });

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

**Step 4:** Update `useSignOut` in `lib/auth/useSignOut.ts` — call
`clearEncryptionKey` on sign-out (unchanged from previous revision):

```typescript
import { useAuthActions } from '@convex-dev/auth/react';
import { clearAll, clearConvexCache } from '@/lib/mmkv';
import { clearEncryptionKey } from '@/lib/sync/keyStore';

export interface SignOutHandle {
  signOut(): Promise<void>;
}

export function useSignOut(): SignOutHandle {
  const { signOut: rawSignOut } = useAuthActions();

  const signOut = async (): Promise<void> => {
    try {
      await rawSignOut();
    } finally {
      clearConvexCache();
      clearAll();
      await clearEncryptionKey();
    }
  };

  return { signOut };
}
```

The order matters: clear Convex session first, then caches, then
SecureStore-cached encryption key. The Convex **salt** is NOT cleared
— by design, so the next sign-in derives the same key.

**Step 5:** Add a unit test for the salt lifecycle. Mock the Convex
client to return a fixed salt:

```typescript
// lib/sync/keyStore.test.ts
import { describe, expect, it, beforeEach, vi } from 'vitest'

const MOCK_SALT = 'AAECAwQFBgcICQoLDA0ODw=='

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}))

const ensureSyncSalt = vi.fn(async () => MOCK_SALT)
const getSyncSalt = vi.fn(async () => MOCK_SALT)

vi.mock('@/convex/_generated/api', () => ({
  api: {
    users: {
      ensureSyncSalt,
      getSyncSalt,
    },
  },
}))

vi.mock('@/lib/convex/client', () => ({
  convexClient: {
    mutation: vi.fn(async (fn: any) => fn._def.handlerName === 'ensureSyncSalt'
      ? ensureSyncSalt()
      : null),
    query: vi.fn(async (fn: any) => fn._def.handlerName === 'getSyncSalt'
      ? getSyncSalt()
      : null),
  },
}))

import { clearEncryptionKey, ensureEncryptionKeyForUser, loadEncryptionKey } from './keyStore'

describe('keyStore', () => {
  beforeEach(async () => {
    ensureSyncSalt.mockClear()
    getSyncSalt.mockClear()
    await clearEncryptionKey()
  })

  it('derives + caches a key', async () => {
    const key = await ensureEncryptionKeyForUser('user_a')
    expect(key.length).toBeGreaterThan(0)
    const cached = await loadEncryptionKey()
    expect(cached).toBe(key)
    expect(ensureSyncSalt).toHaveBeenCalledTimes(1)
  })

  it('produces the same key for the same userId across calls', async () => {
    const k1 = await ensureEncryptionKeyForUser('user_a')
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_a')
    expect(k1).toBe(k2)
  })

  it('produces different keys for different userIds', async () => {
    const k1 = await ensureEncryptionKeyForUser('user_a')
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_b')
    expect(k1).not.toBe(k2)
  })

  it('a second device with the same userId derives the identical key', async () => {
    // Both calls represent a different install (SecureStore is mocked to
    // return null). Because the salt comes from Convex (mocked identically),
    // the derived key matches.
    const k1 = await ensureEncryptionKeyForUser('user_a')
    // Simulate new device: full clear, no SecureStore cache.
    await clearEncryptionKey()
    const k2 = await ensureEncryptionKeyForUser('user_a')
    expect(k1).toBe(k2)
  })
})
```

> **Mock note.** The mock for `convexClient.mutation`/`query` uses a
> tiny handler dispatch on `fn._def.handlerName`. If the project's
> generated API uses a different shape (e.g. `api.users.ensureSyncSalt`
> is a FunctionReference without `_def.handlerName` visible at runtime),
> switch the dispatch to a path-based check like
> `fn === api.users.ensureSyncSalt`.

Run:

```bash
npm run test -- --run lib/sync/keyStore.test.ts
```

**Step 6:** Typecheck:

```bash
npx tsc --noEmit
```

**Step 7:** Manual verification:

- Fresh install on device A: sign in. Convex creates a salt, returns
  it; SecureStore caches the derived key. Create a transaction (Task
  13 encrypts it). Push to Convex (Task 14).
- Inspect the Convex `users` row for that account: the
  `syncEncryptionSalt` field is now populated (base64 string).
- Reinstall on device B (clear local storage + SecureStore). Sign in
  with the same account. `ensureEncryptionKeyForUser` calls
  `ensureSyncSalt`, which returns the existing salt, then derives the
  same key. Block C's restore pulls encrypted transactions and
  decrypts them with this key.

**Step 8:** Commit:

```bash
git add convex/users.ts \
        lib/sync/keyStore.ts lib/auth/useSignOut.ts \
        lib/sync/useSyncEngine.ts lib/sync/keyStore.test.ts
git commit -m "phase 3: task-15 — cross-device encryption key lifecycle (Convex-stored salt)"
```

## Files to modify
- `convex/users.ts` — add `syncEncryptionSalt` access via
  `getSyncSalt` query + `ensureSyncSalt` mutation
- `lib/sync/keyStore.ts` — fetch salt from Convex; cache derived key
  in SecureStore
- `lib/auth/useSignOut.ts` — call `clearEncryptionKey` on sign-out
- `lib/sync/useSyncEngine.ts` — pass `convexClient` to
  `ensureEncryptionKeyForUser`

## Files to create
- `lib/sync/keyStore.test.ts` — four unit tests (incl. cross-device)

## Acceptance criteria
- After sign-in, the derived encryption key is cached in
  `expo-secure-store` and the salt is on the Convex `users` row
- After sign-out, SecureStore no longer holds the cached key; the
  Convex salt remains on the user document
- The same `userId` + same Convex salt deterministically derive the
  same key
- **A second device with the same userId derives the identical key
  (same salt from Convex)**
- 4 unit tests pass (incl. cross-device identical-key)
- `npx tsc --noEmit` passes

## Known limitations (Phase 3)

- **E2E encryption requires a user-known passphrase — deferred to
  Phase 4.** Phase 3 protects against cloud storage exposure with a
  passphrase derived from a stable identifier (Convex `userId`). An
  attacker who has both `userId` and read access to the Convex
  `syncEncryptionSalt` field can derive the key and decrypt all
  payloads. For an E2E model, prompt the user for a passphrase on
  sign-in and derive `(userPassphrase, salt)` instead — recorded as
  a Phase 4+ candidate.
- Salt rotation is not exposed in Phase 3. The
  `getSyncSalt`/`ensureSyncSalt` plumbing already supports it; an
  explicit "rotate salt" mutation + key cache invalidation is a
  Phase 4 task.

## Notes for agent
- `convexClient` is a `ConvexReactClient`. Treat it as injected where
  the public function signature accepts it, default to the shared
  instance. Tests rely on the injection seam.
- The Convex `users` table schema is implicit in `@convex-dev/auth`.
  The new field (`syncEncryptionSalt`) is **optional** in the table
  schema (existing rows have no value until they hit
  `ensureSyncSalt`). Convex tolerates optional fields added lazily.
- SecureStore's web behaviour is platform-dependent. The
  `try/catch` around `setItemAsync` keeps the flow working even when
  SecureStore is unavailable on web dev mode — the next mount
  re-derives the key. Same fallback contract as Phase 2's `mmkv.ts`.
