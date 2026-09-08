---
domain: sync
status: draft
last_reviewed: 2026-09-08
owner: juan
related: []
---

# Sync

## 1. What it does (3-5 line summary)

Sync keeps each device's local SQLite database and the shared Convex backend eventually consistent. Every local write is stored in SQLite first and appended to an encrypted outbox queue; a background engine pushes queued writes to Convex and pulls other devices' (or grantees') changes back down. A per-user server watermark wakes devices over a websocket so cross-device and shared-finance updates arrive without polling every domain table.

## 2. Module map

| Path | Responsibility |
|---|---|
| `lib/sync/SyncEngine.ts` | Push/pull orchestrator; singleton via `getSyncEngine`/`setSyncEngine`; single-gate `drain()` loop coalescing push, full-cycle, and restore requests; `applyPulledRecords` upserts pulled rows; owns `TEXT_ID_TABLES`, JSON-column normalization, retry/conflict marking, `insertIdMap` write-back. |
| `lib/sync/queue.ts` | `enqueueWrite()` — encrypts payload, inserts one `sync_queue` row (`pending`), kicks `engine.push()`, calls `bumpWriteCount()` for local reactivity. Entry point used by all domain repositories. |
| `lib/sync/providers/ConvexSyncProvider.ts` | `SyncProvider` implementation: `push` decrypts/parses payloads then calls `sync/index.applyChanges`; `pull` calls `sync/index.getChangesSince` action (batch 200) then decrypts; `subscribe` watches `sync/watermark.watch`; `isOnline` returns websocket-connected state; `authenticate` is a no-op. |
| `lib/sync/SyncProvider.ts` | `SyncChange` / `SyncResult` / `PullResult` / `RemoteRecord` / `SyncProvider` interfaces. |
| `lib/sync/tableMap.ts` | Client-side `TABLE_MAP`: 32 local table names → Drizzle table + `idColumn` (`convexId` for all except `finance_monthly_summaries`, which uses `id`). Omits `sync_deletions` (no local table). |
| `lib/sync/syncIdMap.ts` | Durable client-UUID → Convex `_id` map (`resolveFkField` / `recordIdMapping`, Strategy 16-A) so children enqueued in later push batches resolve parent FKs after the parent round-tripped. |
| `lib/sync/crypto.ts` | AES-256-GCM payload crypto, `iv.ct.tag` base64 envelope; PBKDF2 100k/sha256 key derivation; `react-native-quick-crypto` with WebCrypto fallback. |
| `lib/sync/keyStore.ts` | Encryption key storage: in-memory cache + `expo-secure-store`; `ensureEncryptionKeyForUser` derives key from `userId` + server salt (`users.ensureSyncSalt`). |
| `lib/sync/idGenerator.ts` | `generateId()` — `uuidv4` for queue rows, log/cycle ids, client record ids. |
| `lib/sync/logger.ts` | `sync_logs` persistence; `runSyncCycle` emits `cycle_start`/`cycle_complete`/`cycle_error` with pushed/pulled/rejected counts; PII-safe (key names and id prefixes only); debug gated by kvStore flag. |
| `lib/sync/prune.ts` | `pruneSyncedQueue` (synced rows older than 30d); `pruneSyncLogs` (info/debug 7d or >5000 rows; warn/error 30d or >500 rows). Triggered on app-foreground in `useSyncEngine`. |
| `lib/sync/exportLogs.ts` | NDJSON log export (`exportSyncLogsToNdjson`) and recent-cycle aggregation (`listRecentSyncCycles`) for the settings diagnostics UI. |
| `lib/sync/restoreState.ts` | Per-user restore marker in `sync_meta` (`restoreState:<userId>` = idle/pending/done/failed); `needsRestore` drives first-launch full pull. |
| `lib/sync/useSyncEngine.ts` | Lifecycle hook: after auth + first frame + encryption key, creates provider + engine, registers singleton, `engine.start(300_000)`; on app-foreground prunes and syncs (`appstate` trigger). |
| `lib/db/schema/sync.ts` | Local tables: `sync_queue` (outbox), `sync_meta` (clientId, lastPulledAt, serverClockOffsetMs, restore markers), `sync_logs`, `sync_id_map`. |
| `convex/sync/applyChanges.ts` | `applyChanges` mutation (~1770 lines): per-table insert/update/delete switch with ownership checks, same-batch `insertIdMap` FK remap, `cleanPayload` (strips local ids, nulls; forces `updatedAt` to server time), tombstone via `recordDeletion` on every delete, watermark bumps (caller + grantee fanout). |
| `convex/sync/getChangesSince.ts` | `getChangesSince` action + `getChangesSinceImpl` internal query: one user-scoped table per call, cursor `{tableIndex, offset}` v2, index-pushdown `.gte(timeField, since)`, max 6 empty tables per call; maps `sync_deletions` rows to `delete` ops. |
| `convex/sync/strategies.ts` | Server table registry: `TABLE_MAP`, `TABLES` (35 incl. `sync_deletions`), `SERVER_WRITE_ONLY_TABLES` (`finance_monthly_summaries`, `sync_deletions`), per-table `TABLE_SYNC_STRATEGY` (`user` / `via_grants` / `via_routines` / `via_loans` / `owner_or_grantee`). |
| `convex/sync/watermark.ts` | `bumpWatermark` (per-user `sync_watermarks` doc) and reactive `watch` query over `sync_watermarks` + `share_grants` only. |
| `convex/sync/fkRemap.ts` | `remapFk` / `remapFkFields` / `remapFkArray` helpers; re-exported from `convex/sync/index.ts`. |
| `convex/sync/grants.ts` | `hasBudgetGrant` (budget-root write check) and `loadOwnerOrGranteeChanges` (both sides of `share_grants`). |
| `convex/sync/transactionMaintenance.ts` | Server trigger parity for sync-applied `finance_transactions` writes (balances, monthly summaries, credit-cycle accumulation). |
| `convex/schema.ts` | `sync_deletions` (tombstones, `by_user_deletedAt` / `by_record` / `by_record_user`) and `sync_watermarks` (`by_user`) tables. |
| `convex/users.ts` | `ensureSyncSalt` mutation backing key derivation. |
| `domains/settings/hooks/useRestore.ts` | First-launch restore controller: `hasLocalData` + `needsRestore` preflight, then `engine.pullAll()` with connecting/downloading/finalizing/failed stages; retry support. |
| `domains/settings/hooks/useSyncStatus.ts` | Polls `sync_queue`/`sync_meta` every 5s (+ on engine isSyncing flips): pending/conflict counts, queue age, lastSyncedAt, lastPulledAt. |
| `domains/settings/components/RestoreScreen.tsx` | Full-screen restore gate consuming `useRestore`. |
| `domains/settings/components/SyncStatusIndicator.tsx` | Header/status-surface indicator consuming `useSyncStatus`. |
| `domains/settings/components/SyncLogsCard.tsx` | Diagnostics card consuming `exportLogs` helpers. |
| `lib/repositories/writeCounter.ts` | Local reactivity bus: `bumpWriteCount(table)` on every local write and every pull-applied table; `useWriteCount(scope)` re-renders data hooks without a network round-trip. |
| `lib/db/localDataReadiness.ts` | `hasLocalData(userId)` — owner-only row existence probe across finance/fitness/health tables (no grant joins). |
| `lib/convex/client.ts` | Shared `ConvexReactClient` singleton used by provider, keyStore, and engine startup. |

## 3. Data flow

```mermaid
flowchart LR
    Repo[Domain repository] -->|write row + enqueueWrite| SQLite[(SQLite + sync_queue)]
    SQLite -->|drain: doPush batch 50| Provider[ConvexSyncProvider.push]
    Provider -->|applyChanges mutation| Convex[(Convex)]
    Convex -->|bumpWatermark| Watch[sync/watermark.watch]
    Watch -->|websocket callback, 250ms debounce| Engine[SyncEngine.sync]
    Engine -->|drain: pull since lastPulledAt - 5min overlap| Provider2[ConvexSyncProvider.pull]
    Provider2 -->|getChangesSince action, cursor paginated| Convex
    Provider2 -->|decrypt + skip-no-key rewind| Engine
    Engine -->|server-wins upsert + tombstone deletes| SQLite
    Engine -->|bumpWriteCount per changed table| UI[useWriteCount hooks re-render]
    Queue2[enqueueWrite auto-push] --> Engine
```

Explain the diagram: writes always land in SQLite first via the repository, and the same call appends an (AES-GCM encrypted when a key exists) `sync_queue` row and bumps the local write counter so the UI re-renders immediately; nothing waits for the network. `SyncEngine.drain()` is the single gate: an `enqueueWrite` sets a push flag, a full `sync()` runs push-then-pull inside one logged cycle, and watermark/interval/appstate/restore requests coalesce rather than run concurrently. Push sends at most 50 pending rows per cycle to `applyChanges`, which returns accepted/rejected/`insertIdMap`; accepted rows become `synced`, rejected rows retry (3 strikes → `conflict`), and accepted inserts write back the real Convex `_id` into the local `convex_id` plus the durable `sync_id_map`. Pull queries `getChangesSince` from `lastPulledAt` minus a 5-minute overlap with a `{tableIndex, offset}` cursor, decrypts each row (rows that cannot be decrypted pin the cursor back to `minSkipped − 1` so they are retried, and empty pages never advance the cursor), then upserts server-wins into SQLite — hard deletes arrive as `sync_deletions` tombstones mapped to local deletes — and bumps the write counter per changed table. Conflict behavior: there is no field merge; the server unconditionally wins on pull, the server rejects unauthorized/unknown/server-write-only pushes (client retries, then parks them as `conflict`), and `updatedAt` is forced to the server timestamp on every accepted write so no write can land below another device's pull cursor.

## 4. Dependencies

- **Depends on:** local persistence and app shell (`lib/db` driver + schema, `lib/convex/client`, `lib/auth`, `lib/startup/startupCoordinator`, `lib/queryRuntime` via writeCounter, finance trigger rebuilds in `lib/repositories/finance/triggers`); server-side finance sharing primitives (`convex/finance/grants`, `convex/finance/sharedAccess`, `convex/shared/sharing/grants`) used by pull scoping and watermark fanout. No per-domain doc exists yet to link; future links: `[finance](./finance.md)`, `[fitness](./fitness.md)`, `[health](./health.md)`, `[hogar](./hogar.md)`, `[social](./social.md)`.
- **Depended on by:** every domain repository that persists user data (finance, fitness, health — all call `enqueueWrite`); settings restore/status/diagnostics UI (`useRestore`, `useSyncStatus`, `RestoreScreen`, `SyncStatusIndicator`, `SyncLogsCard`); any screen hook reading via `useWriteCount`.
- **External dependencies:** Convex backend (`applyChanges` mutation, `getChangesSince` action, `watermark.watch` query, `users.ensureSyncSalt`); `expo-secure-store` (key at rest); `react-native-quick-crypto` with WebCrypto fallback (AES-256-GCM/PBKDF2); `uuid` (client ids).

## 5. Actual state

- **Done and stable:** local-first write path (SQLite first, outbox queue, immediate local reactivity); encrypted queue payloads with per-user derived key; push batching with accepted/rejected accounting and 3-strike conflict parking; pull with overlap window, cursor pagination, empty-page retry, decrypt-failure cursor pinning; tombstone delete propagation; same-batch FK remap (`insertIdMap`) plus durable cross-batch map (`sync_id_map`); watermark-driven near-realtime wakeups scoped to caller + grant owners; user/grant-scoped indexed reads with pushdown; server trigger parity for finance transactions on the sync path; cycle logging with PII-safe caps; queue/log pruning; restore flow with per-user markers; sync status/diagnostics UI backed by real queue/meta reads.
- **Half-done / known tech debt:** pull conflict handling is server-wins overwrite with semantic-change detection used only for write-counter notifications — no dirty-row protection or merge for locally queued edits; `conflict`-status queue rows accumulate with counting-only UI (no resolution action found); `finance_monthly_summaries` has three overlapping maintenance paths (server trigger, sync-path maintenance, local SQLite trigger + post-pull rebuild); text-PK identity is governed by two parallel sources (`TABLE_MAP.idColumn` vs `SyncEngine.TEXT_ID_TABLES`); `isOnline` equals websocket-connected, so pushes/pulls stall on socket flaps even with working network.
- **Ghost code (exists but unused, or unclear if used):** `convex/sync/fkRemap.ts` helpers (`remapFk`, `remapFkFields`, `remapFkArray`) are re-exported from `convex/sync/index.ts` but `applyChanges.ts` performs all FK remapping inline and does not import them; `RemoteRecord` interface in `lib/sync/SyncProvider.ts` has no producer found among the files read; `SyncProvider.authenticate()` is implemented as a no-op (real auth rides the Convex session + `requireAuth`); `TEXT_ID_TABLES` member `finance_monthly_summaries` handling overlaps the `(userId, monthKey)` special-case branches in both push write-back skip logic and pull apply paths.

## 6. Open questions / things that don't add up

- Task-path mismatch (not code): the kickoff file points at `docs/architecture/_TEMPLATE.md`, `docs/architecture/<domain>.md`, and `docs/architecture/OVERVIEW.md`, but the repo actually contains `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` with no `docs/architecture/` directory. This doc was created at `docs/architecture/sync.md` (template content taken from `docs/_TEMPLATE.md`), and the `OVERVIEW.md` link update was deliberately skipped per this session's tighter scope (only `docs/architecture/` + checklist). Someone needs to decide the canonical layout.
- `fkRemap.ts` vs inline remapping: the module docstring says it "centralizes" FK logic, yet every `applyChanges` branch remaps inline. Is the module abandoned mid-migration (strangler-fig leftover) or intended for future branches?
- Pull-vs-pending-write race: `applyPulledRecords` overwrites local rows with server rows whenever the server row is newer than `lastPulledAt`, with no check against unsynced `sync_queue` rows for the same record. Can a pull clobber a local edit that has not pushed yet? The empty-page retry comment shows awareness of push/pull races, but only for the pull-cursor direction.
- `finance_monthly_summaries` authority: it is server-write-only on push, yet the engine contains dedicated pull Branches keyed by `(userId, monthKey)` while also rebuilding the same table from pulled transactions via local triggers. Which of the three paths wins when they disagree within one cycle?
- Cursor timestamp semantics: `toSyncRow` stamps every pulled row with query time (`now`), and the provider derives the next `lastPulledAt` from `max(clientTimestamp)` of decrypted rows — so the cursor reflects pull time, not document `updatedAt`. Combined with the 5-minute overlap and skip-advance rules this looks deliberate, but it means the cursor is not a document watermark; confirm this cannot permanently skip a row whose `updatedAt` sits inside the overlap on a device that pulled while its key was missing.
- `TEXT_ID_TABLES` vs `TABLE_MAP.idColumn`: `tableMap.ts` declares `convexId` matching for tables the engine treats as text-PK (`id` = Convex `_id`), and the push write-back skips `convex_id` patching when `mapping.idColumn === 'id'` — a condition no `TABLE_MAP` entry except `finance_monthly_summaries` satisfies. The real text-PK behavior comes from the engine-local set instead. Is `tableMap.ts` stale, or is the engine set the actual contract?
- `user_preferences` sorted-last handling only remaps `activeBudgetId`; if other preference values reference synced rows, they silently keep client UUIDs. Is `activeBudgetId` the only such reference by schema?
- `conflict` rows: after 3 rejections a queue row parks in `conflict` indefinitely (only pruned when `synced`). No resolver UI was found in the files read (`useSyncStatus` surfaces `conflictCount`; `SyncLogsCard` shows logs). Is manual recovery (logout/reinstall/restore) the intended path?
- `isOnline` gating restores and interval syncs on websocket state; `useRestore` waits for the engine singleton but not explicitly for socket connect before `pullAll`. What does first-launch restore do on a network with working HTTPS but a down websocket?
