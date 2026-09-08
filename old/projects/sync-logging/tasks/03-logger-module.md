# Task 03 — Logger module (`lib/sync/logger.ts`)

- Status: DONE
- Note: DONE — logger.ts + logger.test.ts (8 tests pass); lint clean; tsc adds no new errors (37 pre-existing baseline); unchanged baseline test failures only

## Goal

Create the core logger: `logSyncEvent`, cycle-context helpers, verbosity gating,
fresh `app_version`, console mirror, and an injectable sink for tests. No engine
wiring yet — this is the standalone tool.

## Preconditions

- Task 01 (DONE) — `sync_logs` table + `syncLogs` Drizzle object.

## Context

- Write path: `logSyncEvent` inserts into `syncLogs` via `getDb()` (`lib/db/driver.ts`).
- ID: `generateId()` from `lib/sync/idGenerator.ts`.
- Device id: `clientId` stored in `sync_meta` (see `lib/sync/queue.ts:getClientId()`).
  The logger should read it lazily (once per process is fine) and cache it.
- App version: `Constants.expoConfig?.version` from `expo-constants` — **read fresh on
  every emit**, not cached (plan §2). Fall back to `null`.
- Clock offset: `getServerClockOffsetMs(): number | null` reads `sync_meta` key
  `serverClockOffsetMs` (persisted later by task 06). Return `null` if unset. Expose it
  so cycle_start (task 04) and export_header (task 08) can include it.
- Verbosity: MMKV (`lib/mmkv.ts`) key `sync.log.debugEnabled` (boolean, via `getItem`/`setItem`).
  Default off. `debug` entries dropped unless on.
- Console mirror: in dev (`__DEV__`) mirror persisted entries to `console` with `[sync-log]` prefix.

API surface (match this — tasks 04–10 depend on it):

```ts
type SyncLogLevel = 'debug' | 'info' | 'warn' | 'error'
type SyncTrigger = 'interval' | 'watermark' | 'appstate' | 'manual' | 'enqueue' | 'restore'

interface SyncLogEntry {
  level: SyncLogLevel
  event: string
  trigger?: SyncTrigger
  tableName?: string
  recordId?: string
  data?: Record<string, unknown>
}

logSyncEvent(entry: SyncLogEntry): void        // fire-and-forget, swallows own errors
runSyncCycle<T>(trigger: SyncTrigger, fn: () => Promise<T>): Promise<T>
getCycleId(): string | null
getServerClockOffsetMs(): number | null
setSyncLogSink(sink: ((row: SyncLogRow) => void | Promise<void>) | null): void
```

- `runSyncCycle` emits `cycle_start` (level info, data `{ trigger, clockOffsetMs }`) before
  `fn()`, then `cycle_complete` (info, data `{ durationMs }`); on throw emits `cycle_error`
  (error, data `{ message: sanitized }`) and **re-throws**. If a cycle is already active
  (`getCycleId()` non-null), it just runs `fn` inside the existing cycle (no nested id).
- `logSyncEvent` fills `cycle_id` from the ambient id (empty string if none), `ts = Date.now()`,
  `app_version` fresh, `client_id` cached, `data` as `JSON.stringify` (omit if undefined).
- All logger internals swallow their own errors; never throw to callers; never log the
  logger's own failure.

## Steps

1. Create `lib/sync/logger.ts` with the API above.
2. Module-scoped state for ambient cycle id; `beginCycle`/`endCycle` internal to
   `runSyncCycle` (or exported — your call, keep surface minimal).
3. Sanitize error messages: strip stack traces / secrets; keep `err.message` only.
4. Create `lib/sync/logger.test.ts`:
   - `setSyncLogSink` captures rows; assert `logSyncEvent` fills cycle_id/ts/app_version.
   - `runSyncCycle` rethrows when `fn` throws (this is the core invariant — test it here
     and again end-to-end in task 04).
   - `runSyncCycle` doesn't nest when already in a cycle.
   - debug entries dropped by default; emitted when MMKV toggle on (mock `lib/mmkv`).
5. Mirror existing test mocking style: `vi.mock('@/lib/mmkv', …)` and `@/lib/db/driver` as
   needed (see `lib/sync/syncIdMap.test.ts` for the driver-mock pattern).

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test -- --run lib/sync/logger.test.ts` passes.
- `npm run lint` passes.
- `logSyncEvent` never throws (verify try/catch in source).
- `runSyncCycle` rethrows the wrapped error.
