# 08 — Model Management (Settings UI + `ModelRegistry`)

> **NEW in v3** (decisions #4 + #5). Instead of auto-downloading on first
> extraction (v2), model downloads are **user-driven from Settings**. This
> subtask builds the `ModelRegistry` (MMKV-backed state) and a minimal Settings
> screen that lists installed/available models, supports download/delete,
> shows disk usage + version, and selects a default. Only a minimal MVP UI is
> required, but the architecture supports the full direction.
>
> **v3.1:** open question B (`expo-file-system`) is now **RESOLVED** — confirmed
> as the filesystem library. All `⚠️ PENDING CONFIRMATION (open Q B)` markers
> below are lifted; implement the helpers directly against `expo-file-system`.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/registry.ts` | **CREATE.** `ModelRegistry` — MMKV-backed installed/default state + `getDefaultManifest()` + download/delete orchestration + progress callback. |
| `lib/ai/index.ts` | **MODIFY.** Re-export `./registry` (`ModelRegistry`, `getDefaultManifest`, types). |
| `domains/settings/components/ModelManagementSection.tsx` | **CREATE.** The Settings UI section (native only). |
| `domains/settings/SettingsScreen.tsx` | **MODIFY.** Mount the new section (native only). |
| `domains/settings/index.ts` (or existing barrel) | **MODIFY.** Re-export the section. |
| `package.json` | **MODIFY.** Add `expo-file-system` (✅ confirmed — open Q B resolved). |

> `lib/ai/registry.ts` is infrastructure (no domain knowledge). The Settings UI
> lives in the `settings` domain per AGENTS.md. The UI imports from `@/lib/ai`
> (allowed — `lib/` is infrastructure).

## Dependencies

- **`02-types-interfaces.md`** — `ModelManifest`, `ModelFile`.
- **`04-llama-rn-driver.md`** — `MODEL_CATALOG` + `QWEN3_VL_2B_MANIFEST` from `lib/ai/catalog.ts` (the list of known manifests).

## ✅ Resolved: open question B (`expo-file-system`) — v3.1

Downloads + file-presence checks need a filesystem API. **`expo-file-system`
is confirmed** as the dependency (user decision, v3.1). Implement the
`downloadFile` / `fileExists` / `deleteFile` helpers directly against it.
`package.json` gets `expo-file-system` added. The driver (subtask 04) also
uses `fileExists` (exported from here via `lib/ai/index.ts`).

> **Note on the AI pipeline boundary:** `ReceiptImageProcessor` (subtask 11)
> uses `expo-image-manipulator` for image preprocessing (EXIF/resize/compress),
> and writes the processed image to disk via `expo-file-system`. This subtask's
> `fileExists` helper is for **model files**, not receipt images — keep them
> separate (the processor owns receipt-image writes; the registry owns model
> writes). Both use `expo-file-system`, but into different directories.

## `lib/ai/registry.ts` — `ModelRegistry`

State persisted in MMKV (`lib/mmkv.ts`):
- `ai_installed_models`: JSON array of `{ manifestId, version, installedAt, fileChecksums? }`
- `ai_default_model`: the selected default manifest id (string)

```ts
import { MMKV } from '@/lib/mmkv';              // existing singleton
import { MODEL_CATALOG, QWEN3_VL_2B_MANIFEST } from './catalog';
import type { ModelManifest, ModelFile } from './types';

const INSTALLED_KEY = 'ai_installed_models';
const DEFAULT_KEY = 'ai_default_model';

export type DownloadProgress = (info: {
  manifestId: string;
  file: ModelFile;                              // which file is in flight
  downloadedBytes: number;
  totalBytes: number;
  /** Aggregate percent 0..100 across ALL files in the manifest. */
  percent: number;
}) => void;

export interface InstalledModel {
  manifestId: string;
  version: string;
  installedAt: number;
}

// ── Read state ────────────────────────────────────────────────────────

export function getInstalledModels(): InstalledModel[] {
  const raw = MMKV.getString(INSTALLED_KEY);
  return raw ? JSON.parse(raw) : [];
}

export function isInstalled(manifestId: string): boolean {
  return getInstalledModels().some((m) => m.manifestId === manifestId);
}

export function getDefaultManifest(): ModelManifest {
  const defaultId = MMKV.getString(DEFAULT_KEY);
  const found = MODEL_CATALOG.find((m) => m.id === defaultId);
  // Fall back to the first catalog entry (the shipped Qwen manifest) if no
  // default is set OR the default's manifest isn't in the catalog anymore.
  return found ?? MODEL_CATALOG[0] ?? QWEN3_VL_2B_MANIFEST;
}

// ── Mutate state ──────────────────────────────────────────────────────

export function setDefaultModel(manifestId: string): void {
  MMKV.set(DEFAULT_KEY, manifestId);
}

/**
 * Download all files for a manifest, in sequence, into the app's document
 * directory. Reports aggregate progress across all files (weighted by size).
 * Cancellable via AbortSignal. On success, records the model as installed.
 *
 * v3.1: expo-file-system is confirmed (open Q B resolved). Implement directly.
 */
export async function downloadModel(
  manifest: ModelManifest,
  onProgress?: DownloadProgress,
  signal?: AbortSignal,
): Promise<void> {
  const totalBytes = manifest.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  let downloadedSoFar = 0;

  for (const file of manifest.files) {
    if (signal?.aborted) throw new Error('download aborted');
    const onFileProgress = (fileDownloaded: number) => {
      const aggregate = totalBytes > 0 ? ((downloadedSoFar + fileDownloaded) / totalBytes) * 100 : null;
      onProgress?.({
        manifestId: manifest.id,
        file,
        downloadedBytes: fileDownloaded,
        totalBytes: file.sizeBytes,
        percent: aggregate,
      });
    };
    await downloadFile(file, onFileProgress, signal);   // helper
    downloadedSoFar += file.sizeBytes;
  }

  // Record as installed.
  const installed = getInstalledModels().filter((m) => m.manifestId !== manifest.id);
  installed.push({ manifestId: manifest.id, version: manifest.version, installedAt: Date.now() });
  MMKV.set(INSTALLED_KEY, JSON.stringify(installed));
}

export async function deleteModel(manifestId: string): Promise<void> {
  const manifest = MODEL_CATALOG.find((m) => m.id === manifestId);
  if (!manifest) return;
  for (const file of manifest.files) {
    await deleteFile(file.filename);                     // helper
  }
  const installed = getInstalledModels().filter((m) => m.manifestId !== manifestId);
  MMKV.set(INSTALLED_KEY, JSON.stringify(installed));
  // If the deleted model was the default, clear/reset the default.
  if (MMKV.getString(DEFAULT_KEY) === manifestId) {
    MMKV.delete(DEFAULT_KEY);
  }
}

/**
 * Disk usage for a manifest (sum of its file sizes), or total across all
 * installed models if no manifestId given.
 */
export function getDiskUsage(manifestId?: string): number {
  const installed = getInstalledModels();
  const targets = manifestId
    ? MODEL_CATALOG.filter((m) => m.id === manifestId && installed.some((i) => i.manifestId === m.id))
    : MODEL_CATALOG.filter((m) => installed.some((i) => i.manifestId === m.id));
  return targets.reduce((sum, m) => sum + m.files.reduce((s, f) => s + f.sizeBytes, 0), 0);
}
```

### Filesystem helpers (✅ open Q B resolved — implement with `expo-file-system`)

```ts
import * as FileSystem from 'expo-file-system';

// Model files live in the app's document directory. (Receipt images handled
// separately by ReceiptImageProcessor — subtask 11 — into its own subdir.)
const MODELS_DIR = FileSystem.documentDirectory + 'ai-models/';

async function downloadFile(file: ModelFile, onProgress: (bytes: number) => void, signal?: AbortSignal): Promise<void> {
  await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });
  const dest = MODELS_DIR + file.filename;
  const resumable = FileSystem.createDownloadResumable(
    hfUrl(file), dest, {}, (d) => onProgress(d.totalBytesWritten),
  );
  await resumable.downloadAsync();  // throws on network failure; caller surfaces
  if (signal?.aborted) { await FileSystem.deleteAsync(dest, { idempotent: true }); throw new Error('download aborted'); }
}

