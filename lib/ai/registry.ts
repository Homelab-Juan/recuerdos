import { Paths, File, Directory } from 'expo-file-system';
import { getStringItem, setStringItem, removeItem } from '@/lib/mmkv';
import { MODEL_CATALOG, QWEN3_VL_2B_MANIFEST } from './catalog';
import type { ModelFile, ModelManifest } from './types';

const INSTALLED_KEY = 'ai_installed_models';
const DEFAULT_KEY = 'ai_default_model';

let _modelsDir: Directory | null = null;

function getModelsDir(): Directory {
  if (!_modelsDir) {
    _modelsDir = new Directory(Paths.document, 'ai-models');
  }
  return _modelsDir;
}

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
  return found ?? MODEL_CATALOG[0] ?? QWEN3_VL_2B_MANIFEST;
}

export function setDefaultModel(manifestId: string): void {
  setStringItem(DEFAULT_KEY, manifestId);
}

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
    };
    await downloadFile(file, onFileProgress, signal);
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
}

export async function deleteModel(manifestId: string): Promise<void> {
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

async function downloadFile(
  file: ModelFile,
  onProgress: (bytes: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const dir = getModelsDir();
  if (!dir.exists) {
    dir.create({ idempotent: true });
  }
  const destFile = new File(dir, file.filename);
  if (destFile.exists) {
    destFile.delete();
  }
  const task = File.createDownloadTask(hfUrl(file), destFile, {
    onProgress: (d) => onProgress(d.bytesWritten),
    signal,
  });
  await task.downloadAsync();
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
  const file = new File(getModelsDir(), filename);
  return file.exists ? file.uri : null;
}
