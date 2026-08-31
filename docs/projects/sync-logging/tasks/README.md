# Sync Logging — Task Index

Source of truth for the design: [`../00-plan.md`](../00-plan.md).
The entry point for a fresh implementing session is [`NEXT_TASK.md`](NEXT_TASK.md).

## Task list

| # | File | Phase | Preconditions | Status | Note |
|---|---|---|---|---|---|
| 01 | `01-schema-and-migrations.md` | 0 | — | DONE | DONE — table + DDL in both migration paths |
| 02 | `02-prune-and-retention.md` | 0 | 01 | DONE | DONE — two-tier prune wired into init + AppState; task files tsc-clean |
| 03 | `03-logger-module.md` | 0 | 01 | DONE | DONE — logger.ts + tests, lint clean, tsc no new errors |
| 04 | `04-cycle-context-wrapper.md` | 1 | 03 | DONE | DONE — sync/push/pullAll wrapped, triggers threaded, cycle_skip events, error-propagation test |
| 05 | `05-push-path-logging.md` | 1 | 04 | DONE | DONE — push events via logSyncEvent, push console.logs removed |
| 06 | `06-pull-path-logging.md` | 2 | 04 | DONE | DONE — pull/apply events via logSyncEvent, clock offset persisted, pull console.logs removed |
| 07 | `07-provider-internals-logging.md` | 3 | 03, 04 | DONE | DONE — push/pull/subscribe console.logs replaced with logSyncEvent, no new tsc/test/lint failures |
| 08 | `08-export-backend.md` | 3 | 01, 03 | DONE | DONE — exportLogs.ts (NDJSON serializer + recent-cycles) + tests; tsc/lint clean, 7/7 pass |
| 09 | `09-export-share-hook.md` | 3 | 08 | DONE | DONE — useSyncLogsExport.ts + expo-sharing dep; tsc no new errors, lint clean, tests match baseline |
| 10 | `10-export-ui.md` | 3 | 09 | DONE | DONE — SyncLogsCard wired into settings, i18n both locales |
| — | `LAST-verification.md` | final | all above | DONE | DONE — pass-with-issues (first pass) + PASS (follow-up pass after 11-14); both in VERIFICATION_REPORT.md |
| 11 | `11-cycle-complete-counts.md` | follow-up | 01-10 (DONE) | DONE | DONE — cycle_complete carries pushed/pulled/rejectedCount via addCycleStat |
| 12 | `12-provider-crypto-event-cap.md` | follow-up | 01-10 (DONE) | DONE | DONE — cap provider crypto warn events at 50 + aggregate (report Issue #2) |
| 13 | `13-export-cycleid-filter.md` | follow-up | 01-10 (DONE) | DONE | DONE — cycleId Input wired into exportLogs + i18n + test |
| 14 | `14-dev-nesting-assertion.md` | follow-up | 01-10 (DONE) | DONE | DONE — dev-only console.warn on nested cycle in runSyncCycle + 3 extended tests; tsc/lint/test match baseline |

## Notes

- Tasks 02 and 03 are independent of each other (both need only 01); 05/06/07 are
  independent of each other (each needs 04). Sequential numbering is a suggested order,
  not a hard constraint beyond the Preconditions column.
- Phase 4 (remote log aggregation) is **deferred** and intentionally has no task files.
- Tasks 11-14 are follow-ups from the verification pass
  (`VERIFICATION_REPORT.md`, Issues #1-#4). They are independent of each other;
  all need only 01-10 DONE. Task 12 is the highest-priority item (see its task
  file), but `NEXT_TASK.md` still dispatches by lowest number, so 11 is picked
  up first unless triaged manually.
- **Deferred (no task file):** `lib/sync/syncIdMap.ts:49,71` still
  `console.warn('[sync-id-map] …')` instead of `logSyncEvent` — outside the
  original plan's scope, so intentionally not a task; revisit if those warns
  ever need to appear in exports.
- Once tasks 11-14 are all DONE, run a **second LAST-verification pass**: point
  a fresh strong-model session at `LAST-verification.md` (its process is
  reusable as-is; it should re-check the report's Issue #1-#4 items and the
  full gate). Do not create a new verification task file.
- Keep this table's Status column in sync with each task file's Status field after any
  change (manual, no automation).
