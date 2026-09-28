import { beforeEach, describe, expect, it, vi } from 'vitest';

const kvMocks = vi.hoisted(() => ({
  getStringItem: vi.fn(),
  setStringItem: vi.fn(),
  removeItem: vi.fn(),
}));

vi.mock('@/lib/kvStore', () => ({
  getStringItem: kvMocks.getStringItem,
  setStringItem: kvMocks.setStringItem,
  removeItem: kvMocks.removeItem,
}));

const { getStringItem, setStringItem, removeItem } = kvMocks;

type Chunk = { choices: Array<{ delta: { content?: string } }> };

type WllamaMock = {
  isModelLoaded: ReturnType<typeof vi.fn>;
  loadModelFromHF: ReturnType<typeof vi.fn>;
  createChatCompletion: ReturnType<typeof vi.fn>;
};

// Hoisted so the mock factory can read it.
const mock = vi.hoisted(() => ({
  impl: null as WllamaMock | null,
  ctorArgs: [] as Array<{ pathConfig: unknown; config: unknown }>,
}));

function makeWllamaMock(options?: {
  isModelLoaded?: boolean;
  loadError?: Error;
  chunks?: string[];
}): WllamaMock {
  const chunks = options?.chunks ?? ['SELECT ', '1'];
  return {
    isModelLoaded: vi.fn(() => options?.isModelLoaded ?? true),
    loadModelFromHF: vi.fn(async () => {
      if (options?.loadError) throw options.loadError;
    }),
    createChatCompletion: vi.fn(async () => {
      async function* stream() {
        for (const piece of chunks) {
          yield { choices: [{ delta: { content: piece } }] };
        }
      }
      return stream();
    }),
  };
}

