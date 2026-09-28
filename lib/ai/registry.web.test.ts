import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

vi.mock('expo-file-system', () => ({
  Paths: { document: {} },
  File: class {
    constructor() {
      throw new Error('expo-file-system is not supported on web');
    }
  },
  Directory: class {
    constructor() {
      throw new Error('expo-file-system is not supported on web');
    }
  },
  DownloadTask: { fromSavable: vi.fn() },
}));

vi.mock('@/lib/kvStore', () => ({
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

import {
  deleteModel,
  downloadModel,
  fileExists,
  getDefaultManifest,
  getInstalledModels,
} from './registry';

describe('AI model registry on web', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports native model files as unavailable without touching expo-file-system', async () => {
    await expect(fileExists('model.gguf')).resolves.toBeNull();
  });

  it('rejects native model downloads on web without touching expo-file-system', async () => {
    await expect(downloadModel(getDefaultManifest())).rejects.toThrow(/web model manager/i);
  });

  it('does not delete native model metadata or files on web', async () => {
    await expect(deleteModel(getDefaultManifest().id)).resolves.toBeUndefined();
    expect(getInstalledModels()).toEqual([]);
  });
});
