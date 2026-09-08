# Task 06 — Pull-path logging (+ persist clock offset, remove pull console.logs)

- Status: DONE
- Note: DONE — pull emits pull_page_fetched/pull_empty_page_retry/cursor_advance_skipped; apply emits apply_batch_start/unknown_table/apply_record_error(+50 cap+aggregate); serverClockOffsetMs persisted on non-empty pages; all SyncEngine [sync-debug] logs removed; cursor/pagination/deletedAt tests updated for logger writes; tsc no new errors, tests at baseline, lint clean

## Goal

Instrument the pull path (`pull()` + `applyPulledRecords()`) with structured events,
persist the server-clock offset, and remove the pull-path `[sync-debug]` console.logs.

## Preconditions

- Task 04 (DONE) — cycle wrapping in place.
- Task 03 (DONE) — `getServerClockOffsetMs()` exists and reads `sync_meta` key `serverClockOffsetMs`.

## Context

- File: `lib/sync/SyncEngine.ts`, methods `pull()` (~409–510) and `applyPulledRecords()` (~512–642).
- Pull-path console.logs to **remove**: `'pull: starting'`, `'pull: got page'`,
  `'pull: bumping writeCount'`, `'pull: no changes pulled'`, `'applyPulledRecords: applying'`,
  and the `console.warn('[sync] unknown table: …')`.
- Events to emit (plan §4):

| Site | Event | Level | data |
|---|---|---|---|
| start of `pull()` | `pull_page_fetched` | info | `{ changes, hasMore, cursorPrefix, timestamp }` (per page) |
| the empty-page retry branch (`result.changes.length === 0 && result.timestamp >= storedSince`) | `pull_empty_page_retry` | info | `{ storedSince, timestamp }` |
| when an ordinary empty page does **not** advance the cursor | `cursor_advance_skipped` | info | `{ storedSince, timestamp }` |
| start of `applyPulledRecords` | `apply_batch_start` | info | `{ count, tables }` (distinct table names) |
| catch in `applyPulledRecords` loop (wrap the per-record upsert) | `apply_record_error` | error | `{ tableName, recordId, op, message }` — capped at 50, then `apply_record_error_aggregate` |
| `TABLE_MAP[change.tableName]` missing | `unknown_table` | warn | `{ tableName }` |

- **Clock offset persistence:** after a successful `provider.pull` where
  `result.changes.length > 0` (i.e. `result.timestamp` is server-derived), compute
  `offset = result.timestamp - Date.now()` and write to `sync_meta` key `serverClockOffsetMs`
  (insert or update, mirroring how `lastPulledAt` is written). Do **not** overwrite on
  empty/ciphertext-rewind pages where timestamp is local.
- **Cap rule:** `apply_record_error` per-record, cap 50/cycle then aggregate.
- **PII rule:** log `op` (insert/update/delete), tableName, recordId prefix, and a sanitized
  error message only — never payload values.

## Steps

1. In `pull()`, replace console.logs with `pull_page_fetched` / `pull_empty_page_retry` /
   `cursor_advance_skipped` events, and add the clock-offset write after a non-empty page.
2. In `applyPulledRecords()`, replace console.logs with `apply_batch_start` / `unknown_table`,
   and wrap the per-record apply in try/catch emitting `apply_record_error` (with cap).
3. Remove the now-unused console.log lines (also the `'[sync] pull failed'` catch log →
   emit `cycle_error`? No — that's already handled by `runSyncCycle` in task 04; here just
   delete the redundant console.error and let the throw propagate).

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test` shows no new stable failures.
- `npm run lint` passes.
- `grep -c "sync-debug" lib/sync/SyncEngine.ts` === 0 (all SyncEngine debug logs now gone).
- `serverClockOffsetMs` is written to `sync_meta` only on non-empty pull pages (verify source).
