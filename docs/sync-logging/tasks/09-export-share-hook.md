# Task 09 — Export share hook + `expo-sharing` dependency

- Status: DONE
- Note: DONE — useSyncLogsExport.ts + expo-sharing dep; tsc no new errors, lint clean, tests match baseline

## Goal

Add a `useSyncLogsExport` hook that turns the NDJSON backend into a shareable file
(native share sheet via `expo-sharing`, clipboard fallback) or a web download. Add the
`expo-sharing` dependency.

## Preconditions

- Task 08 (DONE) — `exportSyncLogsToNdjson` / `listRecentSyncCycles` available.

## Context

- Existing hook precedent: `domains/settings/hooks/useDatabaseExport.ts` (web → Blob
  download; native → clipboard). Mirror its shape (`status`, `error`, `export()`).
- `expo-file-system` new API (`File`, `Paths`) is already used in `lib/mmkv.ts`.
- **Add `expo-sharing`** to dependencies (plan §9 decision 1): `npx expo install expo-sharing`.
  Its API: `import * as Sharing from 'expo-sharing'; await Sharing.shareAsync(uri, { mimeType, dialogTitle })`.
- Fallback: if `Sharing.isAvailableAsync()` is false, copy to clipboard via `expo-clipboard`
  (only for short exports ≤ ~500 lines; warn otherwise).

Hook shape:

```ts
type ExportStatus = 'idle' | 'exporting' | 'shared' | 'copied' | 'downloaded' | 'error'
export function useSyncLogsExport(): {
  status: ExportStatus
  error: string | null
  exportLogs(opts?: { sinceHours?: number; errorsOnly?: boolean; cycleId?: string }): Promise<void>
  resetStatus(): void
}
```

## Steps

1. `npx expo install expo-sharing` (adds to package.json + package-lock).
2. Create `domains/settings/hooks/useSyncLogsExport.ts`:
   - `exportLogs()` calls `exportSyncLogsToNdjson`, then:
     - **web**: create Blob + anchor download (copy from `useDatabaseExport`).
     - **native**: write NDJSON to `new File(Paths.cache, filename)`; if `Sharing.isAvailableAsync()`
       → `shareAsync`; else clipboard fallback (short exports only).
   - Filename: `sync-logs-{clientIdPrefix}-{ISO-ts}.ndjson` (clientIdPrefix = first 8 chars).
3. No UI yet (task 10).

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run lint` passes.
- `grep "expo-sharing" package.json` matches a real version.
- Hook compiles and mirrors `useDatabaseExport` status/error handling.
