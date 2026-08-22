# Task 12 — Cap provider crypto warn events (HIGHEST PRIORITY)

- Status: DONE
- Note: DONE — per-pull warn cap (≤50 rows + 1 warn aggregate/event) wired in ConvexSyncProvider.pull; ConvexSyncProvider.cap.test.ts 2/2 pass

## Goal

Apply the per-record log cap rule to `ConvexSyncProvider`'s crypto-skip events:
emit at most 50 individual `ciphertext_no_key` / `payload_decrypt_failed` warn
rows per pull call, then exactly one aggregated row per event type. This closes
the worst open gap from the verification pass.

> **Priority: this is the highest-priority follow-up task.** A device whose
> encryption key is missing (lost key, restore gone wrong) emits **one warn row
> per skipped ciphertext row** on every pull — the pull batch size is 200
> rows/page — which floods the 500-row warn/error retention tier and evicts
> older genuine errors via the oldest-first cap prune. If you can only do one
> of tasks 11-14, do this one.

## Preconditions

- 01-10 (DONE)

## Context

- File: `lib/sync/providers/ConvexSyncProvider.ts`, method `pull()` (~96-183).
- Two per-row warn sites currently have **no cap**:
  - `ciphertext_no_key` — envelope payload received but no key loaded
    (`lib/sync/providers/ConvexSyncProvider.ts:118-124`).
  - `payload_decrypt_failed` — decrypt threw
    (`lib/sync/providers/ConvexSyncProvider.ts:135-141`).
- **Template to copy (do not invent a new pattern):** `SyncEngine.ts` already
  implements the cap rule twice. `push_rejected` uses a `rejectedLogCount`
  counter (`lib/sync/SyncEngine.ts:351,363-373`) with
  `const PER_RECORD_LOG_CAP = 50` (`lib/sync/SyncEngine.ts:73`), then emits one
  `push_rejected_aggregate` after the loop when the counter exceeded the cap
  (`lib/sync/SyncEngine.ts:405-411`). `apply_record_error` does the same with
  `applyErrorCount` (`lib/sync/SyncEngine.ts:607,741-750,754-760`).
  Mechanics: increment counter → emit the individual row only while
  `counter <= PER_RECORD_LOG_CAP` → after the loop, if `counter > cap`, emit
  exactly one aggregate row with `data: { count }`.
- Decisions (do not re-derive):
  1. **Cap granularity is per `pull()` call** (per page), matching the per-batch
     granularity of the existing engine caps — do NOT add cross-page per-cycle
     state. A page holds at most 200 rows, so per-page capping already bounds a
     page to ≤50 individual rows + 1 aggregate, which resolves the flooding risk.
  2. **Two independent counters** — one for `ciphertext_no_key`, one for
     `payload_decrypt_failed` — each capped at 50 separately. This mirrors the
     engine's one-counter-per-event-series pattern.
  3. **Aggregate rows use level `warn`, not `info`.** This deliberately deviates
     from `push_rejected_aggregate` (info): a page full of undecryptable rows is
     a *systematic* condition (almost always a lost encryption key), not a
     transient conflict — it must stay visible in errors-only exports and the
     warn/error retention tier. Emitting it at `info` would make exactly the
     failure mode this task protects invisible again.
  4. **Do not touch the timestamp-rewind logic.** `skippedCiphertextCount` /
     `minSkippedTimestamp` (`ConvexSyncProvider.ts:106-107`) drive the cursor
     rewind (`ConvexSyncProvider.ts:174-181`) and must keep counting **all**
     skipped rows, not just the ones that got an individual log row.
- Aggregate event names: `ciphertext_no_key_aggregate` and
  `payload_decrypt_failed_aggregate`, each with `data: { count }`.
- PII rule (unchanged): individual rows keep `tableName`, `shortId(recordId)`
  prefix, and `phase` only — never payload contents. Aggregates carry `{ count }`.
- There is no existing provider test file (`lib/sync/providers/` contains only
  the implementation). Mocking precedents: `vi.mock('@/lib/convex/client', ...)`
  shapes in `lib/sync/encryptionRoundtrip.test.ts:23-27` and
  `lib/sync/keyStore.test.ts:28-32`; row capture via `setSyncLogSink` in
  `lib/sync/SyncEngine.errorPropagation.test.ts`.
- Fixture notes for the test: `isEnvelope` (`ConvexSyncProvider.ts:12-19`)
  requires a payload string of exactly 3 dot-separated base64 parts, e.g.
  `'aGVsbG8.aGVsbG8.aGVsbG8'`. Result rows have the shape
  `{ tableName, convexId, payload, operation, serverTimestamp }` and `pull()`
  reads `result.results`, `result.cursor`, `result.hasMore`.

## Steps

1. In `ConvexSyncProvider.ts`, add a local
   `const PER_RECORD_LOG_CAP = 50` (mirroring `SyncEngine.ts:73`) and two
   counters at the top of the results loop.
2. Gate both per-row `logSyncEvent` sites on their counter being
   `<= PER_RECORD_LOG_CAP`.
3. After the results loop, emit one aggregate row per event type whose counter
   exceeded the cap (`level: 'warn'`, `data: { count }`).
4. Create `lib/sync/providers/ConvexSyncProvider.cap.test.ts`:
   - `vi.mock('@/lib/convex/client')` with `convexClient.action` resolving
     `{ results: [...fixtures], cursor: null, hasMore: false }`.
   - `vi.mock('../keyStore')` with `loadEncryptionKey` resolving `null` for the
     no-key path; for the decrypt-failure path resolve a key string and
     `vi.mock('../crypto')` with `payloadCrypto.decrypt` rejecting.
   - Capture rows with `setSyncLogSink`.
   - Seed 60 envelope rows, no key: assert **exactly 50** `ciphertext_no_key`
     rows and **exactly 1** `ciphertext_no_key_aggregate` row whose parsed
     `data.count` is 60. Mirror the scenario for `payload_decrypt_failed`.
5. Sanity-check that the rewind still works: with skipped rows present,
   the returned `timestamp` still equals `minSkippedTimestamp - 1`.

## Acceptance criteria

- `npx tsc --noEmit` adds no new errors vs baseline; `npm run lint` passes.
- `npm run test -- --run lib/sync/providers/ConvexSyncProvider.cap.test.ts`
  passes, including the required proof: **more than 50 skipped rows in one pull
  produce ≤50 individual warn rows plus exactly one aggregate row per event
  type, with a `count` field.**
- `npm run test` shows no new stable failures vs baseline.
- `skippedCiphertextCount` / `minSkippedTimestamp` behavior is unchanged
  (rewind test above still holds).
- No `console.*` reintroduced in the provider; no payload values logged.
