# Structured Sync Logging — Design Plan

Source-of-truth design document for the sync logging system in Recuerdos.
Implementation is broken into per-task files under `tasks/` (see `tasks/README.md`).

## Problem

Recuerdos is local-first (SQLite/Drizzle source of truth, Convex backend,
watermark-based reactive sync). When sync fails — especially on a device we
can't inspect directly — there is no persistent, correlated trace of what
happened during a sync cycle. Debugging relies on ephemeral `console.log('[sync-debug]', …)`
calls scattered through `lib/sync/SyncEngine.ts` and `ConvexSyncProvider.ts`.

## Goals

1. **Correlation ID per cycle** — a unique `syncCycleId` threaded through every
   log entry emitted in one cycle (watermark, batch apply, FK mapping, conflicts, errors).
2. **Persistent local storage** — logs in a SQLite `sync_logs` table, surviving restarts.
3. **Exportability** — export logs from any device (share sheet / clipboard / download)
   for manual cross-device tracing without dev tools.
4. **Future-proof for remote aggregation** — sink-based logger so a remote/centralized
   upload (Convex batch or Sentry breadcrumbs) can be added later without a rewrite.
5. **Incremental adoption** — phased rollout ordered by debugging-value ÷ cost.

## Current state (grounding)

- `lib/sync/SyncEngine.ts` — orchestrates `sync()` → `push()` → `pull()`.
  Contains ~15 ad-hoc `console.log('[sync-debug]', …)` calls (migration targets).
- `lib/sync/SyncProvider.ts` — `SyncProvider` interface (`push/pull/subscribe/authenticate/isOnline`);
  implemented by `lib/sync/providers/ConvexSyncProvider.ts`.
- Concurrency is serialized: `isSyncingGetter`, `isPushing`, and the `pullAll()`
  wait-loop guarantee **no overlapping cycles** → a lightweight ambient-context
  propagation mechanism is safe.
- Device identity: `clientId` in `sync_meta` (`lib/sync/queue.ts:getClientId()`).
- Migrations are raw DDL in **two** places: `lib/db/migrate.ts` (native) and
  `lib/db/drivers/wa-sqlite.ts` (web). Any new table needs both.
- Export precedent: `domains/settings/hooks/useDatabaseExport.ts` (web → blob
  download; native → `expo-clipboard`). `expo-file-system` and `expo-constants`
  are installed; `expo-sharing` is **not** (decision below).
- Pruning precedent: `lib/sync/prune.ts:pruneSyncedQueue()` runs on engine init
  + AppState active (`lib/sync/useSyncEngine.ts`).
- Local K/V: `lib/mmkv.ts` (`getItem`/`setItem`, localStorage-backed on web) — used
  for the verbosity toggle.

## 1. `sync_logs` table

Lives beside `sync_queue`/`sync_meta`/`sync_id_map` in `lib/db/schema/sync.ts`
(+ barrel export). DDL added to **both** `lib/db/migrate.ts` (native) and the
wa-sqlite driver setup (web). **Not** added to `TABLE_MAP` — local-only, never synced.

```ts
sync_logs (
  id          TEXT PRIMARY KEY,      -- generateId()
  cycle_id    TEXT NOT NULL,         -- syncCycleId this event belongs to
  ts          INTEGER NOT NULL,      -- Date.now() at emit
  level       TEXT NOT NULL,         -- 'debug' | 'info' | 'warn' | 'error'
  event       TEXT NOT NULL,         -- category (see §4)
  trigger     TEXT,                  -- denormalized: interval|watermark|appstate|manual|enqueue|restore
  table_name  TEXT,                  -- nullable entity context
  record_id   TEXT,                  -- nullable; may be truncated
  data        TEXT,                  -- nullable JSON object (small, PII-free — §8)
  client_id   TEXT NOT NULL,         -- device identity from sync_meta
  app_version TEXT                   -- read fresh per emit (see §3)
)
```

Indexes:
- `(ts)` — pruning + time-range export
- `(cycle_id)` — reconstruct one cycle
- `(level, ts)` — errors-only views/exports

No FK constraints — logs must outlive referenced rows; inserts must never fail
on referential grounds.

## 2. Logger module (`lib/sync/logger.ts`)

- `logSyncEvent(entry)` — fire-and-forget insert; **internal errors swallowed**
  (a failing logger must never break sync, and must never log its own failure recursively).
