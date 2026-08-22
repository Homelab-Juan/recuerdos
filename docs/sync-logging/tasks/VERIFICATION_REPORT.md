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

## Follow-up verification pass

- Date: 2026-08-22 (second pass)
- Reviewer: LAST-verification task, re-run after follow-up tasks 11-14
- Scope: verify Issues #1-#4 are actually fixed in code (not just marked DONE),
  re-run the full gate, and re-check cross-task consistency.
- **Updated verdict: PASS.** All four actionable issues from the first pass are
  resolved exactly per their task-file specs, no new issues were introduced, and
  every gate is at or better than the original baseline.

Implementation commits reviewed (one per task): `6197f3e` (11), `c39a004` (12),
`91ed22d` (13), `3265a70` (14). Working tree clean.

### Issue resolution checklist

#### Issue #1 — `cycle_complete` counts — RESOLVED

- Module-scoped stats accumulator + `addCycleStat()` in `lib/sync/logger.ts:42-64`
  (`CycleStatKey = 'pushed' | 'pulled' | 'rejectedCount'`; additive `+=`, clamped
  ≥0, never throws — bad input rejected via `Number.isFinite` guard).
- Reset only when a NEW cycle begins (`resetCycleStats()` at logger.ts:198, after
  the nested early-return) and in the `finally` (logger.ts:230) — nested reuse
  (push inside sync) and the `needsRepush` recursion accumulate into the outer
  cycle, exactly per the task spec.
- `cycle_complete` data now `{ durationMs, pushed, pulled, rejectedCount }` with
  `0` defaults (logger.ts:208-218). `runSyncCycle` signature unchanged; stats are
  snapshotted into the data object synchronously at emit, so the async
  `JSON.stringify` cannot race the `finally` reset.
- Engine wiring: `addCycleStat('pushed'/'rejectedCount', …)` next to the
  `push_result` site (SyncEngine.ts:349-351); `addCycleStat('pulled', totalPulled)`
  after the page loop (SyncEngine.ts:595-596).
- **`cycle_error` data unchanged** (logger.ts:221-226, `{ message }` only) —
  proven: `SyncEngine.errorPropagation.test.ts` is byte-identical since task 04
  (`git diff` empty) and still passes.
- Tests: 5 new cases in `logger.test.ts` (merge, zero-defaults, no cross-cycle
  leakage, nested accumulation, never-throws) + engine-level integration test
  `SyncEngine.cycleStats.test.ts` (fake provider → `cycle_complete` carries
  pushed:1/pulled:1/rejectedCount:1). All pass.

#### Issue #2 — provider crypto event cap (highest priority) — RESOLVED

- `PER_RECORD_LOG_CAP = 50` local const (`ConvexSyncProvider.ts:26`), mirroring
  `SyncEngine.ts:73`.
- Two independent counters (`ciphertextNoKeyLogCount`, `decryptFailedLogCount`,
  ConvexSyncProvider.ts:111-112); individual warn rows gated on
  `counter <= CAP` (ConvexSyncProvider.ts:123-131 and 143-151); post-loop
  aggregates `ciphertext_no_key_aggregate` / `payload_decrypt_failed_aggregate`
  with `data: { count }` (ConvexSyncProvider.ts:179-191).
- Aggregates are **`warn`-level** — the deliberate deviation from the engine's
  info-level aggregates, per task 12's decision 3 (a page of undecryptable rows
  is a systematic lost-key condition and must stay visible in errors-only
  exports + the warn/error retention tier).
- **Rewind logic untouched:** `skippedCiphertextCount` / `minSkippedTimestamp`
  still count ALL skipped rows before the cap gate (ConvexSyncProvider.ts:108-110,
  133-136); timestamp rewind (`timestamp = minSkippedTimestamp - 1`) unchanged.
- **Required acceptance test exists and passes:**
  `lib/sync/providers/ConvexSyncProvider.cap.test.ts` seeds 60 envelope rows —
  no-key scenario asserts **exactly 50** `ciphertext_no_key` warn rows +
  **exactly 1** aggregate whose parsed `data.count === 60` (test lines 96-105);
  decrypt-failure scenario mirrors it for `payload_decrypt_failed` (lines 127-135);
  both also assert the rewind (`pull.timestamp === 999`, zero changes applied).
- Granularity nuance (per-spec, not a defect): the cap is per `pull()` call —
  i.e. per page of ≤200 rows — per task 12's explicit decision 1, matching the
  engine's per-batch caps. A multi-page all-ciphertext cycle can emit up to
  (50+1)×pages warn rows: bounded, versus the previous unbounded flood. See
  "Residual notes" below.

#### Issue #3 — cycleId paste-in filter — RESOLVED

- `domains/settings/components/SyncLogsCard.tsx`: `cycleId` state (line 35),
  themed `Input` (imported from `@/shared/ui/components`, lines 72-79) with
  `autoCapitalize="none"` / `autoCorrect={false}`, wired into the export Button
  as `cycleId: cycleId.trim() || undefined` (line 125) — empty input omits the
  filter, per spec.
- i18n keys `sync_logs_filter_cycle_id_label` / `_placeholder` present in both
  locales (es.ts:1080-1081, en.ts:1079-1080).
- UI-only confirmed: commit `91ed22d` touches no `lib/sync/` files; backend
  `cycleId` filter (exportLogs.ts:37) and hook pass-through were already in place.
- Source-contract test `SyncLogsCard.test.ts` (2 cases: Input bound to state;
  trimmed cycleId into `exportLogs` with empty-omission). Passes.

#### Issue #4 — dev-mode nesting assertion — RESOLVED

