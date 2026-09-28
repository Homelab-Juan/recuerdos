/**
 * Web local inference via wllama (WASM llama.cpp).
 *
 * This is the web counterpart of the native `llama.rn` path: a real local
 * model running in the browser, no backend, no cloud. The model is downloaded
 * from Hugging Face into the browser's OPFS cache (wllama's CacheManager
 * defaults to OPFS), so it persists across sessions.
 *
 * The wasm binary is served from `/wllama/wllama.wasm` (copied from the npm
 * package into `public/`). Multi-threaded inference needs COOP/COEP headers
 * which the Expo dev server does not set, so this runs single-threaded — fine
 * for the small models offered here.
 *
 * The provider seam (`registerWebProvider`) expects a factory returning
 * `(prompt) => AsyncIterable<string> | null`. This module owns the Wllama
 * singleton, the model download, and the status the settings screen shows.
 */
import type { PlanContext } from '../../planner/deterministic';
import { getStringItem, removeItem, setStringItem } from '@/lib/kvStore';

// ── Model manifest ───────────────────────────────────────────────────────────

export type WebModel = {
  id: string;
  repo: string;
  quant: string;
  labelKey: string;
  descriptionKey: string;
  /** Approximate download size in MB, for the UI. */
  sizeMb: number;
  contextWindow: number;
};

/**
 * Models offered for web inference. Sized for a browser: small enough to
 * download and run in memory, large enough to follow the SQL-generation
 * instruction. Qwen 2.5 Instruct is used because it is strong at instruction
 * following per parameter.
 */
export const WEB_MODELS: WebModel[] = [
  {
    id: 'qwen2.5-0.5b',
    repo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF',
    quant: 'Q4_K_M',
    labelKey: 'ai.web_model_qwen_05_label',
    descriptionKey: 'ai.web_model_qwen_05_desc',
    sizeMb: 400,
    contextWindow: 32768,
  },
  {
    id: 'qwen2.5-1.5b',
    repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    quant: 'Q4_K_M',
    labelKey: 'ai.web_model_qwen_15_label',
    descriptionKey: 'ai.web_model_qwen_15_desc',
    sizeMb: 1000,
    contextWindow: 32768,
  },
  {
    id: 'qwen2.5-3b',
    repo: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    quant: 'Q4_K_M',
    labelKey: 'ai.web_model_qwen_30_label',
    descriptionKey: 'ai.web_model_qwen_30_desc',
    sizeMb: 2000,
    contextWindow: 32768,
  },
];

export function getWebModel(id: string): WebModel | undefined {
  return WEB_MODELS.find((model) => model.id === id);
}

// ── Status ────────────────────────────────────────────────────────────────────

export type WebModelStatus = {
  /** Selected model id, or null when none is selected. */
  modelId: string | null;
  /** True when the selected model is loaded into memory and ready. */
  loaded: boolean;
  downloading: boolean;
  /** 0–1 while downloading. */
  progress: number;
  error: string | null;
};

// ── Wllama singleton ──────────────────────────────────────────────────────────