export async function fileExists(filename: string): Promise<string | null> {
  const path = MODELS_DIR + filename;
  const info = await FileSystem.getInfoAsync(path);
  return info.exists ? path : null;
}

async function deleteFile(filename: string): Promise<void> {
  await FileSystem.deleteAsync(MODELS_DIR + filename, { idempotent: true });
}

function hfUrl(file: ModelFile): string {
  const rev = file.hfRevision ? `/resolve/${file.hfRevision}` : '/resolve/main';
  return `https://huggingface.co/${file.hfRepo}${rev}/${file.filename}`;
}
```

> `fileExists` is **exported** because subtask 04's driver needs it to check
> model-file presence without downloading. Keep it in this file (or a sibling
> `lib/ai/fileSystem.ts`) and re-export from `lib/ai/index.ts` so the driver
> imports from `@/lib/ai`.

## `ModelManagementSection.tsx` — minimal Settings UI (native only)

A Settings section that renders only on native (`Platform.OS !== 'web'` —
llama.rn can't load on web). Shows:

1. **Installed models** — a list of `MODEL_CATALOG` entries that are in
   `getInstalledModels()`. Each row shows: `displayName`, `version`, disk
   usage (human-readable, e.g. "2.0 GB"), and a "Delete" button
   (`useConfirm`-gated, matching the existing destructive-button convention).
   The currently-default model is marked with a badge / radio.
2. **Available models** — `MODEL_CATALOG` entries NOT installed. Each row
   shows: `displayName`, `description`, download size, and a "Download"
   button. Downloading shows a progress bar (aggregate %, from `downloadModel`'s
   callback) + a Cancel button (aborts the `AbortController`).
3. **Default selection** — tapping an installed model sets it as default
   (`setDefaultModel`). The default is what `getLocalModelDriver()` (subtask
   06) resolves.

```tsx
import React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useTheme } from '@/shared/ui/theme';
import { Body, Button } from '@/shared/ui/components';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { t } from '@/i18n';
import {
  MODEL_CATALOG,
  downloadModel,
  deleteModel,
  getInstalledModels,
  getDefaultManifest,
  setDefaultModel,
  getDiskUsage,
} from '@/lib/ai';
import type { ModelManifest } from '@/lib/ai';

