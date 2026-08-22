# Task 07 — Provider-internals logging (ConvexSyncProvider)

- Status: DONE
- Note: DONE — push/pull/subscribe console.logs replaced with logSyncEvent, no new tsc/test/lint failures

## Goal

Instrument `ConvexSyncProvider` with structured events for the crypto/watermark paths
and remove its `[sync-debug]`/`[sync]` console.logs.

## Preconditions

- Task 03 (DONE) — `logSyncEvent` available.
- Task 04 (DONE) — cycle wrapping active so provider events carry a cycle id when called
  from `push()`/`pull()`.

## Context

- File: `lib/sync/providers/ConvexSyncProvider.ts`.
- The provider is called inside `runSyncCycle` (push/pull), so ambient cycle id is set.
  Its `subscribe()` watermark callback fires outside a cycle — log with level `debug`/`info`
  and no cycle id (acceptable; it's a background signal, not cycle-scoped).
- Console logs to **remove** (replace with logger):
  - `push`: `'[sync] push: ciphertext but no key'`, `'[sync] push: decrypt failed'`,
    `'[sync] push: JSON parse failed'`.
  - `pull`: `'[sync] pull: ciphertext row received but no key loaded'`,
    `'[sync] pull: decrypt failed'`, `'[sync] pull: unexpected payload shape'`.
  - `subscribe`: `'[sync-debug] watermark onUpdate fired'`.
- Events to emit (plan §4):

| Site | Event | Level | data |
|---|---|---|---|
| push ciphertext + no key | `ciphertext_no_key` | warn | `{ tableName, recordId, phase: 'push' }` |
| push decrypt failed | `payload_decrypt_failed` | warn | `{ tableName, recordId, phase: 'push' }` |
| pull ciphertext + no key | `ciphertext_no_key` | warn | `{ tableName, recordId, phase: 'pull' }` |
| pull decrypt failed | `payload_decrypt_failed` | warn | `{ tableName, recordId, phase: 'pull' }` |
| pull unexpected payload shape | `payload_shape_unexpected` | warn | `{ tableName, recordId }` |
| watermark onUpdate fired | `watermark_received` | debug | `{ changed, wsConnected }` |

- **PII rule:** no payload content — only tableName, recordId prefix, and phase.
- Note `subscribe` is not cycle-scoped: passing no trigger is fine.

## Steps

1. Replace each console.warn/log site with the corresponding `logSyncEvent`.
2. For `watermark_received`, use `level: 'debug'` (gated by the MMKV toggle; drop when off).
3. Remove the now-unused console lines.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test` shows no new stable failures.
- `npm run lint` passes.
- `grep -c "console.warn\|console.log" lib/sync/providers/ConvexSyncProvider.ts` === 0.
