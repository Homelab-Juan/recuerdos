# Task 14 — Encrypt in push / decrypt in pull (`ConvexSyncProvider`)

## Goal
`ConvexSyncProvider.push()` and `ConvexSyncProvider.pull()` become the
crypto boundary. Push wraps each payload with `payloadCrypto.encrypt`
before sending to Convex. Pull unwraps each payload returned by Convex.

On the wire (and in the cloud replica), payload stays ciphertext. Convex
treats it as opaque `v.any()`.

## Context
- Convex currently receives plain JSON via `api["sync/index"].applyChanges`.
  We switch to ciphertext envelopes. The mutation's validator
  (`v.any()` for `payload`) does not need a schema change — Convex just
  stores whatever bytes we send. Stored ciphertext has the `iv.ct.tag`
  shape.
- `getChangesSince` returns the same ciphertext the server received
  during push. The provider unwraps it before handing `RemoteRecord[]`
  to `SyncEngine`. Downstream code (`applyPulledRecords`) is unaware.

## Invariants
- The Phase 1 invariant "SyncEngine never imports from convex/" is
  preserved. Decryption lives in `ConvexSyncProvider.pull()`, which is
  the **only** layer that talks to `convex/react`.
- A pre-Phase-3 plaintext row in `sync_queue` (legacy) is passed
  through to Convex unchanged. Convex cannot validate `payload`, so
  ciphertext/plaintext discrimination is the client's responsibility.
- Encryption **is keyed** by the user's encryption key. If the key is
  missing, `push` refuses to encrypt and surfaces a logged warning;
  pending plaintext rows still flow without encryption so the queue
  cannot grow indefinitely.
- A `payload` whose envelope cannot be decrypted on the pull side is
  dropped with a warning. This is the recovery path for a wiped /
  rotated key.

## Steps

**Step 1:** Edit `lib/sync/providers/ConvexSyncProvider.ts`. Replace the
class body with the encrypted equivalent:

```typescript
import { convexClient } from '@/lib/convex/client';
import { api } from '@/convex/_generated/api';
import type {
  SyncProvider,
  SyncChange,
  SyncResult,
  PullResult,
} from '../SyncProvider';
import { payloadCrypto } from '../crypto';
import { loadEncryptionKey } from '../keyStore';

/**
 * Returns true when `s` looks like an AES-256-GCM envelope
 * (`iv.ct.tag`), as produced by `payloadCrypto.encrypt`. Heuristic only.
 */
function isEnvelope(s: string): boolean {
  if (typeof s !== 'string') return false;
  const parts = s.split('.');
  if (parts.length !== 3) return false;
  // All three parts must decode as base64. Quick check: the chars are
  // in the base64 alphabet (including padding).
  return parts.every((p) => /^[A-Za-z0-9+/=]+$/.test(p));
}

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<SyncResult> {
    // `changes[*].payload` is already a string:
    //   - Phase 3+ rows are ciphertext envelopes produced by enqueueWrite
    //     (lib/sync/queue.ts).
    //   - Legacy pre-Phase-3 rows are plaintext JSON.
    // We pass changes through unchanged so the wire format and the
    // cloud replica are both opaque ciphertext for any row encrypted
    // post-Phase-3. No re-encryption happens here; encryption lives at
    // the write boundary.
    const result = await convexClient.mutation(
      api['sync/index'].applyChanges,
      { changes },
    );

    return {
      pushed: result.accepted.length,
      pulled: 0,
      conflicts: result.rejected.length,
    };
  }

  async pull(since: number, cursor?: string): Promise<PullResult> {
    const result = await convexClient.action(api['sync/index'].getChangesSince, {
      since,
      cursor: cursor ?? null,
      batchSize: 200,
    });

    const keyB64 = await loadEncryptionKey();

    const changes: SyncChange[] = [];
    for (const r of result.results) {
      let payload: Record<string, unknown>;
      const raw = r.payload;

      if (typeof raw === 'string' && isEnvelope(raw)) {
        if (!keyB64) {
          // No key — skip this row entirely, do not apply.
          console.warn(
            '[sync] pull: ciphertext row received but no key loaded; skipping',
            { tableName: r.tableName, recordId: r.convexId },
          );
          continue;
        }
        try {
          const plaintext = await payloadCrypto.decrypt(keyB64, raw);
          payload = JSON.parse(plaintext);
        } catch (err) {
          console.warn(
            '[sync] pull: decrypt failed; skipping row',
            { tableName: r.tableName, recordId: r.convexId, err: String(err) },
          );
          continue;
        }
      } else if (typeof raw === 'object' && raw !== null) {
        // Legacy plaintext payload from pre-Phase-3 cloud data.
        payload = raw as Record<string, unknown>;
      } else {
        console.warn(
          '[sync] pull: unexpected payload shape; skipping',
          { tableName: r.tableName, recordId: r.convexId },
        );
        continue;
      }

      changes.push({
        tableName: r.tableName,
        recordId: r.convexId,
        operation: 'insert' as const,
        payload,
        clientId: '',
        clientTimestamp: r.serverTimestamp,
      });
    }

    const timestamp = changes.length > 0
      ? Math.max(...changes.map((c) => c.clientTimestamp))
      : Date.now();
    return { changes, timestamp, cursor: result.cursor, hasMore: result.hasMore };
  }

  subscribe(_callback: (changes: SyncChange[]) => void): () => void {
    return () => {};
  }

  async authenticate(_token: string): Promise<void> {
    return Promise.resolve();
  }

  isOnline(): boolean {
    return convexClient.connectionState().isWebSocketConnected;
  }
}
```

