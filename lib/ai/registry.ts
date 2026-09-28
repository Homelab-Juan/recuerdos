import { Paths, File, Directory, DownloadTask } from 'expo-file-system';
import type { DownloadPauseState } from 'expo-file-system';
import { Platform } from 'react-native';
import { getStringItem, setStringItem, removeItem } from '@/lib/kvStore';
import { MODEL_CATALOG, GEMMA_4_E2B_MANIFEST } from './catalog';
import type { ModelFile, ModelManifest } from './types';

const INSTALLED_KEY = 'ai_installed_models';
const DEFAULT_KEY = 'ai_default_model';
const ACTIVE_DOWNLOAD_KEY = 'ai_active_download';

let _modelsDir: Directory | null = null;

function getModelsDir(): Directory {
  if (!_modelsDir) {
    _modelsDir = new Directory(Paths.document, 'ai-models');
  }
  return _modelsDir;
}

// ── Public types ────────────────────────────────────────────────────────────

export type DownloadProgress = (info: {
  manifestId: string;
  file: ModelFile;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}) => void;

export interface InstalledModel {
  manifestId: string;
  version: string;
  installedAt: number;
}

export interface ActiveDownloadMeta {
  manifestId: string;
  fileIndex: number;
  bytesDownloaded: number;
  totalManifestBytes: number;
  pauseState: string | null;
  startedAt: number;
}

// ── Module-level live state (survives component unmount) ────────────────────

let _activeTask: DownloadTask | null = null;
let _activeManifestId: string | null = null;

export function getActiveTask(): DownloadTask | null {
  return _activeTask;
}

export function getActiveManifestId(): string | null {
  return _activeManifestId;
}

// ── Persisted active-download state (kvStore) ────────────────────────────────

export function getActiveDownloadMeta(): ActiveDownloadMeta | null {
  const raw = getStringItem(ACTIVE_DOWNLOAD_KEY);
  return raw ? JSON.parse(raw) : null;
}

function saveActiveDownloadMeta(meta: ActiveDownloadMeta): void {
  setStringItem(ACTIVE_DOWNLOAD_KEY, JSON.stringify(meta));
}

export function clearActiveDownloadMeta(): void {
  removeItem(ACTIVE_DOWNLOAD_KEY);
}

/**
 * Pause the active download and persist the pause state to `@/lib/kvStore`.
 * Returns the updated meta, or null if nothing was active.
 */
export async function pauseActiveDownload(): Promise<ActiveDownloadMeta | null> {
  const task = _activeTask;
  const existing = getActiveDownloadMeta();
  if (!existing) return null;

  if (task) {
    try {
      await task.pauseAsync();
      const state = task.savable();
      const updated = { ...existing, pauseState: JSON.stringify(state) };
      saveActiveDownloadMeta(updated);
      return updated;
    } catch {
      return existing;
    }
  }
  return existing;
}

// ── Installed-model helpers ─────────────────────────────────────────────────

export function getInstalledModels(): InstalledModel[] {
  const raw = getStringItem(INSTALLED_KEY);
  return raw ? JSON.parse(raw) : [];
}

export function isInstalled(manifestId: string): boolean {
  return getInstalledModels().some((m) => m.manifestId === manifestId);
}

export function getDefaultManifest(): ModelManifest {
  const defaultId = getStringItem(DEFAULT_KEY);
  const found = MODEL_CATALOG.find((m) => m.id === defaultId);
  return found ?? MODEL_CATALOG[0] ?? GEMMA_4_E2B_MANIFEST;
}

export function setDefaultModel(manifestId: string): void {
  setStringItem(DEFAULT_KEY, manifestId);
}

export async function deleteModel(manifestId: string): Promise<void> {
  // Browser models are managed by the wllama provider, which caches them in
  // OPFS. This registry is for native llama.rn files only.
  if (Platform.OS === 'web') return;

  const manifest = MODEL_CATALOG.find((m) => m.id === manifestId);
  if (!manifest) return;
  for (const file of manifest.files) {
    await deleteFile(file.filename);
  }
  const installed = getInstalledModels().filter(
    (m) => m.manifestId !== manifestId,
  );
  setStringItem(INSTALLED_KEY, JSON.stringify(installed));
  if (getStringItem(DEFAULT_KEY) === manifestId) {
    removeItem(DEFAULT_KEY);
  }
}

