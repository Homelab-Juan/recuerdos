# Task 12 — Encryption module + interface

## Goal
Introduce a self-contained `lib/sync/crypto.ts` module that owns key
derivation and payload encrypt/decrypt. The module is the only place that
talks to `expo-crypto` (or `react-native-quick-crypto`) directly, so
consumer code (queue, ConvexSyncProvider) only depends on the module's
typed interface.

## Context
Phase 3 encrypts sync payloads so that the cloud replica (Convex today,
possibly Turso in Phase 4) stores ciphertext. We need:

- A stable AES-256-GCM primitive.
- A key derived from a passphrase via PBKDF2 with a per-user salt.
- An authenticated encryption interface (encrypt → {iv, ciphertext,
  tag}; decrypt → original bytes).
- Provider abstraction: which crypto library to use (`expo-crypto` vs
  `react-native-quick-crypto`) must be a single dependency injection,
  not a hard-coded `import`.

Evaluate which library to use:
- `expo-crypto` — already a dependency (used for `randomUUID`,
  `getRandomBytes`). Does it expose PBKDF2? Check: `expo-crypto` ≥ 7.0
  does NOT expose PBKDF2. AES-GCM is also NOT exposed. So **no** —
  `expo-crypto` is insufficient.
- `react-native-quick-crypto` — fork of Node's `crypto` polyfill. Exposes
  `pbkdf2Sync`, `createCipheriv('aes-256-gcm', …)`. Works on Android,
  iOS, and web (WASM fallback).

Decision: use **`react-native-quick-crypto`**. It mirrors Node's
`crypto` API, which makes future key-rotation / SHA extensions trivial.

If `react-native-quick-crypto` is not yet a project dependency, install
it:

```bash
npm install react-native-quick-crypto
```

Verify package.json writes it under `dependencies`.

## Invariants
- Key derivation uses 100k PBKDF2-SHA256 iterations, salt 16 bytes,
  derived key 32 bytes (AES-256).
- IV per encryption is 12 bytes (recommended for GCM), random per call.
- Auth tag is 16 bytes (default GCM tag length).
- The module never logs the key, the plaintext, or the ciphertext.
- Storage of derived key material lives in `expo-secure-store` (Task 15).
  The crypto module itself is key-storage agnostic.
- The interface is provider-agnostic so a future change to libsodium or
  platform-native AES-GCM only swaps the implementation behind the same
  function signatures.

## Steps

**Step 1:** Add the dependency:

```bash
npm install react-native-quick-crypto
```

(If autolinking is required on iOS, the next `expo prebuild` will handle
it. No manual edits to native projects in Phase 3.)

**Step 2:** Create `lib/sync/crypto.ts`:

```typescript
import QuickCrypto from 'react-native-quick-crypto'

const PBKDF2_ITERATIONS = 100_000
const PBKDF2_KEYLEN = 32 // 32 bytes = AES-256
const PBKDF2_DIGEST = 'sha256'
const IV_BYTES = 12
const SALT_BYTES = 16

/**
 * Provider-agnostic payload-crypto interface. Implementation does not
 * leak the underlying library (today: react-native-quick-crypto).
 * Other implementations (libsodium, platform AES-GCM) plug in via the
 * same shape.
 */
export interface PayloadCrypto {
  /** Derive a 32-byte key from the user's secret + a per-user salt. */
  deriveKey(passphrase: string, saltB64: string): Promise<string>
  /** AES-256-GCM encrypt. Returns 'iv.ciphertext.tag' (base64 parts). */
  encrypt(keyB64: string, plaintext: string): Promise<string>
  /** AES-256-GCM decrypt. Inverse of `encrypt`. */
  decrypt(keyB64: string, envelope: string): Promise<string>
}

function randomBytes(n: number): Uint8Array {
  const arr = new Uint8Array(n)
  QuickCrypto.getRandomValues(arr)
  return arr
}

function toB64(bytes: Uint8Array): string {
  // Buffer is available globally via react-native-quick-crypto.
  return Buffer.from(bytes).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'))
}

function deriveKeyImpl(passphrase: string, saltB64: string): string {
  const salt = fromB64(saltB64)
  const key = QuickCrypto.pbkdf2Sync(
    Buffer.from(passphrase, 'utf-8'),
    Buffer.from(salt),
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  )
  return toB64(new Uint8Array(key))
}

function encryptImpl(keyB64: string, plaintext: string): string {
  const iv = randomBytes(IV_BYTES)
  const key = fromB64(keyB64)
  const cipher = QuickCrypto.createCipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv))
  const ct = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf-8')), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${toB64(iv)}.${toB64(new Uint8Array(ct))}.${toB64(new Uint8Array(tag))}`
}

