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
| — | `LAST-verification.md` | final | all above | TODO | run by a strong model, not the small implementer |

## Notes

- Tasks 02 and 03 are independent of each other (both need only 01); 05/06/07 are
  independent of each other (each needs 04). Sequential numbering is a suggested order,
  not a hard constraint beyond the Preconditions column.
- Phase 4 (remote log aggregation) is **deferred** and intentionally has no task files.
- Keep this table's Status column in sync with each task file's Status field after any
  change (manual, no automation).
