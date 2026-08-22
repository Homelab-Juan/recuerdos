# Task 05 — Push-path logging (+ remove push console.logs)

- Status: DONE
- Note: DONE — doPush emits push_batch_start/push_result/push_rejected(+cap)/push_retry_limit_exceeded/idmap events via logSyncEvent; push [sync-debug] logs removed (13→5); tsc no new errors, tests stable, lint clean

## Goal

Instrument the push path (`doPush`) with structured events and remove the push-path
`[sync-debug]` console.logs in the same change.

## Preconditions

- Task 04 (DONE) — `runSyncCycle` wrapping is in place so `logSyncEvent` has a cycle id.

## Context

- File: `lib/sync/SyncEngine.ts`, method `doPush()` (lines ~276–407).
- Existing push-path console.logs to **remove** (replaced by logger; dev console mirror keeps visibility):
  `'sync: starting push'`, the `'push: pending change'` loop, `'push: result'`,
  `'push: row rejected'`, `'insertIdMap: row not found in pending for'`,
  `'insertIdMap: attempting update'`, `'insertIdMap: $client.runAsync NOT AVAILABLE'`,
  `'sync: push done'`.
- Events to emit (plan §4), using `logSyncEvent`:

| Site | Event | Level | data |
|---|---|---|---|
| after reading pending | `push_batch_start` | info | `{ count }` |
| after `provider.push` | `push_result` | info | `{ accepted, rejected }` |
| per rejected row (in the retry loop) | `push_rejected` | warn | `{ tableName, recordId, retryCount }` |
| when `newRetryCount >= RETRY_LIMIT` | `push_retry_limit_exceeded` | error | `{ tableName, recordId }` |
| `insertIdMap` row not found | `idmap_row_missing` | warn | `{ clientUuidPrefix, convexIdPrefix }` |
| `$client.runAsync` unavailable (convexId not updated) | `idmap_write_failed` | error | `{ tableName, clientUuidPrefix, convexIdPrefix }` |

- **PII rule:** never log `payload` contents. Log `payloadKeys` (for plaintext objects) at
  most — but prefer counts/ids. For `push_batch_start` you may include `payloadKeys` summary;
  do not include values.
- **Cap rule:** `push_rejected` is per-record; if >50 rows are rejected, stop emitting
  individual rows and emit one `push_rejected_aggregate` (info) with `{ count }`.
- Truncate ids to a prefix (e.g. first 8 chars) when logging `recordId`/uuid/convexId.

## Steps

1. In `doPush()`, replace each console.log site with the corresponding `logSyncEvent` call.
2. Add the cap + truncation helpers (small local functions, e.g. a `shortId()`).
3. Keep the existing behavior identical — only logging changes; do not alter control flow.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test` shows no new stable failures.
- `npm run lint` passes.
- `grep -c "sync-debug" lib/sync/SyncEngine.ts` has decreased further (push logs gone).
- No `payload` values appear in any `logSyncEvent` call in `doPush` (spot-check source).