function decryptImpl(keyB64: string, envelope: string): string {
  const [ivB64, ctB64, tagB64] = envelope.split('.')
  if (!ivB64 || !ctB64 || !tagB64) {
    throw new Error('crypto: malformed envelope')
  }
  const iv = fromB64(ivB64)
  const ct = fromB64(ctB64)
  const tag = fromB64(tagB64)
  const key = fromB64(keyB64)
  const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv))
  decipher.setAuthTag(Buffer.from(tag))
  const pt = Buffer.concat([decipher.update(Buffer.from(ct)), decipher.final()])
  return pt.toString('utf-8')
}

export const payloadCrypto: PayloadCrypto = {
  deriveKey: (passphrase, saltB64) => Promise.resolve(deriveKeyImpl(passphrase, saltB64)),
  encrypt: (keyB64, plaintext) => Promise.resolve(encryptImpl(keyB64, plaintext)),
  decrypt: (keyB64, envelope) => Promise.resolve(decryptImpl(keyB64, envelope)),
}

/** Generate a fresh per-user salt (base64-encoded). Called once on sign-up. */
export function generateSaltB64(): string {
  return toB64(randomBytes(SALT_BYTES))
}
```

**Step 3:** Add a barrel export in `lib/sync/index.ts`:

```typescript
export { payloadCrypto, generateSaltB64 } from './crypto'
export type { PayloadCrypto } from './crypto'
```

**Step 4:** Add a roundtrip test that does NOT depend on the network or
SQLite. Create `lib/sync/crypto.test.ts`:

```typescript
import { describe, expect, it } from 'vitest'
import { payloadCrypto, generateSaltB64 } from './crypto'

describe('payloadCrypto', () => {
  it('roundtrips plaintext', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    expect(ct).not.toContain('hello world')
    const pt = await payloadCrypto.decrypt(key, ct)
    expect(pt).toBe('hello world')
  })

  it('rejects tampered ciphertext', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    const [iv, ctb, tag] = ct.split('.')
    // Flip a bit in the ciphertext body.
    const buf = Buffer.from(ctb, 'base64')
    buf[0] = buf[0] ^ 0xff
    const tampered = `${iv}.${buf.toString('base64')}.${tag}`
    await expect(payloadCrypto.decrypt(key, tampered)).rejects.toThrow()
  })

  it('uses a fresh IV per encryption', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const a = await payloadCrypto.encrypt(key, 'same plaintext')
    const b = await payloadCrypto.encrypt(key, 'same plaintext')
    expect(a).not.toBe(b) // different IVs (and ciphertexts)
  })
})
```

**Step 5:** Typecheck + run the new test:

```bash
npx tsc --noEmit
npm run test -- --run lib/sync/crypto.test.ts
```

Expected: 3 passing tests.

**Step 6:** Commit:

```bash
git add lib/sync/crypto.ts lib/sync/crypto.test.ts lib/sync/index.ts package.json \
        package-lock.json
git commit -m "phase 3: task-12 — sync payload crypto (AES-256-GCM via react-native-quick-crypto)"
```

## Files to create
- `lib/sync/crypto.ts`
- `lib/sync/crypto.test.ts`

## Files to modify
- `lib/sync/index.ts` — re-export the new symbols
- `package.json`, `package-lock.json` — record the new dep

## Acceptance criteria
- A roundtrip test encrypts and decrypts the same plaintext
- A tampered ciphertext raises on decrypt
- Two encryptions of the same plaintext produce different ciphertexts
  (random IV)
- `npx tsc --noEmit` passes
- 3 unit tests pass

## Notes for agent
- `react-native-quick-crypto` autolinks on iOS. If a developer hits an
  iOS build error after `npm install`, run
  `cd ios && pod install` (when a native project exists). The project
  uses Expo prebuild, so a fresh `npx expo prebuild` produces a working
  native shell.
- Key rotation is out of scope. The interface does, however, leave a
  hook — `PayloadCrypto` can be reimplemented without changing call
  sites.
- Do NOT export the raw 32-byte key. The function returns a base64 string,
  which is safe to keep in JavaScript memory for the duration of a sync
  cycle but should not be persisted to MMKV.
