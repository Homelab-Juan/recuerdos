# VERIFICATION_REPORT — sync logging end-to-end review

- Date: 2026-08-22
- Reviewer: LAST-verification task (strong-model pass)
- Verdict: **pass-with-issues** — the implementation is coherent end-to-end, matches the
  plan's architecture and safety invariants, and ships green against the full gate.
  Four minor drifts/gaps are recorded below; none are blocking and none were fixed in
  this pass (per task instructions).

## Gate results (vs baseline captured at session start)

| Gate | Result | Notes |
|---|---|---|
| `npx tsc --noEmit` | 37 errors — **identical to pre-existing baseline** (task 03 note) | Zero errors in any sync-logging file; the 2 errors in `lib/sync/SyncEngine.ts:686,693` predate the work (pattern introduced in commit `bcfb947`) |
| `npm run test` | 6 failed / 1279 passed — **identical failing set to session-start baseline** | `transactionTime` (flaky `closePendingCycle` per AGENTS.md), `sync.getChangesSince`, `LoanDetailScreen`, `useRecurringStatus` ×3 — all pre-existing, none related to sync logging |
| `npm run lint` | PASS | Clean, incl. domain boundaries |
| `npm run check-domains` | PASS | No violations |
| `npm run check-sync` | PASS | No `_creationTime` strategy issues |
| Targeted sync-logging tests | 28/28 PASS | `syncLogs.schema.test.ts` (7), `logger.test.ts` (8), `pruneLogs.test.ts` (6), `exportLogs.test.ts` (7), `SyncEngine.errorPropagation.test.ts` (1) |

## Verification checklist

### 1. `syncCycleId` — one per cycle, on every row, incl. provider events — PASS

- Generated once per cycle: `lib/sync/logger.ts:163` (`currentCycleId = generateId()`), cleared in `finally` (logger.ts:189).
- Captured **synchronously** at emit so async persistence can't race the `finally` clear: logger.ts:73-75.
- Non-nesting: a `push()` invoked inside `sync()`'s cycle reuses the outer id (logger.ts:161); the recursive `needsRepush` push also stays inside the same cycle (SyncEngine.ts:285-302).
- Entry points wrapped: `sync()` SyncEngine.ts:222, `push()` SyncEngine.ts:286 (trigger `enqueue`), `pullAll()` SyncEngine.ts:259 (trigger `restore`).
- Provider events (`ConvexSyncProvider.ts:39,52,66,118,135,148,203`) fire inside push/pull → carry the ambient cycle id.
- Intended exception: `watermark_received` (subscribe callback) has no cycle id — fires outside any cycle; this matches task 07 and plan §4 (background signal).
- `SyncProvider.ts` interface untouched (no cycleId threading) — matches plan §3's design choice.

### 2. Error-propagation invariant — PASS

- `runSyncCycle` re-throws the original error after logging `cycle_error` (logger.ts:180-187).
- `sync()` propagates while still resetting `isSyncing` in `finally` (SyncEngine.ts:220-230) — control flow identical to pre-instrumentation.
- Only the logger swallows its own internal errors: logger.ts:68-79, 100-111; sink failures isolated at logger.ts:101-106.
- Proven by test: `lib/sync/SyncEngine.errorPropagation.test.ts:86` asserts `rejects.toBe(boom)` (same error object) **and** a `cycle_error` row with the same message.

### 3. `app_version` read fresh per emit — PASS

- `readAppVersion()` invoked inside `emit()` per row (logger.ts:91), not cached at module init. Falls back to `null` (logger.ts:203-209).

### 4. `clockOffsetMs` in `cycle_start` + `export_header`, server-sourced — PASS

- `cycle_start` data includes it: logger.ts:170 (`await getServerClockOffsetMs()`).
- `export_header` includes it: `lib/sync/exportLogs.ts:54`.
- Source is server-derived: offset computed as `result.timestamp - Date.now()` only on **non-empty** pull pages (SyncEngine.ts:521-540); on non-empty pages `result.timestamp` is the max of server row timestamps (ConvexSyncProvider.ts:174-181). Persisted to `sync_meta` key `serverClockOffsetMs`; read back via logger.ts:141-155. Empty/ciphertext-rewind pages never overwrite it — matches task 06.

