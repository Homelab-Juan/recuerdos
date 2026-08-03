# Fix 29 — Phase 3 Encryption + Sync-Queue Pruning Verification (post-Fix 24–28)

**Verification-only entry.** No sync behavior was built or changed; no bug was
found. This confirms the Phase 3 encryption-at-rest + queue-pruning layer
(`lib/sync/queue.ts`, `lib/sync/crypto.ts`, `lib/sync/providers/ConvexSyncProvider.ts`,
`lib/sync/prune.ts`, `lib/sync/syncIdMap.ts`) holds under the write patterns
introduced by Fixes 24–28 (deferred multi-row batches, null-clearing updates,
the loan-delete cascade's all-or-nothing retry).

Per scope, nothing under `convex/sync/index.ts` (Fix 28) or the loan lifecycle
repositories (Fixes 25–27) was touched.

## What was checked, and why (tied to the Fix 24–28 patterns)

| # | Check | Motivating Fix 24–28 pattern |
| --- | --- | --- |
| 1 | `enqueueWrite` encryption is payload-shape-agnostic (no per-table/per-fix special casing) | Fixes 24–27 all funnel every write through `enqueueWrite`; a per-fix bypass would silently ship plaintext for a whole batch. |
| 2 | `deferPush: true` still encrypts at insert time (deferral is push-timing only) | Fix 24's 16-D pattern (`deferPush: true` on every enqueue + one manual `push()`), used throughout Fixes 25–27. |
| 3 | One manual `push()` decrypts and sends a full deferred batch regardless of size | Fix 27's delete cascade: up to 7 rows across 6 tables flushed by one `push()`. |
| 4 | Client-layer `{ field: null }` round-trips through `JSON.stringify → encrypt → decrypt → JSON.parse` | Fix 27 §3.1 `loanId: null`; Fix 26 §3 / Fix 28 §4.1 `nextReviewDate`-style clears. |
| 5 | `pruneSyncedQueue` targets only `sync_queue`, never `sync_id_map` | `sync_id_map` (Fix 24) is a new local table alongside `sync_queue`; task-17's pruning predates it and must not have leaked onto it. |
| 6 | `sync_id_map` growth profile (bounded vs unbounded) | Fix 24's write-back adds one row per accepted insert; needs a clear growth finding. |
| 7 | A batch that fails mid-flush stays encrypted at rest while `pending`, and a retry reuses the same encrypted row | Fix 27 §2's interruption-safety claim ("either every enqueue is pushed together, or every row stays pending and retries together"). |

## Results

### Check 1 — encryption is payload-agnostic: **CONFIRMED-FINE**
`enqueueWrite` (`lib/sync/queue.ts:18-57`) serializes the payload with
`JSON.stringify`, loads the key once, and encrypts the JSON string with
`payloadCrypto.encrypt` before insert. No table name, operation, or caller is
consulted — the only branch is the documented task-13 fallback ("key present →
encrypt; no key / encrypt throws → plaintext"). Every Fix 24–28 producer
(transaction create/update, loan cascade deletes, recurring deletes,
notification deletes) is a plain `enqueueWrite` call and gets identical
treatment.

### Check 2 — `deferPush` defers the `push()`, not the encryption: **CONFIRMED-FINE**
`lib/sync/queue.ts:50-52` gates only `getSyncEngine()?.push()`. The encryption
at lines 24-35 runs unconditionally before the insert. A `deferPush: true`
enqueue is therefore encrypted at insert time; deferral affects only when the
flush happens. Confirmed by reading the code, not the option name.

### Check 3 — one `push()` flushes a 6–7-row batch: **CONFIRMED-FINE**
`ConvexSyncProvider.push` (`ConvexSyncProvider.ts:21-70`) decrypts every
change's envelope (or parses plaintext JSON) and sends the whole array in one
`applyChanges` mutation. New test: a 7-row batch mirroring Fix 27's
`[rp, rp, amort, notif, tx-update, recurring, loan]` — all 7 rows individually
encrypted at insert (3-part envelope, no plaintext leak), one `push()` sends
all 7 with the correct decrypted payloads.

### Check 4 — null-clearing round-trip at the client layer: **CONFIRMED-FINE**
The client layer is not where the value is lost:

- `JSON.stringify({ loanId: null, … })` → `{"loanId":null}` — `null` survives;
  `undefined` fields are dropped by JSON semantics (unchanged; the repositories
  pass explicit `null` for clears).
- `crypto.ts` encrypts/decrypts the string content-agnostically — the envelope
  shape (`iv.ct.tag`) is identical regardless of payload content.
- New tests: (a) a pure-crypto test that `JSON.stringify → encrypt → decrypt →
  JSON.parse` preserves explicit nulls, including nested ones; (b) a roundtrip
  test asserting the push-time parsed payload has `loanId` as an **own property
  equal to `null`** (not undefined, not missing, not the string `"null"`), and
  the pull side keeps it too.
- The residual is precisely where Fix 27 §3.1 / Fix 26 §3 / Fix 28 §4.1 already
  documented it: `cleanPayload` in `convex/sync/index.ts:21-25` filters
  `v !== null` server-side. Because push decrypts client-side, the `null` does
  reach the server as an object field and is stripped there — so the "local
  device is correct" claim holds and is not smeared across the two layers.

### Check 5 — pruning never touches `sync_id_map`: **CONFIRMED-FINE**
`pruneSyncedQueue` (`lib/sync/prune.ts:15-43`) queries and deletes only
`syncQueue`, filtered on `status='synced' AND createdAt < cutoff`. It never
imports or references `syncIdMap`. New test (with a table-routed mock) seeds
deliberately-ancient `sync_id_map` rows alongside old synced queue rows; the
prune removes only the queue row and leaves every map row byte-identical.

### Check 6 — `sync_id_map` growth: **UNBOUNDED, APPEND-ONLY** (documented, not fixed here)
`recordIdMapping` (`lib/sync/syncIdMap.ts:59-72`) inserts with
`onConflictDoNothing({ target: clientUuid })` — idempotent, one row per distinct
client UUID ever created, and UUIDs are never reused so there is no duplication.
Nothing ever deletes from it: the SyncEngine write-back only inserts, and
`prune.ts` is scoped to `sync_queue`. Growth is therefore **monotonic and
unbounded**, proportional to the total number of entities ever created on the
device (not per-write amplified). For a personal-finance install this is
KBs/year, but there is **no pruning story**. Per the task scope this is logged
as a **new low-priority residual**, not fixed here. (Out-of-scope candidates,
should it ever matter: periodic GC of map entries whose target entity was
deleted, or pruning entries older than N days where the `convex_id` is no longer
referenced.)

### Check 7 — interruption safety at the encryption layer: **CONFIRMED-FINE**
`SyncEngine.doPush` (`SyncEngine.ts:273-404`) selects `status='pending'` rows,
reads their stored envelopes, and hands them to `provider.push`, which decrypts.
Encryption happens **only** in `enqueueWrite`; push never re-encrypts. New test:
a deferred 2-row batch whose first `push()` throws (network) keeps both rows
`pending` with byte-identical envelopes; a retry with the same changes
re-decrypts and sends both correctly. Fix 27 §2's atomicity claim therefore
holds at the encryption layer, not just the queue-status layer.

## Notable observation (documentation drift, not a bug)

Task-14's doc described `ConvexSyncProvider.push` as a ciphertext pass-through
(wire format stays encrypted). The shipped implementation
(`ConvexSyncProvider.ts:21-70`) instead **decrypts at push** and sends plaintext
objects to `applyChanges`; `pull` accepts both objects (legacy) and envelopes.
The system is self-consistent and the encryption-at-rest invariant (SQLite
`sync_queue.payload` is ciphertext) is unaffected. This drift is noted here for
posterity; changing it would be a wire-format change out of scope for a
verification pass.

## Tests added (confirmation tests — all green, no fail-before/pass-after)

| File | Test | Proves |
| --- | --- | --- |
| `lib/sync/encryptionRoundtrip.test.ts` | deferred 7-row cascade batch | every row encrypted at insert; one `push()` decrypts and sends all 7 |
| `lib/sync/encryptionRoundtrip.test.ts` | `{ loanId: null }` update | null survives push-time decrypt+parse and pull (own property, `null`) |
| `lib/sync/encryptionRoundtrip.test.ts` | failed mid-flush batch retry | rows stay encrypted at rest while `pending`; retry reuses identical envelopes |
| `lib/sync/crypto.test.ts` | JSON-with-nulls roundtrip | raw crypto layer preserves explicit nulls (incl. nested) |
| `lib/sync/prune.test.ts` | prune leaves `sync_id_map` untouched | prune deletes only old synced `sync_queue` rows |

## Validation

| Check | Result |
| --- | --- |
| `npm run test` | **1158 passed, 6 failed** — the 6 are exactly the documented stable baseline (`finance.loanMath` walker, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`). 1158 = 1153 (Fix 28 baseline) + 5 new tests. |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline**; zero in the touched files. |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass (no `_creationTime` timeField tables) |
| `npx convex codegen` | not required — no `convex/` file changed |

## Conclusion

All checks came back **CONFIRMED-FINE**; no bug was found and nothing was fixed.
The Phase 3 encryption-at-rest + 30-day `sync_queue` pruning layer holds against
every write pattern Fixes 24–28 introduced, and pruning has no interaction with
the new `sync_id_map`. This **closes out any remaining doubt about the
16 → 15 → 14 sequence's interaction with the encryption/pruning layer** with no
follow-up required. The single new residual surfaced — unbounded, append-only
growth of `sync_id_map` (Check 6) — is logged as a low-priority item and does
not need its own follow-up phase.