export function getDiskUsage(manifestId?: string): number {
  const installed = getInstalledModels();
  const targets = manifestId
    ? MODEL_CATALOG.filter(
        (m) =>
          m.id === manifestId &&
          installed.some((i) => i.manifestId === m.id),
      )
    : MODEL_CATALOG.filter((m) =>
        installed.some((i) => i.manifestId === m.id),
      );
  return targets.reduce(
    (sum, m) => sum + m.files.reduce((s, f) => s + f.sizeBytes, 0),
    0,
  );
}

// ── Download orchestration ──────────────────────────────────────────────────

/**
 * Download all files for a manifest. Supports pause/resume via saved state:
 * pass `savedState` from `getActiveDownloadMeta()` to resume.
 */
export async function downloadModel(
  manifest: ModelManifest,
  onProgress?: DownloadProgress,
  signal?: AbortSignal,
  savedState?: ActiveDownloadMeta | null,
): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('Native model downloads are unavailable on web. Use the web model manager.');
  }

  const totalBytes = manifest.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const startFileIndex = savedState?.fileIndex ?? 0;
  // Only count fully completed files as base — the resumed task's onProgress
  // reports total bytes written to the current file (including pre-pause data),
  // so including the current file's partial bytes would double-count them.
  let downloadedSoFar = 0;
  if (savedState) {
    for (let i = 0; i < startFileIndex; i++) {
      downloadedSoFar += manifest.files[i].sizeBytes;
    }
  }

  _activeManifestId = manifest.id;

  for (let i = startFileIndex; i < manifest.files.length; i++) {
    const file = manifest.files[i];
    if (signal?.aborted) throw new Error('download aborted');

    const filePauseState =
      i === startFileIndex && savedState?.pauseState
        ? (JSON.parse(savedState.pauseState) as DownloadPauseState)
        : undefined;

    const onFileProgress = (fileDownloaded: number) => {
      const aggregate =
        totalBytes > 0
          ? ((downloadedSoFar + fileDownloaded) / totalBytes) * 100
          : 0;
      onProgress?.({
        manifestId: manifest.id,
        file,
        downloadedBytes: fileDownloaded,
        totalBytes: file.sizeBytes,
        percent: aggregate,
      });
      saveActiveDownloadMeta({
        manifestId: manifest.id,
        fileIndex: i,
        bytesDownloaded: downloadedSoFar + fileDownloaded,
        totalManifestBytes: totalBytes,
        pauseState: null,
        startedAt: savedState?.startedAt ?? Date.now(),
      });
    };

    await downloadFile(file, onFileProgress, signal, filePauseState);
    downloadedSoFar += file.sizeBytes;
  }

  const installed = getInstalledModels().filter(
    (m) => m.manifestId !== manifest.id,
  );
  installed.push({
    manifestId: manifest.id,
    version: manifest.version,
    installedAt: Date.now(),
  });
  setStringItem(INSTALLED_KEY, JSON.stringify(installed));
  clearActiveDownloadMeta();
  _activeManifestId = null;
}

async function downloadFile(
  file: ModelFile,
  onProgress: (bytes: number) => void,
  signal?: AbortSignal,
  savedState?: DownloadPauseState,
): Promise<void> {
  const dir = getModelsDir();
  if (!dir.exists) {
    dir.create({ idempotent: true });
  }
  const destFile = new File(dir, file.filename);

  if (destFile.exists && !savedState) {
    const info = destFile.info();
    if (info.size === file.sizeBytes) return;
    destFile.delete();
  }

  const task: DownloadTask = savedState
    ? DownloadTask.fromSavable(savedState, {
        onProgress: (d) => onProgress(d.bytesWritten),
        signal,
      })
    : File.createDownloadTask(hfUrl(file), destFile, {
        onProgress: (d) => onProgress(d.bytesWritten),
        signal,
      });

  _activeTask = task;
  try {
    if (savedState) {
      await task.resumeAsync();
    } else {
      await task.downloadAsync();
    }
  } finally {
    _activeTask = null;
  }

  if (signal?.aborted) {
    if (destFile.exists) {
      destFile.delete();
    }
    throw new Error('download aborted');
  }
}

async function deleteFile(filename: string): Promise<void> {
  const file = new File(getModelsDir(), filename);
  if (file.exists) {
    file.delete();
  }
}

function hfUrl(file: ModelFile): string {
  const rev = file.hfRevision ? `/resolve/${file.hfRevision}` : '/resolve/main';
  return `https://huggingface.co/${file.hfRepo}${rev}/${file.filename}`;
}

export async function fileExists(
  filename: string,
): Promise<string | null> {
  // Web models live in the wllama-managed OPFS cache and are not addressable
  // as native filesystem URIs.
  if (Platform.OS === 'web') return null;

  const file = new File(getModelsDir(), filename);
  return file.exists ? file.uri : null;
}