The push path **does not re-encrypt**; encryption already happened on
`enqueueWrite`. Re-encrypting on push would mean parsing the JSON back
out and re-stringifying, which is wasted work. We only need pull-time
decryption. Push is unchanged apart from a comment.

**Step 2:** Verify TypeScript compiles:

```bash
npx tsc --noEmit
```

Expected: zero errors. (`result.results` payload type is `v.any()`, so
`typeof raw` narrowing is fine.)

**Step 3:** Verify behaviour-manual end-to-end:

1. Sign in. The key is derived (Task 15) on first auth.
2. Create a finance account. `enqueueWrite` encrypts before insert.
3. The push from `SyncEngine.push` sends the encrypted row to Convex.
4. From a second device with the same credentials, sign in. The key is
   derived again (deterministic PKDF2, same salt). The restore pulls
   the row, decrypts it, applies it to local tables.
5. Verify with `npm run dev` and a query like
   `npx convex run --deployment dev --inline-query
    'return await ctx.db.query("finance_accounts").first()'`
   (the returned object should show `"payload":<envelope>` — wait,
   actually Convex stores the WHOLE row, not a nested envelope. The
   "payload" field on the Convex-side row is the full JSON the client
   sent. Confirm the cell content matches what the client inserted
   into `sync_queue`.)

**Step 4:** Commit:

```bash
git add lib/sync/providers/ConvexSyncProvider.ts
git commit -m "phase 3: task-14 — ConvexSyncProvider: pull-side decrypt, push pass-through"
```

## Files to modify
- `lib/sync/providers/ConvexSyncProvider.ts` — decrypt on pull, leave
  push pass-through

## Acceptance criteria
- Sent ciphertext roundtrips through Convex and arrives back identical
  (round-trip stabilty). `payloadCrypto.decrypt` reproduces exactly the
  original JSON.
- `isEnvelope` correctly distinguishes AES-GCM envelopes from plaintext
  JSON (`'foo'.split('.').length === 1`, not 3)
- Legacy plaintext rows pulled from Convex pre-Phase-3 still apply
- Rows pulled with a missing or wrong key are dropped (with a console
  warning) rather than crashing the entire pull
- `npx tsc --noEmit` passes

## Notes for agent
- **`isEnvelope` is heuristic.** Real validation happens at decrypt
  time. We need a lightweight check to decide whether to attempt
  decryption at all. The current implementation requires:
  - 3 dot-separated parts
  - each part matches `[A-Za-z0-9+/=]+` (base64 alphabet, including padding)
- If a future migration switches to libsodium or AES-GCM-SIV, the
  envelope shape can change — guard with a version prefix
  (`v1.iv.ct.tag`) to keep forward compatibility. For Phase 3, the
  unqualified envelope is fine.
- Do NOT delete the `isEnvelope` heuristic even if it feels redundant —
  mid-Phase-3 deployments may have BOTH plaintext (legacy) and ciphertext
  rows in the cloud at the same time.