### 5. Console.log removal + dev mirror — PASS

- `lib/sync/SyncEngine.ts`: **zero** `console.*` / `[sync-debug]` occurrences.
- `lib/sync/providers/ConvexSyncProvider.ts`: **zero** `console.*` occurrences (task 07 acceptance met).
- Dev console mirror: `[sync-log]` prefix, gated on `__DEV__` (logger.ts:211-230).
- Remaining console usage elsewhere in `lib/sync/` (all outside the two files named by the plan): error-level catches in `queue.ts:51`, `useSyncEngine.ts:52,61`, and `[sync-id-map]` warns in `syncIdMap.ts:49,71` — see Issue 5.

### 6. Retention/prune wired, numbers match plan — PASS

- Two tiers exactly per plan §7/§9.3: info/debug 7 days + 5,000 rows; warn/error 30 days + 500 rows (`lib/sync/prune.ts:5-11,57-79`).
- Wired both at init and AppState→active alongside `pruneSyncedQueue()` (`lib/sync/useSyncEngine.ts:37-38,42-43`).
- Never throws (try/catch → returns 0, prune.ts:76-78); 6 tests cover both tiers, caps, and failure paths.

### 7. PII audit — PASS

All 32 `logSyncEvent` call sites reviewed (21 SyncEngine, 7 provider, 4 logger-internal):

- No payload **values** anywhere. `push_batch_start` logs `payloadKeys` = key **names** only, with `'<encrypted>'` substituted for ciphertext strings (SyncEngine.ts:324-339).
- Record ids truncated to 8-char prefixes via `shortId()` (SyncEngine.ts:76-78, ConvexSyncProvider.ts:22-24) at every per-record site.
- Error messages sanitized to `err.message`-only (no stacks): logger.ts:193-201, SyncEngine.ts:81-89.
- `exportSyncLogsToNdjson` serializes only stored row fields + header metadata (exportLogs.ts:122-135) — metadata only, IDs pseudonymous, matching plan §8.
- Provider `payload_decrypt_failed` includes `err: String(err)` — crypto library errors, no payload content.
- Residual (accepted by plan §4): a SQLite constraint error message could theoretically embed a column value; sanitize keeps `message` only. No action needed.

### 8. `sync_logs` never synced — PASS

- Absent from `TABLE_MAP` (`lib/sync/tableMap.ts` — full file read, no entry).
- No `sync_logs` match anywhere under `convex/` (not a Convex table, not in `TABLE_SYNC_STRATEGY`).
- `scripts/check-sync-strategy-creationtime.sh` only inspects `convex/sync/index.ts` — unaffected.

### 9. Web parity DDL — PASS

- Native: `lib/db/migrate.ts:252-267`; Web: `lib/db/drivers/wa-sqlite.ts:197-212`. Identical columns (`client_id NOT NULL`, nullable `app_version`, etc.) + the three indexes (`sync_logs_ts_idx`, `sync_logs_cycle_id_idx`, `sync_logs_level_ts_idx`).
- Drizzle schema + barrel export: `lib/db/schema/sync.ts:23-43`, `lib/db/schema/index.ts:2`.
- Guard test asserts both migration files string-match the DDL (`lib/db/schema/syncLogs.schema.test.ts`).

### 10. Cross-task consistency — PASS

- Single logger module; every call site (SyncEngine, ConvexSyncProvider) imports `logSyncEvent` from `lib/sync/logger.ts`. No alternative logger, no duplicated lifecycle events — `cycle_start`/`cycle_complete`/`cycle_error` are emitted **only** by `runSyncCycle` (tasks 04-07 emit phase events only).
- Export stack reuses logger helpers rather than re-reading state: `readClientId`/`readAppVersion`/`getServerClockOffsetMs` (exportLogs.ts:5).
- API surface matches task 03's contract exactly (types + function signatures, logger.ts:8-50).
- Trigger taxonomy consistent across engine (`interval`/`watermark`/`appstate`/`manual`/`enqueue`/`restore`) — all six values from plan §1 are used.

