# Task 10 — Export UI (SyncLogsCard + i18n)

- Status: DONE
- Note: DONE — SyncLogsCard in settings general tab, i18n keys both locales, tsc no new errors, lint clean, tests match baseline

## Goal

Add a `SyncLogsCard` to the Settings screen (with a recent-cycles list + export controls),
wire it in, and add i18n keys for both locales.

## Preconditions

- Task 09 (DONE) — `useSyncLogsExport` hook.

## Context

- Screen: `domains/settings/SettingsScreen.tsx` (general tab). Add a `<Section>` +
  `<ThemedCard><SyncLogsCard /></ThemedCard>` next to the `ExportDatabaseCard` section.
- Card precedent: `domains/settings/components/ExportDatabaseCard.tsx` (uses `useTheme`,
  `Stack`, `Body`, `Button`, `Caption`, `ThemedCard`, `t(...)`).
- Barrel: `domains/settings/components/index.ts` re-exports components — add `SyncLogsCard`.
- i18n: add keys to **both** `i18n/es.ts` (source of truth) and `i18n/en.ts`, under the
  existing `settings.*` namespace (see `settings.export_db_button` at ~line 1041 in es.ts).

New i18n keys (settings.* namespace):
- `sync_logs_title`, `sync_logs_description`, `sync_logs_export_button`,
  `sync_logs_exporting`, `sync_logs_shared`, `sync_logs_copied`, `sync_logs_downloaded`,
  `sync_logs_error`, `sync_logs_recent_title`, `sync_logs_empty`,
  `sync_logs_filter_errors_only`, `sync_logs_last_24h`, `sync_logs_last_7d`, `sync_logs_all`.

## Steps

1. Add the i18n keys to `i18n/es.ts` and `i18n/en.ts`.
2. Create `domains/settings/components/SyncLogsCard.tsx`:
   - Use `useSyncLogsExport` + `listRecentSyncCycles` (load a few recent cycles into local state).
   - Render: description caption, recent-cycles list (trigger/outcome/duration/errorCount),
     filter controls (errors-only toggle + range: 24h/7d/all), and an export Button with
     status message (shared/copied/downloaded/error).
   - All styling via `useTheme()`; no hardcoded colors/fonts.
3. Export `SyncLogsCard` from `domains/settings/components/index.ts`.
4. Wire into `SettingsScreen.tsx` general tab.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run lint` passes (domain boundaries: only `domains/settings/*` + `@/lib` + `@/i18n` + `@/shared/*`).
- `npm run test` shows no new stable failures.
- Keys exist in both `i18n/es.ts` and `i18n/en.ts` (grep each key in both files).