- `runSyncCycle(trigger, fn)` / `beginCycle(trigger)` / `endCycle()` / `getCycleId()` —
  cycle context management (§3).
- Verbosity: default persisted level is `info`+; `debug` entries are dropped unless
  an MMKV toggle is on (**off by default**). Key: `sync.log.debugEnabled` (boolean).
- Console mirror: in dev (`__DEV__`) mirror all persisted entries to `console` with a
  `[sync-log]` prefix, so live debugging doesn't regress.
- Injectable sink (`setSyncLogSink`) for tests (vitest edge-runtime mocks expo-sqlite).

### `app_version` — read fresh, not cached

`app_version` is read **on every emit** (not cached at logger init), via
`Constants.expoConfig?.version` from `expo-constants`. Cheap enough, and avoids
staleness if the app is updated via Expo OTA without a full process restart.

## 3. `syncCycleId`: generation & propagation

**Generation:** UUID v4 via existing `lib/sync/idGenerator.ts`. One cycle = one ID.

**Mechanism: ambient module-scoped context** (a single module-level "current
cycle id" in `logger.ts`), not AsyncLocalStorage (unavailable in Hermes) and not
explicit parameter threading (would churn the `SyncProvider` interface + every
engine method).

- `beginCycle(trigger)` sets the ambient id; if a cycle is already active it
  returns the existing id (no nesting). This lets `sync()` → `push()` reuse the
  outer cycle, while a standalone `push()` (triggered by `enqueueWrite`) that runs
  outside `sync()` starts its own cycle with `trigger: 'enqueue'`.
- `runSyncCycle(trigger, fn)` = begin → emit `cycle_start` → `await fn()` →
  emit `cycle_complete`; on throw, emit `cycle_error` and **re-throw**.
- Entry points wrapped: `sync()` (interval/watermark/appstate/manual),
  `push()` standalone (enqueue), `pullAll()` (restore).
- Safety rests on the existing single-flight invariant. A dev-mode assertion
  guards against unexpected nesting.

**Error propagation invariant (must hold):** instrumentation changes control
flow (try/finally), so we require a test proving an error thrown inside a cycle
still propagates/rejects exactly as before — only the *logging* swallows its own
internal errors, never the cycle's actual error. See task 04.

## 4. Event catalog

Levels: `debug` (persisted only when the toggle is on), `info`, `warn`, `error`.

| Phase | Event | Level | Key `data` |
|---|---|---|---|
| Lifecycle | `cycle_start` | info | trigger, clockOffsetMs |
| | `cycle_skip` | info | reason: offline / already_syncing / stopped |
| | `cycle_complete` | info | durationMs, pushed, pulled, rejectedCount |
| | `cycle_error` | error | stage (push/pull/apply), sanitized message |
| Push | `push_batch_start` / `push_result` | info | counts |
| | `push_rejected` | warn | tableName, recordId, retryCount (per-record, capped) |
| | `push_retry_limit_exceeded` | error | tableName, recordId |
| | `idmap_write_failed` / `idmap_row_missing` | warn | uuid/convexId prefixes |
| Pull | `pull_page_fetched` | debug/info | changes, hasMore, cursorPrefix, timestamp |
| | `pull_empty_page_retry` | info | the subtle retry branch — high regression value |
| | `cursor_advance_skipped` | info | old/new watermark values |
| | `apply_batch_start` | info | count, distinct tables |
| | `apply_record_error` | error | tableName, recordId, op, sanitized message (capped) |
| | `unknown_table` | warn | tableName |
| Watermark | `watermark_received` | debug/info | changed, wsConnected |
| Crypto/payload | `payload_decrypt_failed` / `ciphertext_no_key` | warn | tableName, recordId |
| Export | `export_header` | — (synthetic, not stored) | exportedAt, clientId, appVersion, filter, totalLines, clockOffsetMs |

**Cap rule:** any per-record event series emits ≤50 individual rows per cycle,
then one aggregated row. Prevents pathological cycles from flooding storage.

## 5. Clock skew (cross-device correlation)

The primary use case for export is correlating logs across two devices, whose
local clocks may differ. Therefore:

- **`clockOffsetMs`** = detected offset between the local device clock and Convex
  server time, stored in `sync_meta` key `serverClockOffsetMs`.
- Source: the pull result's `timestamp` (server-derived when `changes.length > 0`).
  Computed as `timestamp - Date.now()` after a successful pull and persisted by the
  pull-path task (06). Best-effort; `null` until the first pull with changes.
- Included in `cycle_start` data (task 04) and in the `export_header` line (task 08).

## 6. Export mechanism

Format: **NDJSON** (one JSON object per line) — grep-friendly, streamable, no
giant-array parsing. First line is a synthetic `export_header` event:
`{exportedAt, clientId, appVersion, filter, totalLines, clockOffsetMs}`.
Filename: `sync-logs-{clientIdPrefix}-{ISO-ts}.ndjson`.

Flow (new `SyncLogsCard` + `useSyncLogsExport` hook in `domains/settings/`, next to
`ExportDatabaseCard`):
- Filters: last 24h / 7d / all · errors-only toggle · optional cycleId paste-in.
  Hard cap ~5,000 lines/export.
- Also show an in-app "recent cycles" list (trigger, outcome, duration, error count)
  so a user can often read the answer without exporting at all.
- **Native:** write NDJSON via `expo-file-system` (`File`/`Paths`) to cache dir →
  OS share sheet via **`expo-sharing`** (`Sharing.shareAsync(uri)`); `expo-clipboard`
  remains a fallback for short exports.
- **Web:** Blob download, same as `useDatabaseExport`.

## 7. Retention / pruning

Two-tier, run alongside `pruneSyncedQueue()` (engine init + AppState active):
- **Default tier:** delete `info`/`debug` older than **7 days** OR beyond **5,000 rows**.
- **Error tier:** keep `warn`/`error` up to **30 days** / **500 rows**.

These numbers are an initial guess — revisit once real row-volume-per-cycle data
exists after Phase 1 ships. Prune oldest-first; prune itself failure-swallowed.

## 8. Risks & tradeoffs

- **Hot-path overhead:** write-through inserts add SQLite writes inside push/pull
  loops. Volumes are small (a few dozen/cycle normally); the §4 cap rule bounds
  pathological cases. If profiling ever shows cost, buffer `debug`/`info` and flush
  at `cycle_complete` (tradeoff: lose tail on hard crash) — keep `warn`/`error`
  write-through always.
- **Storage growth:** bounded by two-tier retention; worst case a few MB.
- **PII:** payloads contain financial data. **Never log payload field values** —
  only key names, counts, table/record IDs, timestamps. Exports contain metadata only
  (IDs are pseudonymous; acceptable between two adults, but note before any future
  third-party upload). Existing code already logs only `payloadKeys` — codify it.
- **Clock skew:** mitigated via `clockOffsetMs` (§5).
- **Logger fragility:** all logging wrapped/swallowed; logger excluded from its own
  logging; prune failures non-fatal.
- **Web parity:** wa-sqlite DDL must be added too, or web builds silently lack the
  table (logger swallows errors → invisible gap). Add a test asserting the table
  exists post-init on both drivers.
- **Never synced:** keep `sync_logs` out of `TABLE_MAP` and sync-strategy checks.

## 9. Decisions (resolved during review)

1. **`expo-sharing` added as a dependency** for native share-sheet export;
   `expo-clipboard` remains a fallback for short exports. ✅
2. **Default persisted verbosity is `info`+**; `debug` gated behind MMKV toggle, off by default. ✅
3. **Retention = 7 days / 5,000 rows (info/debug) + 30 days / 500 rows (warn/error)**,
   explicitly marked "revisit after Phase 1 row-volume data". ✅
4. **Console.log removal happens per-phase** — each phase removes the `[sync-debug]`
   console.logs for the part of the pipeline it instruments, in the same phase.
   Old and new logging never coexist for a given pipeline section. ✅

## 10. Phased rollout

| Phase | Scope | Tasks |
|---|---|---|
| 0 — Foundation | schema + migrations, logger module, cycle wrapper, prune | 01–04 |
| 1 — Lifecycle + push | cycle events + push events (+ remove their console.logs) | 04–05 |
| 2 — Pull | pull loop + apply events (+ remove their console.logs, persist clock offset) | 06 |
| 3 — Provider + export | provider events, export backend/hook/UI | 07–10 |
| 4 — Remote aggregation | deferred, not broken into tasks | — |

Phase 0 **is a control-flow change** (try/finally wrapper). A test must prove an
error thrown inside a cycle still propagates identically (task 04).

Each phase ships green behind the existing gates: `npx tsc --noEmit`, `npm run test`,
`npm run lint`. Work stays in `lib/sync/` + `lib/db/` + `domains/settings/` —
domain-boundary checker unaffected.