vi.mock('@wllama/wllama/esm/index.js', () => ({
  Wllama: class {
    isModelLoaded: () => boolean;
    loadModelFromHF: (...args: unknown[]) => Promise<void>;
    createChatCompletion: (...args: unknown[]) => Promise<AsyncIterable<Chunk>>;

    constructor(pathConfig: unknown, config: unknown) {
      const impl = mock.impl;
      if (!impl) throw new Error('wllama mock: no impl set');
      this.isModelLoaded = impl.isModelLoaded;
      this.loadModelFromHF = impl.loadModelFromHF;
      this.createChatCompletion = impl.createChatCompletion;
      mock.ctorArgs.push({ pathConfig, config });
    }
  },
  LoggerWithoutDebug: { debug: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  WEB_MODELS,
  __resetWebProvider,
  createWebEngine,
  downloadWebModel,
  getWebModel,
  getWebModelStatus,
  unloadWebModel,
} from './wllama';

describe('web model manifest', () => {
  it('offers small, browser-sized models', () => {
    expect(WEB_MODELS.length).toBeGreaterThanOrEqual(2);
    for (const model of WEB_MODELS) {
      expect(model.sizeMb).toBeLessThanOrEqual(2000);
      expect(model.repo).toContain('/');
      expect(model.quant).toMatch(/^Q\d/);
    }
  });

  it('finds a model by id', () => {
    expect(getWebModel('qwen2.5-1.5b')?.labelKey).toBe('ai.web_model_qwen_15_label');
    expect(getWebModel('nope')).toBeUndefined();
  });
});

describe('getWebModelStatus', () => {
  beforeEach(() => {
    __resetWebProvider();
    mock.impl = null;
    mock.ctorArgs = [];
    getStringItem.mockReset().mockResolvedValue(null);
    setStringItem.mockReset();
    removeItem.mockReset();
  });

  it('reports no model when none is selected', async () => {
    const status = await getWebModelStatus();
    expect(status.modelId).toBeNull();
    expect(status.loaded).toBe(false);
    expect(status.downloading).toBe(false);
  });

  it('reports loaded when the selected model is in memory', async () => {
    mock.impl = makeWllamaMock({ isModelLoaded: true });
    getStringItem.mockResolvedValue('qwen2.5-1.5b');

    const status = await getWebModelStatus();
    expect(status.modelId).toBe('qwen2.5-1.5b');
    expect(status.loaded).toBe(true);
  });

  it('reports not loaded when the model is selected but not in memory', async () => {
    mock.impl = makeWllamaMock({ isModelLoaded: false });
    getStringItem.mockResolvedValue('qwen2.5-1.5b');

    const status = await getWebModelStatus();
    expect(status.modelId).toBe('qwen2.5-1.5b');
    expect(status.loaded).toBe(false);
  });

  it('survives storage failure', async () => {
    getStringItem.mockRejectedValue(new Error('no storage'));
    const status = await getWebModelStatus();
    expect(status.modelId).toBeNull();
    expect(status.loaded).toBe(false);
  });
});

describe('downloadWebModel', () => {
  beforeEach(() => {
    __resetWebProvider();
    mock.impl = null;
    mock.ctorArgs = [];
    getStringItem.mockReset().mockResolvedValue(null);
    setStringItem.mockReset();
    removeItem.mockReset();
  });

  it('downloads the selected model and persists the selection', async () => {
    mock.impl = makeWllamaMock();

    const onProgress = vi.fn();
    await downloadWebModel('qwen2.5-1.5b', { onProgress });

    expect(mock.impl!.loadModelFromHF).toHaveBeenCalledWith(
      { repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF', quant: 'Q4_K_M' },
      expect.objectContaining({ n_ctx: 32768 }),
    );
    expect(setStringItem).toHaveBeenCalledWith('ai.web.model.selected.v1', 'qwen2.5-1.5b');
    expect(onProgress).toHaveBeenCalledWith(1);
  });

  it('reports progress as a 0–1 fraction', async () => {
    mock.impl = makeWllamaMock();
    mock.impl.loadModelFromHF.mockImplementation(async (_hf: unknown, params: any) => {
      params?.progressCallback?.({ loaded: 50, total: 200 });
      params?.progressCallback?.({ loaded: 200, total: 200 });
    });

    const onProgress = vi.fn();
    await downloadWebModel('qwen2.5-0.5b', { onProgress });

    expect(onProgress).toHaveBeenCalledWith(0.25);
    expect(onProgress).toHaveBeenCalledWith(1);
  });

  it('records the error and rethrows on failure', async () => {
    mock.impl = makeWllamaMock({ loadError: new Error('network down') });

    await expect(downloadWebModel('qwen2.5-1.5b')).rejects.toThrow('network down');

    const status = await getWebModelStatus();
    expect(status.downloading).toBe(false);
    expect(status.error).toBe('network down');
  });

  it('refuses an unknown model', async () => {
    await expect(downloadWebModel('nope')).rejects.toThrow('Unknown web model');
  });

  it('passes the abort signal through', async () => {
    mock.impl = makeWllamaMock();
    const controller = new AbortController();

    await downloadWebModel('qwen2.5-1.5b', { signal: controller.signal });

    expect(mock.impl!.loadModelFromHF).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('constructs Wllama with the served wasm path', async () => {
    mock.impl = makeWllamaMock();
    await downloadWebModel('qwen2.5-1.5b');

    expect(mock.ctorArgs[0]?.pathConfig).toEqual({ default: '/wllama/wllama.wasm' });
  });
});

describe('createWebEngine', () => {
  beforeEach(() => {
    __resetWebProvider();
    mock.impl = null;
    mock.ctorArgs = [];
    getStringItem.mockReset().mockResolvedValue(null);
    setStringItem.mockReset();
    removeItem.mockReset();
  });

  it('returns null when no model is selected', async () => {
    expect(await createWebEngine()).toBeNull();
  });

  it('returns null when the model is selected but not loaded', async () => {
    mock.impl = makeWllamaMock({ isModelLoaded: false });
    getStringItem.mockResolvedValue('qwen2.5-1.5b');
    expect(await createWebEngine()).toBeNull();
  });

  it('streams the model output token by token', async () => {
    mock.impl = makeWllamaMock({ chunks: ['SELECT ', '1', ';'] });
    getStringItem.mockResolvedValue('qwen2.5-1.5b');

    const engine = await createWebEngine();
    expect(engine).not.toBeNull();

    let text = '';
    for await (const piece of engine!('prompt')) {
      text += piece;
    }
    expect(text).toBe('SELECT 1;');
  });

  it('sends a user message with streaming enabled', async () => {
    mock.impl = makeWllamaMock();
    getStringItem.mockResolvedValue('qwen2.5-1.5b');

    const engine = await createWebEngine();
    for await (const _ of engine!('x')) {
      // drain
    }

    expect(mock.impl!.createChatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: 'user', content: 'x' }],
        stream: true,
      }),
    );
  });
});

describe('unloadWebModel', () => {
  beforeEach(() => {
    __resetWebProvider();
    mock.impl = null;
    mock.ctorArgs = [];
    getStringItem.mockReset().mockResolvedValue(null);
  });

  it('clears the singleton so the next call reinitialises', async () => {
    mock.impl = makeWllamaMock();
    getStringItem.mockResolvedValue('qwen2.5-1.5b');

    await createWebEngine();
    const callsAfterFirst = mock.ctorArgs.length;

    await unloadWebModel();
    await createWebEngine();

    expect(mock.ctorArgs.length).toBeGreaterThan(callsAfterFirst);
  });
});