export function ModelManagementSection() {
  // ── Native only — web can't run llama.rn. ─────────────────────────
  if (Platform.OS === 'web') return null;

  const { colors } = useTheme();
  const { showConfirm } = useConfirm();
  const [installed, setInstalled] = React.useState(getInstalledModels());
  const [defaultId, setDefaultId] = React.useState(getDefaultManifest().id);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  // ... refresh installed/default from MMKV on mount + after download/delete.
  // ... render the installed list + available list + progress UI per above.
  // ... Delete button uses showConfirm({ title: t('settings.ai_model_delete_title'),
  //         message: ..., destructive: true, onConfirm: () => deleteModel(...) }).
  // ... Download button: const ac = new AbortController(); abortRef.current = ac;
  //         await downloadModel(manifest, ({ percent }) => setProgress(percent), ac.signal);
  // ... Cancel button: abortRef.current?.abort(); setDownloadingId(null); setProgress(null);
  // ... Default select: setDefaultModel(manifest.id); setDefaultId(manifest.id);
  // ... All user-facing strings via t('settings.ai_model_*') (subtask 10).
  return null; // implement per the description above
}
```

> Reuse the existing `useConfirm` pattern from `FinanceTransactionEditorModal`
> for the delete confirmation (the codebase already gates all destructive
> buttons this way). Use `useTheme()` colors throughout — no hardcoded values.

## Acceptance criteria

- [ ] `lib/ai/registry.ts` exists with `getInstalledModels`, `isInstalled`, `getDefaultManifest`, `setDefaultModel`, `downloadModel`, `deleteModel`, `getDiskUsage`, and the exported `fileExists` helper.
- [ ] State persists in MMKV (`ai_installed_models`, `ai_default_model` keys).
- [ ] `getDefaultManifest()` falls back to `MODEL_CATALOG[0]` when no default is set or the default isn't in the catalog.
- [ ] `downloadModel` reports **aggregate** progress across all manifest files (weighted by `sizeBytes`), with a per-file `file` field for the UI label.
- [ ] `deleteModel` removes the files AND the installed record AND clears the default if the deleted model was default.
- [ ] `ModelManagementSection.tsx` renders only on native (`Platform.OS === 'web'` → `null`), uses `useTheme()`, and shows installed/available lists + download/delete/default with progress.
- [ ] Delete is `useConfirm`-gated (matches the existing destructive-button convention).
- [ ] Download is cancellable via `AbortController`.
- [ ] `fileExists` is re-exported from `lib/ai/index.ts` (subtask 04's driver imports it).
- [ ] All user-facing strings go through `t('settings.ai_model_*')` (subtask 10) — no hardcoded text.
- [ ] `expo-file-system` added to `package.json` (✅ open Q B resolved in v3.1).
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- This is the subtask that owns the download state machine (which v2 had put in the driver). The driver (subtask 04) only reads from disk — it never downloads.
- The aggregate-progress weighting: `percent = (downloadedSoFar + currentFileDownloaded) / totalBytes * 100`. For Qwen3-VL (1.6 GB model + 445 MB mmproj), the model is ~78% of total, mmproj ~22%. The UI sees a monotonic 0→100 across both files.
- Keep the filesystem helpers (`downloadFile`/`fileExists`/`deleteFile`) in their own section so they're easy to find. Open Q B is resolved (`expo-file-system`), but the isolation is still good hygiene — a future swap (e.g. a native FS lib) touches only these three functions.
- **Model files vs. receipt images:** model files live in `FileSystem.documentDirectory + 'ai-models/'`; receipt images (preprocessed by `ReceiptImageProcessor`, subtask 11) live in a separate directory (see subtask 11's `ReceiptImageProcessorConfig.outputDirectory`). Don't mix them.
- The Settings UI is "minimal MVP" — a flat list, not a polished design system showcase. Don't over-invest in visuals; the architecture (registry + catalog + manifest) is the deliverable, not the chrome.
- If MMKV isn't already set up for arbitrary string keys, check `lib/mmkv.ts` — the existing singleton should support `getString`/`set`/`delete`. Mirror how other features persist settings.
- Do NOT auto-download anything on app launch or on first extraction. Downloads are explicit user actions here. The extraction flow (subtask 09) throws `ModelUnavailableError` and routes to this screen.
- Version field: when a manifest's `version` changes in `catalog.ts`, an installed model with an older version should surface an "Update available" hint (optional for MVP — a stretch goal; the core requirement is just showing the installed version).