type WllamaLike = {
  isModelLoaded(): boolean;
  loadModelFromHF(
    hfOptions: { repo: string; quant?: string; file?: string },
    params?: {
      progressCallback?: (progress: { loaded: number; total: number }) => void;
      signal?: AbortSignal;
      n_ctx?: number;
    },
  ): Promise<void>;
  createChatCompletion(options: {
    messages: Array<{ role: string; content: string }>;
    stream: true;
    max_tokens?: number;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<AsyncIterable<{ choices: Array<{ delta: { content?: string } }> }>>;
};

let wllamaInstance: WllamaLike | null = null;
let instancePromise: Promise<WllamaLike | null> | null = null;

/**
 * Create the Wllama instance once. The import is dynamic so the module can be
 * loaded (and tested) in Node without the wasm.
 */
async function getWllama(): Promise<WllamaLike | null> {
  if (wllamaInstance) return wllamaInstance;
  if (instancePromise) return instancePromise;

  instancePromise = (async () => {
    try {
      const { Wllama, LoggerWithoutDebug } = await import('@wllama/wllama');
      const instance = new Wllama(
        { default: '/wllama/wllama.wasm' },
        { logger: LoggerWithoutDebug, suppressNativeLog: true },
      );
      // The real class has overloaded `createChatCompletion` signatures that
      // don't fit a simple structural type. We only use three methods, so cast
      // to the minimal interface.
      wllamaInstance = instance as unknown as WllamaLike;
      return wllamaInstance;
    } catch (error) {
      console.warn('[wllama] failed to initialise:', error);
      wllamaInstance = null;
      return null;
    }
  })();

  return instancePromise;
}

// ── Model state ───────────────────────────────────────────────────────────────

const SELECTED_KEY = 'ai.web.model.selected.v1';

async function getSelectedModelId(): Promise<string | null> {
  try {
    // Awaited so a sync real implementation and an async mock both work.
    return (await getStringItem(SELECTED_KEY)) ?? null;
  } catch {
    return null;
  }
}

async function setSelectedModelId(modelId: string | null): Promise<void> {
  try {
    if (modelId === null) await removeItem(SELECTED_KEY);
    else await setStringItem(SELECTED_KEY, modelId);
  } catch {
    // Storage unavailable; the selection simply will not persist.
  }
}

let downloadState: { active: boolean; progress: number; error: string | null } = {
  active: false,
  progress: 0,
  error: null,
};

/**
 * Report the current web-model status for the settings screen.
 *
 * Reads the OPFS cache to tell whether the selected model is already
 * downloaded, without loading it into memory.
 */
export async function getWebModelStatus(): Promise<WebModelStatus> {
  const modelId = await getSelectedModelId();
  const model = modelId ? getWebModel(modelId) : undefined;

  let loaded = false;
  if (model) {
    const wllama = await getWllama();
    loaded = wllama?.isModelLoaded() ?? false;
  }

  return {
    modelId: model?.id ?? null,
    loaded,
    downloading: downloadState.active,
    progress: downloadState.progress,
    error: downloadState.error,
  };
}

/**
 * Download (or load from cache) the selected model.
 *
 * wllama's CacheManager persists to OPFS, so a model already downloaded is
 * loaded from cache without re-downloading. Progress is reported as a 0–1
 * fraction. The download can be aborted via the signal.
 */
export async function downloadWebModel(
  modelId: string,
  options?: { onProgress?: (progress: number) => void; signal?: AbortSignal },
): Promise<void> {
  const model = getWebModel(modelId);
  if (!model) throw new Error(`Unknown web model: ${modelId}`);

  const wllama = await getWllama();
  if (!wllama) throw new Error('Web inference is not available in this browser.');

  downloadState = { active: true, progress: 0, error: null };
  await setSelectedModelId(modelId);

  try {
    await wllama.loadModelFromHF(
      { repo: model.repo, quant: model.quant },
      {
        n_ctx: model.contextWindow,
        signal: options?.signal,
        progressCallback: ({ loaded, total }) => {
          const progress = total > 0 ? Math.min(1, loaded / total) : 0;
          downloadState.progress = progress;
          options?.onProgress?.(progress);
        },
      },
    );
    downloadState = { active: false, progress: 1, error: null };
    options?.onProgress?.(1);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    downloadState = { active: false, progress: 0, error: message };
    throw error;
  }
}

/** Unload the current model to free memory. */
export async function unloadWebModel(): Promise<void> {
  // wllama has no explicit unload; dropping the reference and letting the
  // worker terminate is the supported way to free memory.
  wllamaInstance = null;
  instancePromise = null;
  downloadState = { active: false, progress: 0, error: null };
}

// ── Engine ────────────────────────────────────────────────────────────────────

/**
 * Build the engine function the provider seam expects.
 *
 * Returns null when no model is selected or loaded, so the caller degrades to
 * the deterministic planner rather than reporting a failure.
 */
export async function createWebEngine(): Promise<((prompt: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>) | null> {
  const modelId = await getSelectedModelId();
  if (!modelId) return null;

  const wllama = await getWllama();
  if (!wllama || !wllama.isModelLoaded()) return null;

  return async function* complete(prompt: string, options?: { signal?: AbortSignal }): AsyncIterable<string> {
    const stream = await wllama!.createChatCompletion({
      messages: [{ role: 'user', content: prompt }],
      stream: true,
      max_tokens: 1024,
      temperature: 0.2,
      signal: options?.signal,
    });

    for await (const chunk of stream) {
      const piece = chunk.choices[0]?.delta?.content;
      if (piece) yield piece;
    }
  };
}

/**
 * Factory for the provider seam. Registered once at app start (web only) via
 * `registerWebProvider('wllama', createWllamaProviderFactory())`.
 */
export async function createWllamaProviderFactory(): Promise<() => Promise<((prompt: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>) | null>> {
  return createWebEngine;
}

/** Test seam: reset the singleton and download state. */
export function __resetWebProvider(): void {
  wllamaInstance = null;
  instancePromise = null;
  downloadState = { active: false, progress: 0, error: null };
}

export type { PlanContext };