## Issues found

| # | Severity | Issue | Evidence | Suggested fix |
|---|---|---|---|---|
| 1 | Minor (plan drift) | `cycle_complete` logs only `{ durationMs }`; plan §4 specifies `{ durationMs, pushed, pulled, rejectedCount }`. Task 03's own spec narrowed it, so the implementation followed the task file, not the plan. Counts remain derivable from `push_result`/`pull_page_fetched` rows in the same cycle. | logger.ts:173-178 | Thread a mutable per-cycle stats object through `runSyncCycle` (or emit a `cycle_summary` at end of `sync()`) and include pushed/pulled/rejectedCount. |
| 2 | Minor (plan drift) | Cap rule (≤50 per-record rows then aggregate, plan §4) applied to `push_rejected` and `apply_record_error` but **not** to provider crypto events. A key-less device pulling a large encrypted backlog emits one warn per skipped row (batchSize 200/page) — can flood the 500-row warn/error tier and evict other warn/error rows via oldest-first cap prune. | ConvexSyncProvider.ts:118-124,135-141 vs SyncEngine.ts:351-373,740-760 | Count skipped rows per pull loop; log first ≤50 individually, then one `ciphertext_no_key_aggregate`/`payload_decrypt_failed_aggregate`. |
| 3 | Minor (plan gap) | Export UI lacks the plan §6 "optional cycleId paste-in" filter. Backend supports it (`cycleId` filter, exportLogs.ts:37; tested) but `SyncLogsCard` exposes only errors-only + range. Task 10's spec omitted it. | SyncLogsCard.tsx:60-69 | Add a small text input wired to `exportLogs({ cycleId })`. |
| 4 | Info (plan drift) | Plan §3 mentions a dev-mode assertion against unexpected cycle nesting; implementation silently reuses the outer cycle. Safe under the single-flight invariant, but the assertion would catch future invariant breaks early. | logger.ts:161 | `if (__DEV__ && currentCycleId) console.warn('[sync-log] nested cycle attempt')`. |
| 5 | Info (scope note) | `lib/sync/syncIdMap.ts:49,71` still `console.warn('[sync-id-map] …')` — the `recordIdMapping` DB-failure path logs to console only, not `logSyncEvent`. Outside the plan's named removal targets (`SyncEngine.ts`, `ConvexSyncProvider.ts`) and outside all task scopes, so not a violation — but these warns vanish from exports. | syncIdMap.ts:49,71 | Route both sites through `logSyncEvent` as `idmap_*` events in a follow-up. |
| 6 | Nit | Task 09 says clipboard fallback should "warn" for >500-line exports; implementation throws, which surfaces as an error status message. Functionally equivalent UX. | useSyncLogsExport.ts:55-58 | None needed. |
| 7 | Nit | `cycle_skip` reason strings use `'already syncing'` / `'engine stopped'` vs plan's `already_syncing` / `stopped` tokens. Free-text, not an enum — no consumer depends on exact tokens today. | SyncEngine.ts:209-218 | Optional: normalize to snake_case if log consumers ever parse reasons. |

## Open risks

- **Retention numbers** (7d/5k + 30d/500) are the plan's admitted initial guess — revisit after Phase 1 row-volume-per-cycle data exists (plan §7 explicitly defers this).
- **Issue 2 amplification:** until the provider cap is added, a lost-encryption-key device will churn the warn/error tier; combined with cap-prune oldest-first, older genuine errors can be evicted within a day of heavy ciphertext skipping.
- **Hot-path overhead:** plan §8's buffered-flush fallback for `debug`/`info` remains unimplemented (by design — only if profiling ever shows cost). Current write-through volumes are small and bounded by the cap rule where applied.
- Phase 4 (remote aggregation) remains deferred; the sink-based logger design keeps that door open (plan §2, §10).

## Conclusion

Tasks 01-10 hang together as designed: the cycle-context mechanism, error-propagation
invariant, PII discipline, never-synced guarantee, and web parity all hold, and every
gate is at or better than its baseline. The four actionable items are minor, localized,
and safely deferrable; none warrant reopening the phase.
