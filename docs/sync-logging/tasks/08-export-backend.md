# Task 08 — Export backend (NDJSON serializer + filters)

- Status: DONE
- Note: DONE — exportLogs.ts (exportSyncLogsToNdjson + listRecentSyncCycles) + tests; tsc/lint clean, 7/7 tests pass

## Goal

Build the pure backend that reads `sync_logs`, applies filters/caps, and serializes to
NDJSON with an `export_header` line. No UI yet.

## Preconditions

- Task 01 (DONE) — `syncLogs` table/Drizzle object.
- Task 03 (DONE) — `getServerClockOffsetMs()` and `clientId` access available.

## Context

- New file: `lib/sync/exportLogs.ts`.
- Drizzle query via `getDb()` (`lib/db/driver.ts`), `syncLogs` from `@/lib/db/schema`.
- Client id: reuse the same read as the logger (expose a helper from `lib/sync/logger.ts`,
  e.g. `getClientIdSync()`/`readClientId()` — if not exported, export it from logger.ts or
  read `sync_meta` directly here).
- App version: `Constants.expoConfig?.version` from `expo-constants` (read at export time).
- Clock offset: `getServerClockOffsetMs()` from logger.

Output format (plan §6): NDJSON — one JSON object per line. First line is a synthetic
`export_header` event:
`{"event":"export_header","exportedAt":<ms>,"clientId":<id>,"appVersion":<ver|null>,"filter":<label>,"totalLines":<n>,"clockOffsetMs":<ms|null>}`

API:

```ts
interface SyncLogExportOptions {
  since?: number          // epoch ms lower bound (default: 0 = all)
  errorsOnly?: boolean    // default false
  cycleId?: string        // optional filter
  maxLines?: number       // default 5000
}

export async function exportSyncLogsToNdjson(opts: SyncLogExportOptions): Promise<string>
export async function listRecentSyncCycles(limit?: number): Promise<RecentCycle[]>
```

`RecentCycle` = `{ cycleId, trigger, startedAt, outcome: 'ok'|'error', durationMs, errorCount }`,
derived by grouping `sync_logs` on `cycle_id` (cycle_start → trigger/startedAt; cycle_complete
→ durationMs; cycle_error → outcome/errorCount). This powers the in-app "recent cycles" list.

## Steps

1. Create `lib/sync/exportLogs.ts` implementing `exportSyncLogsToNdjson`:
   - Build a Drizzle `select` from `syncLogs`, ordered by `ts` ascending, applying
     `since`, `errorsOnly` (level in ['warn','error']), and `cycleId` filters.
   - Enforce `maxLines` (stop after N rows).
   - Prepend the `export_header` line; serialize each row as a flat JSON object
     (`{id, cycleId, ts, level, event, trigger, tableName, recordId, data, clientId, appVersion}`).
   - `totalLines` = number of data rows (exclude header).
2. Implement `listRecentSyncCycles` by selecting recent rows and grouping in JS (avoid complex SQL).
3. Create `lib/sync/exportLogs.test.ts` with an in-memory/mocked `getDb` returning a small
   fixture set; assert header line, ordering, errorsOnly filter, cap, and cycle grouping.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test -- --run lib/sync/exportLogs.test.ts` passes.
- `npm run lint` passes.
- `exportSyncLogsToNdjson` output is valid NDJSON (each line JSON.parseable; first line is `export_header`).