- `runSyncCycle` warns (never throws) on nested calls when `__DEV__`
  (logger.ts:186-195), wrapped in try/catch; cycle reuse behavior unchanged.
- Tests: warn fires with the outer cycle id; suppressed when
  `(global as any).__DEV__ = false` (restored in `finally`); and
  `runSyncCycle` still resolves when `console.warn` itself throws. All pass.

### Gate results vs original baseline

| Gate | Original pass | This pass | Delta |
|---|---|---|---|
| `npx tsc --noEmit` | 37 errors (pre-existing baseline) | 37 errors | **Identical set** — the 2 in `SyncEngine.ts` are the same pre-existing `.get()` errors from commit `bcfb947`, shifted +5 lines by task 11's insertions (now 691/698, was 686/693). Zero errors in any sync-logging file. |
| `npm run test` | 6 failed / 1279 passed (134 files) | 5 failed / 1292 passed (137 files) | **One fewer failure** — `sync.getChangesSince.test.ts` now passes (untouched by 11-14; no `convex/` files in any of the 4 commits — was flaky/order-dependent at the original run; re-ran in isolation: 5/5 pass). +12 new tests (3 new files: `SyncEngine.cycleStats`, `ConvexSyncProvider.cap`, `SyncLogsCard`), all passing. Remaining 5 failures are the known pre-existing set (`transactionTime` flaky `closePendingCycle`, `LoanDetailScreen`, `useRecurringStatus` ×3). |
| `npm run lint` | PASS | PASS | — |
| `npm run check-domains` | PASS | PASS | — |
| `npm run check-sync` | PASS | PASS | — |

### Cross-task consistency (11-14 vs 01-10)

- Tasks 11 and 14 both modify `runSyncCycle`; the merged result is coherent —
  the nested early-return (with task 14's warn) precedes the new-cycle
  `resetCycleStats()` (logger.ts:186-198), so nesting semantics of the cycle id
  and the stats accumulator are aligned by construction.
- Task 12's cap pattern matches the engine's established per-batch pattern
  (`counter <= CAP` gate + post-loop aggregate), with the one deliberate,
  documented deviation (warn-level aggregates). Provider events — including the
  new aggregates — still fire inside `pull()`, i.e. within the engine's
  `runSyncCycle`, so they carry the ambient cycle id.
- Logger API surface changes are purely additive (`CycleStatKey`,
  `addCycleStat`); no call site from tasks 04-10 was altered except the two
  additive `addCycleStat` calls in the engine.
- PII discipline holds in all new code: counts, id prefixes, and i18n labels
  only — no payload values.

### Issue #5 — correctly still deferred

`lib/sync/syncIdMap.ts` was last modified by commit `94eeac9` (predates all
sync-logging work); both `console.warn('[sync-id-map] …')` sites remain
(lines 49, 71), untouched and not half-migrated to `logSyncEvent`. Matches the
deferred note in the README.

### New issues introduced by 11-14

**None found.** Two residual notes, neither a defect:

1. **Cap granularity (accepted by design):** provider crypto caps are per
   `pull()` call / page, not strictly per cycle — a multi-page key-less cycle
   emits up to 51 warn rows per page. This is task 12 decision 1 verbatim and
   matches the engine's per-batch caps; the flooding risk (unbounded rows
   evicting the warn/error retention tier) is resolved. If real-world logs ever
   show key-less multi-page pulls, a per-cycle counter would be a small follow-up.
2. **Dev console noise (accepted by design):** the task 14 warn fires on every
   legitimate nested `push()` inside `sync()` in dev — one line per cycle that
   pushes. Per the report's original suggested fix; harmless in dev, silent in
   prod.

### Concurrent work beyond tasks 11-14 (observed during this pass)

While this verification was running, additional changes appeared in the working
tree and were then committed — the recent-cycles list was extended to respect
the export filters: `listRecentSyncCycles` gained a second `opts` parameter
(`since`/`errorsOnly`/`cycleId`, `lib/sync/exportLogs.ts`) with 3 new tests, and
`SyncLogsCard.tsx` re-loads cycles when filters change (commit `757289a`, on top
of HEAD `3265a70`). This goes beyond task 13's explicit scope ("recent-cycles
list is not filtered — out of scope"), so it is new feature work, not a fix.
Spot-checked in this pass: affected tests pass (12/12) and tsc stays at baseline;
no bugs found. A further uncommitted round (tap-a-cycle-to-fill-the-input +
hint i18n keys, both locales) was in flight at report time and also passed its
tests; it should get its own review/commit. A stray export artifact
(`sync-logs-336c6ef5-*.ndjson`, repo root) appeared and was removed during the
session — consider adding `sync-logs-*.ndjson` to `.gitignore`. **The verdict
above covers the committed task state (tasks 01-14); `757289a` and the in-flight
follow-up are out of scope for this pass.**

### Final conclusion

**The sync logging system is complete and ready for real-world use on both
devices (mine + my wife's).** All 14 tasks are DONE and verified against their
specs in code; the four drifts from the original plan are closed; every gate is
at or better than baseline with zero new failures anywhere in the repo; the
lost-encryption-key flooding risk — the only issue with real regression
potential — is fixed and test-proven.

Remaining non-blockers, all previously documented and intentionally deferred:

- Retention numbers (7d/5k + 30d/500) to revisit once real per-cycle row-volume
  data exists (plan §7).
- Issue #5 (`syncIdMap.ts` console.warns → `logSyncEvent`) — deferred, tracked
  in the README notes.
- Phase 4 (remote log aggregation) — deferred by design; the sink-based logger
  keeps the door open.

