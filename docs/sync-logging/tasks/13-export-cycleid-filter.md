# Task 13 — Export UI: cycleId paste-in filter

- Status: DONE
- Note: DONE — cycleId Input wired into exportLogs + i18n keys + source-contract test

## Goal

Add an optional cycleId text filter to the sync-logs export UI, so a user can
paste a cycle ID (e.g. from another device's exported logs) and export only
that cycle's rows.

## Preconditions

- 01-10 (DONE)

## Context

- **This task is UI-only.** The backend and hook already support cycleId end
  to end — do not touch `lib/sync/`:
  - `exportSyncLogsToNdjson` filters on `cycleId`
    (`lib/sync/exportLogs.ts:37`; covered by the test at
    `lib/sync/exportLogs.test.ts:212`).
  - `useSyncLogsExport` already accepts and passes through `cycleId`
    (`domains/settings/hooks/useSyncLogsExport.ts:11-15` opts, pass-through at
    line 32).
- File to extend: `domains/settings/components/SyncLogsCard.tsx`.
  - Current filter UI is the Chip row at lines 60-69 (errors-only toggle +
    range 24h/7d/all).
  - The export Button at lines 107-117 calls
    `exportLogs({ sinceHours: RANGE_HOURS[range], errorsOnly })`.
- Text input component: use the existing themed `Input` from
  `@/shared/ui/components` (`shared/ui/components/Input.tsx`, exported from the
  barrel at `shared/ui/components/index.ts:10`). It takes `label`/`hint` plus
  standard `TextInputProps` and handles theming internally — no hardcoded
  colors/fonts. `SyncLogsCard` already imports from that barrel.
- i18n: add two keys to **both** `i18n/es.ts` (source of truth, in the
  `settings.*` block alongside the existing `sync_logs_*` keys, ~line 1069ff)
  and `i18n/en.ts` (~line 1068ff):
  - `sync_logs_filter_cycle_id_label` — e.g. "Filtrar por ciclo" / "Filter by cycle"
  - `sync_logs_filter_cycle_id_placeholder` — e.g. "Pega un ID de ciclo" / "Paste a cycle ID"
- Behavior: a trimmed non-empty input exports with `cycleId: trimmed`; an empty
  or whitespace-only input exports with `cycleId: undefined` (filter off).
- Scope guard: the input affects **export only** — the recent-cycles list is
  not filtered by it. Out of scope (do not build): tapping a recent-cycle row
  to auto-fill the input.

## Steps

1. Add the two i18n keys to `i18n/es.ts` and `i18n/en.ts`.
2. In `SyncLogsCard.tsx`:
   - Add `const [cycleId, setCycleId] = useState('')`.
   - Render an `<Input>` below the filter Chip row with
     `label={t('settings.sync_logs_filter_cycle_id_label')}`,
     `placeholder={t('settings.sync_logs_filter_cycle_id_placeholder')}`,
     `value={cycleId}`, `onChangeText={setCycleId}`,
     `autoCapitalize="none"`, `autoCorrect={false}`.
   - Update the export Button's `onPress` to pass
     `cycleId: cycleId.trim() || undefined` alongside the existing opts.
3. (Optional, suggested) Add a small source-contract test that reads
   `SyncLogsCard.tsx` and asserts the input is wired into the `exportLogs`
   call with a `cycleId` key — mirror the read-the-source style of
   `domains/finance/hooks/useRecurringStatus.test.ts`.

## Acceptance criteria

- `npx tsc --noEmit` adds no new errors vs baseline; `npm run lint` passes.
- `npm run test` shows no new stable failures vs baseline.
- Both i18n keys exist in `i18n/es.ts` and `i18n/en.ts` (grep each key in
  each file).
- Source inspection confirms: the `Input` value flows into
  `exportLogs({ ..., cycleId })`; an empty input omits the filter.
- No `lib/sync/` files modified (this is UI-only).
- Domain boundaries respected: only `domains/settings/*`, `@/i18n`,
  `@/shared/*` imports.
